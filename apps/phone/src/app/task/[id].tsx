import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useSource, useWorld } from '@/data/source'
import type { Ask, Part, Task } from '@/data/world'
import { BAR } from '@/look/bar-icons'
import { inBar, projectColour, useLook } from '@/look/look'
import { useMeant } from '@/look/meant'
import { About } from '@/parts/about'
import { Answers } from '@/parts/answers'
import { Mine, Theirs } from '@/parts/bubbles'
import { Card, Line } from '@/parts/card'
import { DemoTag } from '@/parts/chips'
import { Composer } from '@/parts/composer'
import { Doll } from '@/parts/doll'
import { quietFor, useChatEnd, useEnds } from '@/parts/ends'
import { Floor } from '@/parts/floor'
import { Mark } from '@/parts/mark'
import { NO_TITLE, Page } from '@/parts/page'
import { Picture } from '@/parts/pictures'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { Stages } from '@/parts/stages'
import { Title } from '@/parts/title'
import { Square } from '@/parts/wordmark'
import { feel } from '@/phone/feel'
import { useWords } from '@/words'
import { moment } from '@/words/time'

/** Where the name of the task has gone under the bar, which then says it. */
const PAST = 48

/** What it is about and how it stands. */
function Head({ task, colour }: { task: Task; colour: string }) {
  return (
    <View style={{ alignItems: 'center', gap: 5 }}>
      <Say size="title" centred accessibilityRole="header">
        {task.name}
      </Say>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
        <Square colour={colour} />
        <Say size="side" soft>
          {task.project} · {task.agent}
        </Say>
        <DemoTag />
      </View>
    </View>
  )
}

/** What it does now, or why it stands still, in one sentence. */
function Now({ task, onGoOn }: { task: Task; onGoOn?: () => void }) {
  const t = useWords()
  const paused = task.state === 'paused'
  const when = task.state === 'done' ? t.task.ended(moment(task.at, Date.now())) : task.mark
  return (
    <View style={{ alignItems: 'center', gap: 4 }}>
      {task.now && (
        <Say size="sentence" centred testID="now">
          {task.now}
        </Say>
      )}
      <Say size="side" soft centred style={{ fontVariant: ['tabular-nums'] }}>
        {paused ? t.task.stoppedWhy : when}
      </Say>
      {paused && onGoOn && <Press label={t.task.goOn} onPress={onGoOn} style={{ marginTop: 8 }} testID="go-on" />}
    </View>
  )
}

function Question({ ask }: { ask: Ask }) {
  return (
    <Card tint style={{ padding: 16, gap: 12 }}>
      <About ask={ask} size="sentence" />
      <Answers key={ask.id} ask={ask} />
    </Card>
  )
}

function Step({ text, is, note }: Omit<Part, 'is'> & { is: Part['is'] | 'paused' }) {
  const t = useWords()
  return (
    <View
      accessible
      accessibilityLabel={[text, t.stageIs[is], note].filter(Boolean).join(', ')}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 13, paddingHorizontal: 15, paddingVertical: 9 }}
    >
      <Mark is={is} size={18} />
      <Say soft={is === 'open' || is === 'done'} style={{ flex: 1 }}>
        {text}
      </Say>
      {note && (
        <Say size="small" soft style={{ fontVariant: ['tabular-nums'] }}>
          {note}
        </Say>
      )}
    </View>
  )
}

function Parts({ task }: { task: Task }) {
  if (task.parts.length === 0) return null
  return (
    <Card style={{ paddingVertical: 6 }}>
      {task.parts.map((part, n) => (
        <View key={part.text}>
          {n > 0 && <Line from={46} />}
          <Step {...part} is={part.is === 'now' && task.state === 'paused' ? 'paused' : part.is} />
        </View>
      ))}
    </Card>
  )
}

function Changed({ files }: { files: Task['changed'] }) {
  const look = useLook()
  const t = useWords()
  if (files.length === 0) return null
  return (
    <Card style={{ paddingHorizontal: 15, paddingVertical: 12, gap: 7 }}>
      <Say size="strong" accessibilityRole="header">
        {t.task.changed}
      </Say>
      {files.map(({ file, added, gone }) => (
        <View key={file} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Say size="side" numberOfLines={1} ellipsizeMode="middle" style={{ flex: 1 }}>
            {file}
          </Say>
          <Say size="side" colour={look.good} style={{ fontVariant: ['tabular-nums'] }}>
            +{added}
          </Say>
          <Say size="side" colour={gone > 0 ? look.bad : look.soft} style={{ fontVariant: ['tabular-nums'] }}>
            −{gone}
          </Say>
        </View>
      ))}
      <Say size="small" soft>
        {t.task.openMac}
      </Say>
    </Card>
  )
}

function Talk({ task }: { task: Task }) {
  const t = useWords()
  const mine = task.said.findLast(({ by }) => by === 'you')
  return task.said.map(({ id, by, text, files, read }) =>
    by === 'you' ? (
      <Mine key={id} {...{ text, files }} side={id === mine?.id ? (read ? t.task.read : t.task.sent) : null} />
    ) : (
      <Theirs key={id} text={text} />
    ),
  )
}

/** A task that ended on the computer while its page was open here, or one that an old link names. */
function Gone() {
  const t = useWords()
  const router = useRouter()
  return (
    <Page fills contentContainerStyle={{ alignItems: 'center', justifyContent: 'center', gap: 14 }}>
      <Doll mood="listen" size={130} />
      <Say size="sentence" centred>
        {t.task.gone}
      </Say>
      <Press kind="other" label={t.back} onPress={() => router.dismissTo('/')} />
    </Page>
  )
}

export default function TaskPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const source = useSource()
  const { tasks, asks, projects, computer } = useWorld()
  const [past, setPast] = useState(false)
  const task = tasks.find((one) => one.id === id)
  const ask = asks.find(({ taskId }) => taskId === id)
  const here = computer.is === 'here'
  const answers = ask !== undefined && !ask.onMac
  const wrote = useRef(false)
  const writes = useRef(false)
  const question = useRef(0)
  // What was said last is at the end. Who wrote here or went there sees what is answered as well, until they move it back.
  const end = useChatEnd(false)
  // "Go on" comes where "Stop" was, and the other way round: for who stops something in a hurry and taps twice, and also
  // when the computer stops it in that moment. Who taps twice on a task that is paused did not mean "Go on" either.
  const isMeant = useMeant(task?.state)
  const { moves, toEnd, toPlace, fromTop, stands } = useEnds(() => {
    if (wrote.current) end.glides(toEnd)
    // A question that comes stands further up, so the page does not go on to its end then.
    else if (!ask) end.changed(() => toEnd(false))
    // The keyboard has come, and would cover what they answer.
    else if (writes.current && answers) toPlace(question.current)
    wrote.current = false
  })

  useEffect(() => {
    if (task?.unread) source.readTask(task.id)
  }, [source, task])

  if (!task) return <Gone />
  const goOn = () => {
    if (!isMeant()) return
    feel('done')
    source.goOn(task.id)
  }
  const stop = () => {
    if (!isMeant('stops')) return
    feel('stop')
    source.stopTask(task.id)
  }
  return (
    <>
      <Title>{past ? task.name : NO_TITLE}</Title>
      <Stack.Toolbar placement="right" tintColor={look.text} backgroundColor={look.card}>
        <Stack.Toolbar.Button
          icon={BAR.idea}
          accessibilityLabel={t.add.names.idea}
          onPress={() => router.navigate({ pathname: '/new', params: { kind: 'idea', project: task.project } })}
        />
        <Stack.Toolbar.Button
          icon={BAR.bot}
          accessibilityLabel={t.task.toBot}
          onPress={() => router.navigate({ pathname: '/ask-bot', params: { about: task.id } })}
        />
        <Stack.Toolbar.Button
          icon={BAR.stop}
          hidden={task.state !== 'working'}
          {...inBar(look, !here)}
          separateBackground
          accessibilityLabel={t.task.stop}
          onPress={stop}
        />
        <Stack.Toolbar.Button
          icon={BAR.goOn}
          hidden={task.state !== 'paused'}
          {...inBar(look, !here)}
          separateBackground
          accessibilityLabel={t.task.goOn}
          onPress={goOn}
        />
      </Stack.Toolbar>
      <Floor
        {...moves}
        onScrollBeginDrag={end.begins}
        onScroll={({ nativeEvent }) => {
          setPast(fromTop(nativeEvent) > PAST)
          end.moved(stands(nativeEvent))
        }}
        scrollEventThrottle={quietFor(64)}
        contentContainerStyle={{ gap: 18 }}
        floor={
          <Composer
            place={`task-${task.id}`}
            testID="tell"
            hint={answers ? t.task.answer : task.state === 'done' ? t.task.again : t.task.say}
            quick={task.state === 'working' ? t.task.quick : []}
            off={!here}
            onWrites={(now) => {
              writes.current = now
            }}
            onSend={(text, files) => {
              wrote.current = true
              source.tell(task.id, text, files)
            }}
          />
        }
      >
        <Head task={task} colour={projectColour(projects.findIndex(({ name }) => name === task.project))} />
        <Stages task={task} />
        {ask ? (
          <View
            onLayout={({ nativeEvent }) => {
              question.current = nativeEvent.layout.y
            }}
          >
            <Question ask={ask} />
          </View>
        ) : (
          <Now task={task} onGoOn={here ? goOn : undefined} />
        )}
        <Parts task={task} />
        <Changed files={task.changed} />
        {task.picture && !ask?.picture && (
          <Picture name={task.picture} style={{ aspectRatio: task.picture === 'orders' ? 2 : 1.4 }} />
        )}
        <Talk task={task} />
      </Floor>
    </>
  )
}
