import { type Account, type Chat, LOW_LEFT, type Settings, type SharedFolder } from '@vecdo/protocol'
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import iconArrowUp from '../assets/icon-arrow-up.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconRemove from '../assets/icon-close-12.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconFolder from '../assets/icon-folder-14.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconSkill from '../assets/icon-skills.svg'
import iconCommand from '../assets/icon-terminal-14.svg'
import { bridge } from '../engine.ts'
import { Menu } from '../parts/Menu.tsx'
import { Icon, Tile } from '../parts/parts.tsx'
import { type Draft, folderSummary, sizeOf } from './attachments.ts'
import styles from './Composer.module.css'
import { type Choice, pickModel, shownModels } from './choice.ts'
import { rememberedEffort } from './efforts.ts'
import { LimitsMenu } from './LimitsMenu.tsx'
import { ModelMenu } from './ModelMenu.tsx'
import { inserted, type Suggestion, typedAt } from './mentions.ts'
import type { Mentions } from './useMentions.ts'

/** The icon of each kind of row of "/" and "@". */
const ROW_ICONS: Record<Suggestion['kind'], string> = {
  command: iconCommand,
  skill: iconSkill,
  tool: iconSkill,
  file: iconFile,
  folder: iconFolder,
}

/** What the usage button needs to show what is left, and to offer the other logins at 0%. */
export interface Limits {
  /** The id of the model of the next message. */
  model: string
  context: Chat['context']
  accounts: Account[]
  settings: Pick<Settings, 'autoSwitch'>
  /** Sends the message with another login, from "Send it with another account". */
  onSendWith: (account: Account) => void
}

/** How long the usage button jumps before Menu / Limits opens by itself at 0%. */
const BOUNCE_MS = 450

/** What the account and model button needs to offer the other accounts and models. */
export interface Picker {
  accounts: Account[]
  settings: Settings
  choice: Choice | null
  onChoose: (choice: Choice) => void
  /** The new order of the models, for the settings. */
  /** `chosen`: the order of the models the user chose for the menu, else of all models. */
  onOrder: (order: string[], chosen: boolean) => void
  /** Opens Add an account. */
  onAddAccount: () => void
}

/** The radius of the middle of the ring of Limit / Ring, and its width: a circle of 14 with a hole of 9.24. */
const RING_RADIUS = 5.81
const RING_WIDTH = 2.38

/** Limit / Ring: what is left of the limit with the least left, from the top and clockwise. Amber when it is low. */
export function Ring({ left, low = left <= LOW_LEFT }: { left: number; low?: boolean }) {
  const circle = 2 * Math.PI * RING_RADIUS
  const part = (Math.min(100, Math.max(0, left)) / 100) * circle
  return (
    <svg className={styles.ring} width="14" height="14" viewBox="0 0 14 14" aria-hidden>
      <circle cx="7" cy="7" r={RING_RADIUS} fill="none" stroke="var(--line-focus)" strokeWidth={RING_WIDTH} />
      {part > 0 && (
        <circle
          cx="7"
          cy="7"
          r={RING_RADIUS}
          fill="none"
          stroke={low ? 'var(--status-waiting)' : 'var(--text-soft)'}
          strokeWidth={RING_WIDTH}
          strokeDasharray={`${part} ${circle}`}
          transform="rotate(-90 7 7)"
        />
      )}
    </svg>
  )
}

export interface ComposerProps {
  text: string
  onText: (text: string) => void
  placeholder: string
  /** The account of the next message, `null` while none can be chosen. */
  account: Account | null
  /** Like "Opus 5.5, high". */
  model: string | null
  /** The effort the model is used with, like "Max". Nothing when the CLI decides. */
  effort?: string | null
  /** What is left of the account, in percent, `null` while it is not known. */
  left: number | null
  /** Amber: little is left, or it runs out before it resets. Without it, at most `LOW_LEFT`. */
  low?: boolean
  /** An agent works: Stop, and Send for a message that it takes in at its next step. */
  running?: boolean
  onSend: () => void
  /** Words that are kept, not sent, like those of an automation: no send button, and Enter does what `onSend` does. */
  sendless?: boolean
  onStop?: () => void
  /** Goes up each time Send was pressed at 0%, and makes the usage jump. */
  bounces?: number
  /** Without it the account and model button opens nothing. */
  picker?: Picker
  /** Without it the usage button opens nothing. */
  limits?: Limits
  /** Reference chip: the lines of a file that the message is about, which can be removed. */
  reference?: { label: string; onRemove: () => void }
  /** The files of the message: added with +, by pasting, or by dropping them on the composer. */
  files?: { drafts: Draft[]; onAdd: (files: File[]) => void; onRemove: (id: string) => void }
  /**
   * The folders of the message, which its agent reads where they are: added with + or by dropping them on the
   * composer, as the owner chose on 2026-12-08.
   */
  folders?: {
    list: SharedFolder[]
    onAdd: (paths: string[]) => void
    onRemove: (path: string) => void
    onPick: () => void
  }
  /** What "/" and "@" offer. Without it they are only letters. */
  mentions?: Mentions
  /** In a main chat: to whom the message goes, the main chat or one of its tasks, chosen from a menu. */
  to?: { label: string; number: number | null; onChoose: (anchor: HTMLElement) => void }
}

/**
 * Composer of the design, the same on every screen: the message, a button to add files, the account and the model, what
 * is left, and Send or Stop. Enter sends, Shift+Enter starts a new line, and Enter that ends a word being typed in an
 * input method, like for Burmese, does not send. "/" offers the commands and the skills, "@" the MCP servers and the
 * files and folders, like in Claude Code and Codex: the arrows move, Enter or Tab puts one in, Escape closes the list.
 */
export function Composer({
  text,
  onText,
  placeholder,
  account,
  model,
  effort = null,
  left,
  low: lowProp,
  running = false,
  onSend,
  sendless = false,
  onStop,
  bounces = 0,
  picker,
  limits,
  reference,
  files,
  folders,
  mentions,
  to,
}: ComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null)
  const filePicker = useRef<HTMLInputElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const [adding, setAdding] = useState(false)
  const [dropping, setDropping] = useState(false)
  const low = lowProp ?? (left !== null && left <= LOW_LEFT)
  const accountButton = useRef<HTMLButtonElement>(null)
  const usageButton = useRef<HTMLButtonElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [usage, setUsage] = useState<'limits' | 'usedUp' | null>(null)
  const [cursor, setCursor] = useState(0)
  const [rows, setRows] = useState<Suggestion[]>([])
  const [highlighted, setHighlighted] = useState(0)
  /** Where the word starts whose list was closed with Escape, so that it stays closed while it is typed. */
  const [dismissed, setDismissed] = useState<number | null>(null)
  /** Where the cursor goes once a row is put into the message. */
  const nextCursor = useRef<number | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const typed = mentions ? typedAt(text, Math.min(cursor, text.length)) : null
  const showing = typed && typed.start !== dismissed && rows.length > 0 ? typed : null
  const typedKey = typed ? `${typed.sign}${typed.start}:${typed.words}` : ''

  // The rows of what is typed after "/" or "@", a moment later for files, which the engine looks for.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new word asks again, nothing else
  useEffect(() => {
    if (!mentions || !typed) return setRows([])
    let gone = false
    const timer = setTimeout(
      () =>
        void mentions.rows(typed).then((found) => {
          if (gone) return
          setRows(found)
          setHighlighted(0)
        }),
      typed.sign === '@' ? 80 : 0,
    )
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [typedKey, mentions])

  useEffect(() => {
    list.current?.querySelector(`[data-index="${highlighted}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlighted])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the cursor moves once the new text is in the box
  useLayoutEffect(() => {
    const at = nextCursor.current
    if (at === null || !input.current) return
    nextCursor.current = null
    input.current.setSelectionRange(at, at)
    setCursor(at)
  }, [text])

  /** Puts a row into the message in the place of the typed word. "/model" opens the menu of models instead. */
  const pick = (row: Suggestion) => {
    if (!typed) return
    if (row.kind === 'command' && row.name === 'model') {
      nextCursor.current = typed.start
      onText(text.slice(0, typed.start) + text.slice(typed.end).replace(/^ /, ''))
      setRows([])
      if (picker) setMenuOpen(true)
      return
    }
    const next = inserted(text, typed, row)
    nextCursor.current = next.cursor
    onText(next.text)
  }

  // At 0% Send does not send: the usage jumps, and then Menu / Limits opens with the other logins to send it with.
  useEffect(() => {
    if (bounces === 0) return
    const timer = setTimeout(() => setUsage('usedUp'), BOUNCE_MS)
    return () => clearTimeout(timer)
  }, [bounces])

  // ⌃⌘1 to ⌃⌘9 choose the model at that place of the menu. The order is the user's, so it never chooses by itself.
  useEffect(() => {
    if (!picker) return
    const shortcut = (event: globalThis.KeyboardEvent) => {
      if (!event.ctrlKey || !event.metaKey || !/^[1-9]$/.test(event.key)) return
      const model = shownModels(picker.accounts, picker.settings)[Number(event.key) - 1]
      const next = model && pickModel(picker.choice, picker.accounts, model, rememberedEffort(model.key))
      if (!next) return
      event.preventDefault()
      picker.onChoose(next)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [picker])

  // The box grows with the message, up to a limit of its style, and scrolls after it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height depends on the text
  useLayoutEffect(() => {
    const box = input.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = `${box.scrollHeight}px`
  }, [text])

  // While the agent works, a message goes to it, and it takes it in at its next step.
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (showing && !event.nativeEvent.isComposing) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        setHighlighted((highlighted + step + rows.length) % rows.length)
        return
      }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        event.preventDefault()
        const row = rows[highlighted]
        if (row) pick(row)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setDismissed(showing.start)
        return
      }
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    onSend()
  }

  return (
    <section
      className={dropping ? `${styles.composer} ${styles.dropping}` : styles.composer}
      aria-label="Message"
      onDragOver={(event) => {
        if (!files || !event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(event) => {
        setDropping(false)
        if (!files || event.dataTransfer.files.length === 0) return
        event.preventDefault()
        // A folder comes as a file too: it is added as a folder, which its agent reads where it is.
        const dropped: File[] = []
        const paths: string[] = []
        for (const item of event.dataTransfer.items) {
          const file = item.kind === 'file' ? item.getAsFile() : null
          if (!file) continue
          if (folders && bridge && item.webkitGetAsEntry()?.isDirectory) paths.push(bridge.pathOf(file))
          else dropped.push(file)
        }
        if (paths.length > 0) folders?.onAdd(paths)
        if (dropped.length > 0) files.onAdd(dropped)
      }}
    >
      {((files && files.drafts.length > 0) || (folders && folders.list.length > 0)) && (
        <ul className={styles.drafts} aria-label="Files of the message">
          {folders?.list.map((folder) => (
            <li key={folder.path} className={styles.draft} title={folder.path}>
              <span className={styles.draftFolder}>
                <Icon src={iconFolder} size={14} />
                <span className={styles.draftText}>
                  <span className={styles.draftName}>{folder.name}</span>
                  <span className={styles.draftMeta}>{folderSummary(folder)} · read where it is</span>
                </span>
              </span>
              <button
                type="button"
                className={styles.draftRemove}
                aria-label={`Remove ${folder.name}`}
                onClick={() => folders.onRemove(folder.path)}
              >
                <Icon src={iconRemove} size={12} />
              </button>
            </li>
          ))}
          {files?.drafts.map((draft) => (
            <li key={draft.id} className={styles.draft} title={`${draft.name}, ${sizeOf(draft.size)}`}>
              {draft.preview ? (
                <img className={styles.draftPicture} src={draft.preview} alt={draft.name} />
              ) : (
                <span className={styles.draftFile}>
                  <Icon src={iconFile} size={14} />
                  <span className={styles.draftName}>{draft.name}</span>
                </span>
              )}
              <button
                type="button"
                className={styles.draftRemove}
                aria-label={`Remove ${draft.name}`}
                onClick={() => files?.onRemove(draft.id)}
              >
                <Icon src={iconRemove} size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {showing && (
        <div
          ref={list}
          className={styles.suggestions}
          role="listbox"
          aria-label={showing.sign === '/' ? 'Commands and skills' : 'Tools, files and folders'}
        >
          {rows.map((row, index) => (
            <button
              key={`${row.kind}:${row.name}`}
              type="button"
              role="option"
              data-index={index}
              aria-selected={index === highlighted}
              className={`${styles.suggestion} ${index === highlighted ? styles.suggestionOn : ''}`}
              // The keys stay in the message.
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setHighlighted(index)}
              onClick={() => pick(row)}
            >
              <Icon src={ROW_ICONS[row.kind]} size={14} />
              <span className={styles.suggestionName}>
                {showing.sign}
                {row.name}
              </span>
              {row.detail && <span className={styles.suggestionDetail}>{row.detail}</span>}
            </button>
          ))}
        </div>
      )}
      <div className={styles.input}>
        {to && (
          <button
            type="button"
            className={styles.to}
            title="Send it to the main chat or to one of its tasks"
            aria-haspopup="menu"
            onClick={(event) => to.onChoose(event.currentTarget)}
          >
            {to.number !== null && <span className={styles.toNumber}>{to.number}</span>}
            <span className={styles.toName}>{to.label}</span>
            <Icon src={iconChevronDown} size={12} />
          </button>
        )}
        {reference && (
          <span className={styles.reference}>
            <Icon src={iconFile} size={14} />
            <span className={styles.referenceText}>{reference.label}</span>
            <button type="button" className={styles.removeReference} aria-label="Remove" onClick={reference.onRemove}>
              <Icon src={iconRemove} size={12} />
            </button>
          </span>
        )}
        <textarea
          ref={input}
          data-composer
          data-shortcut="⌘L"
          className={styles.message}
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label={placeholder}
          // biome-ignore lint/a11y/noAutofocus: the box is what this screen is for
          autoFocus
          onChange={(event) => {
            onText(event.target.value)
            setCursor(event.target.selectionStart)
          }}
          onSelect={(event) => setCursor(event.currentTarget.selectionStart)}
          onKeyDown={keys}
          onPaste={(event) => {
            const pasted = [...event.clipboardData.files]
            if (!files || pasted.length === 0) return
            event.preventDefault() // a picture, not its name
            files.onAdd(pasted)
          }}
        />
      </div>
      <div className={styles.controls}>
        <button
          ref={addButton}
          type="button"
          className={styles.add}
          aria-label={folders ? 'Add files or a folder' : 'Add files'}
          aria-haspopup={folders ? 'menu' : undefined}
          title={
            files
              ? `Add files or pictures${folders ? ', or a folder' : ''}. You can also drop them here.`
              : 'Adding files comes later'
          }
          disabled={!files}
          onClick={() => (folders ? setAdding(!adding) : filePicker.current?.click())}
        >
          <Icon src={iconPlus} size={14} />
        </button>
        {adding && folders && (
          <Menu
            anchor={addButton}
            width={300}
            sections={[
              {
                key: 'add',
                searched: false,
                rows: [
                  {
                    key: 'files',
                    icon: iconFile,
                    name: 'Add files or pictures',
                    onPick: () => {
                      setAdding(false)
                      filePicker.current?.click()
                    },
                  },
                  {
                    key: 'folder',
                    icon: iconFolder,
                    name: 'Add a folder…',
                    detail: 'Read where it is',
                    onPick: () => {
                      setAdding(false)
                      folders.onPick()
                    },
                  },
                ],
              },
            ]}
            onClose={() => setAdding(false)}
          />
        )}
        <input
          ref={filePicker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            if (files && event.target.files) files.onAdd([...event.target.files])
            event.target.value = '' // the same file again
          }}
        />
        {account ? (
          <button
            ref={accountButton}
            type="button"
            className={styles.account}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => picker && setMenuOpen(!menuOpen)}
          >
            <Tile name={account.label} family={account.family} />
            <span className={styles.accountName}>{account.label}</span>
            {model && <span className={styles.model}>{model}</span>}
            {effort && <span className={styles.effort}>{effort}</span>}
            <Icon src={iconChevronDown} size={12} />
          </button>
        ) : (
          <span className={styles.noAccount}>No account is signed in</span>
        )}
        {menuOpen && picker && (
          <ModelMenu
            anchor={accountButton}
            accounts={picker.accounts}
            settings={picker.settings}
            choice={picker.choice}
            onChoose={picker.onChoose}
            onOrder={picker.onOrder}
            onAddAccount={picker.onAddAccount}
            onClose={() => {
              setMenuOpen(false)
              input.current?.focus()
            }}
          />
        )}
        <span className={styles.space} />
        {left !== null && (
          <button
            key={bounces}
            ref={usageButton}
            type="button"
            className={`${styles.usage} ${low ? styles.low : ''} ${bounces > 0 ? styles.bounce : ''}`}
            aria-label={`${Math.round(left)}% left`}
            aria-expanded={usage !== null}
            onClick={() => limits && setUsage(usage ? null : 'limits')}
          >
            <Ring left={left} low={low} />
            <span className={styles.percent}>{Math.round(left)}%</span>
          </button>
        )}
        {usage && limits && account && (
          <LimitsMenu
            anchor={usageButton}
            account={account}
            model={limits.model}
            context={limits.context}
            accounts={limits.accounts}
            settings={limits.settings}
            usedUp={usage === 'usedUp'}
            onSendWith={(other) => {
              setUsage(null)
              limits.onSendWith(other)
            }}
            onClose={() => {
              setUsage(null)
              input.current?.focus()
            }}
          />
        )}
        {running && (
          <button
            type="button"
            className={text.trim() ? styles.stopBeside : styles.send}
            aria-label="Stop"
            title="Stop"
            data-shortcut="⌘."
            onClick={onStop}
          >
            <span className={text.trim() ? styles.stopQuiet : styles.stop} />
          </button>
        )}
        {!sendless && (!running || text.trim()) && (
          <button
            type="button"
            className={styles.sendMain}
            aria-label="Send"
            title={running ? 'Send. It takes this in at its next step, without stopping.' : 'Send'}
            onClick={onSend}
          >
            <Icon src={iconArrowUp} colour="var(--on-ember)" />
          </button>
        )}
      </div>
    </section>
  )
}
