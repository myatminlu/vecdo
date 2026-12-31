import add from '@expo/material-symbols/add.xml'
import { ExtendedFloatingActionButton, Icon, Text } from '@expo/ui/jetpack-compose'
import { testID } from '@expo/ui/jetpack-compose/modifiers'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useLook } from '@/look/look'
import { Host } from './host'
import type { NewButtonProps } from './new-button'

/** The button of Material 3 for the one thing that a page is most for, at the lower right, where the thumb is. */
export function NewButton({ label, off = false, onPress }: NewButtonProps) {
  const look = useLook()
  const { bottom } = useSafeAreaInsets()
  if (off) return null
  return (
    <View style={{ position: 'absolute', right: 16, bottom: bottom + 16 }}>
      <Host matchContents>
        <ExtendedFloatingActionButton onClick={onPress} containerColor={look.main} expanded modifiers={[testID('new')]}>
          <ExtendedFloatingActionButton.Icon>
            <Icon source={add} tint={look.onMain} contentDescription={label} />
          </ExtendedFloatingActionButton.Icon>
          <ExtendedFloatingActionButton.Text>
            <Text color={look.onMain}>{label}</Text>
          </ExtendedFloatingActionButton.Text>
        </ExtendedFloatingActionButton>
      </Host>
    </View>
  )
}
