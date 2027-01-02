import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, BackHandler, Keyboard, Modal, StyleSheet, View } from 'react-native'
import { FullWindowOverlay } from 'react-native-screens'
import { keep, useKept } from '@/data/kept'
import { useLook } from '@/look/look'
import { Doll } from '@/parts/doll'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { closeQuestions, hideInSwitcher } from '@/phone'
import { useWords } from '@/words'
import { howItAsks, isTheUser, since } from './ask'
import { tellUnread, wereClosed } from './question'
import { isLocked, LONGEST } from './when'

const IOS = process.env.EXPO_OS === 'ios'

interface Lock {
  /** `covered`: the app is out of sight, and nobody has looked yet whether it stays open. */
  is: 'open' | 'covered' | 'locked'
  open: () => void
}

/** Whether Vecdo is closed now, and how it is opened. All that is under it stays as it was. */
export function useLock(): Lock {
  const { lock } = useKept()
  const t = useWords()
  const [locked, setLocked] = useState(lock)
  const [covered, setCovered] = useState(false)
  const asks = useRef(false)

  const open = useCallback(async () => {
    if (asks.current) return
    asks.current = true
    try {
      // Who takes the passcode off a phone knows it. Without one, nothing is left that could ask, and nobody who may not
      // read this got further by it: the app opens, and its lock is off, as its settings then say.
      const nothingAsks = (await howItAsks()) === null
      if (nothingAsks) keep({ lock: false })
      if (nothingAsks || (await isTheUser(t, t.lock.why))) setLocked(false)
    } catch {
      // The system could not ask, like while another app does. The button is still there.
    } finally {
      asks.current = false
    }
  }, [t])

  useEffect(() => hideInSwitcher(lock), [lock])

  useEffect(() => {
    if (!lock) {
      setLocked(false)
      return tellUnread()
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let away = false
    const look = (asksToo: boolean) => {
      clearTimeout(timer)
      setCovered(false)
      const now = Date.now()
      if (!isLocked(since, now)) {
        since.left = null
        timer = setTimeout(() => look(true), (since.opened ?? now) + LONGEST - now)
        setLocked(false)
        return tellUnread()
      }
      Keyboard.dismiss()
      closeQuestions()
      wereClosed()
      setLocked(true)
      if (asksToo && AppState.currentState === 'active') open()
    }
    const heard = AppState.addEventListener('change', (state) => {
      // The question of the system who it is may itself put the app out of sight for a moment. Whoever says no to it is
      // not asked again at once, or they would never get out of it: then there is only the button.
      if (asks.current) return
      if (state === 'background') {
        away = true
        since.left ??= Date.now()
        // At once, so that nothing of the app is seen while it comes back and looks at the clock.
        setCovered(true)
        wereClosed()
      }
      if (state === 'active') {
        look(away)
        away = false
      }
    })
    // Once more after each answer, so that the longest time begins with it.
    look(locked)
    return () => {
      clearTimeout(timer)
      heard.remove()
    }
  }, [lock, locked, open])

  return { is: !lock ? 'open' : locked ? 'locked' : covered ? 'covered' : 'open', open }
}

/** What covers all of Vecdo while it is closed, also its sheets. Without `onOpen` it is only the ground. */
export function Closed({ onOpen }: { onOpen?: () => void }) {
  const look = useLook()
  const t = useWords()
  useEffect(() => {
    // Going back leaves Vecdo, and moves none of the pages that nobody sees now.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      BackHandler.exitApp()
      return true
    })
    return () => back.remove()
  }, [])
  const page = (
    <View
      accessibilityViewIsModal
      testID="locked"
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: look.ground, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 18 },
      ]}
    >
      {onOpen && (
        <>
          <Doll mood="sleep" size={150} />
          <Say size="sentence" centred>
            {t.lock.title}
          </Say>
          <Press label={t.lock.open} onPress={onOpen} testID="unlock" />
        </>
      )}
    </View>
  )
  // On the iPhone a sheet stands over all that React draws in the page below it.
  if (IOS) return <FullWindowOverlay>{page}</FullWindowOverlay>
  // On Android a question and a menu have windows of their own over all pages. The one of this stands over theirs too, and
  // while it is there, no key reaches a field below it.
  return (
    <>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: look.ground }]} />
      {onOpen && (
        <Modal animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={BackHandler.exitApp}>
          {page}
        </Modal>
      )}
    </>
  )
}
