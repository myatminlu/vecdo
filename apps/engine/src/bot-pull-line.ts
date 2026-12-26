import type { KnownPull } from './store.ts'

// In which order the open pull requests of a project go into the same branch best, as the owner asked on 2026-12-27, so
// that nobody has to work it out and each does not have to take in the others again and again. Vecdo Bot and the user read
// it. It is advice and merges nothing: what may go in, own-merges.ts and the user decide.

/** Where a pull request stands in the line of its branch. */
export interface PullPlace {
  /** 1: it can go in now, before the others. `null`: something about it comes first, so it is in no place yet. */
  place: number | null
  /** The pull request that it is built on, which goes in before it. */
  after: number | null
  /** Those that change some of the same files, the most first: whichever goes in later has to take the other one in. */
  shares: { number: number; files: number }[]
}

/** How many of those that change the same files are named. */
const NAMED = 3

/** The repository on the page of a pull request, whatever its host is. */
export const pageOf = (url: string): string => url.replace(/\/pull\/\d+\/?$/, '').toLowerCase()

const isOpen = ({ state }: Pick<KnownPull, 'state'>) => state !== 'merged' && state !== 'closed'
/** Nothing about it is to be done before it goes in, as far as GitHub says it. */
const isReady = ({ state, conflicts, draft }: KnownPull) => state === 'green' && !conflicts && !draft

/** The place of each open pull request, by its address. */
export function pullLine(pulls: readonly KnownPull[]): Map<string, PullPlace> {
  const open = pulls.filter(isOpen)
  const places = new Map<string, PullPlace>()
  for (const pull of open) {
    const others = open.filter((one) => one !== pull && pageOf(one.url) === pageOf(pull.url))
    const base = others.find(({ branch }) => branch !== undefined && branch === pull.base)
    const mine = new Set(pull.files?.paths ?? [])
    const shares = others
      // One that is built on another has all of its files.
      .filter((one) => one !== base && one.base !== pull.branch)
      .map(({ number, files }) => ({ number, files: (files?.paths ?? []).filter((path) => mine.has(path)).length }))
      .filter(({ files }) => files > 0)
      .toSorted((a, b) => b.files - a.files || a.number - b.number)
      .slice(0, NAMED)
    places.set(pull.url, { place: null, after: base?.number ?? null, shares })
  }
  const lines = new Map<string, KnownPull[]>()
  for (const pull of open) {
    if (!isReady(pull) || places.get(pull.url)?.after !== null) continue
    const of = `${pageOf(pull.url)} ${pull.base ?? ''}`
    lines.set(of, [...(lines.get(of) ?? []), pull])
  }
  // The small ones first: each is in quickly, and the large one takes all of them in once, and not one after the other.
  const size = ({ files }: KnownPull) => files?.count ?? Number.POSITIVE_INFINITY
  for (const line of lines.values()) {
    const inOrder = line.toSorted((a, b) => (size(a) === size(b) ? a.number - b.number : size(a) - size(b)))
    for (const [at, pull] of inOrder.entries()) {
      const place = places.get(pull.url)
      if (place) place.place = at + 1
    }
  }
  return places
}

const nth = (place: number): string => {
  const end = place % 100 > 10 && place % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][place % 10] ?? 'th')
  return `${place}${end}`
}

/** The same in words for Vecdo Bot. `''`: there is nothing to say of it. */
export function placeWords({ base }: Pick<KnownPull, 'base'>, { place, after, shares }: PullPlace): string {
  const into = base ? ` into ${base}` : ''
  return [
    after !== null && `goes in after #${after}, on which it is built`,
    place !== null && `the ${nth(place)} to go${into}`,
    shares.length > 0 &&
      `changes the same files as ${shares.map(({ number, files }) => `#${number} (${files})`).join(', ')}`,
  ]
    .filter(Boolean)
    .join(', ')
}
