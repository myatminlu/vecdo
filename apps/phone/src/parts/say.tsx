import { Text, type TextProps, type TextStyle } from 'react-native'
import { fontOf, isTall, whole, wordsIn } from '@/look/letters'
import { useLetters, useLook } from '@/look/look'
import { inBurmese } from './burmese'

const IOS = process.env.EXPO_OS === 'ios'

export const SIZES = {
  number: { fontSize: 62, fontWeight: '200', fontVariant: ['tabular-nums'], letterSpacing: -1 },
  count: { fontSize: 44, fontWeight: '200', fontVariant: ['tabular-nums'], letterSpacing: -0.5 },
  page: { fontSize: 32, fontWeight: '700' },
  title: { fontSize: 25, fontWeight: '700' },
  sentence: { fontSize: 21, fontWeight: '600' },
  strong: { fontSize: 16, fontWeight: '600' },
  text: { fontSize: 16 },
  side: { fontSize: 14 },
  small: { fontSize: 12.5 },
} as const satisfies Record<string, TextStyle>
export type Size = keyof typeof SIZES
/** What is large is read at a glance, so no line of it has only the end of a word. */
const EVEN = { textBreakStrategy: 'balanced', lineBreakStrategyIOS: 'push-out' } as const

interface Props extends Omit<TextProps, 'allowFontScaling' | 'maxFontSizeMultiplier'> {
  size?: Size
  /** How many times as large its letters get at most, where there is no room for more. */
  most?: number
  colour?: string
  /** Beside the main thing: less colour. */
  soft?: boolean
  centred?: boolean
  /** Each line as high as the system makes it for its letters, like in a field where somebody writes. */
  natural?: boolean
  /** How wide its place is, where that is much less than a page. */
  room?: number
}

/** All text of the app. Its lines are as high as its letters need, and it grows with the letters of the phone. */
export function Say({
  size = 'text',
  most,
  colour,
  soft,
  centred,
  natural = false,
  room,
  numberOfLines,
  style,
  children,
  ...rest
}: Props) {
  const look = useLook()
  const { fontSize, ...drawn } = SIZES[size]
  // What somebody may copy stays as it was written.
  const said = typeof children === 'string' && !rest.selectable ? whole(children) : children
  const words = wordsIn(said)
  const letters = useLetters()(fontSize, words, most)
  const set = natural
    ? { children: said, lines: { fontSize: letters.fontSize } }
    : IOS && isTall(words)
      ? inBurmese(said, letters, style, room)
      : { children: said, lines: { ...letters, ...fontOf(words) } }
  // Large letters get one line more before their words are cut off.
  const more = letters.fontSize > fontSize * 1.25 ? 1 : 0
  return (
    <Text
      {...(fontSize >= SIZES.sentence.fontSize && EVEN)}
      {...rest}
      allowFontScaling={false}
      numberOfLines={numberOfLines && numberOfLines + more}
      style={[
        drawn,
        set.lines,
        { color: colour ?? (soft ? look.soft : look.text), textAlign: centred ? 'center' : 'auto' },
        style,
      ]}
    >
      {set.children}
    </Text>
  )
}
