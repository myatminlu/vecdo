import { MenuView } from '@expo/ui/community/menu'
import type { ComponentProps, ReactNode } from 'react'
import { isClosed } from '@/lock/question'
import { useLook } from '@/look/look'

type Actions = ComponentProps<typeof MenuView>['actions']

export interface MenuEntry {
  title: string
  /** One of `BAR`. */
  icon?: Actions[number]['image']
  /** Of several of which one is chosen: whether it is this one. */
  chosen?: boolean
  off?: boolean
  act: () => void
}

export interface MenuProps {
  entries: readonly MenuEntry[]
  /** What opens it. */
  children: ReactNode
}

/** The menu of the system. */
export function Menu({ entries, children }: MenuProps) {
  const look = useLook()
  return (
    <MenuView
      colorScheme={look.dark ? 'dark' : 'light'}
      actions={entries.map(({ title, icon, chosen, off = false }, n) => ({
        ...{ id: String(n), title, image: icon, attributes: { disabled: off } },
        ...(chosen !== undefined && { state: chosen ? 'on' : 'off' }),
      }))}
      onPressAction={({ nativeEvent }) => {
        if (!isClosed()) entries[Number(nativeEvent.event)]?.act()
      }}
    >
      {children}
    </MenuView>
  )
}
