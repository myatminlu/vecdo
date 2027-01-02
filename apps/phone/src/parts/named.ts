import { accessibilityAddTraits, accessibilityLabel } from '@expo/ui/swift-ui/modifiers'

/** Says to who hears the screen what a control of the system without words of its own is for. */
export const named = (label: string) => [accessibilityLabel(label)]

/** What makes a row one of a few, or of `many` that may be chosen: who hears the screen hears whether it is. */
export const picked = (chosen: boolean, onPress: () => void, _many: boolean) => ({
  onPress,
  modifiers: chosen ? [accessibilityAddTraits(['isSelected'])] : [],
})
