import { ListItem } from '@expo/ui'
import { Switch } from '@expo/ui/jetpack-compose'
import { testID, toggleable } from '@expo/ui/jetpack-compose/modifiers'
import type { ReactElement } from 'react'
import type { Switched } from './switched'

/** The whole row turns it, and is what TalkBack names, so the switch at its end only shows how it is. */
export function switched({ label, words, on, onTurn, off }: Switched): ReactElement {
  return (
    <ListItem
      key={label}
      trailing={<Switch value={on} enabled={!off} />}
      modifiers={[toggleable(on, () => onTurn(!on), { role: 'switch', enabled: !off }), testID(label)]}
    >
      {words}
    </ListItem>
  )
}
