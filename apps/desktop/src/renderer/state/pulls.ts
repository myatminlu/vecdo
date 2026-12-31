import { type Chat, pullSays, type TaskPull } from '@vecdo/protocol'
import { createContext, useContext, useMemo, useReducer, useSyncExternalStore } from 'react'
import { readableUrl } from '../task/markdown.ts'

// How the pull requests stand that a chat links to, as the owner asked on 2026-12-30: the mark of one shows how it is now,
// also in a message from long ago, so that nobody has to ask for it and no message has to say it again.
//
// The engine says it with the chat of the task that made it (`Chat.pulls`), as GitHub said it. One is found by its whole
// address only: "#12" is another one in another repository, and nothing here guesses which. All marks read the one list of
// the window, so a long chat asks nobody for them.

/** What the address of a page on GitHub says of a pull request. */
export interface PullAddress {
  /** Where it is, like "github.com/acme/shop", in small letters, as GitHub does not tell them apart. */
  repository: string
  number: number
  /** The page of the pull request itself, not a place in it, like its files or a comment. */
  whole: boolean
}

/** The pull request that an address leads to. `null`: it leads to something else. */
export function pullAddress(url: string): PullAddress | null {
  if (!url.includes('/pull/')) return null
  let link: URL
  try {
    link = new URL(url)
  } catch {
    return null
  }
  // A name before an "@" reads like the site, as in https://github.com@evil.example/acme/shop/pull/12.
  if (!/^https?:$/.test(link.protocol) || link.username || link.password) return null
  const [, owner, name, number, more = ''] =
    /^\/([\w.-]+)\/([\w.-]+)\/pull\/(\d{1,9})(\/.*)?$/.exec(link.pathname) ?? []
  if (!owner || !name || !number) return null
  return {
    repository: `${link.host.replace(/^www\./, '')}/${owner}/${name}`.toLowerCase(),
    number: Number(number),
    whole: more.replaceAll('/', '') === '' && !link.search && !link.hash,
  }
}

/** What names a pull request in words: "#12", "acme/shop#12", its address, or "PR 12". */
const NAMED = /(?:([\w.-]+\/[\w.-]+)(?=#|\/pull\/))?(?:#|\/pull\/|\b(?:pr|pull request) ?#?)(\d+)/gi

/**
 * Whether the words of a link name another pull request than the one that it leads to: beside them its mark would say of
 * that one what is so of this.
 */
export const namesAnother = (words: string, { repository, number }: PullAddress): boolean =>
  [...words.matchAll(NAMED)].some(
    ([, name, of]) => Number(of) !== number || (name ? !`/${repository}`.endsWith(`/${name.toLowerCase()}`) : false),
  )

/** What names a pull request in every list of the window. */
export const pullKey = ({ repository, number }: PullAddress): string => `${repository}#${number}`

const isSame = (a: TaskPull, b: TaskPull): boolean =>
  a.is === b.is && a.at === b.at && a.asOf === b.asOf && a.title === b.title && a.url === b.url

/** Of the same one in two tasks, like in a main chat and its task: what GitHub says now, and then what is so since later. */
const isNewer = (pull: TaskPull, than: TaskPull): boolean =>
  (pull.asOf === undefined) === (than.asOf === undefined) ? pull.at > than.at : pull.asOf === undefined

/** All that the engine says of the pull requests of its tasks, for whatever links to one. */
export class KnownPulls {
  #chats: readonly Chat[] = []
  #pulls: ReadonlyMap<string, TaskPull> = new Map()
  #repositories: ReadonlySet<string> = new Set()
  /** The addresses of the engine as they were read, so that each is read once. */
  readonly #addresses = new Map<string, PullAddress | null>()
  readonly #listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /**
   * How one stands. `null`: Vecdo knows others of its repository, and not yet how this one is. `undefined`: nothing is
   * known of its repository.
   */
  of(address: PullAddress): TaskPull | null | undefined {
    return this.#pulls.get(pullKey(address)) ?? (this.#repositories.has(address.repository) ? null : undefined)
  }

  /** Takes the chats as they are now. Whoever shows one hears of it only when something of a pull request changed. */
  take(chats: readonly Chat[]): void {
    const before = this.#chats
    if (chats === before) return
    this.#chats = chats
    if (chats.length === before.length && chats.every(({ pulls }, n) => pulls === before[n]?.pulls)) return
    const pulls = new Map<string, TaskPull>()
    const repositories = new Set<string>()
    for (const pull of chats.flatMap((chat) => chat.pulls ?? [])) {
      const address = this.#read(pull.url)
      if (!address) continue
      const key = pullKey(address)
      const known = pulls.get(key)
      repositories.add(address.repository)
      if (!known || isNewer(pull, known)) pulls.set(key, pull)
    }
    let isNew = pulls.size !== this.#pulls.size
    for (const [key, pull] of pulls) {
      const known = this.#pulls.get(key)
      if (known && isSame(known, pull)) pulls.set(key, known)
      else isNew = true
    }
    if (!isNew) return
    this.#pulls = pulls
    this.#repositories = repositories
    for (const listener of this.#listeners) listener()
  }

  #read(url: string): PullAddress | null {
    const known = this.#addresses.get(url)
    if (known !== undefined) return known
    const read = pullAddress(url)
    this.#addresses.set(url, read)
    return read
  }
}

/** The list of the window. `null` where nothing is known, like in a preview: its links are plain ones then. */
export const Pulls = createContext<KnownPulls | null>(null)

const NEVER = () => () => {}

/** The pull request that a link leads to, and how it stands now. */
export interface LinkedPull extends PullAddress {
  /** `null`: not known, like of one that was opened a moment ago, or that no task of Vecdo made. */
  now: TaskPull | null
}

/** `null`: the link leads to something else, or to a repository of which Vecdo knows nothing. */
export function useLinkedPull(url: string): LinkedPull | null {
  const pulls = useContext(Pulls)
  const address = useMemo(() => pullAddress(url), [url])
  const read = () => address && pulls?.of(address)
  const now = useSyncExternalStore(address && pulls ? pulls.subscribe : NEVER, read, read)
  return useMemo(() => (address && now !== undefined ? { ...address, now } : null), [address, now])
}

/** When somebody asked last, with the pointer or the keyboard: "at 3:01 pm" of yesterday is another day. */
export const useAsked = (): [at: number, asked: () => void] => useReducer(() => Date.now(), 0, Date.now)

/** How one stands, as a mark shows it: `now` is `null` where that is not known. */
type Shown = Pick<LinkedPull, 'number' | 'now'>

/** What a mark says, for who hears the screen: like "Pull request #12 · Checks run · since 3:01 pm". */
export const pullWords = (pull: Shown, at = Date.now()): string => `Pull request ${linesOf(pull, at)}`

const linesOf = ({ number, now }: Shown, at: number): string =>
  now ? pullSays(now, at) : `#${number} · Vecdo does not know how it is now`

/** The same for a pointer that rests on it, with what it is called and where the link leads. */
export function pullTip(pull: Shown, url: string, at = Date.now()): string {
  // What it is called is written by whoever opened it: one line, without letters that turn the lines around it.
  const title = pull.now?.title.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').trim()
  return [linesOf(pull, at), title, readableUrl(url)].filter(Boolean).join('\n')
}
