import { View } from 'react-native'
import { TOUCH, useLook } from '@/look/look'
import { useLanguage, useWords } from '@/words'
import { LANGUAGES, type Language } from '@/words/languages'
import { Glass } from './glass'
import { Menu } from './menu'
import { Say } from './say'
import { Sign } from './sign'

const SPOKEN = Object.keys(LANGUAGES) as Language[]

/** In which language the app speaks, as a small button with the menu of the system: each is called by its own name there. */
export function LanguageMenu() {
  const look = useLook()
  const t = useWords()
  const [language, speak] = useLanguage()
  return (
    <Menu entries={SPOKEN.map((one) => ({ title: LANGUAGES[one], chosen: one === language, act: () => speak(one) }))}>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${t.settings.language}, ${LANGUAGES[language]}`}
        testID="language"
      >
        <Glass
          style={{
            ...{ flexDirection: 'row', alignItems: 'center', gap: 7 },
            ...{ minHeight: TOUCH, borderRadius: TOUCH / 2, paddingHorizontal: 14 },
          }}
        >
          <Sign name="language" size={19} />
          <Say size="side" numberOfLines={1} most={1.4}>
            {LANGUAGES[language]}
          </Say>
          <Sign name="down" size={13} colour={look.soft} />
        </Glass>
      </View>
    </Menu>
  )
}
