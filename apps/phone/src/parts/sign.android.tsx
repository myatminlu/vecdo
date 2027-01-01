import { useFonts } from 'expo-font'
import medium from 'expo-symbols/androidWeights/medium'
import { Text } from 'react-native'
import { useLook } from '@/look/look'
import type { SignName, SignProps } from './sign'

/** Where each of them stands in the font of Material Symbols. */
const SIGNS: Record<SignName, string> = {
  add: '\ue145',
  automation: '\ue863',
  bot: '\ue0ca',
  close: '\ue5cd',
  done: '\ue5ca',
  down: '\ue313',
  file: '\ue66d',
  filter: '\ue152',
  idea: '\ue0f0',
  language: '\ue894',
  lock: '\ue897',
  mac: '\ue30a',
  mic: '\ue029',
  next: '\ue5cc',
  photo: '\ue413',
  project: '\ue2c7',
  send: '\ue5d8',
  settings: '\ue8b8',
  waits: '\ue8b5',
}

/**
 * Drawn from the font of `expo-symbols` and not by it: there a sign grows with the letters of the phone in a box that does
 * not, and none is there for a moment each time that a page opens.
 */
export function Sign({ name, size = 20, colour }: SignProps) {
  const look = useLook()
  const [loaded] = useFonts({ [medium.name]: medium.font })
  return (
    <Text
      allowFontScaling={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        ...{ width: size, height: size, fontSize: size, lineHeight: size },
        ...{ fontFamily: medium.name, color: colour ?? look.text },
      }}
    >
      {loaded && SIGNS[name]}
    </Text>
  )
}
