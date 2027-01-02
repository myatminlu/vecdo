import { type Account, EFFORT_NAMES, type Effort, type Project, type Settings } from '@vecdo/protocol'
import { type ReactNode, useId, useRef, useState } from 'react'
import iconAtOnce from '../assets/icon-check-16.svg'
import iconNever from '../assets/icon-close.svg'
import iconUndo from '../assets/icon-restore.svg'
import iconWords from '../assets/icon-square-pen.svg'
import iconClick from '../assets/icon-you.svg'
import { Menu, type MenuRow } from '../parts/Menu.tsx'
import { Icon, Toggle } from '../parts/parts.tsx'
import { Choice } from '../settings/rows.tsx'
import { BotCharacter } from './BotMood.tsx'
import { botAccounts, choiceWords } from './choice.ts'
import styles from './SetUp.module.css'
import { type Asks, HowItStands } from './SetUpAccounts.tsx'
import {
  type Draft,
  type Goes,
  joined,
  keysWords,
  leftText,
  onceOn,
  opusOf,
  type Step,
  shownOf,
  standsOf,
  workerOf,
  worksOnOf,
} from './setup.ts'

// The second and the last step of "Set up Vecdo Bot": on which account the bot works itself, and what it does once it is on.

/** The second step. Left to Vecdo, it is the account with the most left, so nobody has to choose here. */
export function WorksOnStep({ accounts, draft, keep, now, asks, onChange }: Asks) {
  const own = botAccounts(accounts, draft.logins).filter((account) => !standsOf(account, now).out)
  const chosen = own.find(({ id }) => id === draft.worksOn?.accountId)
  const takes = workerOf({ logins: draft.logins, worksOn: null }, accounts, 0, now)
  const stands = takes && standsOf(takes.account, now)
  const others = accounts.filter(({ id, family }) => family !== 'claude' && draft.logins.includes(id))
  const notes = [
    !chosen && 'To choose its model and effort, pick an account.',
    others.length > 0 &&
      `${joined(others.map(({ label }) => label))} ${others.length > 1 ? 'are' : 'is'} for its tasks only. The bot itself works with an Opus of Claude.`,
  ].filter(Boolean)
  const group = useId()
  return (
    <>
      <h3 id={asks} className={styles.question}>
        Which account does the bot itself work on?
      </h3>
      <p className={styles.explains}>It plans and answers you on this one. Its tasks use all that you ticked.</p>
      <div className={styles.card} role="radiogroup" aria-labelledby={asks}>
        <Radio
          group={group}
          name="Let Vecdo choose"
          checked={!draft.worksOn}
          onPick={() => onChange({ worksOn: null })}
          says={(id) => (
            <span id={id} className={styles.detail}>
              The one with the most left
              {takes &&
                !draft.worksOn &&
                `. Now ${takes.account.label}${!stands || stands.left === null ? '' : `, ${leftText(stands, now)}`}`}
            </span>
          )}
        />
        {own.map((account) => (
          <Radio
            key={account.id}
            group={group}
            name={account.label}
            checked={account.id === chosen?.id}
            disabled={standsOf(account, now).paused}
            onPick={() => onChange({ worksOn: worksOnOf(account, draft.worksOn) })}
            says={(id) => <HowItStands {...{ account, keep, now, id }} />}
          />
        ))}
      </div>
      <ModelAndEffort
        account={chosen ?? takes?.account ?? null}
        worksOn={chosen ? draft.worksOn : null}
        onPick={(worksOn) => onChange({ worksOn })}
      />
      {notes.length > 0 && <p className={styles.aside}>{notes.join(' ')}</p>}
    </>
  )
}

function Radio({
  group,
  name,
  checked,
  disabled = false,
  says,
  onPick,
}: {
  group: string
  name: string
  checked: boolean
  disabled?: boolean
  /** What stands under its name, with the id by which a screen reader finds it. */
  says: (id: string) => ReactNode
  onPick: () => void
}) {
  const id = useId()
  return (
    <label className={styles.tickRow} htmlFor={id} data-off={disabled || undefined}>
      <span className={styles.text}>
        <span className={styles.name}>{name}</span>
        {says(`${id}-says`)}
      </span>
      <input
        id={id}
        type="radio"
        className={styles.radio}
        name={group}
        checked={checked}
        disabled={disabled}
        aria-label={name}
        aria-describedby={`${id}-says`}
        onChange={onPick}
      />
    </label>
  )
}

/**
 * With which Opus and how hard the bot thinks. The settings keep both only together with an account, so while Vecdo
 * chooses they show what it takes and cannot be changed.
 */
function ModelAndEffort({
  account,
  worksOn,
  onPick,
}: {
  /** With the models and efforts that the bot can have there (`botAccounts`). */
  account: Account | null
  /** `null`: Vecdo chooses. */
  worksOn: Draft['worksOn']
  onPick: (worksOn: Draft['worksOn']) => void
}) {
  const models = account?.info?.models ?? []
  const model = models.find(({ id }) => id === worksOn?.model) ?? (account ? opusOf(account) : undefined)
  const effort = worksOn?.effort ?? null
  const pickEffort = (next: Effort | null) => worksOn && onPick({ ...worksOn, effort: next })
  return (
    <div className={styles.pickers}>
      <Picker
        name="Model"
        label={model?.name ?? 'Opus'}
        disabled={!worksOn}
        rows={models.map(({ id, name }) => ({
          ...{ key: id, name, selected: id === model?.id },
          onPick: () => account && onPick(worksOnOf(account, { accountId: account.id, model: id, effort })),
        }))}
      />
      <Picker
        name="Effort"
        label={effort ? EFFORT_NAMES[effort] : 'Automatic'}
        disabled={!worksOn}
        rows={[
          { key: 'automatic', name: 'Automatic', selected: effort === null, onPick: () => pickEffort(null) },
          ...(model?.efforts ?? []).map((one) => ({
            ...{ key: one, name: EFFORT_NAMES[one], selected: one === effort },
            onPick: () => pickEffort(one),
          })),
        ]}
      />
    </div>
  )
}

/** A value that is changed in a menu over the dialog. */
function Picker({ name, label, disabled, rows }: { name: string; label: string; disabled: boolean; rows: MenuRow[] }) {
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <span className={styles.picker}>
      {name}
      <Choice ref={button} name={name} label={label} open={open} disabled={disabled} onClick={() => setOpen(!open)} />
      {open && (
        <Menu
          anchor={button}
          overDialog
          width={220}
          sections={[{ key: name, searched: false, rows }]}
          onClose={() => {
            setOpen(false)
            button.current?.focus()
          }}
        />
      )}
    </span>
  )
}

const ICONS: Record<Goes, string> = {
  now: iconAtOnce,
  undo: iconUndo,
  words: iconWords,
  click: iconClick,
  never: iconNever,
}

/** The last step: what is chosen, each with the way back to it, and what the bot does and may do once it is on. */
export function TurnOnStep({
  accounts,
  draft,
  now,
  asks,
  onChange,
  keys,
  settings,
  projects,
  onStep,
}: Omit<Asks, 'keep'> & {
  /** The API keys that there are. */
  keys: Account[]
  settings: Settings
  projects: Project[]
  /** Back to a step, for the keys with their part of it open. */
  onStep: (step: Step, keys?: boolean) => void
}) {
  const about = useId()
  const { says, rows, besides } = onceOn({
    ...{ full: settings.fullPermission === true, askBefore: settings.askBefore, fullAccess: settings.fullAccess },
    ...{ answers: draft.answers, projects },
  })
  const { who, how } = choiceWords(draft, shownOf(draft, accounts, now))
  const names = accounts.filter(({ id }) => draft.logins.includes(id)).map(({ label }) => label)
  const chosen: { name: string; is: string; change: () => void }[] = [
    { name: 'Accounts', is: joined(names) || 'None', change: () => onStep(1) },
    { name: 'Works on', is: `${who} · ${how}`, change: () => onStep(2) },
    ...(keys.length > 0 ? [{ name: 'API keys', is: keysWords(draft, accounts), change: () => onStep(1, true) }] : []),
  ]
  return (
    <>
      <div className={styles.hero}>
        <span className={styles.character}>
          <BotCharacter size={72} />
        </span>
        <div>
          <h3 id={asks} className={styles.question}>
            What it does once it is on
          </h3>
          <p className={styles.promise}>{says[0]}</p>
          <p className={styles.promise}>{says[1]}</p>
        </div>
      </div>
      <div className={styles.card}>
        {chosen.map(({ name, is, change }) => (
          <div key={name} className={styles.chosen}>
            <span className={styles.chosenName}>{name}</span>
            <span className={styles.chosenIs}>{is}</span>
            <button type="button" className={styles.change} aria-label={`Change ${name}`} data-shows onClick={change}>
              Change
            </button>
          </div>
        ))}
      </div>
      <ul className={styles.may}>
        {rows.map(({ goes, name, text }) => (
          <li key={goes} className={styles.mayRow}>
            <Icon src={ICONS[goes]} colour={goes === 'now' ? 'var(--status-done)' : undefined} />
            <span className={styles.mayName}>{name}</span>
            <span className={styles.mayText}>{text}</span>
          </li>
        ))}
      </ul>
      <p className={styles.besides}>{besides} The whole list is in Settings › Vecdo Bot.</p>
      <div className={styles.answers}>
        <span className={styles.text}>
          <span className={styles.name}>Answers for you</span>
          <span id={about} className={styles.says}>
            {draft.answers ? 'Each answer is marked “by the bot”.' : 'Off: every question of its tasks comes to you.'}
          </span>
        </span>
        <Toggle
          on={draft.answers}
          label="Vecdo Bot answers for you"
          about={about}
          onChange={(answers) => onChange({ answers })}
        />
      </div>
    </>
  )
}
