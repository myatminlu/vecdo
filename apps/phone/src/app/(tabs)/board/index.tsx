import { Stack, useRouter } from 'expo-router'
import { type ComponentRef, useEffect, useRef, useState } from 'react'
import { type NativeScrollEvent, type NativeSyntheticEvent, ScrollView, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { SearchBarCommands } from 'react-native-screens'
import { setBoard, setFilter, useBoard } from '@/data/board'
import { keep, useKept } from '@/data/kept'
import { useWorld } from '@/data/source'
import {
  COLUMNS,
  type Column,
  chosenIn,
  columnOf,
  filtered,
  type Group,
  type GroupBy,
  grouped,
  isFiltered,
  NO_FILTER,
  onlyColumn,
  statesOf,
} from '@/data/views'
import type { Project, Task } from '@/data/world'
import { BAR } from '@/look/bar-icons'
import { projectColour, SIDE, TOUCH, useLook } from '@/look/look'
import { Card, Line } from '@/parts/card'
import { DemoTag } from '@/parts/chips'
import { Doll } from '@/parts/doll'
import { useEnds } from '@/parts/ends'
import { Glass, HAS_GLASS } from '@/parts/glass'
import { Mark } from '@/parts/mark'
import { Page } from '@/parts/page'
import { Picture } from '@/parts/pictures'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { Sign } from '@/parts/sign'
import { useAbove } from '@/parts/tab-stack'
import { Tap } from '@/parts/tap'
import { heard, markOf, TaskName, TaskRow } from '@/parts/task-row'
import { V } from '@/parts/v'
import { Square } from '@/parts/wordmark'
import { useWords } from '@/words'
import type { Words } from '@/words/en'

const IOS = process.env.EXPO_OS === 'ios'
const GAP = 12
const GROUPS = ['state', 'project', 'day'] as const satisfies readonly GroupBy[]
const groupName = (by: GroupBy, t: Words) =>
  ({ state: t.board.byState, project: t.board.byProject, day: t.board.byDay })[by]

/** Android gives what is chosen in a menu of a bar the colours of the wallpaper, so there only a check mark says it. */
const chosen = (is: boolean, icon?: (typeof BAR)[keyof typeof BAR]) =>
  IOS ? { icon, isOn: is } : { icon: is ? BAR.done : icon }

/** A task as a card of the board. */
function TaskCard({ task, projects }: { task: Task; projects: readonly Project[] }) {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const mark = markOf(task)
  return (
    <Card
      tint={task.state === 'you'}
      testID={`task-${task.id}`}
      onPress={() => router.navigate(`/task/${task.id}`)}
      accessibilityLabel={heard(task, t)}
      style={{ padding: 15, gap: 10 }}
    >
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ paddingTop: 3 }}>
          <V stages={task.stages} size={30} />
        </View>
        <View style={{ flex: 1 }}>
          <TaskName task={task} lines={2} />
          {task.now && (
            <Say size="side" colour={task.state === 'you' ? look.onTint : look.soft} numberOfLines={2}>
              {task.now}
            </Say>
          )}
        </View>
      </View>
      {task.picture && task.state !== 'done' && <Picture name={task.picture} style={{ height: 128 }} />}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
        <Mark is={task.state} size={16} />
        <Square colour={projectColour(projects.findIndex(({ name }) => name === task.project))} />
        <Say size="small" soft numberOfLines={1} style={{ flex: 1 }}>
          {task.project}
        </Say>
        {mark && (
          <Say size="small" soft style={{ fontVariant: ['tabular-nums'] }}>
            {mark}
          </Say>
        )}
      </View>
    </Card>
  )
}

/** The columns side by side. A finger moves from one to the next, and each stops where it is read. */
function Columns({
  groups,
  projects,
  at,
  onAt,
  goTo,
}: {
  groups: Group[]
  projects: readonly Project[]
  at: Column
  onAt: (column: Column) => void
  goTo: Column | null
}) {
  const t = useWords()
  const { width } = useWindowDimensions()
  const wide = Math.min(312, width - 2 * SIDE - 34)
  const row = useRef<ComponentRef<typeof ScrollView>>(null)
  const moved = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent
    // The last columns never reach the left side, so the end of the way is the last one.
    const end = contentOffset.x >= contentSize.width - layoutMeasurement.width - 4
    const column = COLUMNS[end ? COLUMNS.length - 1 : Math.round(contentOffset.x / (wide + GAP))]
    if (column && column !== at) onAt(column)
  }
  useEffect(() => {
    if (!goTo) return
    row.current?.scrollTo({ x: COLUMNS.indexOf(goTo) * (wide + GAP), animated: true })
    setBoard({ goTo: null })
  }, [goTo, wide])
  return (
    <ScrollView
      ref={row}
      testID="columns"
      horizontal
      showsHorizontalScrollIndicator={false}
      snapToInterval={wide + GAP}
      decelerationRate="fast"
      scrollEventThrottle={32}
      onScroll={moved}
      style={{ marginHorizontal: -SIDE }}
      contentContainerStyle={{ gap: GAP, paddingHorizontal: SIDE }}
    >
      {groups.map(({ key, tasks }) => (
        <View key={key} style={{ width: wide, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 }}>
            <Mark is={key as Column} size={18} />
            <Say size="sentence" accessibilityRole="header">
              {t.states[key as Column]}
            </Say>
            <Say size="sentence" soft style={{ fontWeight: '400' }}>
              {tasks.length}
            </Say>
          </View>
          {tasks.map((task) => (
            <TaskCard key={task.id} task={task} projects={projects} />
          ))}
          {tasks.length === 0 && (
            <Say size="side" soft style={{ paddingHorizontal: 4 }}>
              {t.nothingHere}
            </Say>
          )}
        </View>
      ))}
    </ScrollView>
  )
}

/** The tasks one under the other, in groups. */
function Groups({ groups, by, projects }: { groups: Group[]; by: GroupBy; projects: readonly Project[] }) {
  const t = useWords()
  const days: Record<string, string> = { 0: t.board.today, 1: t.board.yesterday, 2: t.board.earlier }
  return groups
    .filter(({ tasks }) => tasks.length > 0)
    .map(({ key, tasks }) => (
      <View key={key} style={{ gap: 8, marginBottom: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 }}>
          {by === 'state' && <Mark is={key as Column} size={17} />}
          {by === 'project' && (
            <Square size={11} colour={projectColour(projects.findIndex(({ name }) => name === key))} />
          )}
          <Say size="strong" accessibilityRole="header">
            {by === 'state' ? t.states[key as Column] : by === 'day' ? days[key] : key}
          </Say>
          <Say size="side" soft>
            {tasks.length}
          </Say>
        </View>
        <Card style={{ paddingVertical: 5 }}>
          {tasks.map((task, n) => (
            <View key={task.id}>
              {n > 0 && <Line from={57} />}
              <TaskRow task={task} />
            </View>
          ))}
        </Card>
      </View>
    ))
}

const HIGH = TOUCH + 8

/** How many tasks each column has, and the filter: over the page, where the thumb is. */
function Dock({ tasks, at, onPick }: { tasks: readonly Task[]; at: Column | null; onPick: (column: Column) => void }) {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const { filter } = useBoard()
  const chosen = chosenIn(filter)
  // It floats over the cards themselves, with nothing between them that is not glass.
  const lifted = !HAS_GLASS && { boxShadow: look.dark ? '0 2px 10px #000000a0' : '0 1px 6px #00000026' }
  return (
    <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'center' }} pointerEvents="box-none">
      <Glass style={{ flexDirection: 'row', borderRadius: HIGH / 2, padding: 4, ...lifted }}>
        {COLUMNS.map((column) => {
          const n = tasks.filter(({ state }) => columnOf(state) === column).length
          return (
            <Tap
              key={column}
              testID={`column-${column}`}
              onPress={() => onPick(column)}
              accessibilityLabel={`${t.states[column]}, ${n}`}
              accessibilityState={{ selected: at === column }}
              style={{
                ...{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minWidth: 48 },
                ...{ height: TOUCH, paddingHorizontal: 8, borderRadius: 22 },
                backgroundColor: at === column ? (look.dark ? '#ffffff24' : '#00000014') : undefined,
              }}
            >
              <Mark is={column} size={16} />
              <Say size="side" most={1.4} style={{ fontVariant: ['tabular-nums'], fontWeight: '600' }}>
                {n}
              </Say>
            </Tap>
          )
        })}
      </Glass>
      <Tap
        testID="filter"
        onPress={() => router.navigate('/filter')}
        accessibilityLabel={chosen > 0 ? t.board.filtered(chosen) : t.board.filter}
        style={{ borderRadius: HIGH / 2, ...lifted }}
      >
        <Glass
          tint={chosen > 0 ? look.main : undefined}
          style={{ width: HIGH, height: HIGH, borderRadius: HIGH / 2, alignItems: 'center', justifyContent: 'center' }}
        >
          <Sign name="filter" colour={chosen > 0 ? look.onMain : look.text} />
        </Glass>
      </Tap>
    </View>
  )
}

/** What is chosen in the filter, each to be taken away with one press. */
function Chosen({ hidden }: { hidden: number }) {
  const look = useLook()
  const t = useWords()
  const { filter } = useBoard()
  const { states, projects, agents, unread } = filter
  const chips = [
    ...states.map((state) => ({ name: t.states[state], off: { states: states.filter((one) => one !== state) } })),
    ...projects.map((name) => ({ name, off: { projects: projects.filter((one) => one !== name) } })),
    ...agents.map((name) => ({ name, off: { agents: agents.filter((one) => one !== name) } })),
    ...(unread ? [{ name: t.board.unread, off: { unread: false } }] : []),
  ]
  if (chips.length === 0) return null
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      {chips.map(({ name, off }) => (
        <Tap
          key={name}
          onPress={() => setFilter(off)}
          accessibilityLabel={t.files.remove(name)}
          hitSlop={4}
          style={{
            ...{ flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 38, paddingHorizontal: 13 },
            ...{ paddingVertical: 4, borderRadius: 19, backgroundColor: look.control },
          }}
        >
          <Say size="side">{name}</Say>
          <Sign name="close" size={12} colour={look.soft} />
        </Tap>
      ))}
      {hidden > 0 && (
        <Say size="small" soft>
          {t.board.hidden(hidden)}
        </Say>
      )}
    </View>
  )
}

export default function Board() {
  const look = useLook()
  const t = useWords()
  const { tasks, projects } = useWorld()
  const { filter, goTo } = useBoard()
  const { board, groupBy } = useKept()
  const [at, setAt] = useState<Column>('you')
  const { bottom } = useSafeAreaInsets()
  const above = useAbove()
  const shown = filtered(tasks, filter)
  const columns = board === 'columns'
  const groups = grouped(shown, columns ? 'state' : groupBy, Date.now())
  const none = shown.length === 0 && isFiltered(filter)
  const only = columns ? null : onlyColumn(filter)
  const search = useRef<SearchBarCommands>(null)
  const typed = useRef('')
  const lookFor = (words: string) => {
    typed.current = words
    setFilter({ words })
  }
  const { moves, toTop } = useEnds()
  // What comes in its place begins at its top: a short column would be out of sight where a long one was read.
  const show = (what: Parameters<typeof keep>[0]) => {
    keep(what)
    toTop()
  }

  // The field of the system begins empty, also when what was chosen here outlived its page.
  useEffect(() => setFilter({ words: '' }), [])
  // And it says nothing any more once somebody took all of the filter away.
  useEffect(() => {
    if (filter.words === '' && typed.current !== '') search.current?.cancelSearch()
  }, [filter.words])
  // Columns that come anew stand at the first one.
  useEffect(() => {
    if (columns && !none) setAt('you')
  }, [columns, none])

  // In the list a number of the home screen or of the row below shows only these.
  useEffect(() => {
    if (!goTo) return
    toTop()
    if (columns) return
    setFilter({ states: statesOf(goTo) })
    setBoard({ goTo: null })
  }, [goTo, columns, toTop])

  return (
    <View style={{ flex: 1 }} collapsable={false}>
      {IOS ? (
        <>
          <Stack.Title>{t.board.title}</Stack.Title>
          <Stack.Toolbar placement="left">
            <Stack.Toolbar.View hidesSharedBackground>
              <DemoTag />
            </Stack.Toolbar.View>
          </Stack.Toolbar>
        </>
      ) : (
        <Stack.Title asChild>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <Say size="sentence" numberOfLines={1} most={1.2} accessibilityRole="header">
              {t.board.title}
            </Say>
            <DemoTag />
          </View>
        </Stack.Title>
      )}
      <Stack.SearchBar
        ref={search}
        placeholder={t.board.search}
        cancelButtonText={t.cancel}
        // As a button, because an iPhone hides the field over the page until somebody pulls it down.
        placement="integratedButton"
        allowToolbarIntegration={false}
        autoCapitalize="none"
        textColor={look.text}
        hintTextColor={look.soft}
        headerIconColor={look.text}
        tintColor={look.text}
        onChangeText={({ nativeEvent }) => lookFor(nativeEvent.text)}
        onCancelButtonPress={() => lookFor('')}
        onClose={() => lookFor('')}
      />
      {/* Without a colour of its own the button of a menu stands on a square in the colour of the menu on Android. */}
      <Stack.Toolbar
        placement="right"
        tintColor={look.text}
        backgroundColor={look.control}
        buttonContainerColor={look.ground}
      >
        <Stack.Toolbar.Menu icon={columns ? BAR.columns : BAR.list} accessibilityLabel={t.board.view}>
          <Stack.Toolbar.MenuAction {...chosen(columns, BAR.columns)} onPress={() => show({ board: 'columns' })}>
            {t.board.columns}
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction {...chosen(!columns, BAR.list)} onPress={() => show({ board: 'list' })}>
            {t.board.list}
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.Menu inline hidden={columns}>
            {GROUPS.map((by) => (
              <Stack.Toolbar.MenuAction
                key={by}
                {...chosen(groupBy === by, BAR[by])}
                onPress={() => show({ groupBy: by })}
              >
                {groupName(by, t)}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <Page {...moves} under={60}>
        <Chosen hidden={tasks.length - shown.length} />
        {none ? (
          <View style={{ alignItems: 'center', gap: 14, paddingTop: 30 }}>
            <Doll mood="listen" size={130} />
            <Say size="sentence" centred>
              {t.board.none}
            </Say>
            <Press kind="other" label={t.board.clear} onPress={() => setBoard({ filter: NO_FILTER })} />
          </View>
        ) : columns ? (
          <Columns
            {...{ groups, projects, at, goTo }}
            onAt={(column) => {
              setAt(column)
              toTop()
            }}
          />
        ) : (
          <Groups groups={groups} by={groupBy} projects={projects} />
        )}
      </Page>
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: bottom + above + 10 }} pointerEvents="box-none">
        {/* Over the list these are a filter themselves, so each says what it would show, and gives back all once more. */}
        <Dock
          tasks={columns ? shown : filtered(tasks, { ...filter, states: [] })}
          at={columns ? at : only}
          onPick={(column) => (column === only ? setFilter({ states: [] }) : setBoard({ goTo: column }))}
        />
      </View>
    </View>
  )
}
