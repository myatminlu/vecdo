import type { ChatEvent } from '@vecdo/protocol'
import { useContext, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import styles from './LearnedLine.module.css'
import { useSaying } from './LearnedLine.tsx'
import { Switching, stillWaits } from './switching.ts'

type Switched = Extract<ChatEvent['event'], { type: 'tasks.switched' }>

/**
 * In the chat of Vecdo Bot: the tasks that go on with another login, model or effort because the user wrote so, on one
 * line with Undo, as the design of 2026-12-26 has it for what can be taken back. The words are those of the engine, and
 * which tasks still end their step is as it is now.
 */
export function SwitchedLine({
  id,
  said,
  text,
  warning,
  moved,
  not,
  back,
  undone,
}: Omit<Switched, 'type'> & { undone: boolean }) {
  const here = useContext(Switching)
  const { busy, problem, say } = useSaying()
  const [open, setOpen] = useState(false)
  const waiting = moved.filter(({ chatId, to }) => {
    const task = here?.find(chatId)
    return !!task && stillWaits(task.chat, to)
  })
  const isWaiting = (chatId: string) => waiting.some((one) => one.chatId === chatId)
  const nameOf = (chatId: string) => here?.find(chatId)?.name ?? 'A task that is gone'
  const chip = undone ? 'Undone' : moved.length === 0 ? 'Not done' : 'Done'
  return (
    <div className={styles.line}>
      <span className={styles.chip}>{chip}</span>
      <div className={styles.words}>
        {text}
        {warning && !undone && <span className={styles.thing}>{warning}</span>}
        {waiting.length > 0 && !undone && (
          <span className={styles.thing}>
            {`Not switched yet: ${waiting.length} still ${waiting.length === 1 ? 'ends its' : 'end their'} step, or ${waiting.length === 1 ? 'waits' : 'wait'} for you.`}
          </span>
        )}
        {said && <span className={`${styles.thing} ${styles.state}`}>{`You wrote: “${said}”`}</span>}
        {problem && <span className={`${styles.thing} ${styles.problem}`}>{problem}</span>}
        {open && (
          <ul className={styles.list}>
            {moved.map(({ chatId, from, to }) => (
              <li key={chatId}>
                {`${nameOf(chatId)}: ${here?.nameOf(from) ?? ''} → ${here?.nameOf(to) ?? ''}`}
                {isWaiting(chatId) && !undone && <span className={styles.state}> Not yet.</span>}
              </li>
            ))}
            {not.map(({ chatId, why }) => (
              <li key={chatId}>{`${nameOf(chatId)} ${why}`}</li>
            ))}
          </ul>
        )}
      </div>
      {here && (
        <span className={styles.back} data-copy="skip">
          <Button look="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Show each'}
          </Button>
          {moved.length > 0 && !back && !undone && (
            <Button
              look="ghost"
              disabled={busy}
              title="Each task gets back what it had, but those that were changed again since"
              onClick={() => say(() => here.back(id))}
            >
              Undo
            </Button>
          )}
        </span>
      )}
    </div>
  )
}
