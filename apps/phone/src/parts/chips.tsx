import { ScrollView, View } from 'react-native'
import { SIDE, useLook } from '@/look/look'
import { useWords } from '@/words'
import { Glass } from './glass'
import { Say } from './say'
import { Tap } from './tap'

/** Short words that are pressed instead of written, in one line that moves sideways. */
export function Chips({ words, onPick }: { words: readonly string[]; onPick: (word: string) => void }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={{ flexGrow: 0, marginHorizontal: -SIDE }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: SIDE, paddingVertical: 2 }}
    >
      {words.map((word) => (
        <Tap key={word} hitSlop={{ top: 4, bottom: 4 }} onPress={() => onPick(word)} style={{ borderRadius: 20 }}>
          <Glass style={{ minHeight: 40, paddingHorizontal: 15, justifyContent: 'center', borderRadius: 20 }}>
            <Say size="side" numberOfLines={1}>
              {word}
            </Say>
          </Glass>
        </Tap>
      ))}
    </ScrollView>
  )
}

/** The word "Demo", wherever something can be done: all of that is pretended until a computer can be connected. */
export function DemoTag() {
  const look = useLook()
  const t = useWords()
  return (
    <View style={{ paddingHorizontal: 8, paddingVertical: 1, borderRadius: 9, backgroundColor: look.control }}>
      <Say size="small" soft numberOfLines={1} most={1.4}>
        {t.demo}
      </Say>
    </View>
  )
}
