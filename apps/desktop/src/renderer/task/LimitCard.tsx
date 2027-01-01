import { CONTINUE, EFFORT_NAMES, FAMILY_NAMES, type Settings } from '@vecdo/protocol'
import { useState } from 'react'
import { BudgetField } from '../accounts/BudgetField.tsx'
import { budgetEnded } from '../accounts/plan.ts'
import { leftLabel } from '../composer/choice.ts'
import { leavesKeys } from '../composer/cursor.ts'
import { modelName } from '../new-conversation/plan.ts'
import { AccountTile, Button, CheckBox, KeyMark } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import styles from './LimitCard.module.css'
import { goesOnWith, type LimitMove, limitTitle, movesTo } from './moving.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What is left of an account that could go on, amber when it is little. */
const Left = ({ text, low }: { text: string; low: boolean }) => (
  <span className={styles.left} data-low={low || undefined}>
    {text}
  </span>
)

/**
 * Above the composer when a limit stopped this chat or tasks that it split off: who goes on, also of another agent, and
 * which of them move. They go on with what they were doing, like with Continue. At the end of the budget of an API key the
 * user can change it right there, and then the task goes on with the same key.
 */
export function LimitCard({
  state,
  settings,
  move,
  onClose,
}: {
  state: EngineState
  settings: Settings
  move: LimitMove
  onClose: () => void
}) {
  const [to, setTo] = useState(move.to[0]?.account.id ?? '')
  const [left, setLeft] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [budgeting, setBudgeting] = useState(false)
  const chosen = move.to.find(({ account }) => account.id === to) ?? move.to[0]
  const moving = chosen ? movesTo(move, chosen.account) : []
  const going = moving.filter(({ chatId }) => !left.includes(chatId))
  const { key } = move
  const ended = key && budgetEnded(key)
  const go = async () => {
    if (!chosen) return
    setBusy(true)
    setProblem(null)
    const { account } = chosen
    const results = await Promise.allSettled(
      going.map((one) => {
        const { model, effort } = goesOnWith(one, account, settings) ?? chosen
        const turn = { id: crypto.randomUUID(), chatId: one.chatId, accountId: account.id, model, effort }
        return state.client.request('turn.start', { ...turn, text: CONTINUE })
      }),
    )
    setBusy(false)
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) setProblem(messageOf(failed.reason))
  }
  return (
    <section className={styles.card} aria-label="Go on with another account" {...leavesKeys}>
      <div className={styles.top}>
        <p className={styles.title}>{limitTitle(move)}</p>
        <button type="button" className={styles.later} onClick={onClose}>
          Not now
        </button>
      </div>
      {ended && (
        <p className={styles.heading} title={ended.more}>
          {ended.text}
        </p>
      )}
      {move.to.length > 0 && <p className={styles.heading}>Go on with</p>}
      <fieldset className={styles.accounts} aria-label="Go on with">
        {move.to.map(({ account, model, effort }) => (
          <label key={account.id} className={styles.account}>
            <input
              type="radio"
              name="limit-account"
              className={styles.choice}
              value={account.id}
              checked={account.id === chosen?.account.id}
              onChange={() => setTo(account.id)}
            />
            <AccountTile account={account} />
            <span className={styles.name}>{account.label}</span>
            {account.kind === 'key' && <KeyMark />}
            <span className={styles.quiet}>
              {[
                `${FAMILY_NAMES[account.family]}${account.kind === 'key' ? ' API' : ''}`,
                modelName(account, model),
                effort && EFFORT_NAMES[effort],
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <Left {...leftLabel(account, model)} />
          </label>
        ))}
      </fieldset>
      {moving.length > 1 && (
        <>
          <p className={styles.heading}>What moves</p>
          <div className={styles.tasks}>
            {moving.map(({ chatId, name, account }) => (
              <div key={chatId} className={styles.task}>
                <CheckBox
                  checked={!left.includes(chatId)}
                  label={name}
                  onChange={(on) => setLeft(on ? left.filter((id) => id !== chatId) : [...left, chatId])}
                />
                <span className={styles.name}>{name}</span>
                <span className={styles.quiet}>{account ? `stopped on ${account.label}` : ''}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {problem && <p className={styles.problem}>{problem}</p>}
      {key && budgeting ? (
        <BudgetField
          client={state.client}
          account={key}
          onClose={(saved) => {
            setBudgeting(false)
            if (saved) setTo(key.id)
          }}
        />
      ) : (
        <div className={styles.bottom}>
          <span className={styles.quiet}>
            {!chosen
              ? ''
              : moving.some(({ account }) => account && account.family !== chosen.account.family)
                ? 'Another agent goes on from the notes, the files and the branch.'
                : 'It goes on in the same conversation.'}
          </span>
          {key && (
            <Button
              look="secondary"
              aria-label={`Change the budget for ${key.label}`}
              onClick={() => setBudgeting(true)}
            >
              Change the budget
            </Button>
          )}
          {chosen && (
            <Button disabled={busy || going.length === 0} onClick={() => void go()}>
              {going.length > 1 ? `Move ${going.length} and go on` : 'Go on'}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
