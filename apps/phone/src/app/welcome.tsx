import { useRouter } from 'expo-router'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { keep } from '@/data/kept'
import { useLook } from '@/look/look'
import { Doll } from '@/parts/doll'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { Segments } from '@/parts/segments'
import { shield } from '@/parts/shield'
import { feel } from '@/phone/feel'
import { useLanguage, useWords } from '@/words'
import { LANGUAGES, type Language } from '@/words/languages'

const SPOKEN = Object.keys(LANGUAGES) as Language[]

/** The first page. The language stands on it, so that nobody has to read another one to find it. */
export default function Welcome() {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const { top, bottom } = useSafeAreaInsets()
  const [language, speak] = useLanguage()
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: look.ground }}
      contentContainerStyle={{
        ...{ flexGrow: 1, justifyContent: 'space-between', gap: 24, paddingHorizontal: 24 },
        ...{ paddingTop: top + 20, paddingBottom: bottom + 20 },
      }}
    >
      <View style={{ alignSelf: 'center', width: '100%', maxWidth: 260 }}>
        <Segments
          names={SPOKEN.map((one) => LANGUAGES[one])}
          at={SPOKEN.indexOf(language)}
          onPick={(at) => speak(SPOKEN[at] ?? language)}
          testID="language"
        />
      </View>
      <View style={{ alignItems: 'center', gap: 14 }}>
        <View
          style={{
            ...{ width: 320, height: 260, alignItems: 'center', justifyContent: 'center' },
            backgroundImage: `radial-gradient(circle at 50% 50%, ${look.glow}${look.dark ? '42' : '3d'} 0%, ${look.ground}00 68%)`,
          }}
        >
          <Doll mood="quiet" size={204} alive />
        </View>
        <Say size="page" centred accessibilityRole="header">
          {t.welcome.title}
        </Say>
      </View>
      <View style={{ gap: 12 }}>
        <Press wide label={t.welcome.connect} onPress={() => router.navigate('/connect')} testID="connect" />
        <Press
          wide
          kind="other"
          label={t.welcome.try}
          testID="try"
          onPress={() => {
            feel('done')
            shield()
            keep({ shows: 'demo' })
          }}
        />
        <Say size="side" soft centred>
          {t.welcome.tryWhy}
        </Say>
      </View>
    </ScrollView>
  )
}
