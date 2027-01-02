import {
  askingPart,
  type Located,
  lastStatusJson,
  readStatus,
  STATUS_FENCE,
  type StatusKind,
  type StatusSection,
  taskIdOf,
} from '@vecdo/protocol'
import { createContext, isValidElement, memo, type ReactNode, useContext, useMemo, useState } from 'react'
import ReactMarkdown, { type Components, defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import iconCopy from '../assets/icon-copy.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconFolder from '../assets/icon-folder-14.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import { bridge } from '../engine.ts'
import type { MenuRow } from '../parts/Menu.tsx'
import { PullChip, PullMark } from '../parts/Pull.tsx'
import { TaskLink, withTasks } from '../parts/TaskLink.tsx'
import { type AnswerLead, AnswerNames, PassageNames } from '../parts/TaskNames.tsx'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import { namesAnother, pullTip, pullWords, useAsked, useLinkedPull } from '../state/pulls.ts'
import { DeliveredList } from './Delivered.tsx'
import type { HandedOver } from './delivered.ts'
import styles from './Markdown.module.css'
import { bareUrl, commandIn, decodedUrl, readableUrl, wordParts } from './markdown.ts'
import { remarkPassages } from './passages.ts'
import { pathOfCode, pathOfHref, pathsIn, withoutLine } from './paths.ts'
import { type ChatLinks, REVEAL_LABEL, useLocated } from './places.tsx'
import { StatusCard, StatusComing } from './StatusCard.tsx'

// What agents write is Markdown: all of it, with the tables, task lists and the rest of GitHub's Markdown, as the owner
// asked on 2026-12-08. It is drawn with React elements only, never as HTML, so nothing an agent writes can run in the
// window, and pictures from the web are not loaded.

/**
 * A link to a page of the web, which opens in the browser: the window never leaves the app. Its tip says where it leads,
 * with the letters of the address, like Burmese, and not their codes, and always through `readableUrl`: a letter that
 * does not show or that turns the words around is its codes there, however the address was written.
 *
 * One to a pull request shows how that stands now, also in a message from long ago, as the owner asked on 2026-12-30: its
 * address alone is a chip with its number, and words of their own have its mark before them. What the mark means is in the
 * tip and for who hears the screen, never a word that takes the room of a sentence.
 */
export function WebLink({ url, children }: { url: string; children: ReactNode }) {
  const linked = useLinkedPull(url)
  const [at, asked] = useAsked()
  const words = linked ? textOf(children) : ''
  // As it was written, also where it is only its number, so that a copy has the same.
  if (linked?.whole && (words === `#${linked.number}` || decodedUrl(words) === decodedUrl(url)))
    return <PullChip url={url} number={linked.number} copied={words} />
  const pull = linked && !namesAnother(words, linked) ? linked : null
  return (
    <a
      className={styles.link}
      href={url}
      title={pull ? pullTip(pull, url, at) : readableUrl(url)}
      aria-label={pull ? `${words}: ${pullWords(pull, at)}` : undefined}
      onPointerEnter={pull ? asked : undefined}
      onFocus={pull ? asked : undefined}
      onClick={(event) => {
        event.preventDefault()
        if (bridge) void bridge.open(url)
        else window.open(url, '_blank', 'noopener')
      }}
    >
      {pull && (
        <span className={styles.mark} data-copy="skip">
          <PullMark pull={pull.now} inWords />
          {'\u2060'}
        </span>
      )}
      <InLink.Provider value>{children}</InLink.Provider>
    </a>
  )
}

/** The links of the chat that is drawn, `null` where its paths are no links, like in the lines of other tasks. */
const Links = createContext<ChatLinks | null>(null)
/** Inside a link, where a path cannot be a link of its own. */
const InLink = createContext(false)

/**
 * A file or folder that an agent names, as the owner asked on 2026-12-09: once the engine has found it, a click opens a
 * menu with Preview, or Show in Files for a folder, then Show in Finder and Copy path. Outside the folders of the
 * task, or what git leaves out there, only shows in Finder. Until then, and when it is not there, it is drawn as written.
 */
function PathLink({ path, look, children }: { path: string; look: 'path' | 'code' | 'link'; children?: ReactNode }) {
  const links = useContext(Links)
  const inLink = useContext(InLink)
  const found = useLocated(inLink ? null : links?.locator, withoutLine(path))
  const rowMenu = useRowMenu()
  const shown = children ?? path
  if (!links || !found) return look === 'code' ? <code>{shown}</code> : shown
  const rows = rowsOf(found, links)
  const open = (anchor: HTMLElement) => rowMenu.open(path, rows, anchor)
  return (
    <>
      <button
        type="button"
        className={`${look === 'link' ? styles.fileLink : styles.path} ${rowMenu.openKey ? styles.pathOpen : ''}`}
        title={found.disk}
        aria-haspopup="menu"
        aria-expanded={rowMenu.openKey !== null}
        onClick={(event) => open(event.currentTarget)}
        onContextMenu={(event) => {
          event.preventDefault()
          open(event.currentTarget)
        }}
      >
        <InLink.Provider value>{shown}</InLink.Provider>
      </button>
      {rowMenu.menu}
    </>
  )
}

/** What the menu of a path does: preview or show it in Vecdo when it is a part of the task, show it in Finder, copy it. */
function rowsOf(found: Located, links: ChatLinks): MenuRow[] {
  const { task, disk } = found
  const inVecdo: MenuRow[] =
    task && found.kind === 'file' && links.onOpenFile
      ? [{ key: 'open', icon: iconFile, name: 'Preview', onPick: () => links.onOpenFile?.({ ...task }) }]
      : task && found.kind === 'folder' && links.onShowFolder
        ? [{ key: 'files', icon: iconFolder, name: 'Show in Files', onPick: () => links.onShowFolder?.({ ...task }) }]
        : []
  const reveal: MenuRow[] = bridge?.reveal
    ? [{ key: 'reveal', icon: iconFolderOpen, name: REVEAL_LABEL, onPick: () => void bridge?.reveal(disk) }]
    : []
  const copy = {
    key: 'copy',
    icon: iconCopy,
    name: 'Copy path',
    onPick: () => void navigator.clipboard.writeText(disk),
  }
  return [...inVecdo, ...reveal, copy]
}

/** Words as they were written, with the files and folders of the task that they name as links. */
function WithPaths({ text }: { text: string }) {
  const nodes: ReactNode[] = []
  let at = 0
  for (const { at: start, path } of pathsIn(text)) {
    if (start > at) nodes.push(text.slice(at, start))
    nodes.push(<PathLink key={start} path={path} look="path" />)
    at = start + path.length
  }
  if (at < text.length) nodes.push(text.slice(at))
  return <>{nodes}</>
}

/**
 * A line that an agent wrote outside the words of its answer, like a point of its status, with what can be opened in
 * it: addresses and links of Markdown, and the files and folders of the task, also as code. Until 2026-12-10 a point was
 * drawn as plain words, so that the path of a file or the address of a pull request in it could not be clicked.
 */
export function Words({ text }: { text: string }) {
  return (
    <>
      {wordParts(text).map((part, index) => {
        // The parts of a line never move.
        const key = index
        if (part.kind === 'words') return <WithPaths key={key} text={part.text} />
        if (part.kind === 'address')
          return (
            <WebLink key={key} url={part.url}>
              {part.url}
            </WebLink>
          )
        if (part.kind === 'code') {
          const path = pathOfCode(part.text)
          return path ? <PathLink key={key} path={path} look="code" /> : <code key={key}>{part.text}</code>
        }
        if (/^https?:\/\//i.test(part.target))
          return (
            <WebLink key={key} url={part.target}>
              {part.label}
            </WebLink>
          )
        const task = taskIdOf(part.target)
        if (task) return <TaskLink key={key} id={task} words={part.label} />
        const path = pathOfHref(part.target)
        return path ? (
          <PathLink key={key} path={path} look="link">
            {part.label}
          </PathLink>
        ) : (
          `[${part.label}](${part.target})`
        )
      })}
    </>
  )
}

/** What stands above the answer, where Vecdo woke the chat for it. */
const Lead = createContext<AnswerLead | null>(null)

function PassagePlace({ top, pulls, before }: { top: boolean; pulls: string; before: string }) {
  const lead = useContext(Lead)
  return top ? <AnswerNames {...{ pulls, lead }} /> : <PassageNames {...{ pulls, before, lead }} />
}

/** A part of Markdown with the words of a sentence, see `remarkPaths`. */
interface MarkdownNode {
  type: string
  value?: string
  children?: MarkdownNode[]
  data?: Record<string, unknown>
}

/** Parts of Markdown whose words are not looked through for paths: links and code have their own, and HTML is left out. */
const NOT_LOOKED_THROUGH = new Set(['link', 'linkReference', 'inlineCode', 'code', 'html', 'definition'])

/**
 * Marks the paths in the sentences of an answer, like docs/brand/logo/, as parts of their own, which are drawn as
 * `PathLink`, so that the engine is asked about them.
 */
function remarkPaths() {
  const look = (node: MarkdownNode) => {
    if (!node.children || NOT_LOOKED_THROUGH.has(node.type)) return
    node.children = node.children.flatMap((child): MarkdownNode[] => {
      if (child.type !== 'text' || !child.value) {
        look(child)
        return [child]
      }
      const text = child.value
      const parts: MarkdownNode[] = []
      let at = 0
      for (const { at: start, path } of pathsIn(text)) {
        if (start > at) parts.push({ type: 'text', value: text.slice(at, start) })
        parts.push({
          type: 'path',
          value: path,
          data: { hName: 'span', hProperties: { dataPath: path }, hChildren: [{ type: 'text', value: path }] },
        })
        at = start + path.length
      }
      if (parts.length === 0) return [child]
      if (at < text.length) parts.push({ type: 'text', value: text.slice(at) })
      return parts
    })
  }
  return look
}

/**
 * Addresses as they are written. A file:// address is a path for `PathLink`, and the id of a task is one for `TaskLink`:
 * neither is followed. The rest as usual.
 */
const urlOf = (url: string) =>
  /^file:/i.test(url) || taskIdOf(url) || pathOfHref(url) ? url : defaultUrlTransform(url)

/** Of text that is only to read: a link is its words then, and a picture what it is of. */
const nowhere = () => ''

/**
 * Text as it was written, like a message of the user or a note, with its addresses of the web as links, and the names of
 * tasks as in an answer, like in what Vecdo Bot wrote to another task.
 */
export const Linked = ({ text }: { text: string }) => (
  <>
    {withTasks(text, (words, key) => (
      <WithPages key={key} text={words} />
    ))}
  </>
)

function WithPages({ text }: { text: string }) {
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
      <div className={styles.blockActions} data-copy="skip">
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

/** The words of a node, for a code block. */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children)
  return ''
}

/** A point of a status, with what can be opened in it. */
const words = (text: string) => <Words text={text} />

/**
 * What belongs to the last status of the answer that is drawn, which is found by its JSON: an answer has one, and when an
 * agent wrote more, only the last one counts. What the agent handed over, what can be done with what is left, and what of
 * it is over.
 */
interface WithStatus {
  json: string
  handedOver: HandedOver | null
  foot: ReactNode
  over: readonly StatusKind[] | undefined
}
const WithLastStatus = createContext<WithStatus | null>(null)

/**
 * The card of a status, with what the agent handed over with the answer as its last group. A status without points
 * shows no card, unless something was handed over.
 */
function Status({
  status,
  json,
  onReply,
}: {
  status: StatusSection[]
  /** The JSON of this status, as it was written. */
  json: string
  onReply?: ((point: string) => void) | undefined
}) {
  const last = useContext(WithLastStatus)
  const { handedOver = null, foot, over } = last?.json.trim() === json.trim() ? last : {}
  if (status.length === 0 && !handedOver) return null
  return (
    <StatusCard status={status} onReply={onReply} words={words} foot={foot} over={over}>
      {handedOver && <HandedOverInCard handedOver={handedOver} />}
    </StatusCard>
  )
}

/** The list in the card, which opens its things with the links of the chat. */
function HandedOverInCard({ handedOver }: { handedOver: HandedOver }) {
  const links = useContext(Links)
  return (
    <DeliveredList
      handedOver={handedOver}
      inCard
      read={links?.read}
      locator={links?.locator}
      onArtifact={links?.onArtifact}
      onShowFolder={links?.onShowFolder}
    />
  )
}

/** How the parts of Markdown are drawn in the chat. */
function componentsFor(
  onRun?: (command: string) => void,
  onReply?: (point: string) => void,
  decideApart = false,
  plain = false,
): Components {
  return {
    // The only one that is made here: the place for the names above a passage (`remarkPassages`), as HTML is left out.
    div: (place: { node?: unknown; 'data-top'?: string; 'data-pulls'?: string; 'data-before'?: string }) => (
      <PassagePlace
        top={place['data-top'] !== undefined}
        pulls={place['data-pulls'] ?? ''}
        before={place['data-before'] ?? ''}
      />
    ),
    // A block of code comes as <pre><code class="language-…">: drawn with Copy and Run.
    pre: ({ children }) => {
      const code = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : null
      const language = /language-(\S+)/.exec(code?.className ?? '')?.[1]?.toLowerCase() ?? ''
      const text = textOf(code?.children ?? children).replace(/\n$/, '')
      // Where the task stands, which the agent ends its answer with: a checklist. Half written, it is not shown yet;
      // whole but not a status, it is shown as it was written.
      if (language === STATUS_FENCE && !plain) {
        // What asks the user shows apart, in the card of what is left to them, when the chat has one for it. What is only
        // a note for them stays here, and so does what the agent handed over, also when no other point is left.
        const status = readStatus(text)?.flatMap((section) => {
          return decideApart && section.kind === 'decide' ? (askingPart(section, false) ?? []) : section
        })
        if (status) return <Status status={status} json={text} onReply={onReply} />
        if (!text.trimEnd().endsWith('}')) return <StatusComing />
      }
      return <CodeBlock text={text} language={language} onRun={onRun} />
    },
    a: ({ href, children }) => {
      if (!href || !/^https?:\/\//i.test(href)) {
        const task = href ? taskIdOf(href) : null
        if (task)
          return (
            <TaskLink id={task} words={textOf(children)}>
              {children}
            </TaskLink>
          )
        const path = href ? pathOfHref(href) : null
        return path ? (
          <PathLink path={path} look="link">
            {children}
          </PathLink>
        ) : (
          <span>{children}</span>
        )
      }
      // An address written in a sentence ends before its full stop or ။, which GitHub's Markdown keeps.
      const written = textOf(children)
      const plain = decodedUrl(href)
      // The words are the address: as it is read, or written with the same codes, like `%20`, which are read in the
      // address and stay in the words when another code in them is no letter.
      const isAddress = written === plain || decodedUrl(written) === plain
      if (isAddress && bareUrl(written) !== written) {
        const address = bareUrl(written)
        const after = written.slice(address.length)
        // It leads where the address leads as it was written: `href` without what follows the address, as Markdown
        // coded that. Read back from its letters, a % that is no code, which Markdown wrote as %25, was another address.
        const coded = encodeURI(after)
        const url = href.endsWith(coded) ? href.slice(0, -coded.length) : address
        return (
          <>
            <WebLink url={url}>{address}</WebLink>
            {after}
          </>
        )
      }
      return <WebLink url={href}>{children}</WebLink>
    },
    // Code in a sentence that is a path of the task, like `src/login.ts`, and a path in a sentence, like docs/brand/.
    code: ({ children, className }) => {
      const path = pathOfCode(textOf(children))
      return path ? <PathLink path={path} look="code" /> : <code className={className}>{children}</code>
    },
    span: ({ node, children }) => {
      const path = node?.properties?.dataPath
      return typeof path === 'string' ? <PathLink path={path} look="path" /> : <span>{children}</span>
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
    // Smaller than in a document, in a chat. `data-level` keeps the level of the Markdown for a copy.
    h1: ({ children }) => (
      <h3 className={styles.h1} data-level={1}>
        {children}
      </h3>
    ),
    h2: ({ children }) => (
      <h3 className={styles.h2} data-level={2}>
        {children}
      </h3>
    ),
    h3: ({ children }) => (
      <h4 className={styles.heading} data-level={3}>
        {children}
      </h4>
    ),
    h4: ({ children }) => (
      <h4 className={styles.heading} data-level={4}>
        {children}
      </h4>
    ),
    h5: ({ children }) => (
      <h4 className={styles.heading} data-level={5}>
        {children}
      </h4>
    ),
    h6: ({ children }) => (
      <h4 className={styles.heading} data-level={6}>
        {children}
      </h4>
    ),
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
  links = null,
  handedOver = null,
  foot = null,
  over,
  decideApart = false,
  plain = false,
  lead,
}: {
  text: string
  /** It is only to read, like a plan of Vecdo Bot, which a page may have had it write: no address in it leads anywhere. */
  plain?: boolean
  /** The names of tasks stand above it and its passages, with this around the first of them. Without it, none do. */
  lead?: AnswerLead | null | undefined
  onRun?: ((command: string) => void) | undefined
  onReply?: ((point: string) => void) | undefined
  /** The links of the chat of a task: its files and folders that the text names open a menu. */
  links?: ChatLinks | null
  /** What the agent handed over with this answer, which the card of its status ends with. */
  handedOver?: HandedOver | null
  /** What can be done with what its status leaves, under all of that. The same element as long as it is the same. */
  foot?: ReactNode
  /** What of its status is over, because the user ended the work after this answer. The same list as long as it is the same. */
  over?: readonly StatusKind[] | undefined
  /** What the user decides in its status shows in the card of what is left to them instead. */
  decideApart?: boolean | undefined
}) {
  const paths = links !== null
  const isNamed = lead !== undefined
  // When the task may have changed its files, the paths of the text look again, without the text being read again.
  const read = useMemo(
    () => (
      <ReactMarkdown
        remarkPlugins={[remarkGfm, ...(paths ? [remarkPaths] : []), ...(isNamed ? [remarkPassages] : [])]}
        components={componentsFor(onRun, onReply, decideApart, plain)}
        urlTransform={plain ? nowhere : urlOf}
        skipHtml
      >
        {text}
      </ReactMarkdown>
    ),
    [text, onRun, onReply, paths, isNamed, decideApart, plain],
  )
  // The same while the answer and what belongs to it stay the same, so that the card is not drawn again.
  const withStatus = useMemo<WithStatus | null>(() => {
    const json = handedOver || foot || over ? lastStatusJson(text) : null
    return json === null ? null : { json, handedOver, foot, over }
  }, [text, handedOver, foot, over])
  return (
    <div className={styles.text}>
      <Links.Provider value={links}>
        <WithLastStatus.Provider value={withStatus}>
          <Lead value={lead ?? null}>{read}</Lead>
        </WithLastStatus.Provider>
      </Links.Provider>
    </div>
  )
})
