import { View } from 'react-native'
import { DemoTag } from './chips'
import { Say } from './say'
import { V } from './v'

/** The name of the app at the upper left, and that this is the demo where its bar has room for that. */
export function Wordmark({ demo }: { demo: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
      <V size={21} />
      <Say accessibilityRole="header" size="sentence" most={1.2} style={{ fontWeight: '700' }}>
        Vecdo
      </Say>
      {demo && <DemoTag />}
    </View>
  )
}

/** The colour of a project, which it has everywhere. */
export function Square({ colour, size = 9 }: { colour: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: colour }} />
}
