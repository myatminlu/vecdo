import { useRouter } from 'expo-router'
import { type PropsWithChildren, useEffect, useRef, useState } from 'react'
import { Animated, View } from 'react-native'
import { useWorld } from '@/data/source'
import { countsOf } from '@/data/views'
import { projectColour, useLook } from '@/look/look'
import { useStill } from '@/look/still'
import { About } from '@/parts/about'
import { Answers } from '@/parts/answers'
import { Card } from '@/parts/card'
import { DemoTag } from '@/parts/chips'
import { Doll } from '@/parts/doll'
import { NO_TITLE, Page, useClose } from '@/parts/page'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { shield } from '@/parts/shield'
import { Sign } from '@/parts/sign'
import { Tap } from '@/parts/tap'
import { Title } from '@/parts/title'
import { Square } from '@/parts/wordmark'
import { useWords } from '@/words'

/** A new question comes from the right, so that nobody takes it for the one before. */
function Comes({ children }: PropsWithChildren) {
  const still = useStill()
  const way = useRef(new Animated.Value(0)).current
  useEffect(() => {
    Animated.timing(way, { toValue: 1, duration: still ? 0 : 220, useNativeDriver: true }).start()
  }, [way, still])
  return (
    <Animated.View
      style={{
        opacity: way,
        transform: [{ translateX: way.interpolate({ inputRange: [0, 1], outputRange: [36, 0] }) }],
      }}
    >
      {children}
    </Animated.View>
  )
}

/** The questions, one at a time. */
export default function Asks() {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const close = useClose()
  const { asks, tasks, projects } = useWorld()
  const [id, setId] = useState<string | null>(null)
  const at = Math.max(
    0,
    asks.findIndex((one) => one.id === id),
  )
  const ask = asks[at]
  // It keeps the one that the user reads, however the others come, go and change their places.
  if (ask && ask.id !== id) setId(ask.id)
  const next = asks[(at + 1) % asks.length]
  const later = () => {
    if (!next || next.id === ask?.id) return close()
    // An answer of the next question may come where this button is.
    shield()
    setId(next.id)
  }

  if (!ask) {
    const { working } = countsOf(tasks, Date.now())
    return (
      <>
        <Title>{NO_TITLE}</Title>
        <Page fills contentContainerStyle={{ alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <Doll mood="done" size={170} alive />
          <Say size="title" centred accessibilityRole="header" testID="none-left">
            {t.ask.none}
          </Say>
          <Say soft centred>
            {t.ask.noneWhy(working)}
          </Say>
          <Press label={t.done} onPress={close} style={{ marginTop: 10 }} />
        </Page>
      </>
    )
  }
  return (
    <>
      <Title>{asks.length > 1 ? t.ask.of(at + 1, asks.length) : NO_TITLE}</Title>
      <Page>
        <Comes key={ask.id}>
          <View style={{ alignItems: 'center', marginBottom: -12, zIndex: 1 }} pointerEvents="none">
            <Doll mood="asking" size={112} />
          </View>
          <Card tint style={{ padding: 18, paddingTop: 24, gap: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Tap
                onPress={() => router.navigate(`/task/${ask.taskId}`)}
                accessibilityLabel={`${ask.task}, ${ask.project}`}
                style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 }}
              >
                <Square colour={projectColour(projects.findIndex(({ name }) => name === ask.project))} />
                <Say size="side" colour={look.onTint} numberOfLines={1} style={{ flexShrink: 1 }}>
                  {ask.task}
                </Say>
                <Sign name="next" size={13} colour={look.onTint} />
              </Tap>
              <DemoTag />
            </View>
            <About ask={ask} size="title" testID="question" />
            <Answers ask={ask} onAnswered={() => next && setId(next.id)}>
              {(isMeant) => (
                <View
                  style={{
                    ...{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
                    ...{ columnGap: 16, paddingTop: 2 },
                  }}
                >
                  <Press kind="quiet" label={t.later} onPress={() => isMeant() && later()} testID="later" />
                  <Press
                    kind="quiet"
                    label={t.ask.askBot}
                    onPress={() =>
                      isMeant() && router.navigate({ pathname: '/ask-bot', params: { about: ask.taskId } })
                    }
                    testID="ask-bot"
                  />
                </View>
              )}
            </Answers>
          </Card>
        </Comes>
      </Page>
    </>
  )
}
