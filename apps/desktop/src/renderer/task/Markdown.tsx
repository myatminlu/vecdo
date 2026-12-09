import { readStatus, STATUS_FENCE } from '@vecdo/protocol'
import { isValidElement, memo, type ReactNode, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { bridge } from '../engine.ts'
import styles from './Markdown.module.css'
import { bareUrl, commandIn } from './markdown.ts'
import { StatusCard, StatusComing } from './StatusCard.tsx'

// What agents write is Markdown: all of it, with the tables, task lists and the rest of GitHub's Markdown, as the owner
// asked on 2026-12-08. It is drawn with React elements only, never as HTML, so nothing an agent writes can run in the
// window, and pictures from the web are not loaded.

/** A link to a page of the web, which opens in the browser: the window never leaves the app. */
function WebLink({ url, children }: { url: string; children: ReactNode }) {
  return (
    <a
      className={styles.link}
      href={url}
      title={url}
      onClick={(event) => {
        event.preventDefault()
        if (bridge) void bridge.open(url)
        else window.open(url, '_blank', 'noopener')
      }}
    >
      {children}
    </a>
  )
}

/** Text as it was written, like a message of the user or a note, with its addresses of the web as links. */
export function Linked({ text }: { text: string }) {
  const nodes: ReactNode[] = []
  let at = 0
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/g)) {
    const index = match.index ?? 0
    const address = bareUrl(match[0])
    if (index > at) nodes.push(text.slice(at, index))
    nodes.push(
      <WebLink key={index} url={address}>
        {address}
      </WebLink>,
    )
    at = index + address.length
  }
  if (at < text.length) nodes.push(text.slice(at))
  return <>{nodes}</>
}

/** A code block, with Copy, and Run when it is a command for the shell. */
function CodeBlock({ text, language, onRun }: { text: string; language: string; onRun?: (command: string) => void }) {
  const [copied, setCopied] = useState(false)
  const command = onRun ? commandIn({ text, language }) : null
  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <div className={styles.block}>
      <pre className={styles.code}>{text}</pre>
      <div className={styles.blockActions}>
        <button type="button" className={styles.blockAction} onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        {command && (
          <button
            type="button"
            className={styles.run}
            title="Runs it in the terminal of this task, in your own shell"
            onClick={() => onRun?.(command)}
          >
            Run
          </button>
        )}
      </div>
    </div>
  )
}

/** An address as it was written, without the %-codes that Markdown puts in for letters like ။. */
function decoded(url: string): string {
  try {
    return decodeURI(url)
  } catch {
    return url
  }
}

/** The words of a node, for a code block. */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children)
  return ''
}

/** How the parts of Markdown are drawn in the chat. */
function componentsFor(onRun?: (command: string) => void, onReply?: (point: string) => void): Components {
  return {
    // A block of code comes as <pre><code class="language-…">: drawn with Copy and Run.
    pre: ({ children }) => {
      const code = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : null
      const language = /language-(\S+)/.exec(code?.className ?? '')?.[1]?.toLowerCase() ?? ''
      const text = textOf(code?.children ?? children).replace(/\n$/, '')
      // Where the task stands, which the agent ends its answer with: a checklist. Half written, it is not shown yet;
      // whole but not a status, it is shown as it was written.
      if (language === STATUS_FENCE) {
        const status = readStatus(text)
        if (status) return status.length > 0 ? <StatusCard status={status} onReply={onReply} /> : null
        if (!text.trimEnd().endsWith('}')) return <StatusComing />
      }
      return <CodeBlock text={text} language={language} onRun={onRun} />
    },
    a: ({ href, children }) => {
      if (!href || !/^https?:\/\//i.test(href)) return <span>{children}</span>
      // An address written in a sentence ends before its full stop or ။, which GitHub's Markdown keeps.
      const written = textOf(children)
      const plain = decoded(href)
      if (written === plain && bareUrl(plain) !== plain) {
        const address = bareUrl(plain)
        return (
          <>
            <WebLink url={address}>{address}</WebLink>
            {plain.slice(address.length)}
          </>
        )
      }
      return <WebLink url={href}>{children}</WebLink>
    },
    // Wide tables scroll inside the chat instead of running out of it.
    table: ({ children }) => (
      <div className={styles.tableBox}>
        <table className={styles.table}>{children}</table>
      </div>
    ),
    // Pictures of the web are not loaded: the window loads nothing from outside.
    img: ({ src, alt }) => {
      const url = typeof src === 'string' ? src : ''
      return /^https?:\/\//i.test(url) ? <WebLink url={url}>{alt || url}</WebLink> : <span>{alt}</span>
    },
    input: ({ type, checked }) =>
      type === 'checkbox' ? (
        <input className={styles.check} type="checkbox" checked={checked ?? false} readOnly />
      ) : null,
    h1: ({ children }) => <h3 className={styles.h1}>{children}</h3>,
    h2: ({ children }) => <h3 className={styles.h2}>{children}</h3>,
    h3: ({ children }) => <h4 className={styles.heading}>{children}</h4>,
    h4: ({ children }) => <h4 className={styles.heading}>{children}</h4>,
    h5: ({ children }) => <h4 className={styles.heading}>{children}</h4>,
    h6: ({ children }) => <h4 className={styles.heading}>{children}</h4>,
  }
}

/**
 * Text of an agent, drawn like the answers of the design. `onRun`: runs a command of a code block in the terminal.
 * `onReply`: starts an answer to a point the user decides, from the status at the end.
 *
 * Reading Markdown takes long, and a chat has hundreds of answers: a text is only read again when it, or what its buttons
 * do, has changed, not for every letter typed in the composer or every word an agent writes elsewhere in the chat.
 */
export const Markdown = memo(function Markdown({
  text,
  onRun,
  onReply,
}: {
  text: string
  onRun?: ((command: string) => void) | undefined
  onReply?: ((point: string) => void) | undefined
}) {
  return (
    <div className={styles.text}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={componentsFor(onRun, onReply)} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  )
})
