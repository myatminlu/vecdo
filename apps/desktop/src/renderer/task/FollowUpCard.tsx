import type { FollowUp } from '@vecdo/protocol'
import { useContext, useState } from 'react'
import iconClock from '../assets/icon-clock.svg'
import { Button, Icon } from '../parts/parts.tsx'
import styles from './FollowUpCard.module.css'
import { dueWords, FollowUps, fieldOf, followUpState, timeOfField } from './follow-ups.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * What an agent looks at again later, where it planned it in the chat: when, what it may do, and Edit, Start now and
 * Cancel while it waits. `onOpen`: on the page Automations, where its name opens the chat.
 */
export function FollowUpCard({
  block,
  task,
  onOpen,
}: {
  block: Pick<FollowUp, 'id' | 'title' | 'dueAt' | 'onlyReads'>
  task?: string
  onOpen?: () => void
}) {
  const here = useContext(FollowUps)
  const [editing, setEditing] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const followUp = here?.list.find(({ id }) => id === block.id)
  const state = followUp && followUpState(followUp)
  const act = (work: Promise<unknown> | undefined) =>
    work?.then(
      () => setProblem(null),
      (error: unknown) => setProblem(messageOf(error)),
    )
  return (
    <section className={styles.card} aria-label={`Follow-up: ${block.title}`}>
      <div className={styles.top}>
        <span className={styles.icon}>
          <Icon src={iconClock} size={16} />
        </span>
        <div className={styles.text}>
          {onOpen ? (
            <button type="button" className={styles.opens} onClick={onOpen}>
              {block.title}
            </button>
          ) : (
            <span className={styles.title}>{block.title}</span>
          )}
          <span className={state?.tone === 'bad' ? styles.bad : state?.tone === 'good' ? styles.good : styles.state}>
            {[
              state?.words ?? dueWords(block.dueAt),
              task,
              block.onlyReads ? 'only reads and reports' : 'asks before it changes something',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
        {followUp && state?.open && !editing && (
          <div className={styles.buttons} data-copy="skip">
            <Button look="ghost" onClick={() => void act(here?.change({ id: block.id, cancelled: true }))}>
              Cancel
            </Button>
            <Button look="secondary" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button look="secondary" onClick={() => void act(here?.start(block.id).then(() => onOpen?.()))}>
              Start now
            </Button>
          </div>
        )}
      </div>
      {followUp && editing && (
        <Edit
          followUp={followUp}
          onClose={() => setEditing(false)}
          onSave={(changes) => {
            setEditing(false)
            void act(here?.change({ id: block.id, ...changes }))
          }}
        />
      )}
      {problem && <p className={styles.problem}>{problem}</p>}
    </section>
  )
}

/** When it looks again, and what it does then. */
function Edit({
  followUp,
  onSave,
  onClose,
}: {
  followUp: FollowUp
  onSave: (changes: { dueAt: number; prompt: string }) => void
  onClose: () => void
}) {
  const [when, setWhen] = useState(() => fieldOf(followUp.dueAt))
  const [prompt, setPrompt] = useState(followUp.prompt)
  const dueAt = timeOfField(when)
  const ready = dueAt !== null && prompt.trim() !== ''
  return (
    <form
      className={styles.edit}
      data-copy="skip"
      onSubmit={(event) => {
        event.preventDefault()
        if (dueAt !== null && ready) onSave({ dueAt, prompt: prompt.trim() })
      }}
      onKeyDown={(event) => event.key === 'Escape' && onClose()}
    >
      <input
        type="datetime-local"
        className={styles.when}
        aria-label="When"
        value={when}
        onChange={(event) => setWhen(event.target.value)}
      />
      <textarea
        className={styles.prompt}
        aria-label="What to do then"
        rows={4}
        maxLength={8000}
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
      />
      <div className={styles.buttons}>
        <Button look="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready}>
          Save
        </Button>
      </div>
    </form>
  )
}
