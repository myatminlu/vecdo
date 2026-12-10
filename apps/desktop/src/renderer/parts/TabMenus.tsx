import type { ReactNode, RefObject } from 'react'
import type { CloseWhat } from './closing.ts'
import { Menu, type MenuRow } from './Menu.tsx'

/** How many tabs each row of the menu of a tab closes. */
export type CloseCounts = Record<Exclude<CloseWhat, 'close'>, number>

/**
 * The menu of a tab, by a right click or the key of menus on it, like in a browser, as the owner chose on 2026-12-10:
 * Close, Close others, Close tabs to the right and to the left, then Close tabs you've seen (above the chat) and Close
 * all, each with how many it closes; a row that closes none is dimmed. A line at the end says what closing does.
 */
export function TabMenu({
  anchor,
  counts,
  seen,
  note,
  onPick,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  counts: CloseCounts
  /** Whether it has Close tabs you've seen, like above the chat; the tabs of the panel have no news. */
  seen: boolean
  note: string
  onPick: (what: CloseWhat) => void
  onClose: () => void
}) {
  const row = (what: CloseWhat, name: string, count?: number): MenuRow => ({
    key: what,
    name,
    detail: count ? String(count) : undefined,
    disabled: count === 0,
    onPick: () => onPick(what),
  })
  return (
    <Menu
      anchor={anchor}
      width={284}
      sections={[
        {
          key: 'one',
          searched: false,
          rows: [
            row('close', 'Close'),
            row('others', 'Close others', counts.others),
            row('right', 'Close tabs to the right', counts.right),
            row('left', 'Close tabs to the left', counts.left),
          ],
        },
        {
          key: 'many',
          searched: false,
          rows: [
            ...(seen ? [row('seen', "Close tabs you've seen", counts.seen)] : []),
            row('all', 'Close all', counts.all),
          ],
        },
        { key: 'note', searched: false, rows: [], note },
      ]}
      onClose={onClose}
    />
  )
}

/** A tab in the list of all tabs. */
export interface ListedTab {
  key: string
  name: string
  /** Before its name, like the letter tile of its account or the icon of a tool. */
  lead: ReactNode
  /** After it, like what it has that the user has not seen. */
  end?: ReactNode
}

/**
 * The list of all tabs, from the button at the end of a row of tabs that do not all fit, as the owner chose on
 * 2026-12-10 (6C): each tab with what it has that the user has not seen and the one shown ticked, then Close tabs you've
 * seen (above the chat) and Close all. Choosing a tab shows it. It scrolls when the tabs are many.
 */
export function AllTabs({
  anchor,
  tabs,
  shown,
  seen,
  asks,
  onShow,
  onPick,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  tabs: ListedTab[]
  shown: string | null
  /** How many Close tabs you've seen closes, above the chat; `null` in the panel, which has no such row. */
  seen: number | null
  /** Whether Close all asks first, which its three dots say. */
  asks: boolean
  onShow: (key: string) => void
  onPick: (what: 'seen' | 'all') => void
  onClose: () => void
}) {
  const closing: MenuRow[] = [
    ...(seen === null
      ? []
      : [
          {
            key: 'close:seen',
            name: "Close tabs you've seen",
            detail: seen ? String(seen) : undefined,
            disabled: seen === 0,
            onPick: () => onPick('seen'),
          },
        ]),
    {
      key: 'close:all',
      name: asks ? 'Close all…' : 'Close all',
      detail: String(tabs.length),
      onPick: () => onPick('all'),
    },
  ]
  return (
    <Menu
      anchor={anchor}
      align="right"
      width={340}
      pinLast
      sections={[
        {
          key: 'tabs',
          searched: false,
          rows: tabs.map(({ key, name, lead, end }) => ({
            ...{ key, name, title: name, lead, end },
            selected: key === shown,
            onPick: () => onShow(key),
          })),
        },
        { key: 'close', searched: false, rows: closing },
      ]}
      onClose={onClose}
    />
  )
}
