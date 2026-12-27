import type { FollowUp } from '@vecdo/protocol'
import { useContext, useState } from 'react'
import iconClock from '../assets/icon-clock.svg'
import iconMore from '../assets/icon-more.svg'
import { Button, Icon } from '../parts/parts.tsx'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import styles from './FollowUpCard.module.css'
import { dueWords, FollowUps, fieldOf, followUpState, timeOfField } from './follow-ups.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * What an agent looks at again later, where it planned it in the chat: when, what it may do, and Edit, Start now and
 * Cancel while it waits. One that only reads is Vecdo's to do and asks nothing of the user, as they chose on 2026-12-23:
 * in the chat it is one quiet line, with the same in its menu. `onOpen`: on the page Automations, where its name opens
 * the chat, and where each is a card.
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
  const rowMenu = useRowMenu(180)
  const followUp = here?.list.find(({ id }) => id === block.id)
  const state = followUp && followUpState(followUp)
  const act = (work: Promise<unknown> | undefined) =>
    work?.then(
      () => setProblem(null),
      (error: unknown) => setProblem(messageOf(error)),
    )
  const cancel = () => void act(here?.change({ id: block.id, cancelled: true }))
  const start = () => void act(here?.start(block.id).then(() => onOpen?.()))
  const edit = followUp && editing && (
    <Edit
      followUp={followUp}
      onClose={() => setEditing(false)}
      onSave={(changes) => {
        setEditing(false)
        void act(here?.change({ id: block.id, ...changes }))
      }}
    />
  )
  const wrong = problem && <p className={styles.problem}>{problem}</p>
  if (block.onlyReads && !onOpen) {
    return (
      <section className={styles.quiet} aria-label={`Follow-up: ${block.title}`}>
        <div className={styles.line}>
          <span className={styles.lineIcon}>
            <Icon src={iconClock} size={14} />
          </span>
          <p className={styles.words}>
            Vecdo checks <span className={styles.name}>{block.title}</span> ·{' '}
            <span className={toneOf(state?.tone)}>{state?.words ?? dueWords(block.dueAt)}</span>
          </p>
          {followUp && state?.open && !editing && (
            <button
              type="button"
              className={styles.more}
              aria-label="What to do with this check"
              aria-haspopup="menu"
              aria-expanded={rowMenu.openKey !== null}
              data-copy="skip"
              onClick={(event) =>
                rowMenu.open(
                  block.id,
                  [
                    { key: 'now', name: 'Check now', onPick: start },
                    { key: 'edit', name: 'Edit…', onPick: () => setEditing(true) },
                    { key: 'cancel', name: 'Cancel it', onPick: cancel },
                  ],
                  event.currentTarget,
                )
              }
            >
              <Icon src={iconMore} size={14} />
            </button>
          )}
        </div>
        {rowMenu.menu}
        {edit}
        {wrong}
      </section>
    )
  }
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
          <span className={toneOf(state?.tone)}>
            {[
              state?.words ?? dueWords(block.dueAt),
              task,
              block.onlyReads ? 'only reads and reports' : 'may change something, like any message',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
        {followUp && state?.open && !editing && (
          <div className={styles.buttons} data-copy="skip">
            <Button look="ghost" onClick={cancel}>
              Cancel
            </Button>
            <Button look="secondary" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button look="secondary" onClick={start}>
              Start now
            </Button>
          </div>
        )}
      </div>
      {edit}
      {wrong}
    </section>
  )
}

/** How the words of its state look. */
const toneOf = (tone: 'quiet' | 'good' | 'bad' | undefined) =>
  tone === 'bad' ? styles.bad : tone === 'good' ? styles.good : styles.state

/** When it looks again, and what it does then. */
function Edit({
  followUp,
  onSave,
  onClose,
}: {
  followUp: FollowUp
  onSave: (changes: { dueAt?: number; prompt: string }) => void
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
        // The time only when it was changed: one that is due now and waits for its chat stays due.
        const later = when === fieldOf(followUp.dueAt) || dueAt === null ? {} : { dueAt }
        if (ready) onSave({ ...later, prompt: prompt.trim() })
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
