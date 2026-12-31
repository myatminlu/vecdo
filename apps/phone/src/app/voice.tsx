import { randomUUID } from 'expo-crypto'
import { Stack, useLocalSearchParams, useNavigation, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { AccessibilityInfo, Keyboard, View } from 'react-native'
import { BOT, setFiles, setUnsent, unsentAt, useUnsent } from '@/data/drafts'
import { useIsHere, useSource, useWorld } from '@/data/source'
import { answerTo } from '@/data/views'
import { BAR } from '@/look/bar-icons'
import { SIDE, useLook } from '@/look/look'
import { useMeant } from '@/look/meant'
import { Dots, Started } from '@/parts/bot-chat'
import { DemoTag } from '@/parts/chips'
import { Doll } from '@/parts/doll'
import { Floor } from '@/parts/floor'
import { Press } from '@/parts/press'
import { Rich } from '@/parts/rich'
import { Say } from '@/parts/say'
import { Along, Writing } from '@/parts/writing'
import { feel } from '@/phone/feel'
import { useWords } from '@/words'

const IOS = process.env.EXPO_OS === 'ios'
/** So long the user sees that their idea was kept, before the sheet closes by itself. */
const SEEN = 1500

/** Voice is not built yet, so nothing here looks as if it listened: it says so, and the user writes. */
function Writes() {
  const t = useWords()
  const here = useIsHere()
  const { text, files } = useUnsent(BOT)
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Doll mood={here ? 'quiet' : 'sleep'} size={64} />
        <View style={{ flex: 1 }}>
          <Say soft testID="no-voice">
            {t.voice.notYet}
          </Say>
          {!here && <Say soft>{t.bot.waits}</Say>}
        </View>
      </View>
      <Writing
        testID="voice-words"
        text={text}
        onText={(words) => setUnsent(BOT, { text: words })}
        hint={t.voice.hint}
        autoFocus
      />
      <Along files={files} onFiles={(change) => setFiles(BOT, change)} />
    </>
  )
}

/** What the bot says to it, where the user is. */
function Answer({ to, words }: { to: string; words: string }) {
  const t = useWords()
  const router = useRouter()
  const source = useSource()
  const { bot } = useWorld()
  const answer = answerTo(to, bot.items)
  const thinks = bot.is === 'working'
  const whole = thinks ? undefined : answer?.text
  useEffect(() => {
    if (bot.unread) source.readBot()
  }, [bot.unread, source])
  useEffect(() => {
    if (whole) AccessibilityInfo.announceForAccessibility(whole)
  }, [whole])
  return (
    <>
      <View style={{ alignItems: 'center', gap: 10 }}>
        <Doll mood={thinks ? 'working' : 'done'} size={108} alive />
        <Say soft centred numberOfLines={3}>
          {words}
        </Say>
        {!answer && <Dots label={t.bot.thinks} />}
      </View>
      {answer && (
        <View testID="bot-says">
          <Rich text={answer.text} />
        </View>
      )}
      {answer && answer.taskId !== null && <Started taskId={answer.taskId} before={router.back} />}
    </>
  )
}

function Kept() {
  const t = useWords()
  const router = useRouter()
  const navigation = useNavigation()
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(t.voice.kept)
    const seen = setTimeout(() => navigation.isFocused() && router.back(), SEEN)
    return () => clearTimeout(seen)
  }, [t, router, navigation])
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
      <Doll mood="done" size={130} />
      <Say size="sentence" centred testID="kept">
        {t.voice.kept}
      </Say>
    </View>
  )
}

interface PairProps {
  first: { label: string; onPress: () => void; testID: string }
  second: { label: string; onPress: () => void; testID: string }
  kind?: 'first' | 'other'
  off?: boolean
}

/** Two buttons, which take the place of two others or come where the big one was pressed. */
function Pair({ first, second, kind, off }: PairProps) {
  const isMeant = useMeant()
  return (
    <View style={{ paddingHorizontal: SIDE, gap: 4 }}>
      <Press wide {...{ ...first, kind, off }} onPress={() => isMeant() && first.onPress()} />
      <View style={{ alignItems: 'center' }}>
        <Press kind="quiet" {...{ ...second, off }} onPress={() => isMeant() && second.onPress()} />
      </View>
    </View>
  )
}

type Shown = { is: 'writes' } | { is: 'sent'; id: string; words: string } | { is: 'kept' }

/**
 * Behind the big button of the tabs: the user tells the bot something wherever they are, and reads there what it says.
 * What they do not send waits in its chat, where they write to it as well.
 */
export default function Voice() {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const { from } = useLocalSearchParams<{ from?: string }>()
  const source = useSource()
  const here = useIsHere()
  const { text, files } = useUnsent(BOT)
  const [shown, setShown] = useState<Shown>({ is: 'writes' })

  /** What the user wrote, once: whoever presses twice finds nothing any more. */
  const taken = () => {
    const wrote = unsentAt(BOT)
    const words = wrote.text.trim()
    const name = words || wrote.files[0]?.name
    if (!name) return null
    feel('done')
    Keyboard.dismiss()
    setUnsent(BOT, { text: '', files: [] })
    return { words, name, files: wrote.files }
  }
  const send = () => {
    const wrote = taken()
    if (!wrote) return
    const id = source.say(wrote.words, wrote.files)
    // The chat shows it where that is open already, and where it waits until the computer answers.
    if (from === 'bot') router.back()
    else if (!here) router.dismissTo('/bot')
    else setShown({ is: 'sent', id, words: wrote.name })
  }
  const keep = () => {
    const wrote = taken()
    if (!wrote) return
    source.add({ kind: 'idea', id: randomUUID(), text: wrote.name, project: null, files: wrote.files })
    setShown({ is: 'kept' })
  }
  return (
    <>
      {IOS && (
        <Stack.Toolbar placement="left" tintColor={look.text}>
          <Stack.Toolbar.Button icon={BAR.close} accessibilityLabel={t.close} onPress={() => router.back()} />
        </Stack.Toolbar>
      )}
      <Stack.Toolbar placement="right" tintColor={look.text} backgroundColor={IOS ? undefined : look.card}>
        <Stack.Toolbar.View hidesSharedBackground>
          <DemoTag />
        </Stack.Toolbar.View>
        <Stack.Toolbar.Button
          icon={BAR.bot}
          hidden={from === 'bot'}
          accessibilityLabel={t.voice.chat}
          onPress={() => router.dismissTo('/bot')}
        />
      </Stack.Toolbar>
      <Floor
        clear
        fills
        contentContainerStyle={{ gap: 16 }}
        floor={
          shown.is === 'writes' ? (
            <Pair
              key="writes"
              off={text.trim() === '' && files.length === 0}
              first={{ label: t.voice.send, onPress: send, testID: 'send-to-bot' }}
              second={{ label: t.voice.keep, onPress: keep, testID: 'keep-idea' }}
            />
          ) : shown.is === 'sent' ? (
            <Pair
              key="sent"
              kind="other"
              first={{ label: t.voice.more, onPress: () => setShown({ is: 'writes' }), testID: 'say-more' }}
              second={{ label: t.close, onPress: () => router.back(), testID: 'close' }}
            />
          ) : null
        }
      >
        {shown.is === 'writes' && <Writes />}
        {shown.is === 'sent' && <Answer to={shown.id} words={shown.words} />}
        {shown.is === 'kept' && <Kept />}
      </Floor>
    </>
  )
}
