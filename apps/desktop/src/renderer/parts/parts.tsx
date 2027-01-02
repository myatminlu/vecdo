import type { Account, Family, Project } from '@vecdo/protocol'
import { type ButtonHTMLAttributes, type ReactNode, type Ref, useId } from 'react'
import iconArchive from '../assets/icon-archive-12.svg'
import iconClock from '../assets/icon-clock-12.svg'
import iconComputer from '../assets/icon-computer.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconHide from '../assets/icon-hide-12.svg'
import iconKey from '../assets/icon-key.svg'
import iconPause from '../assets/icon-pause-12.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconSync from '../assets/icon-sync-12.svg'
import logoAntigravity from '../assets/logo-antigravity.svg'
import logoClaude from '../assets/logo-claude.svg'
import logoCodex from '../assets/logo-codex.svg'
import providerClaude from '../assets/provider-claude.svg'
import providerCodex from '../assets/provider-codex.svg'
import styles from './parts.module.css'

// The small parts of the design that every screen uses.

/**
 * The icon of a project everywhere: This computer, a repository, or a folder without git. A project never shows the
 * letter tile of an account.
 */
export const projectIcon = ({ computer, git }: Pick<Project, 'computer' | 'git'>) =>
  computer ? iconComputer : git ? iconRepository : iconFolder

export function Button({
  look = 'primary',
  wrap = false,
  children,
  ref,
  ...button
}: {
  /** `ember`: the one main action of a screen, like Create automation, in the colour of the brand. */
  look?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'ember'
  /** Its words wrap, for a long label like an option of an agent. Else a label that does not fit ends with "…". */
  wrap?: boolean
  children: ReactNode
  /** For a menu that opens below it. */
  ref?: Ref<HTMLButtonElement>
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      ref={ref}
      type="button"
      className={`${styles.button} ${styles[look]}${wrap ? ` ${styles.wrap}` : ''}`}
      {...button}
    >
      {children}
    </button>
  )
}

/**
 * After the name of an account that the user paused, where they can choose it all the same: only a small quiet icon,
 * because a word would take the room of the name.
 */
export function PauseMark() {
  const words = 'Paused: only you choose it'
  return (
    <span className={styles.pauseMark} role="img" aria-label={words} title={words}>
      <Icon src={iconPause} size={12} />
    </span>
  )
}

const STATES = {
  /** It goes on by itself. */
  works: { src: iconSync, colour: 'var(--status-running)' },
  /** It begins by itself, once something else has ended. */
  waits: { src: iconClock, colour: 'var(--status-running)' },
  /** The user goes on with it, like in their browser. */
  asks: { src: iconClock, colour: 'var(--status-waiting)' },
  done: { src: iconDone, colour: 'var(--status-done)' },
  failed: { src: iconProblem, colour: 'var(--status-danger)' },
}
export type State = keyof typeof STATES

/**
 * How something is that takes a while: an icon in its colour, because words for it take the room of what the user has to
 * read, as the owner asked on 2026-12-30. `label` are these words, for the pointer and for who hears the screen. Without
 * one the words beside it say it already.
 */
export function StateMark({ is, label }: { is: State; label?: string | undefined }) {
  const said = label ? { role: 'img', 'aria-label': label, title: label } : { 'aria-hidden': true }
  return (
    <span className={is === 'works' ? styles.stateWorks : styles.state} {...said}>
      <Icon {...STATES[is]} size={12} />
    </span>
  )
}

/** After the name of an API key where logins stand too: what works with it costs money. Its words are in the title. */
export function KeyMark() {
  const words = 'API key: it costs money, as far as its monthly budget'
  return (
    <span className={styles.pauseMark} role="img" aria-label={words} title={words}>
      <Icon src={iconKey} size={12} colour={agentColour('echo')} />
    </span>
  )
}

/** Beside what is wrong with a row: a small amber icon, whose title says why, because a sentence would take its room. */
export function WarnMark({ words }: { words: string }) {
  return (
    <span className={styles.pauseMark} role="img" aria-label={words} title={words}>
      <Icon src={iconProblem} size={12} colour="var(--status-waiting)" />
    </span>
  )
}

/**
 * Beside a task that the user hid, wherever it shows all the same: a small quiet eye that is crossed out. `words`: what it
 * says, by `hiddenWords`, and `null` for a task that is not hidden, which has no mark.
 */
export function HiddenMark({ words }: { words: string | null }) {
  if (words === null) return null
  return (
    <span className={styles.pauseMark} role="img" aria-label={words} title={words}>
      <Icon src={iconHide} size={12} />
    </span>
  )
}

/** The same beside one that is archived, among tasks that are not, like in Search. */
export function ArchivedMark() {
  return (
    <span className={styles.pauseMark} role="img" aria-label="Archived" title="Archived">
      <Icon src={iconArchive} size={12} />
    </span>
  )
}

export function CheckBox({
  id,
  checked,
  mixed = false,
  disabled = false,
  label,
  about,
  title,
  onChange,
}: {
  /** For a label around a row that names it. */
  id?: string
  checked: boolean
  /** Some of what it stands for, like Select all while some rows are ticked: a dash instead of a tick. */
  mixed?: boolean
  disabled?: boolean
  /** For screen readers, when no text next to it says it. */
  label?: string
  /** The id of the text that says more of it, which a screen reader reads after its name. */
  about?: string
  /** Why it cannot be ticked now. */
  title?: string
  onChange?: (checked: boolean) => void
}) {
  return (
    <input
      id={id}
      ref={(box) => {
        if (box) box.indeterminate = mixed
      }}
      type="checkbox"
      className={styles.checkBox}
      checked={checked}
      disabled={disabled}
      aria-label={label}
      aria-describedby={about}
      title={title}
      onChange={(event) => onChange?.(event.target.checked)}
    />
  )
}

/**
 * An icon as exported from the design, at the size the design draws it. Its shape is drawn in `colour`, the quiet grey of
 * the text unless another is given, so that it follows the theme; `null` keeps the colours of the file, like the logo of
 * Claude.
 */
export function Icon({
  src,
  size = 16,
  colour = 'var(--text-quiet)',
  className,
}: {
  src: string
  size?: number
  colour?: string | null
  className?: string
}) {
  const classes = className ? `${styles.icon} ${className}` : styles.icon
  if (colour === null) return <img className={classes} src={src} width={size} height={size} alt="" />
  return (
    <span
      className={`${classes} ${styles.shape}`}
      style={{ width: size, height: size, backgroundColor: colour, maskImage: `url("${src}")` }}
      aria-hidden
    />
  )
}

/** A dot of a status, like the amber of what waits for the user. `label` says it to screen readers, when nothing else does. */
export function Dot({ colour, size = 6, label }: { colour: string; size?: number; label?: string }) {
  const style = { width: size, height: size, background: colour }
  if (label) return <span className={styles.dot} style={style} role="img" aria-label={label} />
  return <span className={styles.dot} style={style} aria-hidden />
}

/** The colour of the logo of an agent: Claude's keeps its own, the others are drawn in one colour that suits the theme. */
export const logoColour = (family: Family) => (family === 'claude' ? null : 'var(--logo-mono)')

/** Toggle: turns one setting on or off. */
export function Toggle({
  on,
  label,
  about,
  onChange,
  disabled = false,
  ref,
}: {
  on: boolean
  label: string
  /** The id of the text that says what it does, which a screen reader reads after its name. */
  about?: string
  onChange: (on: boolean) => void
  disabled?: boolean
  ref?: Ref<HTMLButtonElement>
}) {
  return (
    <button
      ref={ref}
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-describedby={about}
      className={styles.toggle}
      disabled={disabled}
      onClick={() => onChange(!on)}
    >
      <span className={styles.knob} />
    </button>
  )
}

/** Segmented: one of a few choices, side by side, like Off, Learn and On. */
export function Segmented<T extends string>({
  choices,
  value,
  label,
  wraps = false,
  onChange,
}: {
  choices: { value: T; label: string }[]
  /** `null`: nothing is chosen yet. */
  value: T | null
  /** For screen readers: what is chosen. */
  label: string
  /** Where there may be less room than the choices need, like on a card beside the board: they go on in another line. */
  wraps?: boolean
  onChange: (value: T) => void
}) {
  // Two that ask for the same, like on two cards of a chat, are two groups for the browser.
  const group = useId()
  return (
    <fieldset className={wraps ? styles.segmentedWraps : styles.segmented}>
      <legend className={styles.hidden}>{label}</legend>
      {choices.map((choice) => (
        <label key={choice.value} className={choice.value === value ? styles.segmentOn : styles.segment}>
          <input
            type="radio"
            className={styles.hidden}
            name={group}
            checked={choice.value === value}
            onChange={() => onChange(choice.value)}
          />
          {choice.label}
        </label>
      ))}
    </fieldset>
  )
}

/** The colour of an agent, `tint` for the ground of its tiles. Keys and the echo agent of the tests have the colour of API keys. */
export const agentColour = (family: Family, tint = false) =>
  `var(--agent-${family === 'echo' ? 'api' : family}${tint ? '-tint' : ''})`

/** The colour of the agent of an account: its family, or that of API keys for a key. */
export const accountColour = (account: Pick<Account, 'family' | 'kind'>) =>
  agentColour(account.kind === 'key' ? 'echo' : account.family)

/** The letter tile of an account, in the colour of its agent. */
export function Tile({ name, family, size = 'small' }: { name: string; family: Family; size?: 'small' | 'medium' }) {
  return (
    <span
      className={`${styles.tile} ${size === 'medium' ? styles.mediumTile : ''}`}
      style={{ background: agentColour(family, true), color: agentColour(family) }}
      aria-hidden
    >
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  )
}

/** The letter tile of an account wherever a key can stand: in the colour of keys then, so that it never looks like a login. */
export const AccountTile = ({
  account,
  size,
}: {
  account: Pick<Account, 'label' | 'family' | 'kind'>
  size?: 'small' | 'medium'
}) => <Tile name={account.label} family={account.kind === 'key' ? 'echo' : account.family} size={size} />

/** The top of the window, which moves it. On macOS its own three buttons sit at the left. */
export function WindowBar({ macOS }: { macOS: boolean }) {
  return (
    <header className={styles.windowBar}>
      <div className={styles.windowBarContent}>{macOS && <span className={styles.windowButtons} />}</div>
    </header>
  )
}

const AGENT_LOGOS: Partial<Record<Family, string>> = {
  claude: logoClaude,
  codex: logoCodex,
  antigravity: logoAntigravity,
}

/** The logo of the program of an agent, 24 px, on the first launch and in the settings. */
export function AgentLogo({ family }: { family: Family }) {
  const logo = AGENT_LOGOS[family]
  return logo ? <Icon src={logo} size={24} colour={logoColour(family)} /> : <span style={{ width: 24, flex: 'none' }} />
}

const PROVIDER_LOGOS: Partial<Record<Family, string>> = { claude: providerClaude, codex: providerCodex }

/** The logo of a provider, 16 px, like where the old chats of a project come from. */
export function ProviderLogo({ family }: { family: Family }) {
  const logo = PROVIDER_LOGOS[family]
  return logo ? <Icon src={logo} colour={logoColour(family)} /> : null
}
