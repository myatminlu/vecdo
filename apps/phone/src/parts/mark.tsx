import Svg, { Circle, G, Path, Rect } from 'react-native-svg'
import type { Part, State } from '@/data/world'
import { type Look, useLook } from '@/look/look'
import { BLOCKS } from './blocks'

// How a task or a part of it stands, as a shape with a colour of its own: the same marks as in the app on the computer.
// No word stands beside them, so what is around each says its name to who hears the screen.

type Drawn = State | Part['is']

const COLOUR: Record<Drawn, keyof Omit<Look, 'dark'>> = {
  ...{ you: 'ember', bad: 'bad', working: 'text', watching: 'soft', paused: 'soft', done: 'soft' },
  ...{ now: 'text', asks: 'ember', open: 'soft' },
}

function Shape({ of }: { of: Drawn }) {
  const line = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  if (of === 'you' || of === 'asks') return <Circle cx="9" cy="9" r="6" fill="currentColor" />
  if (of === 'bad') {
    return (
      <G {...line} strokeWidth="2">
        <Circle cx="9" cy="9" r="6.5" />
        <Path d="M9 5.8v3.6M9 12v.1" />
      </G>
    )
  }
  if (of === 'working' || of === 'now') {
    return (
      <G transform="translate(1.5 1.5) scale(0.1807)">
        {BLOCKS.map(([x, y]) => (
          <Rect key={`${x} ${y}`} x={x} y={y} width="23" height="23" rx="4.6" fill="currentColor" />
        ))}
      </G>
    )
  }
  if (of === 'watching') {
    return (
      <G {...line} strokeWidth="1.8">
        <Path d="M1.5 9S4 4.5 9 4.5 16.5 9 16.5 9 14 13.5 9 13.5 1.5 9 1.5 9z" />
        <Circle cx="9" cy="9" r="2" />
      </G>
    )
  }
  if (of === 'paused') return <Path {...line} strokeWidth="2.6" d="M6.5 4.5v9M11.5 4.5v9" />
  if (of === 'done') return <Path {...line} strokeWidth="2.2" d="M3.5 9.5l3.5 3.5 7.5-8" />
  return <Circle {...line} cx="9" cy="9" r="5.5" strokeWidth="1.8" />
}

export function Mark({ is, size = 18 }: { is: Drawn; size?: number }) {
  const look = useLook()
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      color={look[COLOUR[is]]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Shape of={is} />
    </Svg>
  )
}
