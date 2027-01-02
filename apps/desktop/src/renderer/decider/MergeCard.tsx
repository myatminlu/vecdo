import type { DeciderMerge, DeciderRun, MergeStep } from '@vecdo/protocol'
import iconBot from '../assets/icon-bot.svg'
import iconBranch from '../assets/icon-branch-14.svg'
import iconDecider from '../assets/icon-decider.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import { bridge } from '../engine.ts'
import { Icon } from '../parts/parts.tsx'
import styles from './Decider.module.css'
import { ciStoodIn, MERGE_STEP_NAMES, mergeHeadline, mergeOutcome, mergeReason, mergeSure, stepText } from './plan.ts'
import { type Rate, Rating } from './Rating.tsx'

/** How a step of a merge is going, as a mark: done, failed, could not run on GitHub, running or waiting. */
function StepMark({ state }: { state: MergeStep['state'] }) {
  if (state === 'ok') return <Icon src={iconDone} size={12} colour="var(--status-done)" />
  if (state === 'failed') return <Icon src={iconProblem} size={12} colour="var(--status-danger)" />
  if (state === 'not-run') return <span className={styles.stepNotRun} aria-hidden />
  if (state === 'running') return <span className={styles.stepRunning} aria-hidden />
  return <span className={styles.stepWaiting} aria-hidden />
}

/**
 * In the chat, a merge that the Decider decided, as the owner chose (4A): one card that shows each step while the engine
 * verifies it, then "Merged by the Decider" with why, or why it was left to the user. 👍 / 👎 like its other answers. Also
 * one that its task asked for while the user handed over everything (`unasked`), then with how it is taken back.
 */
export function MergeCard({ merge, run, onRate }: { merge: DeciderMerge; run: DeciderRun | null; onRate?: Rate }) {
  const sure = mergeSure(run)
  const why = mergeReason(run)
  const stoodIn = ciStoodIn(merge)
  const outcome = mergeOutcome(merge)
  return (
    <section className={styles.card} aria-label={`${mergeHeadline(merge)}: #${merge.number}`}>
      <div className={styles.top}>
        <span className={styles.mark}>
          <Icon src={merge.unasked ? iconBot : iconDecider} size={14} colour="var(--status-running)" />
          {mergeHeadline(merge)}
        </span>
        {merge.state === 'merged' && <span className={styles.badgeDone}>Merged</span>}
        {(merge.state === 'left' || merge.state === 'fixing') && (
          <span className={styles.badgeWaiting}>{merge.state === 'left' ? 'Left to you' : 'Fixing first'}</span>
        )}
        {sure && <span className={styles.badge}>{sure}</span>}
        {run?.council && <span className={styles.badge}>Questioned by its council</span>}
      </div>
      <div className={styles.pull}>
        <span className={styles.pullName}>
          <span className={styles.pullNumber}>#{merge.number}</span>
          <span className={styles.pullTitle}>{merge.title}</span>
        </span>
        <span className={styles.pullInto}>
          <Icon src={iconBranch} size={12} />
          {merge.head} → {merge.base}
        </span>
      </div>
      <ul className={styles.steps}>
        {merge.steps.map((step) => (
          <li key={step.kind} className={step.state === 'waiting' ? styles.stepQuiet : styles.step}>
            <span className={styles.stepIcon}>
              <StepMark state={step.state} />
            </span>
            <span className={styles.stepName}>{MERGE_STEP_NAMES[step.kind]}</span>
            <span
              className={
                step.state === 'failed'
                  ? styles.stepTextFailed
                  : step.state === 'not-run'
                    ? styles.stepTextNotRun
                    : styles.stepText
              }
            >
              {stepText(step)}
            </span>
          </li>
        ))}
      </ul>
      {stoodIn && <p className={styles.reason}>{stoodIn}</p>}
      {outcome && <p className={merge.state === 'merged' ? styles.reason : styles.left}>{outcome}</p>}
      {why && <p className={styles.reason}>Why: {why}</p>}
      <div className={styles.cardFoot}>
        {run && onRate && merge.state === 'merged' && <Rating run={run} options={[]} onRate={onRate} />}
        <button
          type="button"
          className={styles.openPull}
          onClick={() => (bridge ? void bridge.open(merge.url) : window.open(merge.url, '_blank', 'noopener'))}
        >
          Open on GitHub
        </button>
      </div>
    </section>
  )
}
