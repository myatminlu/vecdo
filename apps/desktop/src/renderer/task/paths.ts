import { LOCATE_PATHS, type Located } from '@vecdo/protocol'

// The files and folders that agents name in a chat, as the owner asked on 2026-12-09: a link, a path in a sentence, or
// code that is a path. Without React, so that tests can check it. The engine says which are there, and where.

/** What may stand before a path in a sentence and is not part of it, like an opening bracket or a quote. */
const BEFORE = /^[([{<"'“‘]+/
/** What may follow a path in a sentence and is not part of it: a full stop, a comma, a closing quote, or ။ and ၊. */
const AFTER = '.,;:!?"\'”’>}။၊'
/** A line after a path, like :42, :42:7 or #L42-L50, which is not part of the path. */
const LINE = /(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/
/** What no path of a link has: spaces, quotes, and the signs of the shell and of patterns. */
const NOT_IN_PATH = /[\s"'`<>|*?\\{}]/
/** The start of an address of the web or of another app, like https: or mailto:. */
const SCHEME = /^[a-z][a-z0-9+.-]*:/i
/** At most this many paths of one answer are looked for. */
const MOST = 60

/** A path without the line after it, as the engine looks for it. */
export const withoutLine = (path: string) => path.replace(LINE, '')

/**
 * Whether words may be a path of a file or a folder. In a sentence it has a slash, like docs/brand/logo/; in code it
 * may also be a name with its kind, like README.md, or one that starts with a dot, like .env. Never an address.
 */
function isPath(written: string, where: 'sentence' | 'code'): boolean {
  const path = withoutLine(written)
  if (path.length === 0 || path.length > 500 || NOT_IN_PATH.test(path)) return false
  if (SCHEME.test(path) || path.startsWith('//') || !/\p{L}/u.test(path)) return false
  if (path.includes('/')) return true
  return where === 'code' && (/^\.[^./]/.test(path) || /[^.]\.[\p{L}\p{N}]{1,12}$/u.test(path))
}

/** A word of a sentence without what closes the sentence after it, nor a bracket that it does not open itself. */
function trimmed(word: string): string {
  let path = word
  for (;;) {
    const last = path.at(-1) ?? ''
    const opened = (open: string, close: string) => path.split(open).length - 1 >= path.split(close).length - 1
    if (last && AFTER.includes(last)) path = path.slice(0, -1)
    else if (last === ')' && !opened('(', ')')) path = path.slice(0, -1)
    else if (last === ']' && !opened('[', ']')) path = path.slice(0, -1)
    else return path
  }
}

/** The words of a sentence that may be paths, with where each starts in it. */
export function pathsIn(text: string): { at: number; path: string }[] {
  const found: { at: number; path: string }[] = []
  for (const match of text.matchAll(/\S+/g)) {
    const before = BEFORE.exec(match[0])?.[0].length ?? 0
    const path = trimmed(match[0].slice(before))
    if (isPath(path, 'sentence')) found.push({ at: (match.index ?? 0) + before, path })
    if (found.length >= MOST) break
  }
  return found
}

/** The path that code in a sentence is, like `src/login.ts` or `README.md`, `null` for other code. */
export function pathOfCode(code: string): string | null {
  const path = code.trim()
  return isPath(path, 'code') ? path : null
}

/**
 * The path that a link of Markdown goes to, like [the kit](docs/brand/kit.zip) or a file:// address of this computer.
 * `null` for an address of the web, of another app or of another computer, and for a place in the same answer.
 */
export function pathOfHref(href: string): string | null {
  let path = href.trim()
  if (/^file:/i.test(path)) {
    let url: URL
    try {
      url = new URL(path)
    } catch {
      return null
    }
    if (url.host && url.host !== 'localhost') return null
    path = url.pathname
  } else {
    if (SCHEME.test(withoutLine(path))) return null
    path = path.replace(/[?#].*$/, '')
  }
  try {
    path = decodeURIComponent(path)
  } catch {} // as it was written
  return path && !NOT_IN_PATH.test(path.replaceAll(' ', '')) ? path : null
}

/**
 * Where a file is, for the card of the viewer: its folder among the folders of the task, named like its repository, as
 * in "vecdo › docs › brand", in the home folder as in "~ › Desktop", or else the whole path of its folder.
 */
export function whereOf(disk: string, places: readonly { name: string; path: string }[], home: string | null): string {
  const folder = disk.replace(/\/[^/]*$/, '') || '/'
  const inside = (root: string) => folder === root || folder.startsWith(`${root}/`)
  const below = (root: string) => folder.slice(root.length).split('/').filter(Boolean)
  const place = places.toSorted((a, b) => b.path.length - a.path.length).find(({ path }) => inside(path))
  if (place) return [place.name, ...below(place.path)].join(' › ')
  const own = home?.replace(/\/$/, '')
  if (own && inside(own)) return ['~', ...below(own)].join(' › ')
  return folder
}

/** Asks the engine where paths are, in the order given. */
export type Ask = (paths: string[]) => Promise<(Located | null)[]>

/**
 * Where the paths of a chat are, asked of the engine together after a moment and kept, so that drawing the chat again
 * asks nothing. A path that the engine could not look for is no link.
 */
export class Locator {
  readonly #ask: Ask
  readonly #known: Map<string, Located | null>
  readonly #waiting = new Map<string, Set<() => void>>()
  readonly #queued = new Set<string>()
  #timer: ReturnType<typeof setTimeout> | null = null

  constructor(ask: Ask, known: ReadonlyMap<string, Located | null> = new Map()) {
    this.#ask = ask
    this.#known = new Map(known)
  }

  /** Where a path is, `null` when it is not there, `undefined` before the engine has said. */
  known(path: string): Located | null | undefined {
    return this.#known.get(path)
  }

  /** Asks where a path is, and calls `heard` once the engine has said. Gives what stops listening. */
  want(path: string, heard: () => void): () => void {
    if (this.#known.has(path)) return () => {}
    let listeners = this.#waiting.get(path)
    if (!listeners) {
      listeners = new Set()
      this.#waiting.set(path, listeners)
      this.#queued.add(path)
      this.#timer ??= setTimeout(() => this.#send(), 0)
    }
    listeners.add(heard)
    return () => listeners.delete(heard)
  }

  /** A locator that keeps what was found and looks again for what was not there, after the task may have made it. */
  next(): Locator {
    return new Locator(this.#ask, new Map([...this.#known].filter(([, found]) => found !== null)))
  }

  #send(): void {
    this.#timer = null
    const paths = [...this.#queued]
    this.#queued.clear()
    for (let start = 0; start < paths.length; start += LOCATE_PATHS) {
      const some = paths.slice(start, start + LOCATE_PATHS)
      this.#ask(some).then(
        (found) => {
          for (const [n, path] of some.entries()) this.#heard(path, found[n] ?? null)
        },
        () => {
          for (const path of some) this.#heard(path, null)
        },
      )
    }
  }

  #heard(path: string, found: Located | null): void {
    this.#known.set(path, found)
    const listeners = this.#waiting.get(path)
    this.#waiting.delete(path)
    for (const heard of listeners ?? []) heard()
  }
}
