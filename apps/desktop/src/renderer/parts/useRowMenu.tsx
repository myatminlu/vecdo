import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { Menu, type MenuRow } from './Menu.tsx'

/**
 * A menu of what can be done with a row, like Show in Finder, opened by a right click or a button under the row. Gives
 * what opens it, or closes it when it is open under that row, the key of the row whose menu is open, and the menu to
 * draw. Who uses it with the keys goes on from its row, or from what stands beside that when it is gone, like after Hide.
 */
export function useRowMenu(
  width = 230,
  /** Which edge of the row the menu lines up with. */
  align: 'left' | 'right' = 'left',
): {
  open: (key: string, rows: MenuRow[], anchor: HTMLElement) => void
  openKey: string | null
  menu: ReactNode
} {
  const [shown, setShown] = useState<{ key: string; rows: MenuRow[] } | null>(null)
  const anchor = useRef<HTMLElement | null>(null)
  /** What had the keys in the row when its menu opened. */
  const from = useRef<HTMLElement | null>(null)
  const giveBack = useKeysBack()
  const open = (key: string, rows: MenuRow[], at: HTMLElement) => {
    anchor.current = at
    const has = document.activeElement
    from.current = has instanceof HTMLElement && at.contains(has) ? has : (at.querySelector('button') ?? at)
    setShown(shown?.key === key ? null : { key, rows })
  }
  const menu = shown && (
    <Menu
      anchor={anchor}
      align={align}
      width={width}
      fits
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
        if (by === 'keys' && from.current) giveBack(from.current)
      }}
    />
  )
  return { open, openKey: shown?.key ?? null, menu }
}

/**
 * Gives the keys back to a button of a row. When the row goes while it has them, by what was just done with it or in the
 * dialog that this opened, they go to the next button that is still there, or else to the one before: they would be lost
 * at the start of the window.
 */
function useKeysBack(): (button: HTMLElement) => void {
  const back = useRef<{ button: HTMLElement; others: HTMLElement[] } | null>(null)
  // Each time that the list was drawn again.
  useLayoutEffect(() => {
    const has = document.activeElement
    if (!back.current || has === back.current.button || has?.closest('[role$="dialog"]')) return
    const { button, others } = back.current
    back.current = null
    // Only what nobody has: who went on to something else stays there.
    if (has === document.body && !button.isConnected) others.find(({ isConnected }) => isConnected)?.focus()
  })
  return (button) => {
    button.focus()
    const all = [...document.querySelectorAll<HTMLElement>('button:enabled')]
    const at = all.indexOf(button)
    back.current = { button, others: [...all.slice(at + 1), ...all.slice(0, Math.max(at, 0)).toReversed()] }
  }
}
