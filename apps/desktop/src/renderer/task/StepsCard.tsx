import { askedWith, type DidStep, didSays, howDone, type LeftStep, withHiddenShown } from '@vecdo/protocol'
import { useContext, useId, useRef, useState } from 'react'
import iconAgain from '../assets/icon-arrow-down-12.svg'
import iconDropped from '../assets/icon-close-12.svg'
import iconClosed from '../assets/icon-dash-12.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconFailed from '../assets/icon-problem-12.svg'
import iconBack from '../assets/icon-reply-12.svg'
import iconNotDone from '../assets/icon-skipped-12.svg'
import iconGoes from '../assets/icon-sync-12.svg'
import iconRan from '../assets/icon-unknown-12.svg'
import { SetAside } from '../bot/aside.ts'
import line from '../bot/LearnedLine.module.css'
import { Button, Icon } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import { canUndo, KeptBackups } from '../settings/kept.ts'
import { UndoBackup } from '../settings/UndoBackup.tsx'
import styles from './StepsCard.module.css'
import {
  exactly,
  firstLine,
  NOW,
  notDone,
  SAID_YES,
  type SaysYes,
  type SendsYes,
  type StepNow,
  type StepsShown,
  stepNow,
  stepTitle,
  yesSays,
  yesToAll,
  yesToOne,
  yesWrites,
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

const MARKS: Record<StepNow | 'back', string> = {
  ...{ open: iconNotDone, goes: iconGoes, done: iconDone, failed: iconFailed },
  ...{ ran: iconRan, again: iconAgain, closed: iconClosed, dropped: iconDropped, back: iconBack },
}

/** How a step stands, as an icon in its colour. `back`: what it did was put back since. */
function Mark({ now, words = NOW[now].words }: { now: StepNow | 'back'; words?: string }) {
  return (
    <span className={styles.mark} data-look={NOW[now].look} role="img" aria-label={words} title={words}>
      <Icon src={MARKS[now]} size={14} colour="currentColor" />
    </span>
  )
}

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
  /** For a screen reader, which of the buttons that say the same is for which step. */
  const name = useId()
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
            <Mark now={now} />
            <span className={styles.words}>{stepTitle(step.title)}</span>
            <TaskOf step={step} />
          </div>
        ))}
      </section>
    )
  const [only] = steps.length === 1 ? all : []
  /** They said yes to it here, which its task hears now. */
  const isSaid = ({ id }: LeftStep) => said.includes(id)
  const title = only ? stepTitle(only.step.title) : notDone(open.length, steps.length)
  return (
    <section ref={box} className={styles.card} aria-label={`What was left out: ${title}`}>
      <div className={styles.head}>
        {only && isSaid(only.step) ? <Mark now="goes" words={SAID_YES} /> : <Mark now="open" />}
        <span className={styles.title}>{title}</span>
        {isOfOne && <TaskOf step={first} />}
      </div>
      {all.map(({ step, now }, n) => (
        <div key={step.id} className={styles.step}>
          {!only && (
            <div className={styles.head}>
              {now !== 'open' ? <Mark now={now} /> : isSaid(step) && <Mark now="goes" words={SAID_YES} />}
              <span id={`${name}-${n}`} className={styles.title}>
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
              {onYes && waits.length > 1 && waits.some((one) => one.step.id === step.id) && (
                <div className={styles.foot} data-copy="skip">
                  <Button
                    look="ghost"
                    disabled={busy}
                    aria-describedby={`${name}-${n}`}
                    onClick={() => say(yesToOne(shown, step), [step.id])}
                  >
                    {saysOf(yesToOne(shown, step), 'Yes to this one')}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      ))}
      {onYes && waits.length > 0 && (
        <div className={styles.foot} data-copy="skip">
          <span className={styles.beside}>{exactly(waits.length)}</span>
          <Button
            look="primary"
            disabled={busy}
            title={yesWrites(toAll.words, shown)}
            onClick={() =>
              say(
                toAll,
                these.map(({ id }) => id),
              )
            }
          >
            {saysOf(toAll, yesSays(steps, these))}
          </Button>
        </div>
      )}
      {/* The marks say it to the eye, and a screen reader hears it once, when it comes. */}
      <span role="status" className={styles.heard}>
        {said.length > 0 && SAID_YES}
      </span>
      {problem && (
        <p role="alert" className={styles.problem} data-copy="skip">
          {problem.why}
        </p>
      )}
    </section>
  )
}

/**
 * A step that went on because the user had asked for it, where they had said so: what it was, whose, by which words of
 * theirs, and Undo while what Vecdo kept of it first is there. How it ended its mark says.
 */
export function DidLine({ step }: { step: DidStep }) {
  const kept = useContext(KeptBackups)
  const [undoing, setUndoing] = useState(false)
  const { title, detail, ended, backupId } = step
  const backup = backupId === undefined ? undefined : kept?.list?.find(({ id }) => id === backupId)
  const said = askedWith(step)
  return (
    <div className={line.line}>
      {backup?.status === 'undone' ? (
        <Mark now="back" words={`${didSays(step)}. You put it back since.`} />
      ) : (
        <Mark now={ended === 'well' ? 'done' : (ended ?? 'ran')} words={didSays(step)} />
      )}
      <div className={line.words}>
        <b>{stepTitle(title)}</b> <TaskOf step={step} />
        {detail && (
          <span className={styles.ran} title={withHiddenShown(detail)}>
            {withHiddenShown(firstLine(detail))}
          </span>
        )}
        {said && <span className={`${line.thing} ${line.state}`}>You: {said}</span>}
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
