import { createHash } from 'node:crypto'
import { basename, isAbsolute, resolve } from 'node:path'
import { bytesOf } from './line-files.ts'
import { afterProof, askedThere, type Copy, isPlain, proofOf } from './line-there.ts'
import { type Call, callsIn } from './shell.ts'

// What an agent put on another computer itself in the turn that runs, by what the engine saw end well there and never by
// what the agent says: a container that it made, and a file that it copied. Taking exactly that away again needs nobody,
// because it was let make it, and after it all there is as it was before.
//
// A name proves nothing, since a real container or file may have the same one by now. So a container is told by the id
// that the engine of that computer gave it, which no other ever gets, and a file by the computer there, which compares it
// with what was copied right before it goes. An agent that wrote a name hears the line that says it so. What a line does
// beside that, or on another computer, or to what is only called alike, is asked as before.
//
// A container may be what people use by now, like the new one of a shop. So it is its own only for a while (`LASTS`), and
// only while its turn changed nothing else on another computer, before or after, with a command or with a tool of a
// service: then nothing was moved over to it, and no other one went to make room for it. One that gets a folder of that
// computer, or more of it than Vecdo knows, may change that itself, so it counts as such a change. What its agent presses
// on a site is not known here. It is kept in memory and for one turn: after a restart nobody knows it. Starting one of
// these containers is no part of it, because what one does was not looked at when it was only made.

/** So many turns are kept, and so many things of each, the newest. */
const MOST_TURNS = 200
const MOST_OF_TURN = 200
/** Folders where nothing is meant to stay: only there a copy goes without a question. */
const TEMPORARY = ['/tmp/', '/var/tmp/']
/** So long a container that was only made to try something stays its own: half an hour. */
const LASTS = 30 * 60_000

interface Turn {
  /** What the commands that run now make, by their step. */
  making: Map<string, Making>
  /** Containers by host and id, with the name that they got, and when they were made. */
  containers: Map<string, { host: string; id: string; name: string | null; at: number }>
  /** Copies by host and place. */
  copies: Map<string, Copy>
  /** Whether the turn ran something of which the policy asked, beside making and taking away these. */
  more: boolean
}

/** A command that is about to run. */
export interface Begins {
  line: string
  /** Where it runs, `null` when nobody says it. */
  folder: string | null
  /** Whether the policy found anything in it that it asks about, whoever let it go on. */
  asked: boolean
}

type Making = { host: string } & ({ container: string | null } | { path: string; copy: Copy })

/** What becomes of a line that takes something away there: it is all its own, or how to write it so that this is proven. */
export type Takes = 'own' | { write: string }

export class OwnThere {
  readonly #turns = new Map<string, Turn>()
  readonly #now: () => number

  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  /** A command of a turn is about to run. `step`: tells its end. */
  begins(turn: string, step: string, { line, folder, asked }: Begins): void {
    const call = aloneIn(line)
    const making = call && (containerIn(call) ?? copyIn(call, folder))
    const isOwn = making ? !('path' in making) || isTemporary(making.path) : this.takes(turn, line) === 'own'
    if (!making && (!asked || isOwn)) return
    const its = this.#of(turn)
    if (asked && !isOwn) its.more = true
    if (!making) return
    // From now on the file there may be the new one, half of it, or still the one before.
    if ('path' in making) its.copies.delete(keyOf(making.host, making.path))
    its.making.set(step, making)
    drop(its.making, MOST_OF_TURN)
  }

  /** A turn was let change something without a command, like with a tool of a service, and maybe on that computer. */
  changes(turn: string): void {
    this.#of(turn).more = true
  }

  #of(turn: string): Turn {
    const none = (): Turn => ({ making: new Map(), containers: new Map(), copies: new Map(), more: false })
    return newest(this.#turns, turn, MOST_TURNS, none)
  }

  /** How it ended, with what it printed. */
  ended(turn: string, step: string, ok: boolean, printed: string): void {
    const its = this.#turns.get(turn)
    const making = its?.making.get(step)
    if (!its || !making) return
    its.making.delete(step)
    if (!ok) return
    const { host } = making
    if ('path' in making) {
      // The same before and after it, so that this is what was copied.
      if (sumOf(making.copy.file) !== making.copy.sum) return
      its.copies.set(keyOf(host, making.path), making.copy)
      drop(its.copies, MOST_OF_TURN)
      return
    }
    const id = printed.trim().split('\n').at(-1)?.trim() ?? ''
    if (id.length !== ID || !isHex(id)) return
    its.containers.set(keyOf(host, id), { host, id, name: making.container, at: this.#now() })
    drop(its.containers, MOST_OF_TURN)
  }

  /** Forgets a turn that is over. */
  ends(turn: string): void {
    this.#turns.delete(turn)
  }

  /** What a turn copied to a place on another computer, `null` for a file that the engine did not see being copied. */
  copyOf(turn: string, host: string, path: string): Copy | null {
    return this.#turns.get(turn)?.copies.get(keyOf(host, path)) ?? null
  }

  /** What a line takes away there, `null` when that is not only what its own turn made, as far as the engine knows. */
  takes(turn: string, line: string): Takes | null {
    const its = this.#turns.get(turn)
    const call = its && aloneIn(line)
    const asked = call ? askedThere(call) : null
    if (!its || !asked?.known) return null
    return this.#ofContainers(its, asked) ?? this.#ofCopies(its, asked)
  }

  #ofContainers(its: Turn, { host, line, start }: { host: string; line: string; start: readonly string[] }) {
    const verb = its.more ? null : verbIn(line)
    if (!verb) return null
    const since = this.#now() - LASTS
    const own = [...its.containers.values()].filter((one) => one.host === host && one.at > since)
    const ids = verb.names.map((name) => ({
      name,
      id: own.find(({ id }) => name.length >= SHORT_ID && id.startsWith(name))?.id,
      // The newest of that name: Docker gives a name again only once the one before it is gone.
      named: own.findLast((one) => one.name === name)?.id,
    }))
    if (ids.every(({ id }) => id !== undefined)) return 'own'
    if (!ids.every(({ id, named }) => (id ?? named) !== undefined)) return null
    return { write: [...start, ...verb.before, ...ids.map(({ id, named }) => id ?? named)].join(' ') }
  }

  #ofCopies(its: Turn, { host, line, start }: { host: string; line: string; start: readonly string[] }): Takes | null {
    for (const [key, copy] of its.copies) {
      const path = key.slice(host.length + 1)
      if (key !== keyOf(host, path) || !isTemporary(path)) continue
      const removes = [`rm ${path}`, `rm -f ${path}`]
      const rest = afterProof(line, path, copy)
      if (rest !== null && removes.includes(rest)) return 'own'
      if (removes.includes(line)) return { write: `${start.join(' ')} '${proofOf(path, copy)}${line}'` }
    }
    return null
  }
}

const ID = 64
/** As much of an id as Docker itself shows. */
const SHORT_ID = 12
const isHex = (word: string): boolean => [...word].every((letter) => '0123456789abcdef'.includes(letter))

const keyOf = (host: string, name: string): string => `${host} ${name}`
const isTemporary = (path: string): boolean => TEMPORARY.some((folder) => path.startsWith(folder))

/** The SHA-256 of a file here as it is now, `null` when it cannot be read or may keep a secret. */
function sumOf(path: string): string | null {
  const bytes = bytesOf(path)
  return bytes && createHash('sha256').update(bytes).digest('hex')
}

/** Every command that runs is looked at here, and a longer one than this does more than one of these. */
const LONGEST = 8_000

/** The one command of a line that does nothing else, and gets nothing and writes nothing here. */
function aloneIn(line: string): Call | null {
  if (line.length > LONGEST) return null
  try {
    const [call, ...others] = callsIn(line)
    if (!call || others.length > 0 || call.part || call.piped || call.stdin !== '' || call.inputs) return null
    return (call.outputs ?? []).every((file) => file === '/dev/null') ? call : null
  } catch {
    return null
  }
}

/** The container that a call makes there: with -d first, docker says its id and nothing that the container prints. */
function containerIn(call: Call): Making | null {
  const asked = askedThere(call)
  const words = asked?.known ? plainWords(asked.line) : null
  if (!asked || !words) return null
  const [first = '', verb = '', ...rest] = words[1] === 'container' ? [words[0] ?? '', ...words.slice(2)] : words
  const isMade = verb === 'create' || (verb === 'run' && (rest[0] === '-d' || rest[0] === '--detach'))
  const its = first === 'docker' && isMade ? nameIn(rest) : null
  return its && { host: asked.host, container: its.name }
}

/** How a container is made that gets nothing else of that computer, like a folder or a device: options with a value. */
const WITH_VALUE = new Set(
  `--name -p --publish --expose --network --net --network-alias --add-host --dns -h --hostname -e --env --env-file -l
  --label --restart -m --memory --memory-swap --memory-reservation --cpus -c --cpu-shares --shm-size --ulimit --pids-limit
  --tmpfs -w --workdir -u --user --entrypoint --platform --pull --log-driver --log-opt --stop-timeout --stop-signal
  --health-cmd --health-interval --health-timeout --health-retries --health-start-period`
    .split(' ')
    .flatMap((word) => word.split('\n'))
    .filter((word) => word !== ''),
)
/** And without one. */
const ALONE = new Set(['-d', '--detach', '--rm', '--init', '--read-only', '-P', '--publish-all', '--no-healthcheck'])

/** The name that a container gets by these options, before its image. `null`: it gets more, or Vecdo cannot tell. */
function nameIn(words: readonly string[]): { name: string | null } | null {
  let name: string | null = null
  for (let at = 0; at < words.length; at++) {
    const word = words[at] ?? ''
    if (!word.startsWith('-')) return { name }
    const end = word.indexOf('=')
    const option = end < 0 ? word : word.slice(0, end)
    if (ALONE.has(option)) continue
    if (!WITH_VALUE.has(option)) return null
    const value = end < 0 ? words[++at] : word.slice(end + 1)
    if (option === '--name') name = value ?? null
  }
  return null
}

/** Options of scp that change nothing of what is copied, or where. */
const OF_SCP = new Set(['-q', '-p', '-C', '-B'])

/** The one file that a call of scp copies to a place there. */
function copyIn({ words: [program, ...rest] }: Call, folder: string | null): Making | null {
  const [from = '', to = '', ...more] = rest.filter((word) => !OF_SCP.has(word))
  if (program !== 'scp' || (folder === null && !isAbsolute(from))) return null
  const at = to.indexOf(':')
  const host = to.slice(0, at)
  const place = to.slice(at + 1)
  if (more.length > 0 || at < 1 || !isPlain(from) || from.startsWith('-') || from.includes(':')) return null
  if (!isPlain(host) || !isPlain(place) || !place.startsWith('/') || place.split('/').includes('..')) return null
  const file = resolve(folder ?? '/', from)
  const sum = sumOf(file)
  return sum === null ? null : { host, path: place.endsWith('/') ? place + basename(file) : place, copy: { file, sum } }
}

/**
 * What docker does to take a container away or to end it, with the options of each. Not its volumes too (-v): one may be
 * that of another container, which this one only got lent.
 */
const VERBS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['rm', new Set(['-f', '--force'])],
  ['stop', new Set(['-t', '--time'])],
  ['kill', new Set<string>()],
])
const isAmount = (word: string): boolean => word !== '' && [...word].every((letter) => letter >= '0' && letter <= '9')

/** A line for containers alone: its words before their names, and these. */
function verbIn(line: string): { before: string[]; names: string[] } | null {
  const words = plainWords(line)
  const at = words?.[1] === 'container' ? 2 : 1
  const options = words && words[0] === 'docker' ? VERBS.get(words[at] ?? '') : undefined
  if (!words || !options) return null
  let end = at + 1
  // Seconds stand after -t, and no container is called by a number of so few digits here (`SHORT_ID`).
  while (options.has(words[end] ?? '') || (words[at] === 'stop' && end > at + 1 && isAmount(words[end] ?? ''))) end++
  const names = words.slice(end)
  if (names.length === 0 || names.some((name) => name.startsWith('-'))) return null
  return { before: words.slice(0, end), names }
}

/** The words of a line that every shell reads alike, `null` for one with any sign of a shell in it. */
function plainWords(line: string): string[] | null {
  const words = line.split(' ').filter((word) => word !== '')
  return words.length > 0 && words.every(isPlain) ? words : null
}

/** The value of a key, made when it is missing, which is the newest from now on. */
function newest<T>(all: Map<string, T>, key: string, most: number, make: () => T): T {
  const value = all.get(key) ?? make()
  all.delete(key)
  all.set(key, value)
  drop(all, most)
  return value
}

/** The oldest go beyond `most`. */
function drop(all: Map<string, unknown>, most: number): void {
  for (const old of all.keys()) {
    if (all.size <= most) return
    all.delete(old)
  }
}
