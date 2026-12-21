import type { EngineClient } from '@vecdo/client'
import type { BotNote } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import { noteName } from '../bot/plan.ts'
import { Button } from '../parts/parts.tsx'
import styles from './MemoryEditor.module.css'
import { SettingsHeading } from './rows.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The longest note the engine keeps. */
const MOST = 60_000

/**
 * The notes of Vecdo Bot: what it remembers, its todo list and its plans, which are its own words. The user reads,
 * changes and empties them. What it knows of the tasks is not here: the engine makes that from its database.
 */
export function BotNotes({ client }: { client: EngineClient }) {
  const [notes, setNotes] = useState<BotNote[] | null>(null)
  const [name, setName] = useState('memory')
  /** What the user typed into the note that shows, `null` while it is as the engine has it. */
  const [typed, setTyped] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let gone = false
    client.request('bot.notes', {}).then(
      (found) => !gone && setNotes(found),
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client])

  const shown = notes?.find((note) => note.name === name)
  const saved = shown?.text ?? ''
  const text = typed ?? saved
  const changed = typed !== null && typed !== saved
  const names = [...new Set(['memory', 'todo', ...(notes ?? []).map((note) => note.name)])]

  const show = (next: string) => {
    if (next === name) return
    setName(next)
    setTyped(null)
    setDone(false)
    setProblem(null)
    // It may have written meanwhile.
    client.request('bot.notes', {}).then(setNotes, () => {})
  }
  const write = async (words: string) => {
    setSaving(true)
    setProblem(null)
    try {
      setNotes(await client.request('bot.note', { name, text: words }))
      setTyped(null)
      setDone(true)
      // An emptied plan is gone.
      if (!words.trim() && name.startsWith('plans/')) setName('memory')
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <SettingsHeading title="Its notes" note="In its own words. You can change or empty them" />
      <div className={styles.card}>
        <div className={styles.tabs} role="tablist" aria-label="Notes of Vecdo Bot">
          {names.map((one) => (
            <button
              key={one}
              type="button"
              role="tab"
              aria-selected={one === name}
              className={one === name ? styles.tabActive : styles.tab}
              // What was typed and not saved stays until the user saves it or takes it back.
              disabled={changed && one !== name}
              onClick={() => show(one)}
            >
              {noteName(one)}
            </button>
          ))}
        </div>
        <textarea
          className={styles.text}
          aria-label={`${noteName(name)} of Vecdo Bot`}
          value={text}
          placeholder={notes === null && !problem ? 'Reading…' : 'Nothing yet.'}
          disabled={notes === null || saving}
          maxLength={MOST}
          onChange={(event) => {
            setTyped(event.target.value)
            setDone(false)
          }}
        />
        <div className={styles.foot}>
          {problem ? (
            <span className={styles.problem}>{problem}</span>
          ) : (
            <span className={styles.status}>
              {changed ? 'Not saved yet.' : done ? 'Saved. It reads it the next time it is woken.' : ''}
            </span>
          )}
          {changed && (
            <Button look="ghost" disabled={saving} onClick={() => setTyped(null)}>
              Take back
            </Button>
          )}
          {!changed && saved && (
            <Button look="ghost" disabled={saving} onClick={() => void write('')}>
              Empty it
            </Button>
          )}
          <Button look="secondary" disabled={!changed || saving} onClick={() => void write(text)}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </>
  )
}
