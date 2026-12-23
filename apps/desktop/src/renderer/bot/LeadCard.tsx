import { useContext } from 'react'
import { Button } from '../parts/parts.tsx'
import { HandOvers } from './hand-overs.ts'
import styles from './LearnedLine.module.css'
import { useSaying } from './LearnedLine.tsx'

/**
 * In the chat of Vecdo Bot: the tasks that the user asked it to lead, as the owner chose it on 2026-12-23. All of it is
 * from the engine's data and nothing from the bot, and only the press of its button hands them over, which the app signs.
 */
export function LeadCard({ workspaceIds, text }: { workspaceIds: readonly string[]; text: string }) {
  const here = useContext(HandOvers)
  const { busy, problem, say } = useSaying()
  if (!here) return <p className={styles.line}>{text}</p>
  const tasks = workspaceIds.flatMap((id) => here.find(id) ?? [])
  const open = tasks.filter(({ led }) => led === 'no')
  const back = tasks.filter(({ led }) => led === 'taken')
  const [one] = tasks
  if (!one) return <p className={styles.line}>The tasks to hand over are gone or archived.</p>
  const many = tasks.length > 1
  const title =
    open.length > 0
      ? `Let Vecdo Bot lead ${open.length > 1 ? `these ${open.length} tasks` : 'this task'}?`
      : `Vecdo Bot leads ${many ? 'these tasks' : 'this task'} now`
  const all = (of: typeof tasks, to: boolean) => say(() => Promise.all(of.map(({ id }) => here.hand(id, to))))
  return (
    <section className={styles.card} aria-label={title}>
      {open.length > 0 && <span className={styles.asks}>Hand over?</span>}
      <p className={styles.title}>{title}</p>
      <dl className={styles.rows}>
        {tasks.map(({ id, name, project, led }) => (
          <div key={id} className={styles.row}>
            <dt className={styles.name}>Task</dt>
            <dd className={styles.text}>
              {name}, in {project}
              {led !== 'no' && open.length > 0 && ' (led already)'}
            </dd>
          </div>
        ))}
        <div className={styles.row}>
          <dt className={styles.name}>It may</dt>
          <dd className={styles.text}>
            {here.answering
              ? 'Go on with it, write to it, and answer what can be undone.'
              : 'Go on with it and write to it. Its questions stay yours.'}{' '}
            Money, passwords, releases and the main branch stay yours.
          </dd>
        </div>
        <div className={styles.row}>
          <dt className={styles.name}>Until</dt>
          <dd className={styles.text}>You take it back, here or in the menu of the task.</dd>
        </div>
      </dl>
      {problem && <p className={styles.problem}>{problem}</p>}
      <div className={styles.foot} data-copy="skip">
        {back.length > 0 && (
          <Button look="ghost" disabled={busy} onClick={() => all(back, false)}>
            Take back
          </Button>
        )}
        {open.length > 0 && (
          <Button
            disabled={busy || !here.on}
            title={here.on ? undefined : 'Vecdo Bot is off'}
            onClick={() => all(open, true)}
          >
            Hand over
          </Button>
        )}
      </div>
    </section>
  )
}
