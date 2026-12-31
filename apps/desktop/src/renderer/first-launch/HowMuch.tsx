import { CheckBox } from '../parts/parts.tsx'
import { Risk, StillYours, Ways } from '../permission/FullPermission.tsx'
import { knowsFullPermission } from '../permission/plan.ts'
import styles from './FirstLaunch.module.css'
import type { AskBefore } from './plan.ts'
import type { Here } from './useHere.ts'

/**
 * Whether agents ask, and the risk of what is chosen, in the words of Settings: it is read here before Start. Nothing is
 * chosen beforehand, so nobody has full permission who did not say so.
 */
export function HowMuch({
  settings,
  way,
  askBefore,
  onWay,
  onAskBefore,
}: {
  /** `null` until the engine said them. */
  settings: Here['settings']
  /** `null` until the user said it. */
  way: 'full' | 'ask' | null
  askBefore: AskBefore
  onWay: (way: 'full' | 'ask') => void
  onAskBefore: (askBefore: AskBefore) => void
}) {
  // Nothing of it before the engine said what it knows, so that nothing changes under the hand of the user.
  if (!settings) return null
  const knows = knowsFullPermission(settings)
  return (
    <>
      {knows && <Ways among={['ask', 'full']} value={way} recommended onChange={onWay} />}
      {knows && way === 'full' && (
        <>
          <Risk projects={[]} />
          <StillYours settings={{ answerAfter: settings.answerAfter, askBefore }} />
        </>
      )}
      {(!knows || way === 'ask') && <AskList askBefore={askBefore} onChange={onAskBefore} />}
    </>
  )
}

function AskList({ askBefore, onChange }: { askBefore: AskBefore; onChange: (askBefore: AskBefore) => void }) {
  return (
    <>
      <p className={styles.or}>Ask me before an agent</p>
      <div className={styles.askList}>
        <div className={styles.askRow}>
          <Ask text="Deletes files or data" alwaysOn />
          <Ask
            text="Pushes, merges or deploys"
            checked={askBefore.push}
            onChange={(push) => onChange({ ...askBefore, push })}
          />
        </div>
        <div className={styles.askRow}>
          <Ask
            text="Publishes something"
            checked={askBefore.publish}
            onChange={(publish) => onChange({ ...askBefore, publish })}
          />
          {/* Spending money is always asked, so it cannot be turned off, like deleting. */}
          <Ask text="Spends money" alwaysOn />
        </div>
      </div>
      <p className={styles.note}>
        Everything else runs without asking. Agents read anything but passwords and keys, and reset a database on this
        computer without asking: Vecdo tells you what went. Settings › When to ask says what they may do.
      </p>
    </>
  )
}

function Ask({
  text,
  checked = true,
  alwaysOn = false,
  onChange,
}: {
  text: string
  checked?: boolean
  alwaysOn?: boolean
  onChange?: (checked: boolean) => void
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: CheckBox is the input of this label
    <label className={styles.ask}>
      <CheckBox checked={alwaysOn || checked} disabled={alwaysOn} onChange={onChange} />
      <span className={styles.askText}>{text}</span>
      {alwaysOn && <span className={styles.alwaysOn}>Always on</span>}
    </label>
  )
}
