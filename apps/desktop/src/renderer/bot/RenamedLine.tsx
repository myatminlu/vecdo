import type { ChatEvent } from '@vecdo/protocol'
import { useContext, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import styles from './LearnedLine.module.css'
import { useSaying } from './LearnedLine.tsx'
import { Switching } from './switching.ts'

type Renamed = Extract<ChatEvent['event'], { type: 'tasks.renamed' }>

/**
 * In the chat of Vecdo Bot: the tasks that have another name because the user asked for it, on one line with Undo. What
 * each is called now is as it is now, so "Undo" gives back only the names that nobody changed again since.
 */
export function RenamedLine({ renamed, text }: Pick<Renamed, 'renamed' | 'text'>) {
  const here = useContext(Switching)
  const { busy, problem, say } = useSaying()
  const [open, setOpen] = useState(false)
  const titleOf = (chatId: string) => here?.find(chatId)?.chat.title
  const back = renamed.filter(({ chatId, to }) => titleOf(chatId) === to)
  const undone = back.length === 0 && renamed.some(({ chatId, from }) => titleOf(chatId) === from)
  return (
    <div className={styles.line}>
      <span className={styles.chip}>{undone ? 'Undone' : 'Done'}</span>
      <div className={styles.words}>
        {text}
        {problem && <span className={`${styles.thing} ${styles.problem}`}>{problem}</span>}
        {open && (
          <ul className={styles.list}>
            {renamed.map(({ chatId, from, to }) => (
              <li key={chatId}>{`${from} → ${to}`}</li>
            ))}
          </ul>
        )}
      </div>
      {here && (
        <span className={styles.back} data-copy="skip">
          <Button look="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Show each'}
          </Button>
          {back.length > 0 && (
            <Button
              look="ghost"
              disabled={busy}
              title="Each task gets back its name, but those that were renamed again since"
              onClick={() =>
                say(() => here.rename(back.map(({ chatId, from, to }) => ({ id: chatId, title: from, from: to }))))
              }
            >
              Undo
            </Button>
          )}
        </span>
      )}
    </div>
  )
}
