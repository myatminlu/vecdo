import { chmodSync, globSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { readItself } from './own-files.ts'
import { systemProgram } from './platform.ts'
import { type ChildProcess, spawn } from './processes.ts'

// The keys of ssh that lie in ~/.ssh without a passphrase, for the data guard of macOS. The guard closes the file of a
// key that an agent of ssh holds, because git and ssh then sign with the agent and never read the file (`keysInAgent`
// in guard.ts). Most people have such keys in no agent. So Vecdo starts an ssh-agent of its own, outside the guard, lets
// the ssh-add of the system put these keys in it, and gives the guard one socket behind which are both that agent and
// the one of the user. A command can then still sign with a key while it runs, as before, and no longer take it along.
//
// Vecdo itself never reads a key: ssh-add does, and only ssh-agent has them, in memory, until the engine ends. Nothing
// is put into the agent of the user, whose own ssh would then offer other keys to their servers than before.
//
// git over ssh never stops working for it. Where ssh in the guard would not ask this socket, or could not tell from it
// which key it needs, the files stay open as before, and the log says why (`whyNot`, `closable`).

/** The most bytes of the path of a socket on macOS, where the system has 104 with the end. */
const MAX_SOCKET = 103
/** How often `now` looks whether something in ~/.ssh changed. */
const LOOK_EVERY_MS = 60_000
/** How long ssh-add may take for one key, and ssh-agent to listen. */
const STARTS_MS = 5_000
/** More files than anybody has keys: a folder with more is not looked through to its end. */
const MOST_FILES = 200
/** The keys that a server lets somebody try, which is 6 with OpenSSH, less one. ssh tries those of an agent first. */
const TRIES = 5

/** What lies in ~/.ssh and is no key. */
const NO_KEY = /\.pub$|^\.|^(config|known_hosts2?|authorized_keys2?|allowed_signers|environment|rc)(\..*)?$/

/** Where shells say which agent of ssh is asked, which counts for the commands of an agent as well. */
const STARTUP = [
  ...['.zshenv', '.zprofile', '.zshrc', '.zlogin', '.bash_profile', '.bash_login', '.bashrc', '.profile'],
  '.config/fish/config.fish',
]

/** What the guard gets: the socket for `SSH_AUTH_SOCK`, and the files of the keys that it may close with it. */
export interface HeldKeys {
  socket: string
  files: string[]
}

/** The keys that an agent of Vecdo holds, with that agent. */
interface Held {
  agent: ChildProcess
  socket: string
  files: string[]
}

export class SshKeys {
  readonly #folder: string
  readonly #home: string
  readonly #user: () => string | null
  readonly #system: string
  #server: Server | null = null
  readonly #clients = new Set<Socket>()
  #held: Held | null = null
  #seen = ''
  #lookedAt = 0
  #loading: Promise<void> | null = null
  #count = 0
  #closed = false
  #told = ''

  /** `folder`: where the sockets are, which should have a short path. `user`: the socket of the agent of the user. */
  constructor(options: { folder: string; home?: string; user?: () => string | null; system?: string }) {
    this.#folder = options.folder
    this.#home = options.home ?? homedir()
    this.#user = options.user ?? (() => process.env.SSH_AUTH_SOCK || null)
    this.#system = options.system ?? '/etc/ssh/ssh_config'
  }

  /** The socket for the guard. With the number of the process: another engine may run with the same data folder. */
  get #socket(): string {
    return join(this.#folder, `agent-${process.pid}`)
  }

  /** Before the first guard is made: one that is made before keeps the files open for as long as its command runs. */
  async start(): Promise<void> {
    try {
      if (Buffer.byteLength(join(this.#folder, `own-${process.pid}-999`)) > MAX_SOCKET)
        throw new Error(`${this.#folder} is too long for a socket`)
      mkdirSync(this.#folder, { recursive: true, mode: 0o700 })
      this.#clean()
      await this.#listen()
      this.#seen = this.#look()
      this.#lookedAt = Date.now()
      await this.#load()
    } catch (error) {
      console.error('The keys of ssh without a passphrase stay readable in the data guard:', error)
    }
  }

  /** What holds now, `null` while nothing does. Looks again now and then whether something changed, for the next one. */
  now(): HeldKeys | null {
    if (!this.#closed && this.#server && !this.#loading && Date.now() - this.#lookedAt > LOOK_EVERY_MS) {
      this.#lookedAt = Date.now()
      const seen = this.#look()
      if (seen !== this.#seen) {
        this.#seen = seen
        void this.#load()
      }
    }
    return this.#held && this.#held.files.length > 0 ? { socket: this.#socket, files: this.#held.files } : null
  }

  /** Ends the agent, with which its keys are gone. */
  async close(): Promise<void> {
    this.#closed = true
    await this.#loading
    this.#end(this.#held)
    this.#held = null
    for (const client of this.#clients) client.destroy()
    await new Promise<void>((done) => (this.#server ? this.#server.close(() => done()) : done()))
    this.#server = null
  }

  /** The sockets that an engine left which ended without `close`. */
  #clean(): void {
    for (const name of readdirSync(this.#folder)) {
      const pid = Number(/^(?:agent|own)-(\d+)/.exec(name)?.[1] ?? Number.NaN)
      if (Number.isNaN(pid) || (pid !== process.pid && runs(pid))) continue
      rmSync(join(this.#folder, name), { force: true })
    }
  }

  #listen(): Promise<void> {
    const server = createServer((client) => {
      this.#clients.add(client)
      client.on('close', () => this.#clients.delete(client))
      const own = this.#held
      const agents = [new Upstream(this.#user()), new Upstream(own?.socket ?? null, () => this.#again(own))]
      new Asked(client, agents).serve()
    })
    return new Promise((done, failed) => {
      server.once('error', failed)
      server.listen(this.#socket, () => {
        chmodSync(this.#socket, 0o600)
        this.#server = server
        done()
      })
    })
  }

  /** Somebody ended the agent: its keys have to be in one again, because commands that still run have their files closed. */
  #again(gone: Held | null): void {
    if (gone !== null && gone === this.#held && !this.#closed) void this.#load()
  }

  /** The names, times and sizes of all on which it depends what is held, never what is in the files of the keys. */
  #look(): string {
    const files = [
      ...this.#files(),
      ...[join(this.#home, '.ssh', 'config'), this.#system],
      ...STARTUP.map((name) => join(this.#home, name)),
    ]
    return files
      .flatMap((file) => [file, `${file}.pub`])
      .map((file) => {
        const found = statOf(file)
        return found ? `${file} ${found.ino} ${found.mtimeMs} ${found.size} ${found.mode}` : ''
      })
      .join('\n')
  }

  /** The files directly in ~/.ssh that may be keys. */
  #files(): string[] {
    const folder = join(this.#home, '.ssh')
    try {
      return readdirSync(folder)
        .filter((name) => !NO_KEY.test(name))
        .slice(0, MOST_FILES)
        .map((name) => join(folder, name))
        .filter((file) => statOf(file)?.isFile())
    } catch {
      return [] // none
    }
  }

  #load(): Promise<void> {
    this.#loading ??= this.#hold()
      .catch((error) => console.error('The keys of ssh could not be put into an agent of Vecdo:', error))
      .finally(() => {
        this.#loading = null
      })
    return this.#loading
  }

  /** A new agent with the keys that are there now, in the place of the one before. */
  async #hold(): Promise<void> {
    const before = this.#held
    const files = this.#files()
    const settings = sshSettings(this.#home, this.#system)
    const why = files.length === 0 ? null : whyNot(this.#home, settings)
    if (files.length === 0) {
      this.#held = null
      this.#end(before)
      return
    }
    if (why !== null) {
      // Commands that still run have their files closed, so the agent goes on for them.
      if (before) before.files = []
      this.#tell(`The keys of ssh stay readable in the data guard, because ${why}`)
      return
    }
    const socket = join(this.#folder, `own-${process.pid}-${this.#count++ % 1_000}`)
    rmSync(socket, { force: true })
    // It ends with the program that it starts, which ends with its input: also when the engine is killed.
    const agent = spawn(systemProgram('ssh-agent'), ['-a', socket, '/bin/cat'], {
      stdio: ['pipe', 'ignore', 'ignore'],
      detached: true,
    })
    agent.on('error', () => {})
    agent.stdin?.on('error', () => {})
    const next: Held = { agent, socket, files: [] }
    try {
      await listens(socket)
      // Those without a public half first: ssh cannot tell which key is for which server and tries them in this order.
      const halves = new Map(files.map((file) => [file, halfOf(file)]))
      const own = files.filter((file) => !halves.get(file)?.startsWith('sk-'))
      const loaded: string[] = []
      for (const file of [...own].sort((a, b) => Number(halves.get(a) !== null) - Number(halves.get(b) !== null)))
        if (await adds(socket, file)) loaded.push(file)
      next.files = closable({
        loaded,
        halves,
        held: new Set(await listed(socket)),
        users: new Set(await listed(this.#user())),
        identitiesOnly: settings?.get('identitiesonly')?.some((value) => value !== 'no') ?? false,
      })
      const open = loaded.filter((file) => !next.files.includes(file))
      this.#tell(
        open.length === 0
          ? ''
          : `Keys of ssh that stay readable in the data guard, because ssh might not find them in an agent: ${open.length}. Each needs its public half beside it, like ${open[0]}.pub`,
      )
    } catch (error) {
      this.#end(next)
      throw error
    }
    if (next.files.length === 0) {
      this.#end(next)
      if (before) before.files = []
      return
    }
    this.#held = next
    this.#end(before)
  }

  #end(held: Held | null): void {
    if (!held) return
    held.agent.stdin?.end()
    rmSync(held.socket, { force: true })
  }

  /** In the log of the engine, once for each reason. */
  #tell(text: string): void {
    if (text !== '' && text !== this.#told) console.log(text)
    this.#told = text
  }
}

/**
 * The files that can be closed, of those that the agent holds: where a public half lies beside the key, which is that of
 * a key that it holds, because ssh finds the key in the agent by that. One without it ssh only finds by trying all keys
 * of the agent, which it does not with `IdentitiesOnly`, nor behind more keys than a server lets it try. Behind so many
 * it would not come to a key any more that is in no agent, like one with a passphrase that it has from the keychain or
 * one of a stick, because it tries those last: then none is closed, and the agent of Vecdo is not asked.
 *
 * Of several without a public half none is closed: with one file for each server, ssh would try them in the order of the
 * agent, and sign in to GitHub with the first that has an account there, which may be another one than was meant.
 */
export function closable(keys: {
  loaded: string[]
  halves: Map<string, string | null>
  held: Set<string>
  users: Set<string>
  identitiesOnly: boolean
}): string[] {
  const { loaded, halves, held, users } = keys
  const known = loaded.filter((file) => held.has(halves.get(file) ?? ''))
  const isLate = (file: string, half: string | null) =>
    half === null ? loaded.includes(file) : !held.has(half) && !users.has(half)
  if (new Set([...held, ...users]).size > TRIES && [...halves].some(([file, half]) => isLate(file, half))) return []
  const alone = loaded.filter((file) => halves.get(file) === null)
  if (keys.identitiesOnly || alone.length > 1) return known
  return loaded.filter((file) => known.includes(file) || alone.includes(file))
}

/** Why ssh in the guard would not ask the socket of Vecdo, in words for the log, `null` when it does. */
function whyNot(home: string, settings: Map<string, string[]> | null): string | null {
  if (settings === null) return 'the settings of ssh include a file that Vecdo cannot read'
  if (settings.get('identityagent')?.some((value) => value !== 'ssh_auth_sock'))
    return 'the settings of ssh name another agent (IdentityAgent)'
  const file = STARTUP.find((name) =>
    readItself(join(home, name), { limit: 1024 * 1024, follow: true })
      ?.toString('utf8')
      .includes('SSH_AUTH_SOCK'),
  )
  return file === undefined ? null : `~/${file} names another agent (SSH_AUTH_SOCK)`
}

/**
 * What the settings of ssh say, of the user and of the computer, with all files that they include: each word in small
 * letters with its values, whatever `Host` it is for. `null` when it cannot be told, like with a variable in a name.
 */
export function sshSettings(home: string, system: string): Map<string, string[]> | null {
  const settings = new Map<string, string[]>()
  const read = new Set<string>()
  const add = (file: string, base: string): boolean => {
    if (read.has(file)) return true
    read.add(file)
    // Never in the folders of other apps, where macOS may ask the user whether Vecdo may see their data.
    if (read.size > MOST_FILES || /\/Library\/(Group )?Containers\//.test(file)) return false
    if (!statOf(file)) return true // ssh leaves out what is not there
    const text = readItself(file, { limit: 1024 * 1024, follow: true })?.toString('utf8')
    if (text === undefined) return false
    return text.split(/\r?\n/).every((line) => {
      const [, word = '', rest = ''] = /^\s*([A-Za-z]+)(?:\s*=\s*|\s+)(.*?)\s*$/.exec(line) ?? []
      const key = word.toLowerCase()
      const values = [...rest.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, plain]) => quoted ?? plain ?? '')
      if (key !== 'include') {
        if (key) settings.set(key, [...(settings.get(key) ?? []), (values[0] ?? '').toLowerCase()])
        return true
      }
      return values.every((value) => {
        if (/[%$]/.test(value) || /^~[^/]/.test(value)) return false
        const named = value.startsWith('~/')
          ? join(home, value.slice(2))
          : isAbsolute(value)
            ? value
            : join(base, value)
        return (/[*?[]/.test(named) ? globSync(named) : [named]).every((path) => add(resolve(path), base))
      })
    })
  }
  const own = join(home, '.ssh')
  return add(join(own, 'config'), own) && add(system, '/etc/ssh') ? settings : null
}

/** The public half of a key from the file beside it, like "ssh-ed25519 AAAA…", `null` when there is none. */
function halfOf(file: string): string | null {
  const text = readItself(`${file}.pub`, { limit: 64 * 1024, follow: true })?.toString('utf8') ?? ''
  const [kind, half] = text.trim().split(/\s+/)
  return kind && half ? `${kind} ${half}` : null
}

const statOf = (file: string) => {
  try {
    return statSync(file)
  } catch {
    return null
  }
}

const runs = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Runs ssh-add for an agent: whether it ended well, and what it said. It never asks: not at a terminal, nor in a window. */
function sshAdd(socket: string, args: string[]): Promise<{ ok: boolean; said: string }> {
  return new Promise((done) => {
    const { SSH_ASKPASS: _, ...env } = process.env
    const child = spawn(systemProgram('ssh-add'), args, {
      // In a session of its own it has no terminal at which it could ask for a passphrase.
      ...{ detached: true, timeout: STARTS_MS },
      env: { ...env, SSH_AUTH_SOCK: socket, SSH_ASKPASS_REQUIRE: 'never' },
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let said = ''
    child.stdout.on('data', (chunk: Buffer) => {
      said += chunk.toString('utf8')
    })
    child.once('error', () => done({ ok: false, said: '' }))
    child.once('close', (code) => done({ ok: code === 0, said }))
  })
}

/** Puts one key into an agent: `false` for one with a passphrase, and for what is no key or no key that ssh would use. */
const adds = async (socket: string, file: string) => (await sshAdd(socket, ['-q', '--', file])).ok

/** The public halves of the keys that an agent holds. */
async function listed(socket: string | null): Promise<string[]> {
  if (socket === null) return []
  const { ok, said } = await sshAdd(socket, ['-L'])
  if (!ok) return []
  return said.split('\n').flatMap((line) => {
    const [kind, half] = line.trim().split(/\s+/)
    return kind && half ? [`${kind} ${half}`] : []
  })
}

/** Waits until an agent listens. */
async function listens(socket: string): Promise<void> {
  for (const ends = Date.now() + STARTS_MS; ; await new Promise((again) => setTimeout(again, 20))) {
    const there = await new Promise<boolean>((done) => {
      const trial = connect(socket, () => {
        trial.destroy()
        done(true)
      })
      trial.once('error', () => done(false))
    })
    if (there) return
    if (Date.now() > ends) throw new Error('ssh-agent did not start')
  }
}

// What the agents of ssh say to each other (RFC draft-ietf-sshm-ssh-agent): each message is its length in 4 bytes, one
// byte for its kind, and the rest.
const FAILURE = Buffer.from([0, 0, 0, 1, 5])
const LIST = 11
const KEYS = 12
const SIGN = 13
const EXTENSION = 27
/** With what ssh tells an agent to which server it goes, by which keys that are only for some servers work. */
const BIND = 'session-bind@openssh.com'
/** The longest message that ssh-agent takes. */
const LONGEST = 256 * 1024

/**
 * One command that asks, through the socket of the guard. It may only have the keys listed, by their public halves, and
 * have something signed: a list of what is known. All else is refused, like adding a key to the agent of the user,
 * taking one away or locking it.
 */
class Asked {
  readonly #client: Socket
  /** The agent of the user first, whose keys ssh offered before there was another one, and then that of Vecdo. */
  readonly #agents: Upstream[]
  /** Which of them has a key, by its public half. */
  readonly #has = new Map<string, Upstream>()

  constructor(client: Socket, agents: Upstream[]) {
    this.#client = client
    this.#agents = agents
  }

  serve(): void {
    let turn = Promise.resolve()
    const all = messages((message) => {
      turn = turn.then(async () => {
        const said = message === null ? null : await this.#answer(message).catch(() => FAILURE)
        if (said === null) this.#client.destroy()
        else if (this.#client.writable) this.#client.write(said)
      })
    })
    this.#client.on('data', all)
    this.#client.on('error', () => this.#client.destroy())
    this.#client.on('close', () => {
      for (const agent of this.#agents) agent.close()
    })
  }

  async #answer(message: Buffer): Promise<Buffer> {
    const kind = message[4]
    if (kind === LIST) return this.#list(message)
    if (kind === SIGN) {
      const key = text(message, 5).toString('hex')
      if (!this.#has.has(key)) await this.#list(Buffer.from([0, 0, 0, 1, LIST]))
      return (await this.#has.get(key)?.ask(message)) ?? FAILURE
    }
    if (kind === EXTENSION && text(message, 5).toString('latin1') === BIND) {
      const said = []
      for (const agent of this.#agents) said.push(await agent.ask(message))
      return said.find((answer) => answer !== null) ?? FAILURE
    }
    return FAILURE
  }

  async #list(message: Buffer): Promise<Buffer> {
    const keys: Buffer[] = []
    this.#has.clear()
    for (const agent of this.#agents) {
      const said = await agent.ask(message)
      if (said?.[4] !== KEYS) continue
      let at = 9
      for (let left = said.readUInt32BE(5); left > 0; left--) {
        const half = text(said, at)
        const next = at + 4 + half.length
        const end = next + 4 + text(said, next).length
        const name = half.toString('hex')
        if (!this.#has.has(name)) {
          this.#has.set(name, agent)
          keys.push(said.subarray(at, end))
        }
        at = end
      }
    }
    const head = Buffer.alloc(9)
    head.writeUInt32BE(5 + keys.reduce((sum, key) => sum + key.length, 0), 0)
    head[4] = KEYS
    head.writeUInt32BE(keys.length, 5)
    return Buffer.concat([head, ...keys])
  }
}

/** The connection of one command to one agent, which opens at its first question. */
class Upstream {
  readonly #path: string | null
  /** Told when nothing listens there any more. */
  readonly #ended: () => void
  #socket: Socket | null = null
  #waits: ((answer: Buffer | null) => void)[] = []
  #gone = false

  constructor(path: string | null, ended = () => {}) {
    this.#path = path
    this.#ended = ended
  }

  /** Its answer, `null` when it is not there. A signature may wait for the user, like for a touch, so nothing ends it. */
  ask(message: Buffer): Promise<Buffer | null> {
    if (this.#gone || this.#path === null) return Promise.resolve(null)
    if (!this.#socket) {
      this.#socket = connect(this.#path)
      this.#socket.on(
        'data',
        messages((answer) => (answer === null ? this.close() : this.#waits.shift()?.(answer))),
      )
      this.#socket.on('error', () => {
        this.#ended()
        this.close()
      })
      this.#socket.on('close', () => this.close())
    }
    return new Promise((done) => {
      this.#waits.push(done)
      this.#socket?.write(message)
    })
  }

  close(): void {
    this.#gone = true
    this.#socket?.destroy()
    for (const done of this.#waits.splice(0)) done(null)
  }
}

/** Puts what comes in pieces together to whole messages, with their length before them. `null`: one that is too long. */
function messages(take: (message: Buffer | null) => void): (chunk: Buffer) => void {
  let rest: Buffer = Buffer.alloc(0)
  return (chunk) => {
    rest = Buffer.concat([rest, chunk])
    while (rest.length >= 4) {
      const length = rest.readUInt32BE(0)
      if (length === 0 || length > LONGEST) {
        rest = Buffer.alloc(0)
        return take(null)
      }
      if (rest.length < 4 + length) return
      take(rest.subarray(0, 4 + length))
      rest = rest.subarray(4 + length)
    }
  }
}

/** The text at a place of a message, which has its length before it. Throws when the message ends before it does. */
function text(message: Buffer, at: number): Buffer {
  const end = at + 4 + message.readUInt32BE(at)
  if (end > message.length) throw new Error('A message of an agent that ends too early')
  return message.subarray(at + 4, end)
}
