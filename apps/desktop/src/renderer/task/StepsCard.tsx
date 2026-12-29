import { type DidStep, howDone, type LeftStep, withHiddenShown } from '@vecdo/protocol'
import { useContext, useRef, useState } from 'react'
import { SetAside } from '../bot/aside.ts'
import line from '../bot/LearnedLine.module.css'
import { Button } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import { canUndo, KeptBackups } from '../settings/kept.ts'
import { UndoBackup } from '../settings/UndoBackup.tsx'
import styles from './StepsCard.module.css'
import {
  besideYes,
  firstLine,
  NOW,
  notDone,
  type SaysYes,
  type SendsYes,
  type StepNow,
  type StepsShown,
  stepNow,
  stepTitle,
  yesSays,
  yesToAll,
  yesToOne,
} from './steps-card.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const nameOf = (yes: SaysYes) => JSON.stringify(yes)

/** Whose step it is, which opens its task. */
function TaskOf({
  step: { workspaceId, task, project },
}: {
  step: Pick<LeftStep, 'workspaceId' | 'task' | 'project'>
}) {
  const here = useContext(SetAside)
  return (
    <button
      type="button"
      className={styles.task}
      title="Open this task"
      disabled={!here}
      data-shows
      onClick={() => here?.openTask(workspaceId)}
    >
      {project} · {task}
    </button>
  )
}

const Chip = ({ now }: { now: StepNow }) => (
  <span className={styles.chip} data-look={NOW[now].look}>
    {NOW[now].words}
  </span>
)

/**
 * What a task left out, told to the user once by Vecdo itself, as the owner asked on 2026-12-29: each step with its whole
 * command, why it was not done, and the one way that gets it done. Where a yes is enough, the button writes it for them in
 * this chat, as a reply to this message, so that it is about nothing else: it is the same as writing it. How a step stands
 * since then its card says itself, so that nobody says yes to what is done.
 */
export function StepsCard({
  shown,
  onYes,
}: {
  shown: StepsShown
  /** Without it, like in a task that is archived, there is no button. */
  onYes?: SendsYes | undefined
}) {
  const here = useContext(SetAside)
  /** What they said yes to here, until the engine says how it goes on: the steps, by their ids. */
  const [said, setSaid] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  /** Why the last one did not go, and which that was. */
  const [problem, setProblem] = useState<{ of: string; why: string } | null>(null)
  /** What did not go yet, with its id. */
  const trying = useRef<{ what: string; id: string } | null>(null)
  const { steps, asks } = shown
  const all = steps.map((step) => ({ step, now: stepNow(step, shown, here?.decisionOf(step.id)?.aside ?? null) }))
  const open = all.filter(({ now }) => now === 'open')
  const waits = open.filter(({ step }) => asks.includes(step.id) && !said.includes(step.id))
  const box = useMeant(JSON.stringify(waits.map(({ step }) => step.id)))
  const [first] = steps
  if (!first) return null
  const isOfOne = steps.every(({ chatId }) => chatId === first.chatId)
  const say = (yes: SaysYes, ids: string[]) => {
    if (!onYes || busy) return
    setBusy(true)
    setProblem(null)
    const what = nameOf(yes)
    if (trying.current?.what !== what) trying.current = { what, id: crypto.randomUUID() }
    onYes(yes, trying.current.id)
      .then(() => {
        trying.current = null
        setSaid((now) => [...now, ...ids])
      })
      .catch((error: unknown) => setProblem({ of: what, why: messageOf(error) }))
      .finally(() => setBusy(false))
  }
  /** Only the button of what did not go tries that again, so that nobody says yes to more than they pressed for. */
  const saysOf = (yes: SaysYes, says: string) => (problem?.of === nameOf(yes) ? 'Try again' : says)
  const these = waits.map(({ step }) => step)
  const toAll = yesToAll(shown, these)
  // Nothing of it is open any more: what became of each, on a line of its own.
  if (open.length === 0)
    return (
      <section className={styles.card} aria-label="What was left out">
        {all.map(({ step, now }) => (
          <div key={step.id} className={styles.head}>
            <Chip now={now} />
            <span className={styles.words}>{stepTitle(step.title)}</span>
            <TaskOf step={step} />
          </div>
        ))}
      </section>
    )
  const [only] = steps.length === 1 ? all : []
  return (
    <section ref={box} className={styles.card} aria-label="What was left out">
      <div className={styles.head}>
        <Chip now="open" />
        <span className={styles.title}>{only ? stepTitle(only.step.title) : notDone(open.length, steps.length)}</span>
        {isOfOne && <TaskOf step={first} />}
      </div>
      {all.map(({ step, now }, n) => (
        <div key={step.id} className={styles.step}>
          {!only && (
            <div className={styles.head}>
              {now !== 'open' && <Chip now={now} />}
              <span className={styles.title}>
                {n + 1}. {stepTitle(step.title)}
              </span>
              {!isOfOne && <TaskOf step={step} />}
            </div>
          )}
          {now === 'open' && (
            <>
              {step.detail !== null && <pre className={styles.command}>{withHiddenShown(step.detail)}</pre>}
              {step.folder !== undefined && <p className={styles.words}>It runs in the folder {step.folder}.</p>}
              <p className={styles.words}>Why: {step.why}</p>
              {step.by !== 'words' && <p className={styles.words}>{howDone(step.by)}</p>}
              {said.includes(step.id) && <p className={styles.words}>You said yes. Its task hears it now.</p>}
              {onYes && waits.length > 1 && waits.some((one) => one.step.id === step.id) && (
                <div className={styles.foot} data-copy="skip">
                  <Button look="ghost" disabled={busy} onClick={() => say(yesToOne(shown, step), [step.id])}>
                    {saysOf(yesToOne(shown, step), 'Yes to this one')}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      ))}
      {waits.length > 0 && (
        <div className={styles.foot} data-copy="skip">
          <span className={styles.beside}>{besideYes(shown, waits.length)}</span>
          {onYes && (
            <Button
              look="primary"
              disabled={busy}
              onClick={() =>
                say(
                  toAll,
                  these.map(({ id }) => id),
                )
              }
            >
              {saysOf(toAll, yesSays(steps, these))}
            </Button>
          )}
        </div>
      )}
      {problem && (
        <p role="alert" className={styles.problem} data-copy="skip">
          {problem.why}
        </p>
      )}
    </section>
  )
}

const DID = { done: 'Done', failed: 'It failed', ran: 'It ran' } as const

/**
 * A step that went on because the user had asked for it, where they had said so: what it was, whose, and Undo while what
 * Vecdo kept of it first is there.
 */
export function DidLine({ step }: { step: DidStep }) {
  const kept = useContext(KeptBackups)
  const [undoing, setUndoing] = useState(false)
  const { title, detail, ended, byWords, backupId } = step
  const backup = backupId === undefined ? undefined : kept?.list?.find(({ id }) => id === backupId)
  const how = ended === 'well' ? 'done' : ended === 'failed' ? 'failed' : 'ran'
  return (
    <div className={line.line}>
      <span className={styles.chip} data-look={NOW[how].look}>
        {DID[how]}
      </span>
      <div className={line.words}>
        {byWords && 'Because you asked for it: '}
        <b>{stepTitle(title)}</b> <TaskOf step={step} />
        {detail && <span className={`${line.thing} ${line.state}`}>{withHiddenShown(firstLine(detail))}</span>}
        {ended === null && (
          <span className={`${line.thing} ${line.state}`}>Vecdo cannot tell how it ended. Its task says more.</span>
        )}
        {ended === 'failed' && (
          <span className={`${line.thing} ${line.state}`}>
            Maybe it was not done, or only in part. Its task says more.
          </span>
        )}
        {backup?.status === 'undone' && <span className={`${line.thing} ${line.state}`}>Put back.</span>}
      </div>
      {backup && canUndo(backup, Date.now()) && (
        <span className={line.back} data-copy="skip">
          <Button look="ghost" onClick={() => setUndoing(true)}>
            Undo
          </Button>
        </span>
      )}
      {undoing && backup && <UndoBackup backup={backup} onClose={() => setUndoing(false)} />}
    </div>
  )
}
