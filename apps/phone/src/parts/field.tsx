import { type ComponentRef, type Ref, useLayoutEffect, useRef, useState } from 'react'
import { TextInput, type TextInputProps, View, type ViewStyle } from 'react-native'
import { isTall } from '@/look/letters'
import { inkOf, useLetters, useLook } from '@/look/look'
import { Say, SIZES } from './say'

const IOS = process.env.EXPO_OS === 'ios'
/** How high an iPhone makes a line for letters of this size: its own, and those of its font for Burmese. */
const NATURAL = { own: 1.193, burmese: 2.184 }

export interface FieldProps extends Omit<TextInputProps, 'placeholder' | 'value' | 'onChangeText' | 'style'> {
  text: string
  onText: (text: string) => void
  /** What it is for, as long as nothing stands in it. */
  hint: string
  input?: Ref<ComponentRef<typeof TextInput>>
}

interface Props extends FieldProps {
  size: 'text' | 'sentence'
  /** Its free space and its height, also while only the hint stands in it. */
  room: ViewStyle & { minHeight: number }
  from: 'top' | 'center'
  style?: ViewStyle
}

/**
 * An iPhone measures its field by what stood in it before, so one in which the app itself put words, or took them away,
 * keeps its earlier height. This says when it has to be measured once more, and is `onText` for what is typed.
 */
function useMeasuredAnew(text: string, onText: (text: string) => void) {
  const typed = useRef(text)
  const [anew, setAnew] = useState(false)
  useLayoutEffect(() => {
    if (!IOS || text === typed.current) return
    typed.current = text
    setAnew((was) => !was)
  }, [text])
  const write = (words: string) => {
    typed.current = words
    onText(words)
  }
  return [anew, write] as const
}

/**
 * Where the user writes. The app draws the hint itself, as high as its letters are: a field of Android gives one no more room
 * than what is written in it, and cuts off Burmese. One of the iPhone cuts it off as soon as its lines get a height.
 */
export function Field({ text, onText, hint, input, size, room: given, from, style, ...rest }: Props) {
  const look = useLook()
  const { fontSize, lineHeight } = useLetters()(SIZES[size].fontSize, text || hint)
  const [high, setHigh] = useState(0)
  const [anew, write] = useMeasuredAnew(text, onText)
  const empty = text === ''
  const line = fontSize * (isTall(text || hint) ? NATURAL.burmese : NATURAL.own)
  // Android puts one line into the middle by itself.
  const room =
    IOS && from === 'center' ? { ...given, paddingVertical: Math.max(4, (given.minHeight - line) / 2) } : given
  // As high as the hint, which may need more than one line.
  const least = Math.max(room.minHeight, empty ? high : 0)
  return (
    <View style={style}>
      <TextInput
        ref={input}
        value={text}
        onChangeText={write}
        accessibilityLabel={hint}
        allowFontScaling={false}
        {...inkOf(look)}
        {...rest}
        style={[
          room,
          IOS ? { fontSize } : { fontSize, lineHeight },
          { color: look.text, textAlignVertical: from, minHeight: anew ? least + 0.01 : least },
          IOS && empty && { height: least },
        ]}
      />
      {empty && (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onLayout={({ nativeEvent }) => setHigh(Math.ceil(nativeEvent.layout.height))}
          style={[
            room,
            { position: 'absolute', left: 0, right: 0, top: 0, pointerEvents: 'none' },
            { justifyContent: from === 'top' ? 'flex-start' : 'center' },
          ]}
        >
          <Say soft natural={IOS} size={size} style={{ fontWeight: '400' }}>
            {hint}
          </Say>
        </View>
      )}
    </View>
  )
}
