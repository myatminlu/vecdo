import { Stack, useIsFocused } from 'expo-router'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AccessibilityInfo, View } from 'react-native'
import { useStopAll } from '@/data/act'
import { BOT } from '@/data/drafts'
import { useSource, useWorld } from '@/data/source'
import { countsOf, isAllStopped } from '@/data/views'
import type { World } from '@/data/world'
import { BAR } from '@/look/bar-icons'
import { inBar, useLook } from '@/look/look'
import { Dots, InChat, Unsent } from '@/parts/bot-chat'
import { Between } from '@/parts/bubbles'
import { DemoTag } from '@/parts/chips'
import { Composer } from '@/parts/composer'
import { Doll, type Mood } from '@/parts/doll'
import { Floor } from '@/parts/floor'
import { Glass } from '@/parts/glass'
import { NO_TITLE, useEnds } from '@/parts/page'
import { Say } from '@/parts/say'
import { Sign } from '@/parts/sign'
import { Tap } from '@/parts/tap'
import { useWords } from '@/words'
import type { Words } from '@/words/en'
import { dayOf, moment } from '@/words/time'

const IOS = process.env.EXPO_OS === 'ios'
/** After so long without a word, the chat says when it goes on. */
const PAUSE = 60 * 60_000

/** How the bot stands: the face of its doll, a word, and what the user has to know before they write. */
function standing({ computer, bot, tasks }: World, t: Words, now: number): [Mood, string, string | null] {
  if (computer.is === 'gone') return ['sleep', t.mac.gone, t.home.goneWhy(moment(computer.lastAt, now))]
  if (bot.is === 'stopped') return ['down', t.bot.stopped, null]
  if (bot.is === 'working') return ['working', t.bot.works, null]
  const { working } = countsOf(tasks, now)
  return ['quiet', working > 0 ? t.home.working(working) : t.bot.idle, null]
}

export default function Bot() {
  const look = useLook()
  const t = useWords()
  const source = useSource()
  const world = useWorld()
  const stopAll = useStopAll()
  const focused = useIsFocused()
  const { bot, computer } = world
  const { items, drafts } = bot
  const here = computer.is === 'here'
  const atEnd = useRef(true)
  const { moves, toEnd, fromEnd } = useEnds(() => atEnd.current && toEnd(false))
  const [below, setBelow] = useState(false)
  const now = Date.now()
  const [mood, stands, why] = standing(world, t, now)

  useEffect(() => {
    if (focused && bot.unread) source.readBot()
  }, [focused, bot.unread, source])

  // Whatever the user writes is shown to them, also what they wrote behind the big button.
  const mine = drafts.at(-1)?.id ?? items.findLast(({ kind }) => kind === 'said')?.id
  useLayoutEffect(() => {
    if (mine) atEnd.current = true
  }, [mine])

  const last = items.at(-1)
  const thinks = bot.is === 'working' && last?.kind !== 'answer' && !(last?.kind === 'step' && last.runs)

  // Who hears the screen gets a new answer once all of it is there.
  const told = useRef(last?.id)
  useEffect(() => {
    if (bot.is === 'working' || last?.kind !== 'answer' || last.id === told.current) return
    told.current = last.id
    if (focused) AccessibilityInfo.announceForAccessibility(last.text)
  }, [bot.is, last, focused])

  const head = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }} accessible accessibilityRole="header">
      <Doll mood={mood} size={36} />
      <View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <Say size="strong" numberOfLines={1} most={1.2}>
            {t.bot.name}
          </Say>
          <DemoTag />
        </View>
        <Say size="small" soft numberOfLines={1} most={1.2} testID="bot-stands">
          {stands}
        </Say>
      </View>
    </View>
  )
  return (
    <>
      {IOS ? (
        <>
          <Stack.Title>{NO_TITLE}</Stack.Title>
          <Stack.Toolbar placement="left">
            <Stack.Toolbar.View hidesSharedBackground>{head}</Stack.Toolbar.View>
          </Stack.Toolbar>
        </>
      ) : (
        <Stack.Title asChild>{head}</Stack.Title>
      )}
      <Stack.Toolbar placement="right" tintColor={look.text} backgroundColor={look.card}>
        <Stack.Toolbar.Button
          icon={BAR.stop}
          accessibilityLabel={t.stop.button}
          {...inBar(look, !here || isAllStopped(world))}
          onPress={stopAll}
        />
      </Stack.Toolbar>
      <Floor
        {...moves}
        onScroll={({ nativeEvent }) => {
          atEnd.current = fromEnd(nativeEvent) < 60
          setBelow(!atEnd.current)
        }}
        scrollEventThrottle={64}
        contentContainerStyle={{ gap: 14, flexGrow: 1, justifyContent: 'flex-end' }}
        floor={
          <View style={{ gap: 8 }}>
            {below && (
              <View style={{ alignItems: 'center' }} pointerEvents="box-none">
                <Tap onPress={() => toEnd()} accessibilityLabel={t.bot.toEnd} style={{ borderRadius: 22 }}>
                  <Glass
                    style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Sign name="down" size={20} />
                  </Glass>
                </Tap>
              </View>
            )}
            <Composer
              place={BOT}
              testID="say"
              hint={t.bot.say}
              quick={bot.is === 'working' || !here ? [] : t.bot.quick}
              onSend={(text, files) => source.say(text, files)}
            />
          </View>
        }
      >
        {items.length === 0 && drafts.length === 0 && (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <Doll mood="listen" size={150} alive />
            <Say soft centred>
              {t.bot.empty}
            </Say>
          </View>
        )}
        {items.map((item, n) => {
          const before = items[n - 1]
          const later = !before || item.at - before.at > PAUSE || dayOf(item.at) !== dayOf(before.at)
          return (
            <View key={item.id} style={{ gap: 14 }}>
              {later && <Between>{moment(item.at, now)}</Between>}
              <InChat item={item} />
            </View>
          )
        })}
        {drafts.map((draft) => (
          <Unsent
            key={draft.id}
            draft={draft}
            onAgain={() => source.sayAgain(draft.id)}
            onDrop={() => source.takeBack(draft.id)}
          />
        ))}
        {thinks && <Dots label={t.bot.thinks} />}
        {why && <Between>{why}</Between>}
      </Floor>
    </>
  )
}
