import { EFFORT_NAMES } from '@vecdo/protocol'
import { useState } from 'react'
import type { Choice } from '../composer/choice.ts'
import { leavesKeys } from '../composer/cursor.ts'
import { modelName } from '../new-conversation/plan.ts'
import { AccountTile, Button, KeyMark } from '../parts/parts.tsx'
import styles from './LimitCard.module.css'

/**
 * Above the composer after the user picked another account, model or effort while the agent works: it goes on with it now,
 * once the step that runs is done, or after this answer.
 */
export function SwitchBar({
  choice,
  onSwitch,
  onLater,
}: {
  choice: Choice
  onSwitch: () => Promise<void>
  onLater: () => void
}) {
  const [switching, setSwitching] = useState(false)
  const { account, model, effort } = choice
  const name = [account.label, modelName(account, model), effort && EFFORT_NAMES[effort]].filter(Boolean).join(' · ')
  return (
    <section className={styles.switch} aria-label="Switch the account or model" {...leavesKeys}>
      <AccountTile account={account} />
      {account.kind === 'key' && <KeyMark />}
      <span className={styles.quiet} aria-live="polite">
        {switching ? `Switches to ${name} once the step that runs is done` : `Go on with ${name}`}
      </span>
      {!switching && (
        <>
          <Button look="secondary" onClick={onLater}>
            After this answer
          </Button>
          <Button
            onClick={() => {
              setSwitching(true)
              onSwitch().catch(() => setSwitching(false))
            }}
          >
            Switch now
          </Button>
        </>
      )}
    </section>
  )
}
