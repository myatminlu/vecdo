import { useSyncExternalStore } from 'react'
import { keptIn } from './kept.ts'
import { COLUMNS, type ColumnIs, KINDS, type KindIs } from './plan.ts'

// What of the list beside the chat of Vecdo Bot (SideList.tsx) stands open: as the user left it.

/**
 * A part of what stands beside that chat: a column of the Board, the goals of the bot, what happened while the user was away,
 * or all that is about the bot itself.
 */
export type SidePart = ColumnIs | 'goals' | 'away' | 'bot'

const PARTS: readonly SidePart[] = [...COLUMNS, 'goals', 'away', 'bot']

export interface SideView {
  /** The parts that are open. The others are a line with their number. */
  open: SidePart[]
  /** The groups of what needs the user that they opened or folded themselves. */
  groups: Partial<Record<KindIs, boolean>>
}

/** What needs the user and what goes on now. The rest is one press away. */
export const DEFAULT_SIDE: SideView = { open: ['needs', 'works'], groups: {} }

/** The view as it was kept. What this version does not know is as at the start. */
export function keptSide(kept: unknown): SideView {
  if (!kept || typeof kept !== 'object') return DEFAULT_SIDE
  const { open, groups } = kept as Partial<Record<keyof SideView, unknown>>
  const known = Object.entries(groups && typeof groups === 'object' ? groups : {})
  return {
    open: Array.isArray(open) ? PARTS.filter((part) => open.includes(part)) : DEFAULT_SIDE.open,
    groups: Object.fromEntries(known.filter(([is, isOpen]) => Object.hasOwn(KINDS, is) && typeof isOpen === 'boolean')),
  }
}

const { now, subscribe, set: setSideView } = keptIn('vecdo.side-list', keptSide)

export { setSideView }

export const useSideView = (): SideView => useSyncExternalStore(subscribe, now, now)

export function openPart(part: SidePart, isOpen: boolean): void {
  if (now().open.includes(part) === isOpen) return
  setSideView({ ...now(), open: isOpen ? [...now().open, part] : now().open.filter((one) => one !== part) })
}

export const openGroup = (is: KindIs, isOpen: boolean): void =>
  setSideView({ ...now(), groups: { ...now().groups, [is]: isOpen } })
