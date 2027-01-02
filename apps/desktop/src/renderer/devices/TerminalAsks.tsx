import type { EngineClient } from '@vecdo/client'
import type { Confirmation } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../parts/parts.tsx'
import { askedTitle, isLong } from './plan.ts'
import styles from './TerminalAsks.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

type Asks = Pick<EngineClient, 'level' | 'request' | 'signFor' | 'wrote'>

/** The signature says exactly what the user granted: this request, as it came. */
async function answerFor(client: Asks, { id, method, params }: Confirmation, yes: boolean): Promise<void> {
  const proof = yes ? await client.signFor(method, params) : undefined
  await client.request('confirmation.answer', { id, yes, ...(proof ? { proof } : {}) })
}

/**
 * What `vecdo` in a terminal asked that grants something, on top of every screen: a card for each, with No and Yes. A
 * yes carries the signature of this app over exactly that request, so only an app that is accepted shows them. What the
 * user asked Vecdo Bot for in a message that they wrote in this window gets that signature at once, without a card:
 * they said it already. Another window or app of theirs shows it.
 */
export function TerminalAsks({ client, confirmations }: { client: Asks; confirmations: Confirmation[] }) {
  /** Those answered here, which go at once: the engine says so a moment later. */
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set())
  /** Those that could not be signed at once, which a card asks. */
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  const signing = useRef(new Set<string>())
  const isSaid = ({ id, asked }: Confirmation) =>
    asked !== undefined && client.wrote(asked.messageId) && !failed.has(id)
  const said = client.level === 'app' ? confirmations.filter(isSaid) : []
  useEffect(() => {
    for (const confirmation of said) {
      const { id } = confirmation
      if (signing.current.has(id)) continue
      signing.current.add(id)
      answerFor(client, confirmation, true).catch(() => setFailed((before) => new Set(before).add(id)))
    }
  })
  const waiting = confirmations.filter((one) => !answered.has(one.id) && !said.includes(one))
  if (client.level !== 'app' || waiting.length === 0) return null
  return createPortal(
    <div className={styles.stack}>
      {waiting.map((confirmation) => (
        <Asked
          key={confirmation.id}
          client={client}
          confirmation={confirmation}
          onAnswered={() => setAnswered((before) => new Set(before).add(confirmation.id))}
        />
      ))}
    </div>,
    document.body,
  )
}

function Asked({
  client,
  confirmation,
  onAnswered,
}: {
  client: Asks
  confirmation: Confirmation
  onAnswered: () => void
}) {
  const { detail, asked } = confirmation
  const from = asked ? 'From Vecdo Bot' : 'From the terminal'
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const title = askedTitle(confirmation)
  const long = detail !== null && isLong(detail)
  const answer = async (yes: boolean) => {
    setBusy(true)
    setProblem(null)
    try {
      await answerFor(client, confirmation, yes)
      onAnswered()
    } catch (error) {
      setBusy(false)
      setProblem(messageOf(error))
    }
  }
  return (
    <section className={styles.card} role="alertdialog" aria-label={`${from}: ${title}`}>
      <span className={styles.from}>{from}</span>
      <h2 className={styles.title}>{title}</h2>
      {asked && <p>You asked for it: “{asked.words}”</p>}
      {long && (
        <button type="button" className={styles.show} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide the request' : 'Show the request'}
        </button>
      )}
      {detail !== null && (!long || open) && <pre className={styles.detail}>{detail}</pre>}
      {problem && <p className={styles.problem}>{problem}</p>}
      <div className={styles.buttons}>
        <Button look="ghost" disabled={busy} onClick={() => void answer(false)}>
          No
        </Button>
        <Button disabled={busy} onClick={() => void answer(true)}>
          Yes
        </Button>
      </div>
    </section>
  )
}
