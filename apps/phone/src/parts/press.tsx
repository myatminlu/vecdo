import { Button, Text } from '@expo/ui/swift-ui'
import {
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled,
  font,
  foregroundStyle,
  frame,
  tint,
} from '@expo/ui/swift-ui/modifiers'
import type { StyleProp, ViewStyle } from 'react-native'
import { isTall } from '@/look/letters'
import { useLook } from '@/look/look'
import { HAS_GLASS } from './glass'
import { Host } from './host'
import { written } from './written'

export interface PressProps {
  label: string
  onPress: () => void
  /** `first`: what the user came for, one on a page. `other`: what stands beside it. `quiet`: only its words. */
  kind?: 'first' | 'other' | 'quiet'
  off?: boolean
  /** As wide as its place. */
  wide?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
}

/** A button of the system: Liquid Glass on the iPhone, and what `press.android.tsx` has on Android. */
export function Press({ label, onPress, kind = 'first', off = false, wide = false, style, testID }: PressProps) {
  const look = useLook()
  const first = kind === 'first'
  const drawn = first
    ? HAS_GLASS
      ? 'glassProminent'
      : 'borderedProminent'
    : kind === 'other'
      ? HAS_GLASS
        ? 'glass'
        : 'bordered'
      : 'borderless'
  return (
    <Host matchContents={wide ? { vertical: true } : true} style={[wide && { width: '100%' }, style]}>
      <Button
        onPress={onPress}
        testID={testID}
        modifiers={[
          buttonStyle(drawn),
          buttonBorderShape('capsule'),
          controlSize(kind === 'quiet' ? 'regular' : 'large'),
          tint(look.main),
          disabled(off),
        ]}
      >
        <Text
          modifiers={[
            ...(isTall(label) ? written(label, 'headline') : [font({ textStyle: 'headline', weight: 'semibold' })]),
            foregroundStyle(first ? look.onMain : look.text),
            ...(wide ? [frame({ maxWidth: Number.POSITIVE_INFINITY })] : []),
          ]}
        >
          {label}
        </Text>
      </Button>
    </Host>
  )
}
