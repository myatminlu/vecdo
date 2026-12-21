import http2, { type IncomingHttpHeaders } from 'node:http2'
import type { Duplex } from 'node:stream'
import { type DockerTask, imageLabels, Refused } from './docker-rules.ts'

// BuildKit, with which `docker build`, `docker buildx` and `docker compose build` build: they talk to it over a
// connection of its own, gRPC over HTTP/2, that Docker opens on POST /grpc. The filter reads every request in it like
// those of Docker itself: both ends of the connection are in the engine, and what it does not know is refused. The files
// of a build come through POST /session, where Docker asks and the docker command in the guard answers: with what that
// may read itself, also for --ssh, --secret and other folders, and what Docker writes there it writes in the guard.

const CONTROL = '/moby.buildkit.v1.Control'
const BRIDGE = '/moby.buildkit.v1.frontend.LLBBridge'

/** What a build calls. What begins a build is read first (`judge`); the rest reads, or goes on with a build. */
const CALLS = new Map<string, ((message: Buffer, task: DockerTask) => Buffer) | null>([
  ...['DiskUsage', 'Info', 'ListWorkers', 'ListenBuildHistory', 'Prune', 'Session', 'Status'].map(
    (name) => [`${CONTROL}/${name}`, null] as const,
  ),
  ...[
    ...['Evaluate', 'Inputs', 'Ping', 'ReadDir', 'ReadFile', 'ResolveImageConfig', 'ResolveSourceMeta', 'Return'],
    ...['StatFile', 'Warn'],
  ].map((name) => [`${BRIDGE}/${name}`, null] as const),
  ['/containerd.services.content.v1.Content/Info', null],
  ['/containerd.services.content.v1.Content/Read', null],
  ['/grpc.health.v1.Health/Check', null],
  ['/opentelemetry.proto.collector.trace.v1.TraceService/Export', null],
  [`${CONTROL}/Solve`, solve],
  [`${BRIDGE}/Solve`, bridgeSolve],
])

/** The numbers of gRPC for an answer that says no, and for one that could not be given. */
const PERMISSION_DENIED = 7
const UNAVAILABLE = 14

/** The most of a request that the filter reads: BuildKit itself takes 16 MB. */
const MAX_MESSAGE = 16 * 1024 * 1024

/**
 * Joins the docker command to BuildKit, each request judged on its own. `refuse` tells the chat why one is refused, and
 * gives the words for the agent.
 */
export function joinBuild(client: Duplex, docker: Duplex, task: DockerTask, refuse: (why: string) => string): void {
  const there = http2.connect('http://docker', { createConnection: () => docker as never })
  const here = http2.performServerHandshake(client as never)
  // An end that goes takes the other one along. An error is its end as well, which each request hears of by itself.
  there.on('error', () => {})
  here.on('error', () => {})
  there.on('close', () => here.destroy())
  here.on('close', () => there.destroy())
  here.on('stream', (stream, headers) => {
    const call = String(headers[':path'])
    const judge = CALLS.get(call)
    stream.on('error', () => {})
    if (judge === undefined) {
      stream.resume()
      return say(stream, PERMISSION_DENIED, refuse(`"${call.slice(1, 200)}", which Vecdo does not know of BuildKit`))
    }
    const send = (message: Buffer | null) => {
      if (there.destroyed) return say(stream, UNAVAILABLE, 'Docker has closed the connection')
      let asked: http2.ClientHttp2Stream
      try {
        asked = there.request(passed(headers) as never, { endStream: false })
      } catch {
        // Like a header that HTTP/2 forbids, or a connection that Docker is about to close. Thrown on, it would end Vecdo.
        stream.resume()
        return say(stream, UNAVAILABLE, 'Vecdo could not pass this request of a build on')
      }
      asked.on('response', (answer, flags) => {
        const only = (flags & http2.constants.NGHTTP2_FLAG_END_STREAM) !== 0
        stream.respond(answer as never, only ? { endStream: true } : { waitForTrailers: true })
        if (!only) asked.pipe(stream)
      })
      let trailers: IncomingHttpHeaders = {}
      asked.on('trailers', (given) => {
        trailers = given
      })
      stream.on('wantTrailers', () => stream.sendTrailers(trailers as never))
      asked.on('error', () => {})
      // What ends well ends by itself, after its trailers.
      asked.on('close', () => {
        if (asked.rstCode !== http2.constants.NGHTTP2_NO_ERROR) stream.close(asked.rstCode)
        else if (!stream.headersSent) say(stream, UNAVAILABLE, 'Docker has closed the connection')
      })
      stream.on('close', () => {
        if (!asked.closed) asked.close(http2.constants.NGHTTP2_CANCEL)
      })
      if (message) asked.end(message)
      else stream.pipe(asked)
    }
    if (!judge) return send(null)
    const parts: Buffer[] = []
    let size = 0
    stream.on('data', (part: Buffer) => {
      size += part.length
      if (size <= MAX_MESSAGE) parts.push(part)
    })
    stream.on('end', () => {
      try {
        if (size > MAX_MESSAGE) throw new Refused('a build that is too big for Vecdo to read')
        send(framed(judge(unframed(Buffer.concat(parts)), task)))
      } catch (error) {
        const why = error instanceof Refused ? error.message : 'a build that Vecdo could not read'
        if (stream.headersSent) stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR)
        else say(stream, PERMISSION_DENIED, refuse(why))
      }
    })
  })
}

/** Ends a request with an answer of gRPC that has no content. */
function say(stream: http2.ServerHttp2Stream, status: number, text: string): void {
  if (stream.destroyed) return
  stream.respond(
    {
      ...{ ':status': 200, 'content-type': 'application/grpc' },
      ...{ 'grpc-status': String(status), 'grpc-message': encodeURIComponent(text) },
    },
    { endStream: true },
  )
}

/** The headers of a request, without those of the connection that it came through. */
const passed = (headers: IncomingHttpHeaders) =>
  Object.fromEntries(
    Object.entries(headers).filter(([name]) => ![':scheme', ':authority', 'host', 'connection'].includes(name)),
  )

/** The one message of a request. Not a compressed one, which docker never sends: nobody could read it here. */
function unframed(body: Buffer): Buffer {
  if (body.length < 5 || body[0] !== 0 || body.readUInt32BE(1) !== body.length - 5) {
    throw new Refused('a build that Vecdo cannot read')
  }
  return body.subarray(5)
}

function framed(message: Buffer): Buffer {
  const head = Buffer.alloc(5)
  head.writeUInt32BE(message.length, 1)
  return Buffer.concat([head, message])
}

/**
 * `Control/Solve`, which begins a build: not with rights that BuildKit asks for, like the network of this computer, nor
 * one that leaves this computer. An image of it gets the labels of the task.
 */
function solve(message: Buffer, task: DockerTask): Buffer {
  const fields = read(message, 15, 'a build')
  const of = (number: number) => fields.filter((field) => field.number === number)
  const [right] = of(9).map(text)
  if (right !== undefined) {
    throw new Refused(
      right === 'network.host'
        ? 'a build with the network of this computer'
        : `a build with the right ${right}, which reaches the system of this computer`,
    )
  }
  leaves(of(3).map(text), of(4))
  for (const { value } of of(13)) {
    const exporter = read(value, 3, 'what a build makes')
    leaves(
      exporter.filter(({ number }) => number === 1).map(text),
      exporter.filter(({ number }) => number === 2),
    )
  }
  for (const { value } of of(8)) {
    const cache = read(value, 5, 'the cache of a build')
    const kinds = cache
      .filter(({ number }) => number === 4)
      .flatMap((entry) => read(entry.value, 3, 'the cache of a build').filter(({ number }) => number === 1))
      .map(text)
    const away = cache.some(({ number }) => number === 1)
      ? 'a registry'
      : kinds.find((kind) => !['inline', 'local'].includes(kind))
    if (away) throw new Refused(`a build whose cache goes to ${away}, outside this computer`)
  }
  return labelled(message, of(6).map(text), 7, task)
}

/** `LLBBridge/Solve`, with which the docker command builds a Dockerfile in a build that `Control/Solve` began. */
function bridgeSolve(message: Buffer, task: DockerTask): Buffer {
  const frontends = fieldsOf(message)
    .filter(({ number }) => number === 2)
    .map(text)
  return labelled(message, frontends, 3, task)
}

/** The labels of the task for the image, as options of the one that reads the Dockerfile, at the end, where the last wins. */
function labelled(message: Buffer, frontends: string[], options: number, task: DockerTask): Buffer {
  if (!frontends.some((name) => ['dockerfile.v0', 'gateway.v0'].includes(name))) return message
  const labels = Object.entries(imageLabels(task)).map(([name, value]) =>
    field(options, Buffer.concat([field(1, Buffer.from(`label:${name}`)), field(2, Buffer.from(value))])),
  )
  return Buffer.concat([message, ...labels])
}

/** Refuses a result that leaves this computer: one that is pushed, or of a kind that Vecdo does not know. */
function leaves(kinds: string[], options: Field[]): void {
  const away = kinds.find((kind) => !['', 'cacheonly', 'docker', 'image', 'local', 'moby', 'oci', 'tar'].includes(kind))
  if (away !== undefined) throw new Refused(`a build that goes to ${away}, outside this computer`)
  for (const { value } of options) {
    const entry = read(value, 2, 'what a build makes')
    const [name = '', set = ''] = [1, 2].map((number) => entry.findLast((field) => field.number === number)).map(text)
    // Without a value it is on, as BuildKit reads it.
    if (name === 'push' && !['0', 'f', 'false'].includes(set.toLowerCase())) {
      throw new Refused('a build that pushes its image, which publishes it outside this computer')
    }
  }
}

/** A field of a message of protobuf. Of one that is a number only the number of the field counts here. */
interface Field {
  number: number
  value: Buffer
}

const text = (field: Field | undefined) => field?.value.toString('utf8') ?? ''

/** The fields of a message that has none above `last`, so that a newer BuildKit brings nothing that nobody looked at. */
function read(message: Buffer, last: number, what: string): Field[] {
  const fields = fieldsOf(message)
  const odd = fields.find(({ number }) => number > last)
  if (odd) throw new Refused(`a setting of ${what} that Vecdo does not know (${odd.number})`)
  return fields
}

/** The fields of a message as they come, each time that they come. Throws at what is none. */
function fieldsOf(message: Buffer): Field[] {
  const fields: Field[] = []
  let at = 0
  const number = () => {
    let value = 0n
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = message[at++]
      if (byte === undefined) break
      value |= BigInt(byte & 0x7f) << shift
      if (byte < 0x80) return value
    }
    throw new Error('not a number')
  }
  while (at < message.length) {
    const key = number()
    const kind = Number(key & 7n)
    const from = at
    let length = 0
    if (kind === 0) number()
    else if (kind === 1) length = 8
    else if (kind === 5) length = 4
    else if (kind === 2) length = Number(number())
    else throw new Error('not a field')
    const start = kind === 0 ? from : at
    if (kind !== 0) at += length
    if (at > message.length || key >> 3n === 0n) throw new Error('not a field')
    fields.push({ number: Number(key >> 3n), value: message.subarray(start, at) })
  }
  return fields
}

/** A field of text, as it is in a message. */
function field(number: number, value: Buffer): Buffer {
  const length: number[] = []
  for (let left = value.length; ; left >>>= 7) {
    if (left < 0x80) {
      length.push(left)
      break
    }
    length.push((left & 0x7f) | 0x80)
  }
  return Buffer.concat([Buffer.from([(number << 3) | 2, ...length]), value])
}
