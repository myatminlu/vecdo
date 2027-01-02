import { selectable, semantics } from '@expo/ui/jetpack-compose/modifiers'

export const named = (label: string) => [semantics({ contentDescription: label })]

export const picked = (chosen: boolean, onPress: () => void, many: boolean) => ({
  modifiers: [selectable(chosen, onPress, many ? 'checkbox' : 'radioButton')],
})
