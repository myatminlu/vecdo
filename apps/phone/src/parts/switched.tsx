import { Switch } from '@expo/ui'
import type { ReactElement } from 'react'
import { written } from './written'

export interface Switched {
  label: string
  /** The label as the form writes it. */
  words: ReactElement
  on: boolean
  onTurn: (on: boolean) => void
  off: boolean
}

/** A row of a form with a switch, as the iPhone has it. */
export function switched({ label, on, onTurn, off }: Switched): ReactElement {
  return (
    <Switch
      key={label}
      label={label}
      value={on}
      onValueChange={onTurn}
      disabled={off}
      testID={label}
      modifiers={written(label)}
    />
  )
}
