import { Text, type TextProps, type TextStyle } from 'react-native'
import { wordsIn } from '@/look/letters'
import { useLetters, useLook } from '@/look/look'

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

interface Props extends Omit<TextProps, 'allowFontScaling' | 'maxFontSizeMultiplier'> {
  size?: Size
  /** How many times as large its letters get at most, where there is no room for more. */
  most?: number
  colour?: string
  /** Beside the main thing: less colour. */
  soft?: boolean
  centred?: boolean
}

/** All text of the app. Its lines are as high as its letters need, and it grows with the letters of the phone. */
export function Say({ size = 'text', most, colour, soft, centred, numberOfLines, style, children, ...rest }: Props) {
  const look = useLook()
  const { fontSize, ...drawn } = SIZES[size]
  const letters = useLetters()(fontSize, wordsIn(children), most)
  // Large letters get one line more before their words are cut off.
  const more = letters.fontSize > fontSize * 1.25 ? 1 : 0
  return (
    <Text
      {...rest}
      allowFontScaling={false}
      numberOfLines={numberOfLines && numberOfLines + more}
      style={[
        drawn,
        letters,
        { color: colour ?? (soft ? look.soft : look.text), textAlign: centred ? 'center' : 'auto' },
        style,
      ]}
    >
      {children}
    </Text>
  )
}
