import type { EngineClient } from '@vecdo/client'
import type { Account } from '@vecdo/protocol'
import { useId, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import styles from './BudgetField.module.css'
import { budgetMeans, FIRST_BUDGET, typedBudget } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * The budget of an API key for a month, which the user changes right where it stands. Only they do, as the owner decided
 * on 2026-12-28: as far as it nobody is asked for money any more, so under the field stands what it means now. Return
 * saves it, and Esc leaves it as it was.
 */
export function BudgetField({
  client,
  account,
  onClose,
}: {
  client: Pick<EngineClient, 'request'>
  account: Account
  /** `saved`: the engine has the new budget. */
  onClose: (saved: boolean) => void
}) {
  const means = useId()
  const [typed, setTyped] = useState(String(account.budget ?? FIRST_BUDGET))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const budget = typedBudget(typed)
  const save = async () => {
    if (busy || budget === null) return
    setBusy(true)
    setProblem(null)
    try {
      await client.request('account.change', { id: account.id, budget })
      onClose(true)
    } catch (error) {
      setProblem(messageOf(error))
      setBusy(false)
    }
  }
  return (
    <form
      className={styles.budget}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <span className={styles.line}>
        <span className={styles.field}>
          <span className={styles.quiet}>$</span>
          <input
            className={styles.digits}
            inputMode="decimal"
            aria-label={`Monthly budget of ${account.label}, in US dollars`}
            aria-describedby={means}
            aria-invalid={budget === null}
            value={typed}
            // biome-ignore lint/a11y/noAutofocus: the field opens because the user wants to type into it
            autoFocus
            onFocus={(event) => event.target.select()}
            onChange={(event) => {
              setTyped(event.target.value)
              setProblem(null)
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              onClose(false)
            }}
          />
        </span>
        <span className={styles.quiet}>a month</span>
        <span className={styles.buttons}>
          <Button look="ghost" onClick={() => onClose(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || budget === null}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </span>
      </span>
      <span id={means} className={problem ? styles.problem : styles.means} role={problem ? 'alert' : undefined}>
        {problem ?? budgetMeans(account, budget) ?? 'How much it may spend in a month, in US dollars.'}
      </span>
    </form>
  )
}
