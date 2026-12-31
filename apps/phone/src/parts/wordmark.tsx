import { View } from 'react-native'
import { DemoTag } from './chips'
import { Say } from './say'
import { V } from './v'

/** The name of the app at the upper left, and always beside it that this is the demo. */
export function Wordmark() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
      <V size={21} />
      <Say accessibilityRole="header" size="sentence" style={{ fontWeight: '700' }}>
        Vecdo
      </Say>
      <DemoTag />
    </View>
  )
}

/** The colour of a project, which it has everywhere. */
export function Square({ colour, size = 9 }: { colour: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: colour }} />
}
