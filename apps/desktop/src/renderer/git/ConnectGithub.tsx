import { Left, Since } from '../accounts/SigningIn.tsx'
import iconSend from '../assets/icon-arrow-up.svg'
import iconSearch from '../assets/icon-search.svg'
import iconShield from '../assets/icon-shield-16.svg'
import { Icon, StateMark } from '../parts/parts.tsx'
import styles from './ConnectGithub.module.css'
import type { GithubHere } from './useGithub.ts'

/**
 * What connecting GitHub is for, and what agents can do with it from then on. It stands above the button, so that it is
 * read before the press and not after it. `who`: who works, like "Claude".
 */
export function GithubWhy({ who }: { who: string }) {
  return (
    <ul className={styles.why}>
      <li>
        <Icon src={iconSearch} />
        <span>
          <b>Your projects there appear here.</b> You search them, and take one with a press.
        </span>
      </li>
      <li>
        <Icon src={iconSend} />
        <span>
          <b>{who} can send its work there.</b> You decide what becomes part of your project.
        </span>
      </li>
      <li>
        <Icon src={iconShield} colour="var(--status-waiting)" />
        <span>
          <b>It can then also read your private projects there.</b> GitHub gives this permission only for all of them at
          once, to read and to change them. You take it back on GitHub, in Settings&nbsp;›&nbsp;Applications.
        </span>
      </li>
    </ul>
  )
}

/** What stands above it, wherever it is: before the press, while Vecdo gets the code, and once the code is there. */
export function githubWords({ connecting }: Pick<GithubHere, 'connecting'>): { title: string; text: string } {
  if (!connecting)
    return {
      title: 'Connect GitHub',
      text: 'You do it once, in your browser. Vecdo never sees your password.',
    }
  return connecting.step === 'waits' && connecting.code
    ? {
        title: 'Paste this code in your browser',
        text: 'GitHub asks for it once. Vecdo never sees your password.',
      }
    : {
        title: 'Connecting GitHub',
        text: 'Vecdo gets what GitHub needs. A code stands here after that.',
      }
}

/** The words of the button that the user presses while the code stands there. */
export const copyLabel = ({ opened }: Pick<GithubHere, 'opened'>) =>
  opened ? 'Copy and open it again' : 'Copy and open GitHub'

/** How far connecting GitHub is: its tool comes, or the code that the user enters on its page. */
export function GithubSteps({ github: { connecting, problem } }: { github: GithubHere }) {
  if (!connecting) return null
  const { step, since, part, code } = connecting
  if (step !== 'waits' || !code)
    return (
      <div className={styles.gets} role="status">
        <StateMark is="works" />
        <span className={styles.getsText}>
          {step === 'gets' ? (
            <>
              Getting GitHub’s own tool, <Since at={since} />
            </>
          ) : (
            'One moment…'
          )}
          {part !== null && <Bar part={part} />}
        </span>
      </div>
    )
  return (
    <>
      <div className={styles.code}>
        <output className={styles.letters} aria-label="Code to enter on GitHub">
          {code.code}
        </output>
        <span className={styles.left}>
          <Left until={code.until} />
        </span>
      </div>
      <p className={styles.note} role="status">
        Waiting for GitHub, <Since at={since} />. Its page says “GitHub CLI”: that is GitHub’s own tool, which Vecdo
        uses.
      </p>
      <p className={styles.note}>Never share this code, and never enter one that somebody sent you.</p>
      {problem && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </>
  )
}

/** How far a download is, from 0 to 1. */
export function Bar({ part }: { part: number }) {
  const percent = Math.round(Math.min(1, Math.max(0, part)) * 100)
  return (
    <div className={styles.bar} role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <div className={styles.done} style={{ width: `${percent}%` }} />
    </div>
  )
}
