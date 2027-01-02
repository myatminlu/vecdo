import { useRouter } from 'expo-router'
import { View } from 'react-native'
import { keep } from '@/data/kept'
import { useMaybeSource } from '@/data/source'
import { useLook } from '@/look/look'
import { Card, Line } from '@/parts/card'
import { Page, useClose } from '@/parts/page'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { shield } from '@/parts/shield'
import { Sign, type SignName } from '@/parts/sign'
import { feel } from '@/phone/feel'
import { useWords } from '@/words'

const GOES: readonly SignName[] = ['mac', 'bot', 'lock']

/** How a computer is connected, and before that where the words of the user go. */
export default function Connect() {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const close = useClose()
  const source = useMaybeSource()
  const { connect } = t
  return (
    <Page contentContainerStyle={{ gap: 14 }}>
      <Say size="sentence" accessibilityRole="header">
        {connect.words}
      </Say>
      <Card style={{ paddingVertical: 6 }}>
        {connect.goes.map((words, n) => (
          <View key={words}>
            {n > 0 && <Line from={52} />}
            <View style={{ flexDirection: 'row', gap: 14, paddingHorizontal: 16, paddingVertical: 11 }}>
              <View style={{ width: 22, alignItems: 'center', paddingTop: 2 }}>
                <Sign name={GOES[n] ?? 'lock'} size={19} colour={look.soft} />
              </View>
              <Say style={{ flex: 1 }}>{words}</Say>
            </View>
          </View>
        ))}
      </Card>
      <Say size="sentence" accessibilityRole="header" style={{ marginTop: 10 }}>
        {connect.how}
      </Say>
      <Card style={{ paddingVertical: 6 }}>
        {connect.steps.map((words, n) => (
          <View key={words}>
            {n > 0 && <Line from={52} />}
            <View style={{ flexDirection: 'row', gap: 14, paddingHorizontal: 16, paddingVertical: 11 }}>
              <Say size="strong" soft style={{ width: 22, textAlign: 'center' }}>
                {n + 1}
              </Say>
              <Say style={{ flex: 1 }}>{words}</Say>
            </View>
          </View>
        ))}
      </Card>
      <Card style={{ padding: 16, backgroundColor: look.control }}>
        <Say testID="not-yet">{connect.notYet}</Say>
      </Card>
      {source === null ? (
        <Press
          wide
          label={t.welcome.try}
          testID="try"
          onPress={() => {
            feel('done')
            shield()
            router.dismissTo('/')
            keep({ shows: 'demo' })
          }}
        />
      ) : (
        <Press wide kind="other" label={t.back} onPress={close} />
      )}
    </Page>
  )
}
