import type { ReactNode } from 'react'

// Filters of which several things can be chosen at once, as the owner asked on 2026-12-30. What is chosen of one kind,
// like two projects, is "or"; different kinds, like projects and accounts, are "and"; and a kind of which nothing is
// chosen leaves everything. How they look is in Filter.tsx. No React here, so that tests can check it.

/** One thing that can be chosen, like a project. */
export interface FilterOption {
  id: string
  name: string
  icon?: string
  /** Before its name instead of an icon, like the letter tile of an account. */
  lead?: ReactNode
  /** Quiet, on the right, like the agent of an account. */
  detail?: string
}

/** One kind of things that a list can be filtered by, with what is chosen of it now. */
export interface Filter {
  /** What it is, in words: "project" and "projects". */
  one: string
  many: string
  options: readonly FilterOption[]
  /** The ids of what is chosen, in the order it was chosen, each among the options (`stillThere`). None: all is shown. */
  chosen: readonly string[]
  onChoose: (chosen: string[]) => void
  /** Said in its list while there is nothing to choose from. */
  none?: string
  /**
   * For a kind of a few things that are always the same ones, so that its list has no search: `name` says what is shown
   * while nothing is chosen, first in its list, and `label` what its button says then. That is not always everything: the
   * hidden tasks stay out of the lists until the user asks for them, and the button says "3 hidden".
   */
  usual?: { name: string; label: string }
}

/** Whether a filter leaves something that has this id. What has none, like a task without an account, only when all is shown. */
export const lets = (chosen: readonly string[], id: string | null | undefined): boolean =>
  chosen.length === 0 || (typeof id === 'string' && chosen.includes(id))

/** What is chosen after a press on one thing. A new one comes last, so that the first name of a chip stays the same. */
export const toggled = <Id extends string | number>(chosen: readonly Id[], id: Id): Id[] =>
  chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id]

/**
 * What was chosen, read back from where the window keeps it, each id once. Before 2026-12-30 only one thing could be
 * chosen, which was kept as its id alone. Anything else is no filter.
 */
export const keptChoice = (kept: unknown): string[] => [
  ...new Set((Array.isArray(kept) ? kept : [kept]).filter((id): id is string => typeof id === 'string' && id !== '')),
]

/**
 * What is chosen without what is gone, like a project that was removed: what the user cannot see in the list never
 * empties it. The same array when nothing is gone.
 */
export function stillThere<Chosen extends readonly string[]>(chosen: Chosen, all: readonly { id: string }[]) {
  const there = chosen.filter((id) => all.some((one) => one.id === id))
  return there.length === chosen.length ? chosen : there
}

/** The names of what is chosen, in the order it was chosen. */
const namesOf = ({ options, chosen }: Pick<Filter, 'options' | 'chosen'>): string[] =>
  chosen.flatMap((id) => options.find((option) => option.id === id)?.name ?? [])

/** What is shown while nothing is chosen, like "All projects". */
export const allOf = ({ many, usual }: Pick<Filter, 'many' | 'usual'>): string => usual?.name ?? `All ${many}`

/** What a filter is set to, short: the first name and how many more there are, like "vecdo" and 1, or "All projects". */
export function filterLabel(filter: Pick<Filter, 'many' | 'options' | 'chosen' | 'usual'>): {
  name: string
  more: number
} {
  const [first, ...more] = namesOf(filter)
  return first === undefined
    ? { name: filter.usual?.label ?? allOf(filter), more: 0 }
    : { name: first, more: more.length }
}

/** How many names are said before the rest is only a number. */
const MOST_NAMES = 8

/** All that is chosen by name, for a tooltip and for screen readers, like "vecdo, shop-api and mobile-app". */
export function filterNames(filter: Pick<Filter, 'options' | 'chosen'>): string {
  const names = namesOf(filter)
  const said = names.length > MOST_NAMES + 1 ? names.slice(0, MOST_NAMES) : names.slice(0, -1)
  const last = names.length > MOST_NAMES + 1 ? `${names.length - MOST_NAMES} more` : names.at(-1)
  return said.length === 0 ? (last ?? '') : `${said.join(', ')} and ${last}`
}

/** What a filter is set to in the row of a menu, where a number says more than names that are cut: "All", "vecdo", "2 of 28". */
export function filterDetail(filter: Pick<Filter, 'options' | 'chosen' | 'usual'>): string {
  const [first, ...more] = namesOf(filter)
  if (first === undefined) return filter.usual?.label ?? 'All'
  return more.length === 0 ? first : `${more.length + 1} of ${filter.options.length}`
}

/** From how many options on a list is too long to be seen at a glance. */
const LONG = 12

/**
 * The options as a menu lists them. In a long list what was chosen when it opened (`first`) comes before the others, so
 * that it is found again without scrolling. Nothing moves while the user chooses.
 */
export function filterOrder(
  options: readonly FilterOption[],
  first: readonly string[],
): { first: FilterOption[]; rest: FilterOption[] } {
  if (options.length <= LONG || first.length === 0) return { first: [], rest: [...options] }
  return {
    first: options.filter(({ id }) => first.includes(id)),
    rest: options.filter(({ id }) => !first.includes(id)),
  }
}
