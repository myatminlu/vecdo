import type { PhoneLink, PhoneNow, PhoneScreen } from '@vecdo/client'
import { PHONE_LETTERS, type PhoneCard } from '@vecdo/protocol'
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { Chat, Composer } from './Chat.tsx'
import { Icon } from './icons.tsx'
import { Turn } from './Turn.tsx'
import { headWords, statusWords, stillWork, waitingOf, whenWords } from './words.ts'

/** What lies over the phone, from below. */
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const key = ({ key }: KeyboardEvent) => key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="over">
      <button type="button" className="veil" aria-label="Close" tabIndex={-1} onClick={onClose} />
      <section className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </section>
    </div>
  )
}

function StopSheet({ link, onClose }: { link: PhoneLink; onClose: () => void }) {
  const [stops, setStops] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const stop = () => {
    setStops(true)
    setProblem(null)
    link.stop().then(onClose, (error: Error) => {
      setProblem(error.message)
      setStops(false)
    })
  }
  return (
    <Sheet title="Stop Vecdo Bot?" onClose={onClose}>
      <p>
        It stops now. The tasks that it leads pause when each has ended its step, in two minutes at most. Nothing is
        lost. Going on is said on your computer.
      </p>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <button type="button" className="button danger" disabled={stops} onClick={stop}>
        {stops ? 'Stopping…' : problem ? 'Try again' : 'Stop everything'}
      </button>
      <button type="button" className="button" onClick={onClose}>
        Not now
      </button>
    </Sheet>
  )
}

function TasksSheet({ screen, onClose }: { screen: PhoneScreen; onClose: () => void }) {
  const { tasks, more } = screen
  return (
    <Sheet title="Tasks" onClose={onClose}>
      <ul className="tasks">
        {tasks.map(({ id, name, project, status, led }) => (
          <li key={id}>
            <i data-status={status} />
            <span className="grow">
              <b>{name}</b>
              <small className="below">
                {project} · {statusWords(status)}
              </small>
            </span>
            {led && <i className="mark" role="img" aria-label="Led by Vecdo Bot" title="Vecdo Bot leads it" />}
          </li>
        ))}
      </ul>
      {tasks.length === 0 && <p>No task is open.</p>}
      {more.tasks > 0 && <p>And {more.tasks} more on your computer.</p>}
    </Sheet>
  )
}

/** What the user has to know before they read on. */
function Banner({ now }: { now: PhoneNow }) {
  const { state, lostAt, screen } = now
  const { bot } = screen
  if (state !== 'open' && lostAt !== null) {
    return (
      <p className="banner" role="status">
        <Icon name="lost" />
        <span>
          <b>Your computer cannot be reached since {whenWords(lostAt)}</b>
          {bot ? 'This is how it was then. What you write goes when it is back.' : 'It is called again and again.'}
        </span>
      </p>
    )
  }
  if (bot && !bot.on) {
    return (
      <p className="banner" role="status">
        <span>
          <b>Vecdo Bot is off</b>
          Turn it on on your computer, in Settings › Vecdo Bot.
        </span>
      </p>
    )
  }
  if (bot?.stopped) {
    return (
      <p className="banner" role="status">
        <span>
          <b>Stopped at {whenWords(bot.stopped.at)}</b>
          {stillWork(screen) > 0 && 'Each task ends its step first, in two minutes at most. '}
          Vecdo Bot still answers you, but starts nothing. Going on is said on your computer.
        </span>
      </p>
    )
  }
  return null
}

/** The phone while the computer knows it: what waits for the user, and the chat with Vecdo Bot. */
export function Phone({ link }: { link: PhoneLink }) {
  const now = useSyncExternalStore(
    (listener) => link.subscribe(listener),
    () => link.now,
  )
  const { screen } = now
  const { bot, seq } = screen
  const [tab, setTab] = useState<'turn' | 'chat' | null>(null)
  const [sheet, setSheet] = useState<'stop' | 'tasks' | null>(null)
  const [text, setText] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  // It opens where the user is needed, once: what comes later takes nobody away from what they read.
  if (tab === null && bot) setTab(screen.cards.length > 0 ? 'turn' : 'chat')
  const chat = tab !== 'turn'
  // biome-ignore lint/correctness/useExhaustiveDependencies: all that is new is read while the chat is open
  useEffect(() => {
    if (chat && document.visibilityState === 'visible') link.read()
  }, [chat, seq, link])
  const waits = waitingOf(screen)
  const close = () => setSheet(null)
  const askAbout = ({ title, task }: PhoneCard) => {
    // Now, because a phone opens its keyboard only for a field that is there while the finger is.
    flushSync(() => {
      // Below what they were writing already, so that nothing of it is lost.
      setText((before) => `${before.trim() && `${before.trimEnd()}\n`}About “${title}” in ${task}: `)
      setTab('chat')
    })
    field.current?.focus()
    field.current?.setSelectionRange(PHONE_LETTERS, PHONE_LETTERS)
  }
  return (
    <>
      <header className="head">
        <i className="mark" />
        <button type="button" className="name" onClick={() => setSheet('tasks')} disabled={!bot}>
          <b>Vecdo Bot</b>
          <small className="below">
            {headWords(now)}
            {bot && <Icon name="down" size={12} />}
          </small>
        </button>
        {bot?.on && !bot.stopped && (
          <button type="button" className="small" onClick={() => setSheet('stop')}>
            <Icon name="stop" size={14} />
            Stop
          </button>
        )}
      </header>
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={!chat} onClick={() => setTab('turn')}>
          Your turn{waits > 0 && <span className="badge">{waits}</span>}
        </button>
        <button type="button" role="tab" aria-selected={chat} onClick={() => setTab('chat')}>
          Chat
        </button>
      </div>
      <Banner now={now} />
      {chat ? (
        <>
          <Chat now={now} link={link} />
          {bot?.on !== false && (
            <Composer text={text} field={field} onText={setText} onSay={(text) => link.say(text)} />
          )}
        </>
      ) : (
        <Turn screen={screen} onChat={() => setTab('chat')} onAsk={askAbout} />
      )}
      {sheet === 'stop' && <StopSheet link={link} onClose={close} />}
      {sheet === 'tasks' && <TasksSheet screen={screen} onClose={close} />}
    </>
  )
}
