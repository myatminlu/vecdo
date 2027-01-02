import {
  type Account,
  ATTACHMENT_BYTES,
  ago,
  type Chat,
  isPaused,
  LOW_LEFT,
  type Quote,
  type Settings,
} from '@vecdo/protocol'
import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react'
import { folderOf, namesIn, shortPath } from '../../shared/paths.ts'
import iconArrowUp from '../assets/icon-arrow-up.svg'
import iconChat from '../assets/icon-chat.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconClock12 from '../assets/icon-clock-12.svg'
import iconRemove from '../assets/icon-close-12.svg'
import iconCopy from '../assets/icon-copy.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconFolder from '../assets/icon-folder-14.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconKey from '../assets/icon-key-18.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconProject from '../assets/icon-repository.svg'
import iconSkill from '../assets/icon-skills.svg'
import iconCommand from '../assets/icon-terminal-14.svg'
import iconLogin from '../assets/icon-you.svg'
import { bridge, pathOfFile } from '../engine.ts'
import type { UsageAge } from '../new-conversation/plan.ts'
import { isOfShell } from '../panel/terminal-keys.ts'
import { Menu, type MenuRow } from '../parts/Menu.tsx'
import { isInFront } from '../parts/pane.ts'
import { AccountTile, Icon, KeyMark, PauseMark, Tile } from '../parts/parts.tsx'
import { QuoteLine } from '../parts/QuoteLine.tsx'
import { isSecondHalf } from '../parts/useMeant.ts'
import { Viewer } from '../parts/Viewer.tsx'
import { keysOf, shortcutOf } from '../shell/shortcuts.ts'
import { TwoChats } from '../shell/two-chats.ts'
import { OpenPreview } from '../task/file-preview.ts'
import { REVEAL_LABEL } from '../task/places.tsx'
import { useDictate } from '../voice/Dictate.tsx'
import { spaced } from '../voice/plan.ts'
import { showSaid, writesElsewhere } from '../voice/said.ts'
import { onScreen } from '../voice/seen.ts'
import { useTalk } from '../voice/Talk.tsx'
import {
  type Added,
  apart,
  hasRoomFor,
  partsOfAdded,
  partsOfCopied,
  type Reads,
  rangeIn,
  type Taken,
} from './adding.ts'
import { folderSummary, sizeOf } from './attachments.ts'
import chipStyles from './Chip.module.css'
import { ChipPeek } from './ChipPeek.tsx'
import styles from './Composer.module.css'
import { useConnectHere } from './ConnectAccount.tsx'
import {
  type Chip,
  chipsIn,
  flatOf,
  forChat,
  type KeptFile,
  keptFile,
  keptFolder,
  nameOf,
  oneLineBreak,
  outgoing,
  type Part,
  partsOf,
  REF_SAYS,
  SECRET_SAYS_SHORT,
  textOf,
  withoutSigns,
  wordOf,
} from './chips.ts'
import { type Choice, choiceForAccount, hasSelectableChoice, modelChoices, pickModel, shownModels } from './choice.ts'
import { ownCommand } from './commands.ts'
import { isOfAnswer, keepsKeys } from './cursor.ts'
import { readDraft, saveDraft } from './drafts.ts'
import type { ChipLook, ChipShown } from './editor.ts'
import { rememberedEffort } from './efforts.ts'
import { LimitsMenu } from './LimitsMenu.tsx'
import { keyLeft } from './limits.ts'
import { composing, type EditorHandle, MessageEditor, type Range } from './MessageEditor.tsx'
import { ModelMenu } from './ModelMenu.tsx'
import { chipParts, inserted, rowKey, type Suggestion, typedAt } from './mentions.ts'
import { type OwnChoice, OwnMenu, ownWords } from './OwnMenu.tsx'
import { pastedTextFile, shouldAttachPastedText } from './paste.ts'
import {
  chipInPlaceOf,
  chipsInPlace,
  inWords,
  notFound,
  notKept,
  type PastedSecret,
  secretsOfPaste,
} from './pasted-secrets.ts'
import { SecretDialog } from './SecretDialog.tsx'
import type { Mentions } from './useMentions.ts'

/** The classes of a chip in the words. */
export const CHIP_LOOK: ChipLook = {
  chip: chipStyles.chip ?? '',
  file: chipStyles.chipFile ?? '',
  folder: chipStyles.chipFolder ?? '',
  place: chipStyles.chipPlace ?? '',
  secret: chipStyles.chipSecret ?? '',
  ref: chipStyles.chipRef ?? '',
  icon: chipStyles.chipIcon ?? '',
  picture: chipStyles.chipPicture ?? '',
  name: chipStyles.chipName ?? '',
  remove: chipStyles.chipRemove ?? '',
  removable: chipStyles.removable ?? '',
  pictured: chipStyles.pictured ?? '',
}

/** What a chip says besides its name: the size of a file, what is in a folder, and what of them stays where it is. */
function detailOf(chip: Chip): string | null {
  if (chip.k === 'secret') return SECRET_SAYS_SHORT
  if (chip.k === 'ref') return REF_SAYS[chip.ref.kind]
  if (chip.k === 'file') {
    const kept = keptFile(chip.id)
    return kept ? sizeOf(kept.size) : null
  }
  const kept = keptFolder(chip.path)
  return kept ? `${folderSummary(kept)} · read where it is` : 'Read where it is'
}

/** What a chip of the composer shows besides its name. */
const shownOf = (chip: Chip): ChipShown => ({
  detail: detailOf(chip),
  picture: chip.k === 'file' ? (keptFile(chip.id)?.thumb ?? null) : null,
})

const MAC = (bridge?.platform ?? 'darwin') === 'darwin'
/** ⌥⌘V is a key of a Mac. Elsewhere Ctrl+Alt is AltGr, which writes letters: there the menu alone adds a secret. */
const SECRET_KEYS = MAC

/** A path with the home folder as ~. */
const homeShort = (path: string) => shortPath(path, bridge?.home ?? null)

/** The icon of each kind of row of "/" and "@". */
const ROW_ICONS: Record<Suggestion['kind'], string> = {
  command: iconCommand,
  skill: iconSkill,
  tool: iconSkill,
  file: iconFile,
  folder: iconFolder,
  project: iconProject,
  login: iconLogin,
  task: iconChat,
}

/** What the usage button needs to show what is left, and to offer the other logins at 0%. */
export interface Limits {
  /** The id of the model of the next message. */
  model: string
  context: Chat['context']
  accounts: Account[]
  settings: Pick<Settings, 'autoSwitch'>
  /** What the task has spent with keys in this month (`spentWithKeys`). */
  spent?: () => Promise<number | null>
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
  onOrder?: (order: string[], chosen: boolean) => void
  /** Opens Add an account. */
  onAddAccount?: () => void
  /** For what works by itself, like Vecdo Bot: what the choice is for, and how it is left to Vecdo again. */
  own?: OwnChoice
}

/** The radius of the middle of the ring of Limit / Ring, and its width: a circle of 14 with a hole of 9.24. */
const RING_RADIUS = 5.81
const RING_WIDTH = 2.38

/** What the usage button says to a screen reader and on hover: also that nobody knows it now, since when and why. */
export function leftWords(left: number | null, age: UsageAge | null, now = Date.now()): string {
  if (!age) return `${Math.round(left ?? 0)}% left`
  const was =
    left === null
      ? 'What is left is not known yet.'
      : `It had ${Math.round(left)}% left${age.at === null ? '' : ` ${ago(age.at, now)} ago`}. What is left now is not known.`
  return [was, age.why].filter(Boolean).join(' ')
}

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

/**
 * The composer that ⌘U and ⇧⌘U add to: the one with the keys, else the first on the screen, of two chats there the one in
 * front, and while something is open over the window only one in it, like Keep an idea.
 */
function takesFiles(): HTMLElement | null {
  const open = [...document.querySelectorAll<HTMLElement>('[data-takes-files]')].filter(
    (composer) => composer.getClientRects().length > 0 && isInFront(composer),
  )
  const over = document.querySelector('[data-dim]')
  const here = over ? open.filter((composer) => over.contains(composer)) : open
  return here.find((composer) => composer.contains(document.activeElement)) ?? here[0] ?? null
}

export interface ComposerProps {
  text: string
  onText: (text: string) => void
  /**
   * What the words are kept under until they are sent (`drafts.ts`), so that what was said to this composer arrives there
   * when it shows another chat meanwhile. Without it, they go with the composer.
   */
  draftKey?: string
  placeholder: string
  /** Whose chat this is, like the title of a task. It says so while another chat is on the screen too. */
  whose?: string
  /** The account of the next message, `null` while none can be chosen. */
  account: Account | null
  /** Opens Accounts when there is no usable account for a new conversation. */
  onOpenAccounts?: () => void
  /** Like "Opus 5.5, high". */
  model: string | null
  /** The effort the model is used with, like "Max". Nothing when the CLI decides. */
  effort?: string | null
  /** What is left of the account, in percent, `null` while it is not known. */
  left: number | null
  /** `left` is an old figure, or nobody knows it yet: shown with a clock and its age, never like what is left now. */
  age?: UsageAge | null
  /** Amber: little is left, or it runs out before it resets. Without it, at most `LOW_LEFT`. */
  low?: boolean
  /** An agent works: Stop, and Send for a message that it takes in at its next step. */
  running?: boolean
  /** A message is being submitted now: disable repeated sends while keeping layout steady. */
  sending?: boolean
  onSend: () => void
  /** Words that are kept, not sent, like those of an automation: no send button, and Enter does what `onSend` does. */
  sendless?: boolean
  /** Files are read for the words: `done` once they are in them, with `false` when one does not come. */
  onReading?: (done: Promise<boolean>) => void
  onStop?: () => void
  /** Goes up each time Send was pressed at 0%, and makes the usage jump. */
  bounces?: number
  /** Without it the account and model button opens nothing. */
  picker?: Picker
  /** Without it the usage button opens nothing. */
  limits?: Limits
  /** Reference chip: the lines of a file that the message is about, which can be removed. */
  reference?: { label: string; onRemove: () => void }
  /** The message that this one replies to, over the words. × and Escape take it away. */
  reply?: { quote: Quote; agent?: string; onRemove: () => void } | undefined
  /**
   * Files and folders as chips in the words, as the owner asked on 2026-12-10: added with +, by pasting or dropping
   * them where the cursor is, and copied with the words from other composers. A folder is read where it is, as the
   * owner chose on 2026-12-08, and so is a file that is too large, or one too many (`adding.ts`). Without it, nothing
   * can be added.
   */
  chips?: Omit<Reads, 'pathOf'> & {
    /** What could not be added, like a file that is gone, `null` once all went well. */
    onProblem: (problem: string | null) => void
  }
  /**
   * The passwords and keys of the task, as the owner decided on 2026-12-10: "Add a secret…" in + and ⌥⌘V add one as a
   * chip, and a paste that clearly looks like one is offered to be kept as one. Without it, like for a task that has no
   * chat yet, there are none.
   */
  secrets?: {
    chatId: string
    /** Keeps a value for the task, and gives its name and where its agent reads it. */
    add: (name: string, value: string) => Promise<{ name: string; path: string }>
  }
  /** What "/" and "@" offer. Without it they are only letters. */
  mentions?: Mentions
  /** In a main chat: to whom the message goes, the main chat or one of its tasks, chosen from a menu. */
  to?: { label: string; number: number | null; onChoose: (anchor: HTMLElement) => void }
  /** Stands in the place of the account and what is left, for words that no agent gets now, like an idea. */
  instead?: ReactNode
  /** Beside the account: whether the agents here stop for a permission, like "Full permission". */
  permission?: ReactNode
  /** Beside Stop: ends the work of the chat, for who is satisfied with it (Enough.tsx). */
  enough?: ReactNode
}

/**
 * The row of buttons under the message. How wide it is decides what it says, and `paid` that an API key pays. One of them
 * can go with the press on it, like `enough`, and where the row is narrow another one comes into its place: the second half
 * of a double click is only for the button that the first was on.
 */
function Controls({ paid, children }: { paid: boolean; children: ReactNode }) {
  const pressed = useRef<Element | null>(null)
  const onClickCapture = (event: MouseEvent) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null
    if (!isSecondHalf(event) || button === pressed.current) pressed.current = button
    else event.stopPropagation()
  }
  return (
    <div className={`${styles.controls} ${paid ? styles.paid : ''}`}>
      <div className={styles.row} onClickCapture={onClickCapture}>
        {children}
      </div>
    </div>
  )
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
  draftKey,
  placeholder,
  whose,
  account,
  onOpenAccounts,
  model,
  effort = null,
  left,
  age = null,
  low: lowProp,
  running = false,
  sending = false,
  onSend,
  sendless = false,
  onReading,
  onStop,
  bounces = 0,
  picker,
  limits,
  reference,
  reply,
  chips,
  secrets,
  mentions,
  to,
  instead,
  permission,
  enough,
}: ComposerProps) {
  const editor = useRef<EditorHandle>(null)
  const section = useRef<HTMLElement>(null)
  const filePicker = useRef<HTMLInputElement>(null)
  const openPreview = useContext(OpenPreview)
  const writesTo = useContext(TwoChats) ? whose : undefined
  /** The chip whose menu is open, and the file of the message that the viewer shows. */
  const [chipMenu, setChipMenu] = useState<{ chip: Chip; element: HTMLElement } | null>(null)
  const chipAnchor = useRef<HTMLElement | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const [adding, setAdding] = useState(false)
  const [dropping, setDropping] = useState(false)
  /**
   * The dialog that keeps a secret: its name and value at first, and where its chip goes. `pasted`: the value is in the
   * words of the message, as it was pasted, and its chip takes its place there.
   */
  const [keeping, setKeeping] = useState<{ name: string; value: string; range: Range | null; pasted: boolean } | null>(
    null,
  )
  /**
   * What was pasted and clearly looks like a password or a key, which is offered to be kept as a secret, each value
   * once (4a), and all of them in one line. `of`: in which message, because the box shows one after the other.
   */
  const [offer, setOffer] = useState<(PastedSecret & { of: string | undefined })[]>([])
  const offered = useRef(new Set<string>())
  /** What the line of the offer says when keeping did not go as asked, like a value that the message no longer has. */
  const [offerNote, setOfferNote] = useState<{ of: string | undefined; text: string } | null>(null)
  /** Several secrets are being kept, which a second click does not start again, also before the button says so. */
  const [keepingAll, setKeepingAll] = useState(false)
  const keepingNow = useRef(false)
  const low = age === null && (lowProp ?? (left !== null && left <= LOW_LEFT))
  /** A key costs money, so it shows dollars where a login shows a percent, also when it has no budget. */
  const money = account?.kind === 'key' ? keyLeft(account) : null
  const accountButton = useRef<HTMLButtonElement>(null)
  const usageButton = useRef<HTMLButtonElement>(null)
  /** `'models'`: with the models beside it, where one that cannot be used says why. */
  const [menuOpen, setMenuOpen] = useState<boolean | 'models'>(false)
  const [usage, setUsage] = useState<'limits' | 'usedUp' | null>(null)
  const [cursor, setCursor] = useState(0)
  const [asked, setAsked] = useState<Suggestion[]>([])
  const [highlighted, setHighlighted] = useState(0)
  /** Where the word starts whose list was closed with Escape, so that it stays closed while it is typed. */
  const [dismissed, setDismissed] = useState<number | null>(null)
  const list = useRef<HTMLDivElement>(null)
  // "/" and "@" are looked for in the words with each chip as one letter, where the cursor counts too.
  const flat = flatOf(text)
  const here = useConnectHere({
    asks: !instead && !account,
    only: picker?.own?.only,
    written: flat.trim() !== '',
    focus: () => editor.current?.focus(),
    onConnected: (connected) => {
      if (!picker || picker.own) return
      const models = modelChoices(picker.accounts, picker.settings.modelOrder)
      const next = choiceForAccount(connected, models, undefined, null, picker.settings, rememberedEffort)
      if (next) picker.onChoose(next)
    },
  })
  const typed = mentions ? typedAt(flat, Math.min(cursor, flat.length), mentions.spaces) : null
  const typedKey = typed ? `${typed.sign}${typed.start}:${typed.words}` : ''
  // What the window knows itself is there with the key, so that Enter never picks a row of the words before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the word is in its key
  const known = useMemo(() => (typed && mentions?.now ? mentions.now(typed) : null), [typedKey, mentions])
  const rows = known ?? asked
  const showing = typed && typed.start !== dismissed && rows.length > 0 ? typed : null

  // Closed is only the list of the word that was typed then: a new one at the same place, like in the next message, opens it.
  const typing = typed !== null
  useEffect(() => {
    if (!typing) setDismissed(null)
  }, [typing])

  // The rows of what is typed after "/" or "@", a moment later for files, which the engine looks for.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new word asks again, nothing else
  useEffect(() => {
    setHighlighted(0)
    if (!mentions || !typed || mentions.now) return setAsked([])
    let gone = false
    const timer = setTimeout(
      () =>
        void mentions.rows(typed).then((found) => {
          if (gone) return
          setAsked(found)
          setHighlighted(0)
        }),
      typed.sign === '@' ? 80 : 0,
    )
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [typedKey, mentions === undefined, mentions?.now === undefined, mentions?.rows])

  useEffect(() => {
    list.current?.querySelector(`[data-index="${highlighted}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlighted])

  /** Puts a row into the message in the place of the typed word. "/model" opens the menu of models instead. */
  const pick = (row: Suggestion) => {
    if (!typed) return
    const word = { from: typed.start, to: typed.end }
    if (row.kind === 'command' && row.name === 'model') {
      editor.current?.insert([], word)
      setAsked([])
      if (here.missing) here.open()
      else if (picker) setMenuOpen(true)
      return
    }
    const chip = chipParts(flat, typed, row)
    if (chip) return editor.current?.insert(chip, word)
    const next = inserted(flat, typed, row)
    editor.current?.insert([next.text.slice(typed.start, next.text.length - (flat.length - typed.end))], word)
  }

  // A file whose bytes Vecdo no longer has, like in a draft from before Vecdo was restarted, leaves the words.
  useEffect(() => {
    if (!text.includes('"k":"file"')) return
    const parts = partsOf(text)
    const there = parts.filter((part) => typeof part === 'string' || part.k !== 'file' || keptFile(part.id))
    if (there.length !== parts.length) onText(textOf(there))
  }, [text, onText])

  // The words now, also while a file is read or a folder looked at, which takes a moment.
  const words = useRef(text)
  words.current = text

  /** Puts parts in where they were dropped or pasted, or where the cursor is. */
  const place = (parts: Part[], range: Range | null) => {
    if (parts.length === 0) return
    const at = range ?? editor.current?.selection() ?? null
    const flatNow = flatOf(words.current)
    const before = at ? flatNow.charAt(at.from - 1) : flatNow.at(-1)
    editor.current?.insert(apart(parts, before, at ? flatNow.charAt(at.to) : ''), at)
  }

  /**
   * What the user said, where the cursor is, as one step of Undo. While they write somewhere else, like in the terminal,
   * it goes to the end, and the keys stay there. So it does under a panel, where nothing takes a cursor.
   */
  const putSaid = (said: string) => {
    const plain = oneLineBreak(withoutSigns(said))
    if (writesElsewhere(section.current) || !onScreen({ element: () => section.current })) {
      return onText(words.current + spaced(words.current, plain, ''))
    }
    const now = flatOf(words.current)
    const at = editor.current?.selection() ?? { from: now.length, to: now.length }
    const added = spaced(now.slice(0, at.from), plain, now.slice(at.to))
    editor.current?.insert([added], at)
    showSaid(section.current?.querySelector<HTMLElement>('[data-composer]') ?? null, at.from, at.from + added.length)
  }
  const dictate = useDictate({
    draft: draftKey ?? null,
    put: putSaid,
    keep: draftKey
      ? (said) => {
          const before = readDraft(draftKey)
          saveDraft(draftKey, before + spaced(before, oneLineBreak(withoutSigns(said)), ''))
        }
      : null,
    focus: () => {
      if (!section.current?.contains(document.activeElement)) editor.current?.focus(true)
    },
    element: () => section.current,
  })
  const talk = useTalk(section, { off: sendless })
  /** Send, but while the user speaks it only finishes that: what was heard is never sent before they saw it. */
  const send = () => {
    if (dictate?.on) return dictate.finish()
    if (isOfAnswer()) return
    // Nobody can work on it yet, so the box connects an account first. What Vecdo does itself, like "/mcp", needs none.
    if (here.missing && !sendless && flat.trim() && !ownCommand(outgoing(text).words)) return here.send()
    onSend()
    // Pressed with the keys, the button goes with the words.
    editor.current?.focus()
  }

  // The same box shows one chat after the other: whose message it has now.
  const shown = useRef(draftKey)
  shown.current = draftKey
  /** What this message is kept under, once the box shows another one, or is gone: what comes for it late goes there. */
  const elsewhere = () => (draftKey && (shown.current !== draftKey || !editor.current) ? draftKey : null)
  // What is open over the box is about its message, like a secret for its task: another one comes without it. Its box
  // has the keys of a menu that goes, but not those of the secret, whose last letters would stand in the message.
  const [over, setOver] = useState({ of: draftKey, menu: false })
  if (over.of !== draftKey) {
    setOver({ of: draftKey, menu: menuOpen !== false || adding || chipMenu !== null || viewing !== null })
    setKeeping(null)
    setChipMenu(null)
    setViewing(null)
    setAdding(false)
    setMenuOpen(false)
    setUsage(null)
  }
  useEffect(() => {
    if (over.menu) editor.current?.focus()
  }, [over])
  const coming = useRef<Promise<unknown>>(Promise.resolve())
  /**
   * What comes in goes one after the other: reading files takes a moment, and the next has to know what room is left. It
   * goes into the message that it was added to, also when the box shows another one by then, or is gone.
   */
  const bring = (take: (text: string) => Promise<Taken>, range: Range | null) => {
    const had = words.current
    const work = async () => {
      const away = elsewhere()
      const { parts, problem } = await take(away ? readDraft(away) : words.current)
      if (problem) chips?.onProblem(problem)
      const left = elsewhere()
      const before = left ? readDraft(left) : ''
      if (!left) place(parts, range && rangeIn(words.current, range, had))
      else if (parts.length > 0) saveDraft(left, before + textOf(apart(parts, flatOf(before).at(-1), '')))
      return problem === null
    }
    const done = coming.current.then(work, work)
    coming.current = done
    onReading?.(done)
  }

  /** Adds files and folders as chips where they were dropped or pasted, or where the cursor is. */
  const add = (added: Added, range: Range | null) => {
    if (!chips || (added.files.length === 0 && added.folders.length === 0)) return
    chips.onProblem(null)
    bring((has) => partsOfAdded(added, has, { ...chips, pathOf: pathOfFile }), range)
  }

  /** Puts in parts that were copied from a composer or from a sent message of Vecdo. */
  const paste = (copied: Part[], range: Range | null) => {
    if (!chips) return
    // A secret only into the composer of its own task, whose agent can read it; elsewhere its name.
    const mine = forChat(copied, secrets?.chatId ?? null, mentions?.find)
    bring((has) => partsOfCopied(mine, has, { ...chips, pathOf: pathOfFile }), range)
  }

  /** The chip of a secret that the engine keeps for the task. */
  const chipOfKept = (chatId: string, kept: { name: string; path: string }): Chip => ({
    k: 'secret',
    chatId,
    name: kept.name,
    path: kept.path,
  })
  /**
   * Keeps a secret for the task and puts its chip where it was asked for. One that was pasted gets its chip in every
   * place of the words where its value is, as it was pasted, so that the message never has the value: when the words no
   * longer have it, the line of the offer says so, and never the chip alone.
   */
  const keepSecret = async (name: string, value: string) => {
    if (!secrets || !keeping) return
    const kept = await secrets.add(name, value).catch((error: unknown) => {
      // The dialog that says it is gone with its message, which says it once it is back.
      if (elsewhere()) setOfferNote({ of: draftKey, text: notKept(name, error) })
      throw error
    })
    const chip = chipOfKept(secrets.chatId, kept)
    const left = elsewhere()
    const now = left ? readDraft(left) : words.current
    const next = keeping.pasted ? chipInPlaceOf(now, keeping.value, chip) : { text: now, places: 0 }
    if (left) {
      const atItsEnd = () => now + textOf(apart([chip], flatOf(now).at(-1), ''))
      return saveDraft(left, next.places > 0 ? next.text : atItsEnd())
    }
    if (keeping.pasted) {
      if (next.places > 0) onText(next.text)
      else place([chip], null)
      setOfferNote(next.places > 0 ? null : { of: draftKey, text: notFound([kept.name]) })
      setOffer((now) => now.filter((other) => other.value !== keeping.value))
    } else place([chip], keeping.range)
    setKeeping((asks) => (asks === keeping ? null : asks))
    editor.current?.focus()
  }
  /**
   * Keeps every secret that is offered, each under the name that its words gave it, and puts their chips in the places
   * of their values. One that could not be kept stays offered, with why.
   */
  const keepOffered = async (all: PastedSecret[]) => {
    if (!secrets || keepingNow.current) return
    const { chatId } = secrets
    keepingNow.current = true
    setKeepingAll(true)
    setOfferNote(null)
    const kept: { value: string; chip: Chip }[] = []
    let problem: string | null = null
    for (const { name, value } of all) {
      try {
        kept.push({ value, chip: chipOfKept(chatId, await secrets.add(name, value)) })
      } catch (error) {
        problem = notKept(name, error)
        break
      }
    }
    keepingNow.current = false
    setKeepingAll(false)
    // The words as they are now, after the engine answered: what was typed meanwhile stays.
    const left = elsewhere()
    const next = chipsInPlace(left ? readDraft(left) : words.current, kept)
    const says = problem ?? (next.missing.length > 0 ? notFound(next.missing.map(({ chip }) => nameOf(chip))) : null)
    setOffer((now) => now.filter((other) => !kept.some(({ value }) => value === other.value)))
    setOfferNote(says === null ? null : { of: draftKey, text: says })
    if (left) return saveDraft(left, next.text)
    if (next.text !== words.current) onText(next.text)
    editor.current?.focus()
  }
  /**
   * Offers to keep what was pasted as secrets, when it clearly looks like passwords or keys: every one of a paste, once
   * for each value, never in the way. A later paste with another one is offered with those that still wait.
   */
  const pastedWords = (pasted: string) => {
    if (!secrets) return
    const found = secretsOfPaste(pasted, offered.current)
    if (found.length === 0) return
    for (const { value } of found) offered.current.add(value)
    setOffer((now) => [...now, ...found.map((one) => ({ ...one, of: draftKey }))])
    setOfferNote(null)
  }
  // An offer goes once its words are no longer in the message, like after Send, and what the line said with it.
  useEffect(() => {
    const stays = (one: (typeof offer)[number]) => one.of !== draftKey || inWords(text, one.value)
    setOffer((now) => (now.every(stays) ? now : now.filter(stays)))
    if (text === '') setOfferNote((now) => (now?.of === draftKey ? null : now))
  }, [text, draftKey])
  /** What is offered now: only what the words of the message still have. */
  const offering = offer.filter(({ of, value }) => of === draftKey && inWords(text, value))
  const offerSays = offerNote && offerNote.of === draftKey ? offerNote.text : null

  /** What the menu of a chip offers: preview a file, show it or a folder in Finder, copy it, take it out. */
  const chipRows = (chip: Chip, element: HTMLElement): MenuRow[] => {
    const file = chip.k === 'file' ? keptFile(chip.id) : null
    const where = chip.k === 'folder' ? chip.path : (file?.from ?? null)
    const openFile = (picked: KeptFile) => {
      if (!openPreview) return setViewing(picked.id)
      openPreview({
        files: [
          {
            file: { id: picked.id, name: picked.name, mediaType: picked.mediaType, size: picked.size },
            from: null,
            title: null,
          },
        ],
        start: 0,
        locator: null,
        read: async () => ({
          mediaType: picked.mediaType,
          data: picked.data,
          ...(picked.from ? { path: picked.from } : {}),
        }),
      })
    }
    return [
      ...(file ? [{ key: 'open', icon: iconFile, name: 'Preview', onPick: () => openFile(file) }] : []),
      ...(where && bridge?.reveal
        ? [{ key: 'reveal', icon: iconFolderOpen, name: REVEAL_LABEL, onPick: () => void bridge?.reveal(where) }]
        : []),
      { key: 'copy', icon: iconCopy, name: 'Copy', onPick: () => editor.current?.copy(element) },
      { key: 'remove', icon: iconRemove, name: 'Remove', onPick: () => editor.current?.remove(element) },
    ]
  }

  // At 0% Send does not send: the usage jumps, and then Menu / Limits opens with the other logins to send it with. Only
  // for a press here: not for another message that the box shows by then, nor in a box that comes back later.
  const jumped = useRef(bounces)
  useEffect(() => {
    if (bounces === jumped.current) return
    jumped.current = bounces
    const pressedIn = shown.current
    const timer = setTimeout(() => shown.current === pressedIn && setUsage('usedUp'), BOUNCE_MS)
    return () => clearTimeout(timer)
  }, [bounces])

  const closeMenu = () => {
    setMenuOpen(false)
    editor.current?.focus()
  }

  /** What a shortcut opens where it can choose nothing: the way to an account while there is none, or the menu, with why. */
  const opened = useEffectEvent((barred: boolean) => {
    if (here.missing) here.open()
    else if (barred) setMenuOpen('models')
    return here.missing || barred
  })
  // ⌃⌘1 to ⌃⌘9 choose the model at that place of the menu. The order is the user's, so it never chooses by itself.
  useEffect(() => {
    if (!picker) return
    const shortcut = (event: globalThis.KeyboardEvent) => {
      if (!event.ctrlKey || !event.metaKey || !/^[1-9]$/.test(event.key)) return
      if (!isInFront(section.current)) return
      const { accounts, own } = picker
      const model = shownModels(accounts, picker.settings, own?.offered)[Number(event.key) - 1]
      // The same places as in every menu, also of one that cannot be used here.
      if (opened(model?.barred === true)) return event.preventDefault()
      const next =
        model &&
        pickModel(picker.choice, own?.offered ?? accounts, model, own ? undefined : rememberedEffort(model.key))
      if (!next) return
      event.preventDefault()
      picker.onChoose(next)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [picker])

  const pickFiles = () => filePicker.current?.click()
  /** The dialog of the system for a folder, which goes where the cursor was. */
  const pickFolder = () => {
    const at = editor.current?.selection() ?? null
    void bridge?.pickFolder().then((path) => {
      if (path) add({ files: [], folders: [path] }, at)
    })
  }

  // ⌘U adds files and ⇧⌘U a folder, as the owner asked on 2026-12-19, also when the keys are not in the message.
  const picking = useRef({ pickFiles, pickFolder })
  picking.current = { pickFiles, pickFolder }
  const canAdd = chips !== undefined
  useEffect(() => {
    if (!canAdd) return
    const shortcut = (event: globalThis.KeyboardEvent) => {
      const what = shortcutOf(event, MAC)
      if ((what !== 'files' && what !== 'folder') || event.defaultPrevented || isOfShell(event, MAC)) return
      if (takesFiles() !== section.current) return
      // Also where nothing opens: ⌘U is no underline in a message.
      event.preventDefault()
      if (event.repeat) return
      if (what === 'files') picking.current.pickFiles()
      else picking.current.pickFolder()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [canAdd])

  // While the agent works, a message goes to it, and it takes it in at its next step.
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    // The user has said all, as Esc ends the dictation of macOS too: the words come in, and only Cancel throws them away.
    if (dictate?.on && event.key === 'Escape' && !composing(event)) {
      event.preventDefault()
      dictate.finish()
      return
    }
    // ⌥⌘V: what was copied becomes a secret of the task, as the owner chose on 2026-12-10 (2a).
    if (secrets && SECRET_KEYS && event.altKey && event.metaKey && event.code === 'KeyV') {
      event.preventDefault()
      const range = editor.current?.selection() ?? null
      const ask = (name: string, value: string) => !elsewhere() && setKeeping({ name, value, range, pasted: false })
      void (bridge?.clipboardText() ?? navigator.clipboard.readText()).then(
        (copied) => {
          const [found] = secretsOfPaste(copied)
          ask(found?.name ?? '', found?.value ?? copied.trim())
        },
        () => ask('', ''),
      )
      return
    }
    if (showing && !composing(event)) {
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
    if (event.key === 'Escape' && reply && !composing(event)) {
      event.preventDefault()
      reply.onRemove()
      return
    }
    if (event.key !== 'Enter' || event.shiftKey || composing(event)) return
    event.preventDefault()
    // Return that chose something in a menu, held down a little longer, sends nothing.
    if (sending || event.repeat) return
    send()
  }

  const viewed = viewing ? keptFile(viewing) : null
  const canPick = Boolean(picker && (!onOpenAccounts || hasSelectableChoice(picker.accounts)))

  const message = (
    <section
      ref={section}
      className={dropping ? `${styles.composer} ${styles.dropping}` : styles.composer}
      aria-label={writesTo ? `Message to ${writesTo}` : 'Message'}
      data-takes-files={chips ? '' : undefined}
      {...keepsKeys}
      onDragOver={(event) => {
        if (!chips || !event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(event) => {
        // Beside the words, like on the buttons: at the end of the words. The words take their own drops.
        setDropping(false)
        if (event.defaultPrevented || !chips || event.dataTransfer.files.length === 0) return
        event.preventDefault()
        const files: File[] = []
        const folders: string[] = []
        for (const item of event.dataTransfer.items) {
          const file = item.kind === 'file' ? item.getAsFile() : null
          if (!file) continue
          if (bridge && item.webkitGetAsEntry()?.isDirectory) folders.push(bridge.pathOf(file))
          else files.push(file)
        }
        add({ files, folders }, null)
      }}
    >
      {showing && (
        <div
          ref={list}
          className={styles.suggestions}
          role="listbox"
          aria-label={
            showing.sign === '/'
              ? 'Commands and skills'
              : mentions?.find
                ? 'Projects, accounts and tasks'
                : 'Tasks, tools, files and folders'
          }
        >
          {rows.map((row, index) => (
            <Fragment key={rowKey(row)}>
              {row.group && row.group !== rows[index - 1]?.group && (
                <p className={styles.suggestionGroup} role="presentation">
                  {row.group}
                </p>
              )}
              <button
                type="button"
                role="option"
                data-index={index}
                aria-selected={index === highlighted}
                title={row.title}
                className={`${styles.suggestion} ${index === highlighted ? styles.suggestionOn : ''} ${row.closed ? styles.suggestionClosed : ''}`}
                // The keys stay in the message.
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlighted(index)}
                onClick={() => pick(row)}
              >
                {row.family ? (
                  <Tile name={row.name} family={row.family} />
                ) : (
                  <Icon src={ROW_ICONS[row.kind]} size={14} />
                )}
                <span className={styles.suggestionName}>
                  {showing.sign}
                  {row.name}
                </span>
                {row.detail && <span className={styles.suggestionDetail}>{row.detail}</span>}
              </button>
            </Fragment>
          ))}
        </div>
      )}
      <ChipPeek hidden={chipMenu !== null} className={styles.input}>
        {writesTo && !to && (
          <p className={styles.writesTo} title={writesTo}>
            To <b className={styles.writesToName}>{writesTo}</b>
          </p>
        )}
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
        {reply && (
          <QuoteLine
            quote={reply.quote}
            agent={reply.agent}
            onRemove={() => {
              reply.onRemove()
              editor.current?.focus()
            }}
          />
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
        <MessageEditor
          ref={editor}
          value={text}
          draftKey={sendless ? undefined : draftKey}
          onChange={(now) => {
            words.current = now
            onText(now)
          }}
          onCaret={setCursor}
          placeholder={placeholder}
          className={styles.message}
          look={CHIP_LOOK}
          shownOf={shownOf}
          shortcut="⌘L"
          onKeyDown={keys}
          onTextPaste={
            chips
              ? (words, range) => {
                  if (!shouldAttachPastedText(words)) return false
                  // One with passwords or keys stays words, which the offer can take them out of: a file would go to
                  // the agent with them, and nobody would have been asked.
                  if (secrets && secretsOfPaste(words, new Set()).length > 0) return false
                  const names = chipsIn(text).flatMap((chip) => (chip.k === 'file' ? [chip.name] : []))
                  const file = pastedTextFile(words, names)
                  // Without room for one more file it stays words too, but not when it is too long even for a file.
                  if (file.size <= ATTACHMENT_BYTES && !hasRoomFor(text, file.size)) return false
                  add({ files: [file], folders: [] }, range)
                  return true
                }
              : undefined
          }
          onAdd={add}
          onParts={paste}
          onChip={(chip, element) => {
            chipAnchor.current = element
            setChipMenu({ chip, element })
          }}
          onWords={pastedWords}
        />
      </ChipPeek>
      {(offering.length > 0 || offerSays) && (
        <div className={styles.offer} role="status">
          <Icon src={iconKey} size={14} />
          <span className={styles.offerWords}>
            {offerSays ??
              (offering.length === 1 ? (
                <>
                  <span className={styles.offerStrong}>This looks like a password.</span> Keep it as a secret, out of
                  the chat?
                </>
              ) : (
                <>
                  <span className={styles.offerStrong}>This looks like {offering.length} passwords or keys.</span> Keep
                  them as secrets, out of the chat?
                </>
              ))}
          </span>
          {offering.length > 0 && (
            <button
              type="button"
              className={styles.offerButton}
              disabled={keepingAll}
              onClick={() => {
                // One opens the dialog, with its name to change. Several are kept at once, under the names that
                // their words gave them.
                const [one] = offering
                if (one && offering.length === 1) setKeeping({ ...one, range: null, pasted: true })
                else void keepOffered(offering)
              }}
            >
              {offering.length === 1 ? 'Make it a secret' : 'Make them secrets'}
            </button>
          )}
          <button
            type="button"
            className={styles.offerClose}
            aria-label={offering.length > 0 ? 'Not now' : 'Close'}
            onClick={() => {
              setOffer((now) => now.filter(({ of }) => of !== draftKey))
              setOfferNote(null)
            }}
          >
            <Icon src={iconRemove} size={12} />
          </button>
        </div>
      )}
      {keeping && (
        <SecretDialog
          name={keeping.name}
          value={keeping.value}
          onAdd={keepSecret}
          onClose={() => {
            setKeeping(null)
            editor.current?.focus()
          }}
        />
      )}
      {chipMenu && (
        <Menu
          anchor={chipAnchor}
          width={240}
          sections={[
            {
              key: 'chip',
              // A secret by its name, like in the chat, and never by where its file is.
              heading: [
                chipMenu.chip.k === 'file'
                  ? chipMenu.chip.name
                  : chipMenu.chip.k === 'secret'
                    ? `🔑 ${chipMenu.chip.name}`
                    : chipMenu.chip.k === 'ref'
                      ? wordOf(chipMenu.chip)
                      : homeShort(chipMenu.chip.path),
                detailOf(chipMenu.chip),
              ]
                .filter(Boolean)
                .join(' · '),
              searched: false,
              rows: chipRows(chipMenu.chip, chipMenu.element).map((row) => ({
                ...row,
                onPick: () => {
                  setChipMenu(null)
                  row.onPick?.()
                },
              })),
            },
          ]}
          onClose={() => setChipMenu(null)}
        />
      )}
      {viewed && (
        <Viewer
          files={[viewed]}
          start={0}
          read={async () => ({ mediaType: viewed.mediaType, data: viewed.data })}
          originOf={() =>
            viewed.from && bridge?.reveal
              ? {
                  where: namesIn(homeShort(folderOf(viewed.from))).join(' › '),
                  label: REVEAL_LABEL,
                  reveal: () => void bridge?.reveal(viewed.from ?? ''),
                }
              : null
          }
          onClose={() => setViewing(null)}
        />
      )}
      {dictate?.strip}
      {here.strip}
      <Controls paid={money !== null && !instead}>
        <button
          ref={addButton}
          type="button"
          className={styles.add}
          aria-label="Add files or a folder"
          aria-haspopup="menu"
          title={
            chips ? 'Add files or pictures, or a folder. You can also drop or paste them.' : 'Adding files comes later'
          }
          disabled={!chips}
          data-shortcut={chips ? '⌘U' : undefined}
          onClick={() => setAdding(!adding)}
        >
          <Icon src={iconPlus} size={14} />
        </button>
        {adding && chips && (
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
                    detail: keysOf('⌘U', MAC),
                    onPick: () => {
                      setAdding(false)
                      pickFiles()
                    },
                  },
                  {
                    key: 'folder',
                    icon: iconFolder,
                    name: 'Add a folder…',
                    detail: keysOf('⇧⌘U', MAC),
                    title: 'Its agent reads it where it is',
                    onPick: () => {
                      setAdding(false)
                      pickFolder()
                    },
                  },
                  ...(secrets
                    ? [
                        {
                          key: 'secret',
                          icon: iconKey,
                          name: 'Add a secret…',
                          ...(SECRET_KEYS ? { detail: '⌥⌘V' } : {}),
                          onPick: () => {
                            setAdding(false)
                            const range = editor.current?.selection() ?? null
                            setKeeping({ name: '', value: '', range, pasted: false })
                          },
                        },
                      ]
                    : []),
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
            if (event.target.files) add({ files: [...event.target.files], folders: [] }, null)
            event.target.value = '' // the same file again
          }}
        />
        {instead ? null : here.missing ? (
          here.button
        ) : account || canPick ? (
          <button
            ref={accountButton}
            type="button"
            className={styles.account}
            aria-haspopup="menu"
            aria-expanded={menuOpen !== false}
            title={picker?.own && ownWords(picker.own)}
            onClick={() => picker && setMenuOpen(!menuOpen)}
          >
            {picker?.own && <span className={styles.own}>{picker.own.label}</span>}
            {account && <AccountTile account={account} />}
            <span className={styles.accountName} title={account?.label}>
              {account?.label ?? 'Choose account'}
            </span>
            {account?.kind === 'key' && <KeyMark />}
            {account && isPaused(account) && <PauseMark />}
            {model && <span className={styles.model}>{model}</span>}
            {effort && <span className={styles.effort}>{effort}</span>}
            <Icon src={iconChevronDown} size={12} />
          </button>
        ) : onOpenAccounts ? (
          <button className={styles.account} type="button" onClick={onOpenAccounts}>
            Open Accounts
          </button>
        ) : (
          <span className={styles.noAccount}>No account is signed in</span>
        )}
        {menuOpen !== false &&
          picker &&
          (picker.own ? (
            <OwnMenu
              anchor={accountButton}
              accounts={picker.accounts}
              settings={picker.settings}
              choice={picker.choice}
              onChoose={picker.onChoose}
              onAddAccount={picker.onAddAccount}
              own={picker.own}
              shows={menuOpen === 'models' ? 'model' : null}
              onClose={closeMenu}
            />
          ) : (
            <ModelMenu
              anchor={accountButton}
              accounts={picker.accounts}
              settings={picker.settings}
              choice={picker.choice}
              onChoose={picker.onChoose}
              onOrder={picker.onOrder}
              onAddAccount={picker.onAddAccount}
              onClose={closeMenu}
            />
          ))}
        {permission}
        <span className={styles.space} />
        {/* It goes with the press on it, and what stands at the right of it stays where it is, like the microphone. */}
        {enough}
        {dictate?.button}
        {talk?.button}
        {instead}
        {(left !== null || money !== null || age !== null) && (
          <button
            key={bounces}
            ref={usageButton}
            type="button"
            className={`${styles.usage} ${low ? styles.low : ''} ${bounces > 0 ? styles.bounce : ''}`}
            aria-label={money ? `API key: ${money}` : leftWords(left, age)}
            title={money ? 'What is left of the budget of this API key for this month' : leftWords(left, age)}
            aria-expanded={usage !== null}
            onClick={() => limits && setUsage(usage ? null : 'limits')}
          >
            {age ? (
              <span className={styles.old}>
                <Icon src={iconClock12} size={12} colour="currentColor" />
              </span>
            ) : (
              left !== null && <Ring left={left} low={low} />
            )}
            <span className={age ? styles.percentOld : styles.percent}>
              {money ?? (left === null ? '–' : `${Math.round(left)}%`)}
            </span>
            {age && age.at !== null && <span className={styles.age}>{`${ago(age.at)} ago`}</span>}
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
            spent={limits.spent}
            onSendWith={(other) => {
              setUsage(null)
              limits.onSendWith(other)
            }}
            onClose={() => {
              setUsage(null)
              editor.current?.focus()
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
            aria-busy={sending || undefined}
            disabled={sending}
            title={
              sending ? 'Starting…' : running ? 'Send. It takes this in at its next step, without stopping.' : 'Send'
            }
            onClick={send}
          >
            <Icon src={iconArrowUp} colour="var(--on-ember)" />
          </button>
        )}
      </Controls>
    </section>
  )
  // Talk shows over the box. It comes and goes without a change to the words in it.
  return (
    <>
      {talk?.card}
      {message}
    </>
  )
}
