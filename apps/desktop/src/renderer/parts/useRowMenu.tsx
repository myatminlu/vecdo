import { type ReactNode, useRef, useState } from 'react'
import { Menu, type MenuRow } from './Menu.tsx'

/**
 * A menu of what can be done with a row, like Show in Finder, opened by a right click or a button under the row. Gives
 * what opens it, the key of the row whose menu is open, and the menu to draw.
 */
export function useRowMenu(width = 230): {
  open: (key: string, rows: MenuRow[], anchor: HTMLElement) => void
  openKey: string | null
  menu: ReactNode
} {
  const [shown, setShown] = useState<{ key: string; rows: MenuRow[] } | null>(null)
  const anchor = useRef<HTMLElement | null>(null)
  const open = (key: string, rows: MenuRow[], at: HTMLElement) => {
    anchor.current = at
    setShown({ key, rows })
  }
  const menu = shown && (
    <Menu
      anchor={anchor}
      width={width}
      sections={[
        {
          key: 'actions',
          searched: false,
          rows: shown.rows.map((row) => ({
            ...row,
            onPick: () => {
              setShown(null)
              row.onPick?.()
            },
          })),
        },
      ]}
      onClose={(by) => {
        setShown(null)
        // Who closed it with a key goes on from its row.
        if (by === 'keys') anchor.current?.focus()
      }}
    />
  )
  return { open, openKey: shown?.key ?? null, menu }
}
