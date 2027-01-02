import type { CardRow, CardWords } from '@vecdo/protocol'
import { useContext, useMemo, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import { differences } from './differences.ts'
import { useChoice } from './kept-choice.ts'
import styles from './LearnedLine.module.css'
import { useSaying } from './LearnedLine.tsx'
import { MIDDLES } from './middles.ts'
import own from './PreparedCard.module.css'
import { ENDED, GONE, PreparedCards, rowDoes, saysNew } from './prepared.ts'

/**
 * In the chat of Vecdo Bot: what it prepared for the user, as the owner chose it on 2026-12-23 (D1). Every word is from
 * the engine, and the card marks those that the bot wrote. Nothing is done before the press of its button, which the app
 * signs with exactly the words that stand here. Afterwards it is a line that says what was done, or why not.
 */
export function PreparedCard({ id, kind, words, text }: { id: string; kind: string; words: CardWords; text: string }) {
  const here = useContext(PreparedCards)
  const { busy, problem, say } = useSaying()
  const [opened, setOpened] = useState(false)
  const [stopping, setStopping] = useState(false)
  const middle = MIDDLES.get(kind)
  const [choice, choose] = useChoice(id, () => middle?.first?.(words))
  if (!here) return <p className={`${styles.line} ${own.plain}`}>{text}</p>
  const card = here.find(id)
  // One that the engine no longer lists is long over.
  const state = card === null ? 'over' : card?.state
  const drawn = middle && (
    <middle.Middle
      words={words}
      card={card ?? null}
      choice={choice}
      onChoose={state === 'open' && !busy ? choose : null}
    />
  )
  const ended = state && ENDED[state]
  if (ended) {
    const said = card === null ? GONE : (card?.said ?? 'It is over.')
    return (
      <>
        <div className={styles.line}>
          <span className={own[ended.look]}>{ended.word}</span>
          <span className={styles.words}>
            {words.title} {said}
            {card && ended.again && (
              <span className={styles.state}> Ask Vecdo Bot for a new card if you still want it.</span>
            )}
          </span>
          <span className={styles.back} data-copy="skip">
            <Button look="ghost" aria-expanded={opened} onClick={() => setOpened(!opened)}>
              {opened ? 'Hide the card' : 'Show the card'}
            </Button>
          </span>
        </div>
        {opened ? (
          <section className={own.over} aria-label={words.title}>
            {words.warning && <p className={own.warning}>{words.warning}</p>}
            {!middle?.hasRows && <Said words={words} />}
            {drawn}
            <Rest words={words} />
          </section>
        ) : (
          card?.result !== undefined && drawn
        )}
      </>
    )
  }
  const { label = words.button, blocked } = middle?.button?.(words, choice) ?? {}
  return (
    <section className={styles.card} aria-label={words.title}>
      <span className={styles.asks}>Prepared by Vecdo Bot</span>
      <p className={styles.title}>{words.title}</p>
      {words.warning && <p className={own.warning}>{words.warning}</p>}
      {!middle?.hasRows && <Said words={words} />}
      {drawn}
      <Rest words={words} />
      {problem && <p className={styles.problem}>{problem}</p>}
      {state === 'doing' && (
        <p className={styles.text} role="status">
          {stopping ? 'It stops after what Vecdo does now…' : 'Vecdo looks at it once more and does it now…'}
        </p>
      )}
      {state === 'doing' && middle?.stops && (
        <div className={styles.foot} data-copy="skip">
          <Button
            look="ghost"
            disabled={busy || stopping}
            onClick={() =>
              say(async () => {
                await here.leave(id)
                setStopping(true)
              })
            }
          >
            Stop
          </Button>
        </div>
      )}
      {state === 'open' && (
        <Foot
          {...{ label, blocked, busy }}
          onLeave={() => say(() => here.leave(id))}
          onPress={() => say(() => here.press(id, words, choice))}
        />
      )}
    </section>
  )
}

/** The two buttons. A press that was meant for what stood there before, like for a card below that folded, reaches neither. */
function Foot(props: {
  label: string
  blocked: string | undefined
  busy: boolean
  onLeave: () => void
  onPress: () => void
}) {
  const { label, blocked, busy, onLeave, onPress } = props
  const meant = useMeant(label)
  return (
    <div ref={meant} className={styles.foot} data-copy="skip">
      <Button look="ghost" disabled={busy} onClick={onLeave}>
        Not now
      </Button>
      <Button disabled={busy || blocked !== undefined} title={blocked} onClick={onPress}>
        {label}
      </Button>
    </div>
  )
}

/** The lines of a card. A long text stands whole and as it is written, so that nothing in it is hidden or drawn. */
function Said({ words: { rows } }: { words: CardWords }) {
  if (rows.length === 0) return null
  const isNew = saysNew(rows)
  return (
    <dl className={own.rows}>
      {rows.map((row, at) => (
        // The lines of a card never change, and two may have one name.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <div key={at} className={row.long ? own.long : own.row}>
          <dt className={styles.name}>
            {row.label}
            {row.byBot && <span className={own.byBot}> · written by Vecdo Bot</span>}
          </dt>
          <dd className={styles.text}>
            <Value row={row} saysNew={isNew} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Value({ row, saysNew }: { row: CardRow; saysNew: boolean }) {
  const { now = '', will = '', long } = row
  const does = rowDoes(row)
  const plain = (text: string) => <span className={long ? own.whole : own.words}>{text}</span>
  if (does === 'stays') return plain(now)
  if (does === 'comes')
    return (
      <>
        {plain(will)}
        {saysNew && <span className={own.tag}> new</span>}
      </>
    )
  if (does === 'goes')
    return (
      <>
        {plain(now)}
        <span className={own.tag}> goes away</span>
      </>
    )
  if (long) return <BothTexts now={now} will={will} />
  return (
    <>
      <span className={own.was}>{now}</span>
      <span role="img" aria-label="becomes">
        {' → '}
      </span>
      <span className={own.will}>{will}</span>
    </>
  )
}

/** A long text as it is and as it will be, each whole, with marks on the words that only one of them has. */
function BothTexts({ now, will }: { now: string; will: string }) {
  const parts = useMemo(() => differences(now, will), [now, will])
  // The parts of a text never change their order.
  return (
    <>
      <span className={own.tag}>Now</span>
      <span className={own.whole}>
        {parts.now.map(({ text, only }, at) =>
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          only ? <del key={at}>{text}</del> : text,
        )}
      </span>
      <span className={own.tag}>After</span>
      <span className={own.whole}>
        {parts.will.map(({ text, only }, at) =>
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          only ? <ins key={at}>{text}</ins> : text,
        )}
      </span>
    </>
  )
}

/** What else the user should know, and the way back. */
function Rest({ words: { notes, back } }: { words: CardWords }) {
  return (
    <>
      {notes.map((note) => (
        <p key={note} className={styles.text}>
          {note}
        </p>
      ))}
      <p className={styles.text}>
        <span className={own.tag}>To go back:</span> {back}
      </p>
    </>
  )
}
