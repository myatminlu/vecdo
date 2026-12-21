import { secretMark } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import { SECRET_ON_CLIPBOARD_MS, SECRET_SHOWN_MS } from '../../shared/secrets.ts'
import iconCopy from '../assets/icon-copy.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconHide from '../assets/icon-hide.svg'
import iconKey from '../assets/icon-key-18.svg'
import iconShow from '../assets/icon-show.svg'
import { bridge } from '../engine.ts'
import { Icon } from '../parts/parts.tsx'
import { REVEAL_LABEL } from './places.tsx'
import styles from './Secret.module.css'

// The secrets of a task in the chat, as the owner decided on 2026-12-10: a password, a key or a token is a 🔑 with its
// name, never its value. Show reveals it in place for 10 seconds (1a), and Copy puts it on the clipboard, which the app
// clears after a minute if it still holds exactly that secret (3a).

/** What the chat can do with the secrets of its task, which the engine keeps. */
export interface SecretActions {
  chatId: string
  /** The value of a secret, for a moment. */
  reveal: (name: string) => Promise<string>
  /** Where its file is, for Show in Finder, `null` when it is gone. */
  where: (name: string) => Promise<string | null>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Puts a secret on the clipboard, which the app clears after a minute if it still holds it. */
export const copySecret = (value: string): Promise<void> =>
  bridge ? bridge.copySecret(value) : navigator.clipboard.writeText(value)

/**
 * The value of a secret for `SECRET_SHOWN_MS`, then hidden again by itself, with the seconds that are left; and what
 * Copy did, for a moment. One for each card or chip.
 */
export function useSecret(name: string, actions: SecretActions | null) {
  const [value, setValue] = useState<string | null>(null)
  const [left, setLeft] = useState(0)
  const [copied, setCopied] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const timers = useRef<ReturnType<typeof setInterval>[]>([])
  const stop = () => {
    for (const timer of timers.current) clearInterval(timer)
    timers.current = []
  }
  // The timers end with the card, so that a value never shows again after it is gone.
  useEffect(
    () => () => {
      for (const timer of timers.current) clearInterval(timer)
    },
    [],
  )
  const hide = () => {
    stop()
    setValue(null)
  }
  const show = async () => {
    if (!actions) return
    setProblem(null)
    try {
      const shown = await actions.reveal(name)
      stop()
      setValue(shown)
      const until = Date.now() + SECRET_SHOWN_MS
      setLeft(Math.ceil(SECRET_SHOWN_MS / 1000))
      timers.current.push(
        setInterval(() => {
          const now = Math.ceil((until - Date.now()) / 1000)
          if (now <= 0) hide()
          else setLeft(now)
        }, 250),
      )
    } catch (error) {
      setProblem(messageOf(error))
    }
  }
  const copy = async () => {
    if (!actions) return
    setProblem(null)
    try {
      await copySecret(await actions.reveal(name))
      setCopied(true)
      const timer = setTimeout(() => setCopied(false), 4_000)
      timers.current.push(timer)
    } catch (error) {
      setProblem(messageOf(error))
    }
  }
  const reveal = async () => {
    if (!actions || !bridge?.reveal) return
    const path = await actions.where(name).catch(() => null)
    if (path) void bridge.reveal(path)
    else setProblem('The file of this secret is gone, like with a task that was deleted.')
  }
  return { value, left, copied, problem, show, hide, copy, reveal }
}

/**
 * A secret that the agent kept, in the chat where it kept it: its name, its value hidden, what it is for, and Show,
 * Copy and Show in Finder. The value shows for 10 seconds at most.
 */
export function SecretCard({
  name,
  note,
  by,
  actions,
}: {
  name: string
  note: string
  by: 'agent' | 'user'
  actions: SecretActions | null
}) {
  const secret = useSecret(name, actions)
  const who = by === 'agent' ? 'kept by the agent' : 'from you'
  return (
    // A copy of the chat with the card in it takes its name and what it is for, like the masked words of an agent say
    // it: never its buttons, and never its value, also while it shows. Only a selection of the shown value alone copies
    // the value, like the user asked; Copy of the card is the one that leaves the clipboard again.
    <section
      className={styles.card}
      aria-label={`Secret ${name}`}
      data-copy-text={`${secretMark(name)}${note ? ` · ${note}` : ''}`}
    >
      <div className={styles.top}>
        <span className={styles.key}>
          <Icon src={iconKey} size={14} />
        </span>
        <span className={styles.name}>{name}</span>
        {secret.value === null ? (
          <span className={styles.mask} role="img" aria-label="hidden">
            ••••••••
          </span>
        ) : (
          <>
            <span className={styles.value}>{secret.value}</span>
            <span className={styles.timer} data-copy="skip">
              · hides in {secret.left} s
            </span>
          </>
        )}
        <span className={styles.buttons} data-copy="skip">
          <button
            type="button"
            className={styles.button}
            aria-pressed={secret.value !== null}
            disabled={!actions}
            onClick={() => void (secret.value === null ? secret.show() : secret.hide())}
          >
            <Icon src={secret.value === null ? iconShow : iconHide} size={14} />
            {secret.value === null ? 'Show' : 'Hide'}
          </button>
          <button type="button" className={styles.button} disabled={!actions} onClick={() => void secret.copy()}>
            <Icon src={iconCopy} size={14} />
            Copy
          </button>
          {bridge?.reveal && (
            <button
              type="button"
              className={styles.iconButton}
              aria-label={REVEAL_LABEL}
              title={REVEAL_LABEL}
              disabled={!actions}
              onClick={() => void secret.reveal()}
            >
              <Icon src={iconFolderOpen} size={14} />
            </button>
          )}
        </span>
      </div>
      <p className={styles.note}>{note ? `${note} · ${who}` : who}</p>
      {secret.copied && (
        <p className={styles.copied} role="status" data-copy="skip">
          Copied · it leaves the clipboard in {SECRET_ON_CLIPBOARD_MS / 1000} s
        </p>
      )}
      {secret.problem && (
        <p className={styles.problem} role="alert" data-copy="skip">
          {secret.problem}
        </p>
      )}
    </section>
  )
}
