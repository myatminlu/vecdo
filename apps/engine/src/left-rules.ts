import type { LeftProgram, TurnEvent } from '@vecdo/protocol'
import { nameOf, SAME_MS } from './computer.ts'
import { EMULATOR, type Programs, type Running } from './computer-look.ts'
import { andList, leftRunning } from './instructions.ts'
import { isKnownInside } from './missing-service.ts'
import type { Around, Marked, Marks } from './program-marks.ts'

// Which programs a task left running, and which of these are never stopped, whatever the clock says (left-behind.ts).
// Nothing here looks at the computer or ends anything: it only judges what was seen at one moment. Where it cannot tell
// for sure, a program stays. What is known by its name is only ever a reason to leave something, or what it is called, but
// for an emulator and a browser without a window: these have nothing to do of their own once nobody is connected to them.

/** All that was seen at one moment. */
export interface Seen {
  programs: Programs
  marks: ReadonlyMap<number, Marked>
  around: Around
  /** How many processors each program kept busy since the look before. `null`: nobody can tell. */
  busy: ReadonlyMap<number, number> | null
}

/** A program to which nothing of the engine leads any more, with all that it started and that still runs. */
export interface Tree {
  /** The chat whose agent or check started it. */
  chatId: string
  top: Running
  /** With the top, which is the first, and each after the one that started it. */
  all: Running[]
}

/**
 * Why a tree stays. `foreign`: somebody else started it. `guest`: somebody else has a part in it, which may end before it
 * does. `unknown`: the system did not say all of it. `system`: the system keeps it running. `terminal`, `window`: somebody
 * may sit before it. `kept`: its agent was told to keep it. `machine`: what containers run in, the shells of others, or
 * `adb`, which all share. `elsewhere`: it does not work where tasks do, so it was set up for the user. `data`: what is in
 * it would be gone with its end. `socket`: a database that is also asked by a socket in a folder, where nobody sees who
 * was there for a moment. `job`: nobody can connect to it, so it may be at work and end by itself.
 */
export type Stays =
  | 'foreign'
  | 'guest'
  | 'unknown'
  | 'system'
  | 'terminal'
  | 'window'
  | 'kept'
  | 'machine'
  | 'elsewhere'
  | 'data'
  | 'socket'
  | 'job'

/** What containers run in with the command for them, and what keeps the shells of others. */
const MACHINE =
  /^(docker.*|com\.docker\..*|containerd.*|orbstack.*|orb|colima|limactl|podman.*|conmon|gvproxy|vfkit|krunkit|minikube|rdctl|qemu-system-.*|tmux.*|screen|zellij|abduco|dtach|systemd|launchd)$/i
/** What lets another computer reach this one, also while nobody there does. */
const TUNNEL =
  /^(cloudflared|ngrok|ssh|autossh|sshd.*|mosh.*|tailscaled?|bore|frpc|zrok|devtunnel|chisel|wstunnel|gost|kubectl)$/i
export const isTunnel = (name: string): boolean => TUNNEL.test(name)
/** What keeps data, by the whole names of their servers: what only talks to one, like `mysqldump`, is at work. */
const [SQL, MORE] = [
  'postgres|postmaster|mysqld(-debug)?|mariadbd|clickhouse(-server)?|cockroach|mongo[ds]|arangod|rethinkdb|surreal',
  'redis-server|valkey-server|keydb-server|dragonfly|memcached|etcd|influxd|minio|qdrant|weaviate|meilisearch|typesense-server',
]
const DATABASE = new RegExp(`^(${SQL}|${MORE})$`, 'i')
export const isNamedDatabase = (one: Pick<Running, 'file'>): boolean => DATABASE.test(fileName(one))
/** A browser. One that began by itself and has no window is one whose agent is gone. */
const BROWSER = /^(google chrome.*|chrome|chromium.*|chrome-headless-shell|headless_shell|firefox.*|microsoft edge.*)$/i
/** What keeps every device and emulator of Android connected, whoever uses them. It takes next to nothing. */
const ADB = /^adb$/

/**
 * The ports at which everybody knows what has its data only in the memory: LocalStack, Temporal while somebody develops, a
 * chain of Ethereum for tests, Jupyter, which takes the next one where one is taken, and the accounts of Firebase.
 */
const IN_MEMORY = [4566, 7233, 8545, 8888, 8889, 8890, 8891, 8892, 9099]
export const isInMemory = (ports: readonly number[]): boolean => ports.some((port) => IN_MEMORY.includes(port))

const fileName = ({ file }: Pick<Running, 'file'>) => file.replace(/^.*\//s, '')

/**
 * What the system says of exactly this program, `null` once it has ended: another one with its number began at another
 * time.
 */
export function markOf(one: Pick<Running, 'id' | 'started'>, marks: Seen['marks']): Marked | null {
  const is = marks.get(one.id)
  return is && !is.over && Math.abs(is.started - one.started) <= SAME_MS ? is : null
}

/** The trees of the tasks of this Vecdo, but what the engine itself still leads to, like an agent that works. */
export function treesOf({ programs, marks }: Seen, chatOf: Marks['chatOf'], engine: number): Tree[] {
  const running = programs.all.filter(({ id }) => marks.get(id)?.over !== true)
  const byId = new Map(running.map((one) => [one.id, one]))
  const started = Map.groupBy(running, ({ parent }) => parent)
  const trees = new Map<number, Tree>()
  for (const one of running) {
    const chatId = chatOf(markOf(one, marks)?.mark ?? null)
    const top = chatId === null ? null : topOf(one, byId, engine)
    if (chatId === null || !top || trees.has(top.id)) continue
    const all = new Set([top])
    for (const each of all) for (const next of started.get(each.id) ?? []) all.add(next)
    trees.set(top.id, { chatId, top, all: [...all] })
  }
  return [...trees.values()].filter(({ all }) => all.every(({ id }) => id !== engine))
}

/**
 * The first of the programs that led to one, below that with which the system begins. `null` for what the engine leads to:
 * where it is itself the first program of a container, what lost its own parent is below it too, like an agent that works.
 */
function topOf(one: Running, byId: ReadonlyMap<number, Running>, engine: number): Running | null {
  const passed = new Set<Running>()
  for (let at = one; !passed.has(at); ) {
    passed.add(at)
    if (at.parent === engine) return null
    const up = byId.get(at.parent)
    if (!up || up.id === 1 || up.parent === 0 || /^systemd$/.test(fileName(up))) return at
    at = up
  }
  return null // it goes round, so nobody can tell
}

/** A tree of these has nothing else that it could be at, however busy it is and whoever it is connected to. */
const isBrowser = ({ top }: Tree) => BROWSER.test(fileName(top))
export const isEmulator = ({ top }: Pick<Tree, 'top'>): boolean => EMULATOR.test(top.file)
export const isIdleAnyway = (tree: Tree): boolean => isEmulator(tree) || isBrowser(tree)

/**
 * What stands in the work of an agent that uses an emulator of Android or a simulator of Apple, of which all agents of the
 * computer may take the one that runs, and with which only a command is connected, for a moment.
 */
const WITH_ANY = ['flutter', 'maestro', 'detox', 'appium', 'expo']
export const WITH_EMULATOR: readonly string[] = ['adb', 'emulator', 'android', 'gradlew', ...WITH_ANY]
export const WITH_SIMULATOR: readonly string[] = ['simctl', 'simulator', 'xcodebuild', 'ios', 'iphone', ...WITH_ANY]

/** Whether somebody on another computer may use it, like through a tunnel, and so what else its task left. */
export const isShared = (tree: Tree, { abroad }: Around): boolean =>
  !isIdleAnyway(tree) && tree.all.some((one) => abroad.has(one.id) || isTunnel(fileName(one)))

/** What keeps data, by its name or by the port at which everybody knows it, also when it runs in something like Java. */
const hasData = (one: Running, { listens }: Around) => isNamedDatabase(one) || isKnownInside(listens.get(one.id) ?? [])
export const isDatabase = ({ all }: Tree, around: Around): boolean => all.some((one) => hasData(one, around))
/** Whether others connect to something in it that is no database, like a web server. */
const servesMore = ({ all }: Tree, around: Around) =>
  all.some((one) => around.listens.has(one.id) && !hasData(one, around))

/**
 * Whether it may ask a database of its project, also where it is not connected to it at the moment: a pool lets its
 * connections go after some seconds. What keeps data itself does not, nor what only runs the apps of others.
 */
export const mayNeedData = (tree: Tree, around: Around): boolean =>
  !isIdleAnyway(tree) && !ADB.test(fileName(tree.top)) && (!isDatabase(tree, around) || servesMore(tree, around))

/** Whether all tasks of a project may use it, like its database or an emulator. */
export const isOfProject = (tree: Tree, around: Around): boolean => isEmulator(tree) || isDatabase(tree, around)

/** What is known of the work of a chat. */
export interface Work {
  /** Whether a folder is one in which the tasks of Vecdo work. */
  isPlace(folder: string): boolean
  /** Whether an agent or a check of the chat worked at this time. */
  isFromTurn(started: number): boolean
}

/** Why a tree is not stopped as it is, `null` when nothing in it speaks against that. */
export function whyItStays(
  tree: Tree,
  { marks, around }: Seen,
  chatOf: Marks['chatOf'],
  { isPlace, isFromTurn }: Work,
): Stays | null {
  // Somebody else began it, with a mark that it got somehow.
  if (!isFromTurn(tree.top.started)) return 'foreign'
  /** Those of which it is sure that the task started them, themselves or by what started them. */
  const ofTask = new Set<number>()
  for (const one of tree.all) {
    const is = markOf(one, marks)
    const ofOthers = one === tree.top ? 'foreign' : 'guest'
    if (!one.own) return ofOthers
    if (!is) return 'unknown'
    if (is.bySystem) return 'system'
    if (is.terminal) return 'terminal'
    if (around.windows.has(one.id)) return 'window'
    if (is.keep) return 'kept'
    if (MACHINE.test(fileName(one)) && !EMULATOR.test(one.file)) return 'machine'
    if (one === tree.top && ADB.test(fileName(one))) return 'machine'
    // Of another chat, or of another Vecdo, but of one that the task itself started, like for a test.
    const isBelow = ofTask.has(one.parent)
    const chatId = is.mark === null ? null : chatOf(is.mark)
    if (is.mark !== null && chatId !== tree.chatId && !(chatId === null && isBelow)) return ofOthers
    // It shows with what it began, which has no mark. What started it may have left that out, like turbo does. But what
    // takes orders may have started it for somebody else, like the daemon of pm2, and then mostly when nobody worked here.
    if (is.mark === null && is.shows && !(isBelow && isFromTurn(one.started))) return ofOthers
    if (is.mark !== null || isBelow) ofTask.add(one.id)
    const counts = one === tree.top || around.listens.has(one.id) || (is.shows && is.mark === null)
    if (counts && !(one.folder && isPlace(one.folder))) return 'elsewhere'
  }
  const hasPort = tree.all.some(({ id }) => around.listens.has(id))
  const hasSocket = tree.all.some((one) => around.sockets.has(one.id) && hasData(one, around))
  if (!hasPort && !hasSocket && !isIdleAnyway(tree)) return 'job'
  if (tree.all.some(({ id }) => isInMemory(around.listens.get(id) ?? []))) return 'data'
  return hasSocket && !servesMore(tree, around) ? 'socket' : null
}

/**
 * Whether it is connected to something itself, so that it may be at work while it waits for an answer, like a script that
 * changes the data of a database here or elsewhere. By a socket in a folder that is only so with a database: others, like
 * what looks for changes of files, are connected to a helper all the time.
 */
export function reaches(tree: Tree, { programs, around: { clients, uses } }: Seen): boolean {
  const ids = new Set(tree.all.map(({ id }) => id))
  const bases = new Set(programs.all.filter(isNamedDatabase).map(({ id }) => id))
  return tree.all.some(({ id }) => clients.has(id)) || uses.some(({ to, by }) => ids.has(by) && bases.has(to))
}

/**
 * Who is connected to a tree from outside of it, 0 for somebody whom the system does not name. `adb` only when somebody
 * uses that itself, because it holds a connection to every emulator for as long as both run.
 */
export function usersOf(tree: Tree, { programs, around: { uses } }: Seen): Set<number> {
  const ids = new Set(tree.all.map(({ id }) => id))
  const files = new Map(programs.all.map((one) => [one.id, fileName(one)]))
  const outside = (to: (id: number) => boolean) => uses.filter((use) => to(use.to) && !ids.has(use.by))
  return new Set(
    outside((id) => ids.has(id))
      .filter(({ by }) => !ADB.test(files.get(by) ?? '') || outside((id) => id === by).length > 0)
      .map(({ by }) => by),
  )
}

/** A program as the chat tells it. */
export type Named = Pick<LeftProgram, 'name' | 'ports'>

/** From here on a system gives out the ports by itself, which say nothing to anybody. */
const FIRST_OF_SYSTEM = 32_768
const MOST_PORTS = 4

/**
 * What a tree is called: what serves in it with its ports, and else its first program. Of a name that an agent chose only
 * what is a plain word is told, because it stands among the words of Vecdo.
 */
export function namedIn(tree: Tree, { listens }: Around): Named[] {
  if (isEmulator(tree)) return [{ name: 'an emulator of Android', ports: [] }]
  if (isBrowser(tree)) return [{ name: 'a browser without a window', ports: [] }]
  const serving = tree.all.filter(({ id }) => listens.has(id))
  const plain = ({ file }: Running) => (/^[\w.+-]{1,24}$/.test(nameOf(file)) ? nameOf(file) : 'a program')
  return [...Map.groupBy(serving.length > 0 ? serving : [tree.top], plain)].map(([name, of]) => {
    const all = [...new Set(of.flatMap(({ id }) => listens.get(id) ?? []))].sort((a, b) => a - b)
    const chosen = all.filter((port) => port < FIRST_OF_SYSTEM)
    return { name, ports: (chosen.length > 0 ? chosen : all).slice(0, MOST_PORTS) }
  })
}

const inWord = ({ name, ports }: Named): string =>
  ports.length === 0 ? name : `${name} on port${ports.length === 1 ? '' : 's'} ${andList(ports.map(String))}`

/** Programs in words, like "node on port 5173 and postgres on port 5433". Alike ones once, with how many they are. */
export const inWords = (all: readonly Named[]): string =>
  andList(
    [...Map.groupBy(all.map(inWord), (one) => one)].map(([one, { length }]) =>
      length > 1 ? `${length} × ${one}` : one,
    ),
  )

/** What an agent is told of what it had left running, from the events of its last turn: of each the last that was said. */
export function leftSince(events: readonly TurnEvent[]): string {
  const said = events.flatMap((event) => (event.type === 'notice' && event.programs) || [])
  const last = [...new Map(said.map((one) => [inWord(one), one.ended]))]
  const of = (is: boolean) => andList(last.filter(([, ended]) => ended === is).map(([one]) => one))
  return leftRunning(of(true), of(false))
}
