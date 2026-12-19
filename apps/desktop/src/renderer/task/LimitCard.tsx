import { CONTINUE, EFFORT_NAMES, FAMILY_NAMES, type Settings } from '@vecdo/protocol'
import { useState } from 'react'
import { leftLabel } from '../composer/choice.ts'
import { modelName } from '../new-conversation/plan.ts'
import { Button, CheckBox, Tile } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import styles from './LimitCard.module.css'
import { goesOnWith, type LimitMove } from './moving.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Above the composer when a limit stopped this chat or tasks that it split off: who goes on, also of another agent, and
 * which of them move. They go on with what they were doing, like with Continue.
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
  const chosen = move.to.find(({ account }) => account.id === to) ?? move.to[0]
  const going = move.stopped.filter(({ chatId }) => !left.includes(chatId))
  const names = [...new Set(move.stopped.flatMap(({ account }) => account?.label ?? []))]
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
    <section className={styles.card} aria-label="Go on with another account">
      <div className={styles.top}>
        <p className={styles.title}>{names.length > 0 ? `${names.join(' and ')} reached the limit` : 'At the limit'}</p>
        <button type="button" className={styles.later} onClick={onClose}>
          Not now
        </button>
      </div>
      <p className={styles.heading}>Go on with</p>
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
            <Tile name={account.label} family={account.family} />
            <span className={styles.name}>{account.label}</span>
            <span className={styles.quiet}>
              {[FAMILY_NAMES[account.family], modelName(account, model), effort && EFFORT_NAMES[effort]]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <span className={styles.left}>{leftLabel(account, model).text}</span>
          </label>
        ))}
      </fieldset>
      {move.stopped.length > 1 && (
        <>
          <p className={styles.heading}>What moves</p>
          <div className={styles.tasks}>
            {move.stopped.map(({ chatId, name, account }) => (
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
      <div className={styles.bottom}>
        <span className={styles.quiet}>
          {chosen && move.stopped.some(({ account }) => account && account.family !== chosen.account.family)
            ? 'Another agent goes on from the notes, the files and the branch.'
            : 'It goes on in the same conversation.'}
        </span>
        <Button disabled={busy || going.length === 0} onClick={() => void go()}>
          {going.length > 1 ? `Move ${going.length} and go on` : 'Go on'}
        </Button>
      </div>
    </section>
  )
}
