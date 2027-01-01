import { useNavigation } from 'expo-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, AppState, View } from 'react-native'
import { useIsHere, useSource } from '@/data/source'
import type { Ask } from '@/data/world'
import { type Look, useLook } from '@/look/look'
import { useMeant } from '@/look/meant'
import { feel } from '@/phone/feel'
import { useWords } from '@/words'
import { OptionPicture, Picture } from './pictures'
import { Press } from './press'
import { Ring } from './ring'
import { Say } from './say'
import { shield } from './shield'
import { Sign } from './sign'
import { Tap } from './tap'

/** So long an answer waits before it goes, so that a wrong press is taken back. */
const HOLD = 4000

const ground = (look: Look) => (look.dark ? '#ffffff17' : '#ffffff')

/** What the user answers, held back for a moment. Whoever goes away meanwhile has answered, so it goes at once then. */
function useHeld(give: (text: string) => void) {
  const [held, setHeld] = useState<{ text: string; ms: number } | null>(null)
  const navigation = useNavigation()
  const waits = useRef<string | null>(null)
  const last = useRef(give)
  useEffect(() => {
    last.current = give
  })
  const [now] = useState(() => () => {
    const text = waits.current
    if (text === null) return
    waits.current = null
    setHeld(null)
    last.current(text)
  })
  useEffect(() => {
    const heard = AppState.addEventListener('change', (state) => state === 'background' && now())
    const left = navigation.addListener('blur', now)
    return () => {
      heard.remove()
      left()
      now()
    }
  }, [navigation, now])
  useEffect(() => {
    if (!held) return
    const timer = setTimeout(now, held.ms)
    return () => clearTimeout(timer)
  }, [held, now])
  return {
    held,
    /** Sends it without waiting any longer. */
    now,
    async pick(text: string) {
      if (waits.current !== null) return
      feel('pick')
      waits.current = text
      setHeld({ text, ms: HOLD })
      // Who hears the screen needs longer to find the button that takes it back.
      if (await AccessibilityInfo.isScreenReaderEnabled()) {
        setHeld((before) => before && { ...before, ms: 3 * HOLD })
      }
    },
    takeBack() {
      waits.current = null
      setHeld(null)
    },
  }
}

function Option({
  label,
  picture,
  held,
  off,
  onPress,
}: {
  label: string
  picture: Ask['options'][number]['picture']
  held: number | null
  off: boolean
  onPress: () => void
}) {
  const look = useLook()
  const chosen = held !== null
  // Pressed once more it is taken back, but not by a second tap, nor by who goes on tapping.
  const isMeant = useMeant()
  return (
    <Tap
      testID="option"
      disabled={off}
      onPress={() => isMeant() && onPress()}
      accessibilityState={{ selected: chosen, disabled: off }}
      style={{
        ...{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 58, borderRadius: 18 },
        ...{ paddingVertical: 8, paddingLeft: picture ? 10 : 18, paddingRight: 14 },
        backgroundColor: chosen ? look.ember : ground(look),
      }}
    >
      {picture && <OptionPicture name={picture} height={48} />}
      <Say size="strong" colour={chosen ? look.onEmber : look.text} style={{ flex: 1 }}>
        {label}
      </Say>
      {chosen && <Ring key={held} ms={held} colour={look.onEmber} />}
    </Tap>
  )
}

interface AnswersProps {
  ask: Ask
  onAnswered?: () => void
  /** What stands below while nothing is chosen. A press there counts only when it `isMeant`. */
  children?: (isMeant: () => boolean) => ReactNode
}

/** Where a question is answered, on its own page and in its task. `key` it by the question, so that a new one begins anew. */
export function Answers({ ask, onAnswered, children }: AnswersProps) {
  const look = useLook()
  const t = useWords()
  const source = useSource()
  const here = useIsHere()
  const { held, pick, takeBack, now } = useHeld((text) => {
    feel('done')
    onAnswered?.()
    source.answer(ask.id, text)
  })
  // "Undo" and "Send now" take the place of what stands below the answers, and give it back. A second tap on one of them
  // does nothing to what comes there, but who picked the wrong answer and taps "Undo" in a hurry is heard.
  const isMeant = useMeant(held?.text)
  const dont = t.ask.dont
  useEffect(() => {
    if (held) AccessibilityInfo.announceForAccessibility(t.ask.goes(held.ms / 1000))
  }, [held, t])
  return (
    <View style={{ gap: 10 }}>
      {ask.picture && <Picture name={ask.picture} style={{ aspectRatio: 320 / 158 }} />}
      {(ask.checks || ask.files !== null) && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, paddingHorizontal: 2 }}>
          {ask.checks && <Fact sign="done" words={t.ask.checks(...ask.checks)} />}
          {ask.files !== null && <Fact sign="file" words={t.task.files(ask.files)} />}
        </View>
      )}
      {!here && <Fact sign="mac" words={t.home.gone} />}
      {ask.options.map(({ label, picture }) => (
        <Option
          key={label}
          {...{ label, picture }}
          held={held?.text === label ? held.ms : null}
          off={!here || (held !== null && held.text !== label)}
          onPress={() => (held ? takeBack() : pick(label))}
        />
      ))}
      {ask.onMac && <Fact sign="lock" words={t.ask.onMac} />}
      {ask.onMac && held && (
        <Option
          label={held.text}
          picture={null}
          held={held.ms}
          off={false}
          onPress={() => isMeant('stops') && takeBack()}
        />
      )}
      {held ? (
        <View style={{ flexDirection: 'row', gap: 10, paddingTop: 4 }}>
          <Press kind="other" label={t.undo} onPress={() => isMeant('stops') && takeBack()} testID="undo" />
          <View style={{ flex: 1 }}>
            <Press
              wide
              label={t.sendNow}
              onPress={() => {
                if (!isMeant()) return
                // The next question comes, and a second tap would answer that one.
                shield()
                now()
              }}
              testID="send-now"
            />
          </View>
        </View>
      ) : (
        <>
          {ask.onMac && (
            <View style={{ gap: 10, paddingTop: 4 }}>
              {ask.first ? (
                <Fact sign="done" words={t.ask.isFirst} colour={look.good} />
              ) : (
                <Press
                  wide
                  off={!here}
                  label={t.ask.putFirst}
                  onPress={() => isMeant() && source.putFirst(ask.id)}
                  testID="put-first"
                />
              )}
              <Press wide kind="other" off={!here} label={dont} onPress={() => isMeant() && pick(dont)} testID="dont" />
            </View>
          )}
          {children?.(isMeant)}
        </>
      )}
    </View>
  )
}

function Fact({ sign, words, colour }: { sign: 'done' | 'file' | 'lock' | 'mac'; words: string; colour?: string }) {
  const look = useLook()
  return (
    <View accessible style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
      <Sign name={sign} size={15} colour={colour ?? look.soft} />
      <Say size="side" colour={colour ?? look.soft} style={{ flexShrink: 1 }}>
        {words}
      </Say>
    </View>
  )
}
