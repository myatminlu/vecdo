/**
 * The orders of the list of finished tasks. `found`: as they were found, which is by project, as it always was. Sorting
 * only ever says where a row stands inside its group: what is ticked and what goes are kept by the id of the task.
 */
export type CleanUpSort = 'found' | 'newest' | 'oldest' | 'largest' | 'smallest' | 'az' | 'za'

/** What each is called, which says what comes first, in the words of the sidebar. */
export const SORT_WORDS: Record<CleanUpSort, string> = {
  found: 'By project',
  newest: 'Newest first',
  oldest: 'Oldest first',
  largest: 'Largest first',
  smallest: 'Smallest first',
  az: 'A to Z',
  za: 'Z to A',
}

/** The sorts of the menu, under what they go by. */
export const SORT_GROUPS: { key: string; heading?: string; sorts: CleanUpSort[] }[] = [
  { key: 'found', sorts: ['found'] },
  { key: 'used', heading: 'Last used', sorts: ['newest', 'oldest'] },
  { key: 'size', heading: 'Size', sorts: ['largest', 'smallest'] },
  { key: 'name', heading: 'Name', sorts: ['az', 'za'] },
]

export const isBySize = (sort: CleanUpSort) => sort === 'largest' || sort === 'smallest'

/** What a row is sorted by: the numbers themselves, never the words that are shown. `null`: not known, or not yet. */
export interface SortedRow {
  id: string
  title: string
  usedAt: number | null
  bytes: number | null
}

/** Like the sidebar in the language of the user, with "T-9" before "T-10". */
const names = new Intl.Collator(undefined, { numeric: true })

/**
 * The ids in this order. A row without the date or the size that it goes by comes last, whichever way round, and rows
 * that are equal stay as they were found.
 */
export function sortedIds(rows: readonly SortedRow[], sort: CleanUpSort): string[] {
  const by = (value: (row: SortedRow) => number | null, way: 1 | -1) => (a: SortedRow, b: SortedRow) => {
    const [one, other] = [value(a), value(b)]
    if (one === null || other === null) return Number(one === null) - Number(other === null)
    return way * (one - other)
  }
  const compare: Record<Exclude<CleanUpSort, 'found'>, (a: SortedRow, b: SortedRow) => number> = {
    newest: by(({ usedAt }) => usedAt, -1),
    oldest: by(({ usedAt }) => usedAt, 1),
    largest: by(({ bytes }) => bytes, -1),
    smallest: by(({ bytes }) => bytes, 1),
    az: (a, b) => names.compare(a.title, b.title),
    za: (a, b) => names.compare(b.title, a.title),
  }
  return (sort === 'found' ? rows : rows.toSorted(compare[sort])).map(({ id }) => id)
}

/** Some rows as `order` has them. Those that it does not have yet come after the others, as they were found. */
export function inOrder<Row>(rows: readonly Row[], idOf: (row: Row) => string, order: readonly string[]): Row[] {
  const places = new Map(order.map((id, index) => [id, index]))
  const place = (row: Row) => places.get(idOf(row)) ?? order.length
  return rows.toSorted((a, b) => place(a) - place(b))
}

/** The chosen sort, kept in this window like the view of the sidebar. */
const KEY = 'vecdo.cleanUp.sort'

export function readSort(): CleanUpSort {
  try {
    const kept = localStorage.getItem(KEY)
    return kept && Object.hasOwn(SORT_WORDS, kept) ? (kept as CleanUpSort) : 'found'
  } catch {
    return 'found'
  }
}

export function keepSort(sort: CleanUpSort) {
  try {
    localStorage.setItem(KEY, sort)
  } catch {
    // A window that keeps nothing: the choice counts until the dialog closes.
  }
}
