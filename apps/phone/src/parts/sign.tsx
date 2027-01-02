import { SymbolView, type SymbolViewProps } from 'expo-symbols'
import { BAR } from '@/look/bar-icons'
import { useLook } from '@/look/look'

const { add, bot, close, done, file, filter, idea, lock, mac, photo, project, settings } = BAR

/** The signs in the pages of the app, those of the bars and a few more: SF Symbols here, Material's in `sign.android.tsx`. */
const SIGNS = {
  ...{ add, bot, close, done, file, filter, idea, lock, mac, photo, project, settings },
  automation: 'arrow.triangle.2.circlepath',
  down: 'chevron.down',
  language: 'globe',
  mic: 'mic.fill',
  next: 'chevron.right',
  send: 'arrow.up',
  waits: 'clock',
} as const satisfies Record<string, SymbolViewProps['name']>
export type SignName = keyof typeof SIGNS

export interface SignProps {
  name: SignName
  size?: number
  colour?: string
}

/** It says nothing to who hears the screen: what it stands on does. */
export function Sign({ name, size = 20, colour }: SignProps) {
  const look = useLook()
  return (
    <SymbolView
      name={SIGNS[name]}
      size={size}
      tintColor={colour ?? look.text}
      weight="semibold"
      accessibilityElementsHidden
    />
  )
}
