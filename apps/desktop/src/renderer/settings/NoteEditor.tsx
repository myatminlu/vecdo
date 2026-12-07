import type { EngineClient } from '@vecdo/client'
import { useEffect, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import styles from './NoteEditor.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The longest note the engine keeps. */
const MOST = 50_000

/**
 * A note that agents follow, like the rules for all projects: a box to write in, kept with Save. The engine gives a
 * change to agents with their next message.
 */
export function NoteEditor({
  client,
  projectId,
  name,
  label,
  placeholder,
}: {
  client: EngineClient
  /** Without it, a note for all projects. */
  projectId?: string
  name: 'rules.md' | 'style.md'
  label: string
  placeholder: string
}) {
  /** What the engine has, `null` while it is read. */
  const [saved, setSaved] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const scope = projectId ? { projectId } : {}

  // biome-ignore lint/correctness/useExhaustiveDependencies: the scope is made of the project
  useEffect(() => {
    let gone = false
    setSaved(null)
    setDone(false)
    setProblem(null)
    client.request('context.read', scope).then(
      (files) => {
        if (gone) return
        const found = files.find((file) => file.name === name)?.text ?? ''
        setSaved(found)
        setText(found)
      },
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client, projectId, name])

  const save = async () => {
    setSaving(true)
    setProblem(null)
    try {
      const file = await client.request('context.write', { ...scope, name, text })
      setSaved(file.text)
      setText(file.text)
      setDone(true)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setSaving(false)
    }
  }

  const changed = saved !== null && text !== saved
  return (
    <div className={styles.note}>
      <textarea
        className={styles.text}
        aria-label={label}
        value={text}
        placeholder={saved === null && !problem ? 'Reading…' : placeholder}
        disabled={saved === null}
        maxLength={MOST}
        onChange={(event) => {
          setText(event.target.value)
          setDone(false)
        }}
      />
      <div className={styles.foot}>
        {problem ? (
          <span className={styles.problem}>{problem}</span>
        ) : (
          <span className={styles.status}>
            {done && !changed ? 'Saved. Agents follow it from their next message.' : changed ? 'Not saved yet.' : ''}
          </span>
        )}
        <Button look="secondary" disabled={!changed || saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  )
}
