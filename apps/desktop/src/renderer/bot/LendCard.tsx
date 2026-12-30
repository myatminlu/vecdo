import { useContext, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import styles from './LearnedLine.module.css'
import { useSaying } from './LearnedLine.tsx'
import { Lending } from './lending.ts'
import { loginName } from './mentions.ts'
import { untilWord } from './plan.ts'

/**
 * In the chat of Vecdo Bot: a login that the user told it to use although less is left there than is kept for them, as
 * the owner chose it on 2026-12-23. What it says is from the engine as it is now, nothing from the bot, and only the
 * press of its button lends the login, which the app signs. It ends by itself when the limit of the login resets.
 */
export function LendCard({ accountId, text }: { accountId: string; text: string }) {
  const here = useContext(Lending)
  const { busy, problem, say } = useSaying()
  const [declined, setDeclined] = useState(false)
  if (!here) return <p className={styles.line}>{text}</p>
  const login = here.find(accountId)
  if (!login) return <p className={styles.line}>The account of this card is no longer ticked for Vecdo Bot.</p>
  const { left, lentUntil } = login
  // Two logins may have one name, so the card says which of them it is, as the list of "@" does.
  const label = loginName(login)
  if (lentUntil) {
    return (
      <section className={styles.card} aria-label={`${label} is lent`}>
        <p className={styles.title}>
          Vecdo Bot may use all of {label} until {untilWord(lentUntil)}
        </p>
        {problem && <p className={styles.problem}>{problem}</p>}
        <div className={styles.foot} data-copy="skip">
          <Button look="ghost" disabled={busy} onClick={() => say(() => here.lend(accountId, null))}>
            Take back
          </Button>
        </div>
      </section>
    )
  }
  const until = login.lend?.until
  if (!until) return <p className={styles.line}>Nothing is lent on {label}: you keep what the settings say.</p>
  if (declined) {
    return (
      <p className={styles.line}>
        {here.keep}% of {label} stays kept for you.{' '}
        <Button look="ghost" onClick={() => setDeclined(false)}>
          Show it again
        </Button>
      </p>
    )
  }
  const title = `Let Vecdo Bot use what is kept for you on ${label}?`
  const rows = [
    ['Left now', `${left === null ? 'Not known' : `${Math.floor(left)}%`} · you keep ${here.keep}% of every account`],
    ['Until', `${untilWord(until)}, when its limit resets. Then ${here.keep}% is kept again.`],
    ['Only', 'This account. The others stay as they are, and never an API key.'],
  ]
  return (
    <section className={styles.card} aria-label={title}>
      <span className={styles.asks}>Lend it?</span>
      <p className={styles.title}>{title}</p>
      <dl className={styles.rows}>
        {rows.map(([name, words]) => (
          <div key={name} className={styles.row}>
            <dt className={styles.name}>{name}</dt>
            <dd className={styles.text}>{words}</dd>
          </div>
        ))}
      </dl>
      <p className={styles.text}>If you need this account yourself before then, nothing may be left.</p>
      {problem && <p className={styles.problem}>{problem}</p>}
      <div className={styles.foot} data-copy="skip">
        <Button look="ghost" disabled={busy} onClick={() => setDeclined(true)}>
          Keep my {here.keep}%
        </Button>
        <Button
          disabled={busy || !here.on}
          title={here.on ? undefined : 'Vecdo Bot is off'}
          onClick={() => say(() => here.lend(accountId, until))}
        >
          Use it until {untilWord(until)}
        </Button>
      </div>
    </section>
  )
}
