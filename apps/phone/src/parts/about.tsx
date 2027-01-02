import { View } from 'react-native'
import type { Ask } from '@/data/world'
import { useLook } from '@/look/look'
import { Say, type Size } from './say'

/** What a question is about. */
export function About({ ask: { text, why }, size, testID }: { ask: Ask; size: Size; testID?: string }) {
  const look = useLook()
  return (
    <View style={{ gap: 8 }}>
      <Say size={size} accessibilityRole="header" testID={testID}>
        {text}
      </Say>
      {why && (
        <Say colour={look.onTint} selectable>
          {why}
        </Say>
      )}
    </View>
  )
}
