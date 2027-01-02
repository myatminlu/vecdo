import { Stack, useRouter } from 'expo-router'
import { ScrollView, useWindowDimensions, View } from 'react-native'
import { useStopAll } from '@/data/act'
import { setBoard } from '@/data/board'
import { useWorld } from '@/data/source'
import { type Column, columnOf, countsOf, ideaOfDay, inOrder, isAllStopped, NO_FILTER } from '@/data/views'
import type { Automation, Idea, Task, World } from '@/data/world'
import { BAR } from '@/look/bar-icons'
import { THIRD } from '@/look/letters'
import { inBar, projectColour, SIDE, useLetters, useLook } from '@/look/look'
import { Card, Line } from '@/parts/card'
import { DemoTag } from '@/parts/chips'
import { Doll, type Mood } from '@/parts/doll'
import { Floor } from '@/parts/floor'
import { NO_TITLE } from '@/parts/page'
import { Picture } from '@/parts/pictures'
import { Say, SIZES } from '@/parts/say'
import { Sign } from '@/parts/sign'
import { Tap } from '@/parts/tap'
import { heard, TaskName, TaskRow } from '@/parts/task-row'
import { ToBot } from '@/parts/to-bot'
import { V } from '@/parts/v'
import { Square, Wordmark } from '@/parts/wordmark'
import { useWords } from '@/words'
import type { Words } from '@/words/en'
import { brief, clock, daysAgo, moment } from '@/words/time'

const IOS = process.env.EXPO_OS === 'ios'
/** An iPhone puts the buttons for which its bar has no room behind a "…", also the one that stops everything. */
const ROOM_FOR_DEMO = 375

/** What the doll says of all of it, in one sentence, and how it looks when it does. */
function standing(world: World, t: Words, now: number): [Mood, string, string?] {
  const { computer, tasks, asks } = world
  const { turn, working, today } = countsOf(tasks, now)
  if (computer.is === 'gone') return ['sleep', t.home.gone, t.home.goneWhy(moment(computer.lastAt, now))]
  if (isAllStopped(world)) return ['down', t.home.stopped, t.home.stoppedWhy]
  if (turn > 0) return ['asking', t.home.asks(asks.length || turn)]
  if (working > 0) return ['working', t.home.working(working)]
  // What was stopped today is not done, so nobody says that all is.
  const left = tasks.some(({ state, at }) => state === 'paused' && daysAgo(at, now) === 0)
  return today > 0 && !left ? ['done', t.home.allDone] : ['quiet', t.home.quiet]
}

function Count({ n, name, colour, onPress }: { n: number; name: string; colour?: string; onPress: () => void }) {
  const look = useLook()
  return (
    <Tap
      onPress={onPress}
      accessibilityLabel={`${n} ${name}`}
      style={{ flex: 1, alignItems: 'center', borderRadius: 18, paddingBottom: 6 }}
    >
      <Say size="number" colour={n > 0 ? (colour ?? look.text) : look.soft}>
        {n}
      </Say>
      <Say size="side" soft centred room={THIRD}>
        {name}
      </Say>
    </Tap>
  )
}

/** The first question, so that one press leads to where it is answered. */
function FirstAsk({ world }: { world: World }) {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const { asks, projects } = world
  const [ask] = asks
  if (!ask) return null
  const others = asks.length - 1
  const place = projects.findIndex(({ name }) => name === ask.project)
  return (
    <Card
      tint
      testID="first-ask"
      onPress={() => router.navigate('/asks')}
      accessibilityLabel={[ask.text, ask.task, others > 0 ? t.more(others) : null].filter(Boolean).join(', ')}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 18 }}
    >
      <View style={{ flex: 1, gap: 5 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <Square colour={projectColour(place)} />
          <Say size="side" colour={look.onTint} numberOfLines={1} style={{ flexShrink: 1 }}>
            {ask.task}
          </Say>
        </View>
        <Say size="sentence">{ask.text}</Say>
        {others > 0 && (
          <Say size="side" colour={look.onTint}>
            {t.more(others)}
          </Say>
        )}
      </View>
      <Sign name="next" size={18} colour={look.onTint} />
    </Card>
  )
}

/** Something from another day that the user wanted once, so that it is not forgotten. */
function OldIdea({ idea, now }: { idea: Idea; now: number }) {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const from = t.ideas.from(brief(idea.at, now))
  return (
    <Card
      testID="old-idea"
      onPress={() => router.navigate(`/idea/${idea.id}`)}
      accessibilityLabel={`${from}, ${idea.text}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 13 }}
    >
      <Sign name="idea" size={22} colour={look.soft} />
      <View style={{ flex: 1, gap: 2 }}>
        <Say size="side" soft>
          {from}
        </Say>
        <Say size="strong" numberOfLines={2}>
          {idea.text}
        </Say>
      </View>
      <Sign name="next" size={15} colour={look.soft} />
    </Card>
  )
}

/** How wide a picture is of what ended. */
const PICTURE = 150

/** What ended today, as pictures where there are some. */
function DoneToday({ tasks }: { tasks: Task[] }) {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const letters = useLetters()
  if (tasks.length === 0) return null
  // A name in Burmese is higher than others, and the times below all of them stand in one line.
  const { lineHeight } = letters(SIZES.side.fontSize, tasks.map(({ name }) => name).join(' '))
  return (
    <View style={{ gap: 10, marginTop: 8 }}>
      <Say size="strong" accessibilityRole="header">
        {t.home.doneToday}
      </Say>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginHorizontal: -SIDE }}
        contentContainerStyle={{ paddingHorizontal: SIDE, gap: 12 }}
      >
        {tasks.map((task) => (
          <Tap
            key={task.id}
            onPress={() => router.navigate(`/task/${task.id}`)}
            accessibilityLabel={heard(task, t)}
            style={{ width: PICTURE, gap: 4, borderRadius: 16 }}
          >
            {task.picture ? (
              <Picture name={task.picture} style={{ height: 104, borderRadius: 16 }} />
            ) : (
              <View
                style={{
                  ...{ height: 104, borderRadius: 16, backgroundColor: look.card },
                  ...{ alignItems: 'center', justifyContent: 'center' },
                }}
              >
                <V size={44} />
              </View>
            )}
            <View style={{ paddingHorizontal: 2, minHeight: lineHeight, justifyContent: 'center' }}>
              <TaskName task={task} size="side" room={PICTURE - 24} />
            </View>
            <Say size="small" soft style={{ paddingHorizontal: 2, paddingBottom: 3 }}>
              {clock(task.at)}
            </Say>
          </Tap>
        ))}
      </ScrollView>
    </View>
  )
}

export default function Home() {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const world = useWorld()
  const stopAll = useStopAll()
  const { width } = useWindowDimensions()
  const now = Date.now()
  const { computer, tasks, asks, automations, ideas } = world
  const counts = countsOf(tasks, now)
  const [mood, sentence, why] = standing(world, t, now)
  const ordered = inOrder(tasks)
  const working = ordered.filter(({ state }) => state === 'working')
  const done = ordered.filter(({ state, at }) => columnOf(state) === 'done' && daysAgo(at, now) === 0)
  const away = computer.is !== 'here'
  const next = automations.find(({ on }) => on)
  const oldIdea = ideaOfDay(ideas, now)
  // The numbers count all tasks, so what the board was filtered by goes when one of them leads there.
  const board = (goTo: Column) => () => {
    setBoard({ goTo, filter: NO_FILTER })
    router.navigate('/board')
  }
  const named = !IOS || width >= ROOM_FOR_DEMO
  const wordmark = <Wordmark demo={named} />
  return (
    <View style={{ flex: 1 }} collapsable={false}>
      {IOS ? (
        <>
          <Stack.Title>{NO_TITLE}</Stack.Title>
          <Stack.Toolbar placement="left">
            <Stack.Toolbar.View hidesSharedBackground>{wordmark}</Stack.Toolbar.View>
          </Stack.Toolbar>
        </>
      ) : (
        <Stack.Title asChild>{wordmark}</Stack.Title>
      )}
      <Stack.Toolbar placement="right" tintColor={look.text} backgroundColor={look.card}>
        <Stack.Toolbar.Button
          icon={computer.is === 'gone' ? BAR.macAway : BAR.mac}
          accessibilityLabel={[t.mac.title, away ? t.mac.gone : t.mac.here].join(', ')}
          onPress={() => router.navigate('/mac')}
        />
        <Stack.Toolbar.Button
          icon={BAR.stop}
          accessibilityLabel={t.stop.button}
          {...inBar(look, away || isAllStopped(world))}
          onPress={stopAll}
        />
        <Stack.Toolbar.Button
          icon={BAR.add}
          {...inBar(look, away)}
          separateBackground
          accessibilityLabel={t.home.add}
          onPress={() => router.navigate('/new')}
        />
      </Stack.Toolbar>
      <Floor dims contentContainerStyle={{ paddingTop: 0 }} floor={<ToBot chat="/bot" />}>
        <View style={{ alignItems: 'center', gap: 2, paddingBottom: 4 }}>
          <View
            style={{
              ...{ width: 264, height: 206, alignItems: 'center', justifyContent: 'center' },
              backgroundImage: `radial-gradient(circle at 50% 50%, ${away ? look.night : look.glow}${look.dark ? '42' : '3d'} 0%, ${look.ground}00 68%)`,
            }}
          >
            <Doll mood={mood} size={172} alive />
          </View>
          <Say size="title" centred accessibilityRole="header" testID="sentence">
            {sentence}
          </Say>
          {why && (
            <Say size="side" soft centred>
              {why}
            </Say>
          )}
          <View style={{ alignItems: 'center', gap: 6, paddingTop: 5 }}>
            {!named && <DemoTag />}
            <Say size="side" soft centred testID="made-up">
              {t.home.madeUp}
            </Say>
          </View>
        </View>
        <View style={{ gap: 12, opacity: away ? 0.55 : 1 }}>
          <View style={{ flexDirection: 'row' }}>
            <Count
              n={counts.turn}
              name={t.home.turn}
              colour={look.ember}
              onPress={asks.length > 0 ? () => router.navigate('/asks') : board('you')}
            />
            <Count n={counts.working} name={t.home.now} onPress={board('working')} />
            <Count n={counts.today} name={t.home.today} onPress={board('done')} />
          </View>
          <FirstAsk world={world} />
          {working.length > 0 && (
            <Card style={{ paddingVertical: 5 }}>
              {working.map((task, n) => (
                <View key={task.id}>
                  {n > 0 && <Line from={57} />}
                  <TaskRow task={task} />
                </View>
              ))}
            </Card>
          )}
          {oldIdea && <OldIdea idea={oldIdea} now={now} />}
          {asks.length === 0 && working.length === 0 && next && <Next automation={next} />}
          <DoneToday tasks={done} />
        </View>
      </Floor>
    </View>
  )
}

/** What comes next when nothing goes on. */
function Next({ automation: { name, when } }: { automation: Automation }) {
  const look = useLook()
  const router = useRouter()
  return (
    <Card
      onPress={() => router.navigate('/library/automations')}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 13 }}
    >
      <Sign name="automation" size={22} colour={look.soft} />
      <Say size="strong" numberOfLines={1} style={{ flex: 1 }}>
        {name}
      </Say>
      <Say size="side" soft>
        {when}
      </Say>
      <Sign name="next" size={15} colour={look.soft} />
    </Card>
  )
}
