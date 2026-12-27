import type { AppAsk, AppSettings } from '@vecdo/protocol'
import { useContext, useEffect, useRef, useState } from 'react'
import { setAppearance, useAppearance } from '../appearance/prefs.ts'
import { bridge } from '../engine.ts'
import { setNotePrefs, useNotePrefs } from '../notify/prefs.ts'
import { Button } from '../parts/parts.tsx'
import { setKeepKeyboard, useKeepKeyboard } from '../settings/keyboard.ts'
import { setSpelling, useSpelling } from '../settings/spelling.ts'
import { useUpdates } from '../state/updates.ts'
import {
  AppAsked,
  type AppNow,
  type Did,
  didOf,
  keepDid,
  routeOf,
  settingsAfter,
  settingsBefore,
  standsNow,
  updateApp,
  updateState,
} from './app-asked.ts'
import styles from './LearnedLine.module.css'

/** How this app is now, and what changes that. */
function useAppNow(): [AppNow, (change: AppSettings) => void] {
  const [appearance, notes] = [useAppearance(), useNotePrefs()]
  const [spelling, keepKeyboard] = [useSpelling(), useKeepKeyboard()]
  const now = { appearance, notes, spelling, keepKeyboard, autoUpdate: useUpdates()?.auto ?? null }
  const change = (settings: AppSettings) => {
    const next = settingsAfter(now, settings)
    const { theme, text, lessMotion, notifications, autoUpdate } = settings
    if (theme !== undefined || text !== undefined || lessMotion !== undefined) setAppearance(next.appearance)
    if (notifications) setNotePrefs(next.notes)
    if (settings.spelling !== undefined) setSpelling(next.spelling)
    if (settings.keepKeyboard !== undefined) setKeepKeyboard(next.keepKeyboard)
    if (autoUpdate !== undefined) bridge?.updates.auto(autoUpdate)
  }
  return [now, change]
}

/**
 * In the chat of Vecdo Bot: what it asks of the app itself, because the user wrote so. It is done as they see it, without
 * anything to press, and once in each app: a place opens in front of them unless they do something else meanwhile, a
 * setting changes with Undo, and the app updates itself once the bot has answered. The words are those of the engine.
 */
export function AppAskedLine({ id, at, ask, text }: { id: string; at: number; ask: AppAsk; text: string }) {
  const here = useContext(AppAsked)
  const [now, change] = useAppNow()
  const status = useUpdates()
  const [did, setDid] = useState(() => didOf(id))
  const stands = standsNow(ask, at, did, Date.now())
  const keep = (next: Did) => {
    keepDid(id, next)
    setDid(next)
  }
  const does = () => {
    if (ask.do === 'open') {
      keep({ at: Date.now() })
      here?.go(routeOf(ask.place))
    } else if (ask.do === 'settings') {
      keep({ at: Date.now(), before: settingsBefore(now, ask.settings) })
      change(ask.settings)
    } else if (bridge && status) {
      keep({ at: Date.now(), from: status.version })
      void updateApp(ask.when, bridge.updates)
    }
  }
  const isThere = ask.do !== 'open' || here?.isThere(ask.place) !== false
  // Before the app is known, like how it stands with updates, nothing is done and nothing is written down as done.
  const isReady =
    here !== null && isThere && (ask.do === 'open' ? here.mayOpen() : ask.do !== 'update' || (!here.works && !!status))
  const doing = useRef(does)
  doing.current = does
  const goes = stands === 'itself' && isReady
  useEffect(() => {
    // Also when React runs an effect twice, or the same chat shows in two places.
    if (goes && !didOf(id)) doing.current()
  }, [goes, id])

  const undo = () => {
    if (!did?.before) return
    keep({ ...did, undone: true })
    change(did.before)
  }
  const chip = ask.do === 'open' ? 'Open' : did?.undone ? 'Undone' : did ? 'Done' : 'Asked'
  const state =
    ask.do === 'update' && did?.from
      ? updateState(status, did.from)
      : !isThere
        ? 'It is not there any more.'
        : stands === 'button' && ask.do !== 'open'
          ? 'Not done in this app.'
          : null
  return (
    <div className={styles.line}>
      <span className={styles.chip}>{chip}</span>
      <span className={styles.words}>
        {text}
        {state && <span className={styles.state}> {state}</span>}
      </span>
      {here && (
        <span className={styles.back} data-copy="skip">
          {ask.do === 'open' && isThere && (
            <Button look="ghost" onClick={() => here.go(routeOf(ask.place))}>
              Open
            </Button>
          )}
          {ask.do === 'settings' && did?.before && !did.undone && (
            <Button look="ghost" title="Gives back what was set before" onClick={undo}>
              Undo
            </Button>
          )}
          {ask.do !== 'open' && stands === 'button' && (
            <Button look="ghost" onClick={does}>
              Do it here
            </Button>
          )}
        </span>
      )}
    </div>
  )
}
