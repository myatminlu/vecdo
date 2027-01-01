import { type ComponentRef, type Ref, useLayoutEffect, useRef, useState } from 'react'
import { TextInput, type TextInputProps, View, type ViewStyle } from 'react-native'
import { inField, isTall } from '@/look/letters'
import { inkOf, useLetters, useLook } from '@/look/look'
import { BURMESE } from './burmese'
import { Say, SIZES } from './say'

const IOS = process.env.EXPO_OS === 'ios'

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
  room: ViewStyle & { minHeight: number; maxHeight?: number; paddingVertical: number }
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
 * than what is written in it, and cuts off Burmese.
 */
export function Field({ text, onText, hint, input, size, room, from, style, ...rest }: Props) {
  const look = useLook()
  const letters = useLetters()(SIZES[size].fontSize, text || hint)
  const [high, setHigh] = useState(0)
  const [anew, write] = useMeasuredAnew(text, onText)
  const empty = text === ''
  // A field for one line alone is another one on the iPhone, and puts it into its middle by itself, as Android does with each.
  const isBurmese = isTall(text || hint) && rest.multiline === true
  const { edge, ...stands } = IOS ? inField(letters, isBurmese, from, room) : { edge: 0, field: room, hint: room }
  // As high as the hint, which may need more than one line.
  const least = Math.max(stands.field.minHeight, empty ? high : 0)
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
          stands.field,
          IOS && !isBurmese ? { fontSize: letters.fontSize } : letters,
          IOS && isBurmese && { fontFamily: BURMESE },
          { color: look.text, textAlignVertical: from, marginVertical: edge, minHeight: anew ? least + 0.01 : least },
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
            stands.hint,
            { position: 'absolute', left: 0, right: 0, top: edge, pointerEvents: 'none' },
            { justifyContent: from === 'top' ? 'flex-start' : 'center' },
          ]}
        >
          <Say soft natural={IOS && !isBurmese} size={size} style={{ fontWeight: '400' }}>
            {hint}
          </Say>
        </View>
      )}
    </View>
  )
}
