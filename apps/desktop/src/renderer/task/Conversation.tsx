import type { Account } from '@vecdo/protocol'
import { useState } from 'react'
import iconAgents from '../assets/icon-agents.svg'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconRunning from '../assets/icon-running.svg'
import { Button, Icon, Tile } from '../parts/parts.tsx'
import styles from './Conversation.module.css'
import { Markdown } from './Markdown.tsx'
import { activityLine, type Block, doingLine, sentAt, stepLine, timeOfDay } from './transcript.ts'

/** The name of an account, also of one that was removed. */
export type NameOf = (accountId: string) => { name: string; account: Account | null }

/** The blocks of a chat, as screen 1 draws them. */
export function Conversation({
  blocks,
  nameOf,
  working,
  onContinue,
}: {
  blocks: Block[]
  nameOf: NameOf
  /** The agent works on the last block, so its activity shows as running. */
  working: boolean
  /** Goes on with a turn that was cut off. `null` when the last turn was not. */
  onContinue: (() => void) | null
}) {
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const toggle = (key: string) => {
    const next = new Set(opened)
    if (!next.delete(key)) next.add(key)
    setOpened(next)
  }
  const lastKey = blocks.at(-1)?.key

  return (
    <div className={styles.conversation}>
      {blocks.map((block) => {
        switch (block.type) {
          case 'user':
            return (
              <UserMessage
                key={block.key}
                text={block.text}
                at={block.at}
                reference={block.about && `${block.about.path.split('/').at(-1)} ${block.about.from}–${block.about.to}`}
              />
            )
          case 'text':
            return <Markdown key={block.key} text={block.text} />
          case 'activity': {
            const running = working && block.key === lastKey
            const name = (id: string) => nameOf(id).name
            const line = running ? doingLine(block, name) : activityLine(block, name)
            return (
              <div key={block.key} className={styles.activityBlock}>
                <button
                  type="button"
                  className={running ? styles.activityRunning : styles.activity}
                  aria-expanded={opened.has(block.key)}
                  onClick={() => toggle(block.key)}
                >
                  {running && <img className={styles.spinner} src={iconRunning} width={14} height={14} alt="" />}
                  <span className={styles.activityText}>{line || 'Working'}</span>
                  {!running && <Icon src={iconChevronRight} size={12} />}
                </button>
                {opened.has(block.key) && <Steps block={block} nameOf={nameOf} />}
              </div>
            )
          }
          case 'answer':
            return (
              <div key={block.key} className={styles.answered}>
                {block.question && <p className={styles.question}>{block.question}</p>}
                <UserMessage text={block.answer} at={block.at} reference={null} />
              </div>
            )
          case 'note': {
            const { note } = block
            if (note.kind === 'switched') {
              const from = nameOf(note.from)
              const to = nameOf(note.to)
              return (
                <Note key={block.key} account={to.account}>
                  {`${from.name} reached its limit at ${timeOfDay(note.at)}. Continued on ${to.name} with the full history.`}
                </Note>
              )
            }
            if (note.kind === 'notice') return <Note key={block.key}>{note.text}</Note>
            if (note.kind === 'undone') {
              return <Note key={block.key}>Undone. The files are as they were before the last message.</Note>
            }
            if (note.kind === 'failed') {
              return (
                <Note key={block.key} tone="danger">
                  {note.reason === 'limit' ? `${note.message} Choose another account and send again.` : note.message}
                </Note>
              )
            }
            if (note.by === 'user') return <Note key={block.key}>Stopped.</Note>
            return (
              <Note key={block.key} tone="amber" action={block.key === lastKey ? onContinue : null}>
                Cut off, because the engine was stopped.
              </Note>
            )
          }
        }
        return null
      })}
    </div>
  )
}

/** Message / User, Bubble: what the user said, with when and Copy under it. */
function UserMessage({ text, at, reference }: { text: string; at: number; reference: string | null }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <div className={styles.you}>
      <div className={styles.userMessage}>
        <div className={styles.bubble}>
          {reference && (
            <span className={styles.reference}>
              <Icon src={iconFile} size={14} />
              <span className={styles.referenceText}>{reference}</span>
            </span>
          )}
          <p className={styles.bubbleText}>{text}</p>
        </div>
        <div className={styles.metadata}>
          <span className={styles.meta}>{sentAt(at)}</span>
          <button type="button" className={styles.copy} onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Message / Note: a quiet line from Vecdo, About=Account with the tile of the account, else About=Agents. */
function Note({
  account = null,
  tone = 'quiet',
  action = null,
  children,
}: {
  account?: Account | null
  tone?: 'quiet' | 'amber' | 'danger'
  action?: (() => void) | null
  children: string
}) {
  return (
    <div className={styles.note}>
      <span className={styles.noteIcon}>
        {account ? <Tile name={account.label} family={account.family} /> : <Icon src={iconAgents} />}
      </span>
      <span className={`${styles.sentence} ${tone === 'quiet' ? '' : styles[tone]}`}>{children}</span>
      {action && (
        <Button look="secondary" onClick={action}>
          Continue
        </Button>
      )}
      <span className={styles.line} />
    </div>
  )
}

/** What an activity did, step by step, when its line is opened. */
function Steps({ block, nameOf }: { block: Extract<Block, { type: 'activity' }>; nameOf: NameOf }) {
  return (
    <div className={styles.steps}>
      {block.tools.map((tool) => (
        <p key={tool.id} className={tool.ok === false ? styles.stepFailed : styles.step}>
          {stepLine(tool)}
          {tool.ok === false && ' · failed'}
        </p>
      ))}
      {block.checks.map((check, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a check can run more than once
        <div key={`${check.name}-${index}`} className={styles.check}>
          <p className={check.ok === false ? styles.stepFailed : styles.step}>
            {`Check ${check.name}${check.command ? `: ${check.command}` : ''}`}
            {check.ok === null ? ' · running' : check.ok ? ' · passed' : ' · failed'}
          </p>
          {check.ok === false && check.output && <pre className={styles.output}>{check.output}</pre>}
        </div>
      ))}
      {block.review && (
        <div className={styles.check}>
          <p className={block.review.ok === false ? styles.stepFailed : styles.step}>
            {`Review by ${nameOf(block.review.accountId).name} in a clean session`}
            {block.review.ok === null ? ' · running' : block.review.ok ? ' · no problems' : ' · problems'}
          </p>
          {block.review.ok === false && block.review.findings && (
            <pre className={styles.output}>{block.review.findings}</pre>
          )}
        </div>
      )}
    </div>
  )
}
