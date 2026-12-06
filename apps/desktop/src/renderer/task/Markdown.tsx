import { type ReactNode, useState } from 'react'
import { bridge } from '../engine.ts'
import styles from './Markdown.module.css'
import { commandIn, type Part, parts } from './markdown.ts'

// What agents write is Markdown. This draws the common part of it with React elements only, never as HTML, so nothing
// an agent writes can run in the window.

/** `code`, **strong**, *emphasis* and [links](https://…) inside a line. */
function inline(text: string, key: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const pattern = /`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g
  let at = 0
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0
    if (index > at) nodes.push(text.slice(at, index))
    const id = `${key}-${index}`
    const [, code, strong, strongToo, emphasis, label, url] = match
    if (code !== undefined) nodes.push(<code key={id}>{code}</code>)
    else if (strong !== undefined || strongToo !== undefined)
      nodes.push(<strong key={id}>{strong ?? strongToo}</strong>)
    else if (emphasis !== undefined) nodes.push(<em key={id}>{emphasis}</em>)
    else if (label !== undefined && url !== undefined) {
      nodes.push(
        <a
          key={id}
          href={url}
          onClick={(event) => {
            // The window never leaves the app: pages of the web open in the browser.
            event.preventDefault()
            void bridge?.open(url)
          }}
        >
          {label}
        </a>,
      )
    }
    at = index + match[0].length
  }
  if (at < text.length) nodes.push(text.slice(at))
  return nodes
}

/** A code block, with Copy, and Run when it is a command for the shell. */
function CodeBlock({ part, onRun }: { part: Extract<Part, { kind: 'code' }>; onRun?: (command: string) => void }) {
  const [copied, setCopied] = useState(false)
  const command = onRun ? commandIn(part) : null
  const copy = () => {
    void navigator.clipboard.writeText(part.text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <div className={styles.block}>
      <pre className={styles.code}>{part.text}</pre>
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

/** Text of an agent, drawn like the answers of the design. `onRun`: runs a command of a code block in the terminal. */
export function Markdown({ text, onRun }: { text: string; onRun?: (command: string) => void }) {
  return (
    <div className={styles.text}>
      {parts(text).map((part, index) => {
        const key = String(index)
        switch (part.kind) {
          case 'paragraph':
            return <p key={key}>{inline(part.lines.join('\n'), key)}</p>
          case 'heading':
            return (
              <p key={key} className={styles.heading}>
                {inline(part.text, key)}
              </p>
            )
          case 'code':
            return <CodeBlock key={key} part={part} onRun={onRun} />
          case 'list': {
            const List = part.ordered ? 'ol' : 'ul'
            return (
              <List key={key}>
                {part.items.map((item, itemIndex) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the items of a text have nothing else to tell them apart
                  <li key={itemIndex}>{inline(item, `${key}-${itemIndex}`)}</li>
                ))}
              </List>
            )
          }
          case 'quote':
            return <blockquote key={key}>{inline(part.lines.join('\n'), key)}</blockquote>
          case 'rule':
            return <hr key={key} />
        }
        return null
      })}
    </div>
  )
}
