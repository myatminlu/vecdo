import { Button, FilledTonalButton, Text, TextButton } from '@expo/ui/jetpack-compose'
import { fillMaxWidth, testID as named } from '@expo/ui/jetpack-compose/modifiers'
import { fontOf } from '@/look/letters'
import { useLook } from '@/look/look'
import { Host } from './host'
import type { PressProps } from './press'

const KINDS = { first: Button, other: FilledTonalButton, quiet: TextButton }

/** A button of Material 3. */
export function Press({ label, onPress, kind = 'first', off = false, wide = false, style, testID }: PressProps) {
  const look = useLook()
  const Kind = KINDS[kind]
  const colours = {
    first: { containerColor: look.main, contentColor: look.onMain },
    other: { containerColor: look.control, contentColor: look.text },
    quiet: { contentColor: look.text },
  }[kind]
  return (
    <Host matchContents={wide ? { vertical: true } : true} style={[wide && { width: '100%' }, style]}>
      <Kind
        onClick={onPress}
        enabled={!off}
        colors={colours}
        contentPadding={kind === 'quiet' ? undefined : { start: 24, end: 24, top: 14, bottom: 14 }}
        modifiers={[...(wide ? [fillMaxWidth()] : []), ...(testID ? [named(testID)] : [])]}
      >
        <Text style={{ typography: 'titleMedium', ...fontOf(label, true) }}>{label}</Text>
      </Kind>
    </Host>
  )
}
