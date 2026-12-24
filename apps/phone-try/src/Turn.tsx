import type { PhoneScreen } from '@vecdo/client'
import type { PhoneCard } from '@vecdo/protocol'
import { useState } from 'react'
import { Icon } from './icons.tsx'
import { kindWords, waitingOf, whenWords } from './words.ts'

const Row = ({ name, words }: { name: string; words: string | null }) =>
  words === null ? null : (
    <>
      <dt>{name}</dt>
      <dd>{words}</dd>
    </>
  )

/** A command whose words stay whole, because a browser would also begin a new line in the middle of "--merge". */
const Command = ({ text }: { text: string }) => (
  <pre>
    {text.split(/(\s+)/).map((part, n) =>
      // biome-ignore lint/suspicious/noArrayIndexKey: the words of a command never change their places
      part.trim() ? <span key={n}>{part}</span> : part,
    )}
  </pre>
)

function Card({ card, onNext, place }: { card: PhoneCard; place: string | null; onNext: () => void }) {
  const { task, project, kind, title, detail, cut, also, about, consequence, backup, rest, options, at } = card
  return (
    <article className="card yours">
      <header>
        <span className="grow">
          {task} · {project}
        </span>
        {place && (
          <button type="button" className="small" onClick={onNext} aria-label={`Question ${place}, show the next`}>
            {place}
            <Icon name="next" size={14} />
          </button>
        )}
      </header>
      <h2>{title}</h2>
      <p className={kind === 'question' ? 'kind' : 'kind risky'}>
        {kindWords(kind)} · asked {whenWords(at)}
      </p>
      {detail !== null && <Command text={cut ? `${detail}\n…` : detail} />}
      {cut && <p className="kind">The command is longer. All of it is on your computer.</p>}
      {rest !== null && <p className="kind">{rest}</p>}
      <dl>
        <Row name="It says" words={about} />
        <Row name="Then" words={consequence} />
        <Row name="Kept" words={backup} />
        <Row name="Also" words={also.length > 0 ? also.join('\n') : null} />
      </dl>
      {options.length > 0 && (
        <ol>
          {options.map(({ label, description }) => (
            <li key={label}>
              {label}
              {description && <small className="below">{description}</small>}
            </li>
          ))}
        </ol>
      )}
    </article>
  )
}

/** What waits for the user, one at a time, so that each is read. A phone answers none of it yet. */
export function Turn({
  screen,
  onAsk,
  onChat,
}: {
  screen: PhoneScreen
  onAsk: (card: PhoneCard) => void
  onChat: () => void
}) {
  const { cards, more } = screen
  const [shown, setShown] = useState<string | null>(null)
  const at = Math.max(
    0,
    cards.findIndex(({ id }) => id === shown),
  )
  const card = cards[at]
  if (!card) {
    return (
      <div className="middle">
        <Icon name="done" size={34} />
        <h2>Nothing waits for you</h2>
        <p>What your tasks ask comes here.</p>
        <button type="button" className="button" onClick={onChat}>
          Write to Vecdo Bot
        </button>
      </div>
    )
  }
  const total = waitingOf(screen)
  return (
    <>
      <div className="list" key={card.id}>
        <Card
          card={card}
          place={total > 1 ? `${at + 1} / ${total}` : null}
          onNext={() => setShown(cards[(at + 1) % cards.length]?.id ?? null)}
        />
        {more.cards > 0 && at === cards.length - 1 && <p className="quiet">{more.cards} more wait on your computer.</p>}
      </div>
      <footer className="under">
        <p className="elsewhere">
          <Icon name="computer" />
          Answer it on your computer. A phone cannot answer yet.
        </p>
        <button type="button" className="button" onClick={() => onAsk(card)}>
          Ask Vecdo Bot about this
        </button>
      </footer>
    </>
  )
}
