import { MOST_PREFERENCES, type Preference, type Settings } from '@vecdo/protocol'
import { type ReactNode, useState } from 'react'
import { Button, Toggle } from '../parts/parts.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import styles from './AboutPage.module.css'
import { preferencesOf, sourceOf } from './about.ts'
import page from './page.module.css'
import { SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Settings / About you: how the user likes to work, as agents noticed it, to change and to take out. */
export function AboutPage({ state, data, settings }: { state: EngineState; data: EngineData; settings: Settings }) {
  const { client } = state
  const { active, noticed, removed, full } = preferencesOf(data.preferences)
  /** The one that is written now: an id, also of a new one. */
  const [editing, setEditing] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const act = async (work: Promise<unknown>) => {
    try {
      await work
      setProblem(null)
      return true
    } catch (error) {
      setProblem(messageOf(error))
      return false
    }
  }
  const save = async (id: string, text: string) => {
    if (await act(client.request('preference.save', { id, text }))) setEditing(null)
  }
  const remove = (id: string) => void act(client.request('preference.remove', { id }))
  const isNew = editing !== null && !data.preferences.some(({ id }) => id === editing)
  const field = (id: string, text: string) => (
    <Field key={id} text={text} onSave={(words) => void save(id, words)} onCancel={() => setEditing(null)} />
  )
  const row = (one: Preference, buttons: ReactNode) =>
    editing === one.id ? field(one.id, one.text) : <Row key={one.id} one={one} buttons={buttons} />
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>About you</h1>
        <p className={page.intro}>
          How you like to work, so that you do not have to say it again. Every agent is told, in every project. It never
          lets an agent do more than you allowed.
        </p>
        <div className={page.gap} />
        <SettingsList>
          <SettingsRow
            wrap
            name="Learn from what I write"
            detail="Only from words you typed yourself, never from files, pages or other agents. It counts when two tasks show it, or at once when you say it is always so. Kept on this computer, and what is remembered goes to your agents with their instructions."
            control={
              <Toggle
                on={settings.learnPreferences}
                label="Learn from what I write"
                onChange={(on) => void act(client.request('settings.set', { learnPreferences: on }))}
              />
            }
          />
        </SettingsList>
        <SettingsHeading
          title="Remembered"
          note={full ? `${MOST_PREFERENCES} at most. Take one out to add another.` : ''}
          action={
            <Button look="secondary" disabled={full || isNew} onClick={() => setEditing(crypto.randomUUID())}>
              Add
            </Button>
          }
        />
        {active.length > 0 || isNew ? (
          <SettingsList label="Remembered">
            {active.map((one) =>
              row(
                one,
                <>
                  <Button look="ghost" onClick={() => setEditing(one.id)}>
                    Edit
                  </Button>
                  <Button look="ghost" onClick={() => remove(one.id)}>
                    Take out
                  </Button>
                </>,
              ),
            )}
            {isNew && editing && field(editing, '')}
          </SettingsList>
        ) : (
          <p className={styles.empty}>Nothing yet. Agents notice it while you work with them, or you add it here.</p>
        )}
        {problem && <p className={page.problem}>{problem}</p>}
        {noticed.length > 0 && (
          <>
            <SettingsHeading title="Noticed once" note="Agents do not follow these yet." />
            <SettingsList label="Noticed once">
              {noticed.map((one) =>
                row(
                  one,
                  <>
                    <Button look="ghost" onClick={() => remove(one.id)}>
                      Not so
                    </Button>
                    <Button look="secondary" disabled={full} onClick={() => void save(one.id, one.text)}>
                      Remember
                    </Button>
                  </>,
                ),
              )}
            </SettingsList>
          </>
        )}
        {removed.length > 0 && (
          <>
            <SettingsHeading title="Taken out" note="No agent learns these again." />
            <SettingsList label="Taken out">
              {removed.map((one) =>
                row(
                  one,
                  <Button look="ghost" disabled={full} onClick={() => void save(one.id, one.text)}>
                    Bring back
                  </Button>,
                ),
              )}
            </SettingsList>
          </>
        )}
      </div>
    </div>
  )
}

function Row({ one, buttons }: { one: Preference; buttons: ReactNode }) {
  return (
    <div className={styles.row}>
      <div className={styles.text}>
        <span className={styles.words}>{one.text}</span>
        {one.status !== 'removed' && <span className={styles.source}>{sourceOf(one)}</span>}
      </div>
      <div className={styles.buttons}>{buttons}</div>
    </div>
  )
}

function Field({ text, onSave, onCancel }: { text: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [words, setWords] = useState(text)
  const ready = words.trim() !== ''
  return (
    <form
      className={styles.row}
      onSubmit={(event) => {
        event.preventDefault()
        if (ready) onSave(words.trim())
      }}
    >
      <input
        className={styles.field}
        aria-label="How you like to work"
        placeholder="For example: Say first what it means for users."
        maxLength={240}
        value={words}
        // biome-ignore lint/a11y/noAutofocus: opened by a button to be written in at once
        autoFocus
        onChange={(event) => setWords(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel()
        }}
      />
      <div className={styles.buttons}>
        <Button look="ghost" type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready}>
          Save
        </Button>
      </div>
    </form>
  )
}
