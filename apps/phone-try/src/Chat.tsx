import {
  canChoose,
  type PhoneAsk,
  type PhoneDraft,
  type PhoneItem,
  type PhoneLink,
  type PhoneNow,
  phoneAnswer,
  phoneChoice,
  stillComes,
} from '@vecdo/client'
import { PHONE_LETTERS } from '@vecdo/protocol'
import { memo, type RefObject, useLayoutEffect, useRef, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Icon } from './icons.tsx'
import { elsewhereWords, endedWords, stepWords, TAKEN } from './words.ts'

/** Drawn as elements only, never as HTML, so nothing that the bot writes runs here, and no picture is loaded. */
const MARKDOWN: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
  img: ({ alt }) => <span>{alt}</span>,
  table: ({ children }) => (
    <div className="wide">
      <table>{children}</table>
    </div>
  ),
}
const Words = memo(({ text }: { text: string }) => (
  <div className="words">
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN}>
      {text}
    </ReactMarkdown>
  </div>
))

/**
 * What the bot leaves to the user, with its choices. One choice is sent when it is pressed; of several questions all
 * that were chosen go together, because after a message the others could not be answered any more.
 */
function Asks({ asks, open, onSay }: { asks: PhoneAsk[]; open: boolean; onSay: (text: string) => void }) {
  const [chosen, setChosen] = useState<Record<number, string>>({})
  const single = asks.filter(({ options }) => options.length > 0).length === 1
  const picked = asks.flatMap((ask, n) => (chosen[n] === undefined ? [] : [phoneChoice(ask, chosen[n])]))
  const pick = (n: number, ask: PhoneAsk, option: string) => {
    if (single) return onSay(phoneChoice(ask, option))
    const { [n]: before, ...others } = chosen
    setChosen(before === option ? others : { ...others, [n]: option })
  }
  return (
    <div className="card">
      {asks.map((ask, n) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the questions of an answer never change their places
        <div key={n} className="ask">
          <Words text={ask.text} />
          {open &&
            ask.options.map((option) => (
              <button
                key={option}
                type="button"
                className={`button left ${chosen[n] === option ? 'main' : ''}`}
                aria-pressed={single ? undefined : chosen[n] === option}
                onClick={() => pick(n, ask, option)}
              >
                <span className="grow">{option}</span>
                {option === ask.recommended && <small>recommended</small>}
              </button>
            ))}
        </div>
      ))}
      {open && !single && picked.length > 0 && (
        <button type="button" className="button main" onClick={() => onSay(picked.join('\n'))}>
          Send {picked.length === 1 ? 'this answer' : `these ${picked.length} answers`}
        </button>
      )}
    </div>
  )
}

function Item({ item, now, onSay }: { item: PhoneItem; now: PhoneNow; onSay: (text: string) => void }) {
  switch (item.kind) {
    case 'said':
      return (
        <div className="me">
          <p>{item.text}</p>
          {item.files > 0 && <small>{item.files === 1 ? '1 file' : `${item.files} files`}, on your computer</small>}
          {TAKEN[item.state] && <small>{TAKEN[item.state]}</small>}
        </div>
      )
    case 'woke':
    case 'note':
      return <p className="quiet">{item.line}</p>
    case 'steps':
      return (
        <ul className="steps">
          {item.steps.map((step) => (
            <li key={step.id} data-how={step.how}>
              {stepWords(step)}
            </li>
          ))}
        </ul>
      )
    case 'answer': {
      const { text, asks } = phoneAnswer(item.text, !stillComes(now.screen, item.id))
      return (
        <>
          {text && <Words text={text} />}
          {asks.length > 0 && <Asks asks={asks} open={canChoose(now, item.id)} onSay={onSay} />}
        </>
      )
    }
    case 'elsewhere':
      return (
        <p className="elsewhere">
          <Icon name="computer" />
          {elsewhereWords(item.what)}
        </p>
      )
    case 'ended':
      return <p className="quiet">{endedWords(item.how, item.why)}</p>
  }
}

function Draft({ draft, link, state }: { draft: PhoneDraft; link: PhoneLink; state: PhoneNow['state'] }) {
  const { id, text, problem } = draft
  return (
    <div className="me waits">
      <p>{text}</p>
      <small>{problem ?? (state === 'open' ? 'Sending…' : 'Waits for your computer')}</small>
      {problem !== null && (
        <span className="pair">
          <button type="button" className="small" onClick={() => link.drop(id)}>
            Delete
          </button>
          <button type="button" className="small" onClick={() => link.again(id)}>
            Send now
          </button>
        </span>
      )}
    </div>
  )
}

/** The chat with Vecdo Bot. It stays at its end while something comes, unless the user looks at something above. */
export function Chat({ now, link }: { now: PhoneNow; link: PhoneLink }) {
  const { items, bot } = now.screen
  const list = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const [below, setBelow] = useState(false)
  const toEnd = () => {
    const at = list.current
    if (at) at.scrollTop = at.scrollHeight
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: whatever comes can make it longer
  useLayoutEffect(() => {
    if (atEnd.current) toEnd()
  }, [items, now.outbox, bot?.working])
  const scrolled = () => {
    const at = list.current
    if (!at) return
    atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40
    setBelow(!atEnd.current)
  }
  const say = (text: string) => {
    atEnd.current = true
    link.say(text)
  }
  const last = items.at(-1)
  const thinks = bot?.working && last?.kind !== 'answer' && last?.kind !== 'steps'
  return (
    <div className="chat">
      <div className="list" ref={list} onScroll={scrolled}>
        {items.length === 0 && now.outbox.length === 0 && bot && (
          <p className="quiet">Nothing was said here yet. Write what should be done.</p>
        )}
        {items.map((item) => (
          <Item key={item.id} item={item} now={now} onSay={say} />
        ))}
        {now.outbox.map((draft) => (
          <Draft key={draft.id} draft={draft} link={link} state={now.state} />
        ))}
        {thinks && (
          <div className="dots" role="img" aria-label="Vecdo Bot thinks">
            <i />
            <i />
            <i />
          </div>
        )}
      </div>
      {below && (
        <button type="button" className="toEnd" aria-label="To the newest" onClick={toEnd}>
          <Icon name="down" />
        </button>
      )}
    </div>
  )
}

/** On a computer the return key sends, with shift it begins a new line. A phone has a button for that and no shift. */
const HAS_KEYS = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches

export function Composer({
  text,
  field,
  onText,
  onSay,
}: {
  text: string
  field: RefObject<HTMLTextAreaElement | null>
  onText: (text: string) => void
  onSay: (text: string) => void
}) {
  const send = () => {
    if (!text.trim()) return
    onSay(text)
    onText('')
  }
  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <textarea
        ref={field}
        rows={1}
        value={text}
        maxLength={PHONE_LETTERS}
        placeholder="Write to Vecdo Bot…"
        aria-label="Write to Vecdo Bot"
        onChange={({ target }) => onText(target.value)}
        onKeyDown={(event) => {
          // Not the return that ends a word of a keyboard that puts letters together, like one for Burmese or Chinese.
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || !HAS_KEYS) return
          event.preventDefault()
          send()
        }}
      />
      <button type="submit" className="send" aria-label="Send" disabled={!text.trim()}>
        <Icon name="send" />
      </button>
    </form>
  )
}
