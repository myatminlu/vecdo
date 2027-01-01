import { Stack, useRouter } from 'expo-router'
import { type PropsWithChildren, useEffect, useRef, useState } from 'react'
import { Animated, View } from 'react-native'
import { useAskBot } from '@/data/act'
import { useWorld } from '@/data/source'
import { countsOf } from '@/data/views'
import { projectColour, useLook } from '@/look/look'
import { useStill } from '@/look/still'
import { About } from '@/parts/about'
import { Answers } from '@/parts/answers'
import { Card } from '@/parts/card'
import { DemoTag } from '@/parts/chips'
import { Doll } from '@/parts/doll'
import { NO_TITLE, Page } from '@/parts/page'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { Sign } from '@/parts/sign'
import { Tap } from '@/parts/tap'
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
  const askBot = useAskBot()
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
  const later = () => (next && next.id !== ask?.id ? setId(next.id) : router.back())

  if (!ask) {
    const { working } = countsOf(tasks, Date.now())
    return (
      <>
        <Stack.Title>{NO_TITLE}</Stack.Title>
        <Page fills contentContainerStyle={{ alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <Doll mood="done" size={170} alive />
          <Say size="title" centred accessibilityRole="header" testID="none-left">
            {t.ask.none}
          </Say>
          <Say soft centred>
            {t.ask.noneWhy(working)}
          </Say>
          <Press label={t.done} onPress={() => router.back()} style={{ marginTop: 10 }} />
        </Page>
      </>
    )
  }
  return (
    <>
      <Stack.Title>{asks.length > 1 ? t.ask.of(at + 1, asks.length) : NO_TITLE}</Stack.Title>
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
              <View
                style={{
                  ...{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
                  ...{ columnGap: 16, paddingTop: 2 },
                }}
              >
                <Press kind="quiet" label={t.later} onPress={later} testID="later" />
                <Press
                  kind="quiet"
                  label={t.ask.askBot}
                  onPress={() => askBot(t.task.about(ask.task))}
                  testID="ask-bot"
                />
              </View>
            </Answers>
          </Card>
        </Comes>
      </Page>
    </>
  )
}
