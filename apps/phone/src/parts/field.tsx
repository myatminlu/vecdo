import { type ComponentRef, type Ref, useState } from 'react'
import { TextInput, type TextInputProps, View, type ViewStyle } from 'react-native'
import { inkOf, useLetters, useLook } from '@/look/look'
import { Say, SIZES } from './say'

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
 * Where the user writes. The app draws the hint itself, as high as its letters are: a field of Android gives one no more room
 * than what is written in it, and cuts off Burmese.
 */
export function Field({ text, onText, hint, input, size, room, from, style, ...rest }: Props) {
  const look = useLook()
  const letters = useLetters()(SIZES[size].fontSize, text || hint)
  const [high, setHigh] = useState(0)
  const empty = text === ''
  return (
    <View style={style}>
      <TextInput
        ref={input}
        value={text}
        onChangeText={onText}
        accessibilityLabel={hint}
        allowFontScaling={false}
        {...inkOf(look)}
        {...rest}
        style={[
          room,
          letters,
          { color: look.text, textAlignVertical: from },
          // As high as the hint, which may need more than one line.
          empty && { minHeight: Math.max(room.minHeight, high) },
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
          <Say soft size={size} style={{ fontWeight: '400' }}>
            {hint}
          </Say>
        </View>
      )}
    </View>
  )
}
