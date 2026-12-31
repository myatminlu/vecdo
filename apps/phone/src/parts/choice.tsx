import type { ReactNode } from 'react'
import { View } from 'react-native'
import { useLook } from '@/look/look'
import { Menu } from './menu'
import { Say } from './say'
import { Sign } from './sign'

interface ChoiceProps {
  name: string
  options: readonly string[]
  /** Which of them is chosen. */
  at: number
  onPick: (at: number) => void
  /** Before what is chosen, like the colour of a project. */
  before?: ReactNode
}

/** One of several, in the menu of the system. */
export function Choice({ name, options, at, onPick, before }: ChoiceProps) {
  const look = useLook()
  return (
    <Menu entries={options.map((title, n) => ({ title, chosen: n === at, act: () => onPick(n) }))}>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${options[at] ?? ''}`}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 9,
          minHeight: 52,
          paddingHorizontal: 16,
          paddingVertical: 8,
        }}
      >
        <Say soft style={{ maxWidth: '45%' }}>
          {name}
        </Say>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 9 }}>
          {before}
          <Say size="strong" numberOfLines={1} style={{ flexShrink: 1 }}>
            {options[at]}
          </Say>
        </View>
        <Sign name="down" size={14} colour={look.soft} />
      </View>
    </Menu>
  )
}
