import { VOICE_QUIET_SECONDS, type VoiceKeyState, type VoiceSettings } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import type { VoiceKey } from '../../shared/voice.ts'
import { bridge } from '../engine.ts'
import { Menu } from '../parts/Menu.tsx'
import { Button, Toggle } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import { onMac } from '../where.ts'
import page from './page.module.css'
import { Choice, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import { setSpelling, useSpelling } from './spelling.ts'
import styles from './VoicePage.module.css'
import { KEY_PAGE, KEY_TERMS, keyLine, MINUTES_A_DAY, minutesLabel, TALK_WAITS, todayLabel } from './voice.ts'

/** Without what Electron writes before an error of the app itself. */
const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']*': (\w*Error: )?/,
    '',
  )

/**
 * Settings › Voice and spelling: the user's own key of Google AI Studio, what the microphone does with it, and the
 * checker of the words that they write, which needs no key and sends nothing.
 */
export function VoicePage({ state, voice }: { state: EngineState; voice: VoiceSettings }) {
  const [problem, setProblem] = useState<string | null>(null)
  const change = (changes: Partial<VoiceSettings>) => {
    setProblem(null)
    state.client.request('settings.set', { voice: changes }).catch((error: unknown) => setProblem(messageOf(error)))
  }
  const [menu, setMenu] = useState<'minutes' | 'wait' | null>(null)
  const minutesButton = useRef<HTMLButtonElement>(null)
  const waitButton = useRef<HTMLButtonElement>(null)
  const [today, setToday] = useState<number | null>(null)
  useEffect(() => {
    let gone = false
    const look = () =>
      void state.client.request('voice.today', {}).then(
        ({ seconds }) => !gone && setToday(seconds),
        () => {},
      )
    look()
    window.addEventListener('focus', look)
    return () => {
      gone = true
      window.removeEventListener('focus', look)
    }
  }, [state.client])
  const spelling = useSpelling()
  const pick = (does: () => void) => () => {
    setMenu(null)
    does()
  }
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Voice and spelling</h1>
        <p className={page.intro}>
          Speak instead of typing, with your own key of Google AI Studio. The microphone is open only while its button
          is on.
        </p>
        <SettingsHeading title="Google AI Studio" />
        <SettingsList>
          <KeyRow />
          <SettingsRow
            name="A free or a paid key"
            detail="With a free key, Google may use what it gets to improve its products, and people may read it: what you say, and in Talk also what it reads of your tasks. Not with a key that has billing."
            wrap
            control={
              <Button look="secondary" onClick={() => void bridge?.open(KEY_TERMS)}>
                Terms ↗
              </Button>
            }
          />
        </SettingsList>
        <SettingsHeading title="Dictate" />
        <SettingsList>
          <SettingsRow
            name="Dictate into the message box"
            detail="What you say becomes text in the box, in English, Burmese and 86 other languages. You send it."
            wrap
            control={
              <Toggle
                on={voice.dictate}
                label="Dictate into the message box"
                onChange={(dictate) => change({ dictate })}
              />
            }
          />
          <SettingsRow
            name="Tidy what I say"
            detail="Leaves out “um” and what you take back while you speak. What you say about the text itself, like “make it shorter”, is then done to it and not written down. Off, every word stays as you said it."
            wrap
            control={<Toggle on={voice.tidy} label="Tidy what I say" onChange={(tidy) => change({ tidy })} />}
          />
        </SettingsList>
        <SettingsHeading title="Talk" />
        <SettingsList>
          <SettingsRow
            name="Talk about my tasks"
            detail="Ask how they go, start a new one, tell one more, or stop it. What it reads of them to answer you goes to Google too, and so does what you set for how agents talk to you. Permissions, deleting, money and passwords are never answered by voice."
            wrap
            control={<Toggle on={voice.talk} label="Talk about my tasks" onChange={(talk) => change({ talk })} />}
          />
          <SettingsRow
            name="Before it does something"
            detail="It shows the exact words first, longer ones for longer. Say or press Cancel, and nothing happens. It waits while it cannot hear you, and while Vecdo is not in front of you."
            wrap
            control={
              <Choice
                ref={waitButton}
                label={TALK_WAITS.find(({ wait }) => wait === voice.wait)?.label ?? ''}
                open={menu === 'wait'}
                onClick={() => setMenu(menu === 'wait' ? null : 'wait')}
              />
            }
          />
        </SettingsList>
        <SettingsHeading title="Both" />
        <SettingsList>
          <SettingsRow
            name="The names of my work"
            detail="Sends the names of your projects and tasks to Google with your voice, so that it hears them right."
            wrap
            control={<Toggle on={voice.names} label="The names of my work" onChange={(names) => change({ names })} />}
          />
          <SettingsRow
            name="At most in a day"
            detail={`${today === null ? '' : `${todayLabel(today)}. `}The microphone also closes after ${VOICE_QUIET_SECONDS} quiet seconds, and when you lock the computer.`}
            wrap
            control={
              <Choice
                ref={minutesButton}
                label={minutesLabel(voice.minutesADay)}
                open={menu === 'minutes'}
                onClick={() => setMenu(menu === 'minutes' ? null : 'minutes')}
              />
            }
          />
          {onMac && (
            <SettingsRow
              name="Who else can listen"
              detail="macOS counts every program that Vecdo starts as Vecdo, so the guard closes the microphone for the commands of agents. In a project with Full access nothing does, nor for a command that you let run outside the guard."
              wrap
              control={null}
            />
          )}
        </SettingsList>
        {menu === 'wait' && (
          <Menu
            anchor={waitButton}
            align="right"
            sections={[
              {
                key: 'wait',
                searched: false,
                rows: TALK_WAITS.map(({ wait, label }) => ({
                  ...{ key: label, name: label, selected: wait === voice.wait },
                  onPick: pick(() => change({ wait })),
                })),
              },
            ]}
            onClose={() => setMenu(null)}
          />
        )}
        {menu === 'minutes' && (
          <Menu
            anchor={minutesButton}
            align="right"
            sections={[
              {
                key: 'minutes',
                searched: false,
                rows: MINUTES_A_DAY.map((minutesADay) => ({
                  ...{ key: String(minutesADay), name: minutesLabel(minutesADay) },
                  selected: minutesADay === voice.minutesADay,
                  onPick: pick(() => change({ minutesADay })),
                })),
              },
            ]}
            onClose={() => setMenu(null)}
          />
        )}
        {problem && <p className={page.problem}>{problem}</p>}
        <SettingsHeading title="Spelling" />
        <SettingsList>
          <SettingsRow
            name="Underline English words that are not right"
            detail={`Click one with the right button and pick the right word. The checker of ${onMac ? 'macOS' : 'this computer'} does it, without AI, and nothing you write is sent.`}
            wrap
            control={<Toggle on={spelling} label="Underline English words that are not right" onChange={setSpelling} />}
          />
        </SettingsList>
      </div>
    </div>
  )
}

/** Google is asked about a key, also while the user is on another page meanwhile. */
let asking: Promise<VoiceKeyState> | null = null

/** The key: pasted once, asked about, and from then on only its last letters show. */
function KeyRow() {
  const [key, setKey] = useState<VoiceKey | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const [said, setSaid] = useState<VoiceKeyState | null>(null)
  const [busy, setBusy] = useState<'save' | 'remove' | null>(asking && 'save')
  const [problem, setProblem] = useState<string | null>(null)
  const voice = bridge?.voice
  useEffect(() => {
    let gone = false
    const look = async () => {
      const before = asking
      const state = await before?.catch(() => null)
      const now = await bridge?.voice.key()
      if (gone || !now) return
      setKey(now)
      if (!before) return
      if (state) setSaid(state)
      setBusy(null)
    }
    void look()
    return () => {
      gone = true
    }
  }, [])
  if (!voice) return null
  const give = async (value: string | null) => {
    if (busy) return
    setBusy(value === null ? 'remove' : 'save')
    setProblem(null)
    setSaid(null)
    try {
      const given = voice.setKey(value)
      if (value !== null) asking = given
      const state = await given
      setSaid(state)
      // One that Google refuses stays in the field, where it can be looked at and changed.
      if (state.state !== 'refused') setTyped(null)
      setKey(await voice.key())
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      asking = null
      setBusy(null)
    }
  }
  const asks = key?.hint === null || typed !== null
  const line = problem ?? (busy === 'save' ? 'Asking Google…' : key && keyLine(key, said, bridge?.platform ?? 'darwin'))
  return (
    <SettingsRow
      name="API key"
      marks={key?.hint ? <span className={styles.end}>…{key.hint}</span> : undefined}
      detail={<span className={problem || said?.state === 'refused' ? styles.refused : undefined}>{line ?? ' '}</span>}
      wrap
      control={
        <span className={page.rowActions}>
          {asks ? (
            <>
              <Button look="ghost" onClick={() => void bridge?.open(KEY_PAGE)}>
                Get a key ↗
              </Button>
              <input
                className={styles.key}
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label="API key"
                placeholder="Paste your key"
                value={typed ?? ''}
                disabled={busy !== null}
                onChange={(event) => setTyped(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && typed?.trim()) void give(typed)
                  if (event.key === 'Escape') setTyped(null)
                }}
              />
              <Button disabled={busy !== null || !typed?.trim()} onClick={() => typed && void give(typed)}>
                {busy === 'save' ? 'Checking…' : 'Save'}
              </Button>
            </>
          ) : (
            key && (
              <>
                <Button look="secondary" disabled={busy !== null} onClick={() => setTyped('')}>
                  Replace
                </Button>
                <Button look="secondary" disabled={busy !== null} onClick={() => void give(null)}>
                  {busy === 'remove' ? 'Removing…' : 'Remove'}
                </Button>
              </>
            )
          )}
        </span>
      }
    />
  )
}
