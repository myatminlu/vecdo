// Keeping the keyboard while the user types. An app with a window that an agent starts, like an emulator of Android,
// comes in front of Vecdo on macOS and takes the keys: the owner's text stopped for moments, 9 times in three hours on
// 2026-12-19, as the log of macOS said. Vecdo then comes in front again, but only when the user was typing in it, did
// nothing to leave, and the app was started by Vecdo's own agents. No Electron here, so that tests can check it.

/** How long after a key the user still counts as typing: also over a pause to think of the next words. */
export const TYPING_MS = 10_000
/** How far the pointer may have moved since the last key: more is a hand on the mouse, which may have clicked the app. */
export const MOVED_PX = 8
/** Not again from the same app within this, so that Vecdo never fights an app that comes back at once. */
export const AGAIN_MS = 1_500

/** A key as Electron tells it before the page gets it. */
export interface Key {
  type: string
  key: string
  meta: boolean
  control: boolean
}

export interface Point {
  x: number
  y: number
}

/** The last key that wrote, with where the pointer was then. `null`: the user does not type. */
export type Typing = { at: number; pointer: Point } | null

const ALONE = new Set(['Shift', 'Alt', 'AltGraph', 'CapsLock', 'Fn', 'Dead', 'Unidentified'])
const NOT_TEXT = /^(Escape|F\d{1,2})$/

/**
 * What a key says about typing. A key that writes or edits keeps it; ⌘ or Ctrl, alone or with a key, ends it, because
 * that is how the user leaves by the keyboard, like ⌘Tab or Spotlight, of which the app only sees the ⌘; the rest, like
 * Shift alone or Escape, says nothing.
 */
export function typingAfter(typing: Typing, key: Key, at: number, pointer: () => Point): Typing {
  if (key.type !== 'keyDown') return typing
  if (key.meta || key.control || key.key === 'Meta' || key.key === 'Control') return null
  if (ALONE.has(key.key) || NOT_TEXT.test(key.key)) return typing
  return { at, pointer: pointer() }
}

/** Whether the user types now: a key a moment ago, and the pointer still where it was then. */
export const typesNow = (typing: Typing, now: number, pointer: Point): typing is NonNullable<Typing> =>
  typing !== null &&
  now - typing.at <= TYPING_MS &&
  now >= typing.at &&
  Math.hypot(pointer.x - typing.pointer.x, pointer.y - typing.pointer.y) <= MOVED_PX

/**
 * What `lsappinfo list` says: the app in front, and the processes of the coalition of Vecdo, which macOS lists for the
 * app that leads one. Those are all that it started, also what its parent left behind, like an emulator whose shell has
 * ended. Nothing where it says none, like for an app that was started from a terminal.
 */
export function appsIn(list: string, own: number): { front: number | null; coalition: Set<number> } {
  let front: number | null = null
  let coalition = new Set<number>()
  for (const app of list.split(/^\s*\d+\) (?=")/m)) {
    const found = /^\s*pid = (\d+)\b/m.exec(app)
    if (!found) continue
    const pid = Number(found[1])
    if (/^[^\n]*\(in front\)/.test(app)) front = pid
    if (pid !== own) continue
    const members = /^\s*coalition:\s*\d+\s*\{([\d\s]*)\}/m.exec(app)
    coalition = new Set((members?.[1] ?? '').trim().split(/\s+/).filter(Boolean).map(Number))
  }
  return { front, coalition }
}

/** The parent of every process, from `ps -axo pid=,ppid=,tty=`. */
export function parentsIn(ps: string): Map<number, number> {
  const parents = new Map<number, number>()
  for (const line of ps.split('\n')) {
    const found = /^\s*(\d+)\s+(\d+)(?:\s+\S+)?\s*$/.exec(line)
    if (found) parents.set(Number(found[1]), Number(found[2]))
  }
  return parents
}

/** The terminal of every process that has one, from `ps -axo pid=,ppid=,tty=`, which says `??` for none. */
export function terminalsIn(ps: string): Map<number, string> {
  const terminals = new Map<number, string>()
  for (const line of ps.split('\n')) {
    const found = /^\s*(\d+)\s+\d+\s+(\S+)\s*$/.exec(line)
    if (found?.[2] && /[^?-]/.test(found[2])) terminals.set(Number(found[1]), found[2])
  }
  return terminals
}

/** What Vecdo knows of the processes when another app came in front. */
export interface Started {
  /** Vecdo itself and its engine, which starts the agents. */
  roots: readonly number[]
  parents: ReadonlyMap<number, number>
  /** The terminal of each process that has one. */
  terminals: ReadonlyMap<number, string>
  coalition: ReadonlySet<number>
}

/**
 * The terminals that Vecdo opened for the user: the engine starts each of their shells itself, on a terminal of its
 * own, and agents and checks on none. Not the terminal that Vecdo itself was started from, which its children share.
 */
function ofTheUser({ roots, parents, terminals }: Started): Set<string> {
  const theirs = new Set<string>()
  for (const [pid, terminal] of terminals) {
    const parent = parents.get(pid)
    if (parent !== undefined && roots.includes(parent) && terminals.get(parent) !== terminal) theirs.add(terminal)
  }
  return theirs
}

/**
 * Whether the agents of Vecdo, or the checks of their work, started a process: one below the app or its engine, or of
 * the app's coalition. Never the app or the engine themselves; never an app that macOS started for someone, like one
 * opened from the Dock or with `open`, which has no parent but launchd and a coalition of its own; and never what the
 * user started themselves in a terminal of Vecdo, like `pnpm dev` with Enter as their last key: that app is meant to
 * come in front. Such a process is known by its terminal, also after its shell has ended, or by a parent on it.
 */
export function startedByVecdo(pid: number, started: Started): boolean {
  const { roots, parents, terminals, coalition } = started
  if (roots.includes(pid)) return false
  const theirs = ofTheUser(started)
  const users = (process: number) => theirs.has(terminals.get(process) ?? '')
  if (users(pid)) return false
  let at = parents.get(pid)
  // As deep as a tree of processes gets, and no further where the list turns in a circle.
  for (let depth = 0; at !== undefined && at > 1 && depth < 64; depth += 1) {
    if (roots.includes(at)) return true
    if (users(at)) return false
    at = parents.get(at)
  }
  return coalition.has(pid)
}

/**
 * Whether Vecdo comes in front again: the user chose it, types now, and the app in front is one that Vecdo's agents
 * started, from which it did not just take the keys back, and not again unless the user has typed since.
 */
export function takesBack(the: {
  on: boolean
  typing: Typing
  now: number
  pointer: Point
  front: number | null
  started: Started
  /** When Vecdo last came in front again, by the app it came in front of. */
  taken: ReadonlyMap<number, number>
}): boolean {
  if (!the.on || the.front === null || !typesNow(the.typing, the.now, the.pointer)) return false
  const last = the.taken.get(the.front)
  // The same app in front again with no key since: the user wants it there, like after a click on it while the pointer
  // already was over its window. And never twice at once.
  if (last !== undefined && (the.typing.at <= last || the.now - last < AGAIN_MS)) return false
  return startedByVecdo(the.front, the.started)
}
