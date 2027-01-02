import { type Account, EFFORT_NAMES, type Family, isPaused, isUsedUp, type Settings } from '@vecdo/protocol'
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { resetOf, usedUpWords } from '../accounts/plan.ts'
import iconDone from '../assets/icon-done-12.svg'
import iconChevron from '../assets/icon-next.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import { AccountTile, Icon, PauseMark, WarnMark } from '../parts/parts.tsx'
import { usePlacement } from '../parts/placement.ts'
import { onMac } from '../where.ts'
import {
  accountGroups,
  type Choice,
  choiceForAccount,
  leftLabel,
  type ModelChoice,
  modelsFor,
  pickModel,
  shortcutOf,
  shownModels,
} from './choice.ts'
import { useKeysBack } from './cursor.ts'
import shared from './ModelMenu.module.css'
import styles from './OwnMenu.module.css'
import { EffortList, giveRowKeys, goesToRow, ModelList, Side, useOutside, useSide, type Why } from './SideMenus.tsx'

/**
 * What a choice is for that is no choice of a chat, like that of Vecdo Bot itself. It is not remembered for chats, and what
 * it cannot use is greyed in its menu, with why.
 */
export interface OwnChoice {
  /** Quiet words before the account on the button, like "Bot itself". */
  label: string
  /** Whose account it is, and what it is not: the one thing that its menu says first. */
  title: string
  detail: string
  /** Why something else is used than what the user chose, as the engine says it. `null`: nothing else is. */
  instead: string | null
  /** It works now, so a choice counts only once that has ended. */
  works: boolean
  /** The account that the user chose, also one that cannot be used now. `null`: Vecdo chooses. */
  chosen: string | null
  /** Leaves the choice to Vecdo, and how Vecdo chooses then. */
  automatic: { detail: string; onPick: () => void }
  /** The accounts that it can use, each with the models and efforts that it can work with there. */
  offered: Account[]
  /** Why not one that is not `offered`. `null` where the row of the account says it itself, like "Not signed in". */
  notAccount: (account: Account) => Why | null
  /** Why not a model that no account of `offered` runs. */
  notModel: (model: ModelChoice) => Why
  /** The one agent whose accounts it can use, and why not those of the others, for a box that connects the first one. */
  only: { family: Family; why: string }
  /** Opens where the user ticks the accounts that it may use. */
  onTick?: (() => void) | undefined
}

/** What the button of such a choice says in its tooltip. */
export const ownWords = ({ title, detail, instead }: OwnChoice): string =>
  [`${title}.`, detail, instead].filter(Boolean).join(' ')

/** The rows below the accounts that open a menu next to them. */
const SIDES = ['model', 'effort'] as const
type SideName = (typeof SIDES)[number]
const SIDE_NAMES: Record<SideName, string> = { model: 'Model', effort: 'Effort' }

/** What the chats remember about a model says nothing about this choice. */
const nothing = () => undefined

/**
 * The menu of what Vecdo Bot itself works on, as the owner chose on 2027-01-02: before it was that of a chat with a
 * paragraph under it, and nobody saw whose account it is. Now that stands over everything, then the accounts, those that
 * it can use first and the others with why not, and below them the model, the effort and the ways to more accounts. What
 * helps only sometimes shows only then, like that a choice counts from its next turn.
 */
export function OwnMenu({
  anchor,
  accounts,
  settings,
  choice,
  onChoose,
  onAddAccount,
  own,
  shows = null,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  accounts: Account[]
  settings: Settings
  choice: Choice | null
  onChoose: (choice: Choice) => void
  onAddAccount?: (() => void) | undefined
  own: OwnChoice
  /** The menu next to it that opens with it, like the models after the shortcut of one that cannot be used here. */
  shows?: SideName | null
  onClose: () => void
}) {
  useKeysBack()
  const menu = useRef<HTMLDivElement>(null)
  const openers = { model: useRef<HTMLButtonElement>(null), effort: useRef<HTMLButtonElement>(null) }
  const placement = usePlacement(anchor, menu)
  const { side, focus, rest, open } = useSide<SideName>()
  useOutside(anchor, onClose)
  const head = useId()
  /** Whether the user goes through it with the keys: who opened it with the mouse sees no frame around a row. */
  const [byKeys, setByKeys] = useState(false)
  // The keys go to what is chosen now, and from there to the other rows.
  useEffect(() => giveRowKeys(menu.current), [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each time that it is asked for
  useEffect(() => {
    if (shows) open(shows)
  }, [shows])

  const models = modelsFor(accounts, settings.modelOrder, own.offered)
  const current = models.find((m) => choice && m.family === choice.account.family && m.model.id === choice.model)
  const choose = (next: Choice | null) => {
    if (!next) return // its row says why
    onChoose(next)
    onClose()
  }
  /** What a press on an account chooses: the same model and effort there. `null`: it cannot be used. */
  const choiceWith = ({ id }: Account) => {
    const account = own.offered.find((one) => one.id === id)
    return account ? choiceForAccount(account, models, current, choice, settings, nothing) : null
  }
  const all = accountGroups(accounts).flatMap((group) => group.accounts)
  const able = all.filter((account) => choiceWith(account))
  const listed = [...able, ...all.filter((account) => !able.includes(account))]
  // Who leaves the account to Vecdo and then takes a model has chosen the account with it.
  const keeps = own.chosen === null && choice ? `Choosing one also keeps the bot on ${choice.account.label}.` : null
  // The shortcuts are those of every menu, and a chat shows them in its main one.
  const places = shownModels(accounts, settings, own.offered).map(({ key }) => key)
  const shortcutFor = ({ key }: ModelChoice) => (places.includes(key) ? shortcutOf(places.indexOf(key), onMac) : null)

  const keys = (event: KeyboardEvent<HTMLElement>) => {
    setByKeys(true)
    const row = SIDES.find((which) => openers[which].current === document.activeElement)
    if (event.key === 'Escape') {
      event.preventDefault()
      if (side) open(null)
      else onClose()
    } else if (event.key === 'ArrowRight' && row) {
      event.preventDefault()
      open(row)
    } else if (goesToRow(event)) open(null)
  }
  const closeSide = () => {
    const from = side
    open(null)
    if (from) openers[from].current?.focus()
  }

  const accountRow = (account: Account) => {
    const next = choiceWith(account)
    const why = next ? null : own.notAccount(account)
    const left = leftLabel(account, next?.model ?? null)
    const resets = left.old ? null : resetOf(account, next?.model ?? null)
    const model = account.info?.models.find(({ id }) => id === next?.model)
    return (
      <button
        key={account.id}
        type="button"
        role="menuitemradio"
        aria-checked={account.id === own.chosen}
        aria-disabled={next ? undefined : true}
        className={`${styles.row} ${next ? '' : shared.barred}`}
        title={why?.long}
        onMouseEnter={() => rest(null)}
        onClick={() => choose(next)}
      >
        <Tick on={account.id === own.chosen} />
        <AccountTile account={account} />
        <span className={shared.name}>{account.label}</span>
        {model && <span className={shared.quiet}>{model.name}</span>}
        {isPaused(account) && <PauseMark />}
        <span className={shared.space} />
        {next && isUsedUp(account) && <WarnMark words={usedUpWords()} />}
        {next ? (
          <span
            className={`${styles.left} ${left.low ? styles.low : ''}`}
            title={resets && resets !== '—' ? `Resets ${resets}` : undefined}
          >
            {left.text}
          </span>
        ) : (
          <span className={shared.why}>{why?.short ?? left.text}</span>
        )}
      </button>
    )
  }

  /** What opens another place, in which there can be more accounts after that. */
  const wayRow = (name: string, go: () => void) => (
    <button
      type="button"
      role="menuitem"
      className={styles.row}
      onMouseEnter={() => rest(null)}
      onClick={() => {
        onClose()
        go()
      }}
    >
      <Tick on={false} />
      <span className={shared.name}>{name}</span>
    </button>
  )

  return createPortal(
    <>
      <div
        ref={menu}
        data-model-menu
        data-keys={byKeys || undefined}
        className={styles.menu}
        {...placement}
        role="menu"
        aria-labelledby={head}
        onKeyDown={keys}
      >
        <div className={styles.head} id={head}>
          <p className={styles.title}>{own.title}</p>
          <p className={styles.detail}>{own.detail}</p>
          {own.instead && (
            <p className={styles.instead}>
              <Icon src={iconProblem} size={12} colour="currentColor" />
              {own.instead}
            </p>
          )}
        </div>
        <Divider />
        <div className={shared.rows}>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={own.chosen === null}
            className={styles.row}
            onMouseEnter={() => rest(null)}
            onClick={() => {
              own.automatic.onPick()
              onClose()
            }}
          >
            <Tick on={own.chosen === null} />
            <span className={shared.name}>Let Vecdo choose</span>
            <span className={shared.space} />
            <span className={styles.left}>{own.automatic.detail}</span>
          </button>
          {listed.map(accountRow)}
          <Divider />
          {SIDES.map((which) => {
            const value =
              which === 'model'
                ? (current?.model.name ?? choice?.model ?? 'None')
                : choice?.effort
                  ? EFFORT_NAMES[choice.effort]
                  : 'Automatic'
            return (
              <button
                key={which}
                ref={openers[which]}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={side === which}
                className={styles.row}
                disabled={which === 'effort' && !current?.model.efforts.length}
                onMouseEnter={() => rest(which)}
                onClick={() => open(which)}
              >
                <Tick on={false} />
                <span className={shared.name}>{SIDE_NAMES[which]}</span>
                <span className={shared.space} />
                <span className={shared.quiet}>{value}</span>
                <Icon src={iconChevron} size={14} />
              </button>
            )
          })}
          <Divider />
          {own.onTick && wayRow('Tick accounts for the bot', own.onTick)}
          {onAddAccount && wayRow('Add account', onAddAccount)}
          {(own.onTick || onAddAccount) && <Divider />}
          <div className={styles.tips}>
            {own.works && <p>It works now, so your choice counts from its next turn.</p>}
            <p>
              For one task, write <kbd className={styles.sign}>@</kbd> and the account in your message to the bot.
            </p>
          </div>
        </div>
      </div>
      {side === 'model' && (
        <Side beside={menu} row={openers.model} width={280} tall>
          <ModelList
            models={models}
            current={current ?? null}
            barred={{ heading: 'Not for the bot itself', why: own.notModel }}
            note={keeps}
            shortcutFor={shortcutFor}
            focus={focus}
            onPick={(model) => choose(pickModel(choice, own.offered, model, undefined))}
            onBack={closeSide}
          />
        </Side>
      )}
      {side === 'effort' && current && choice && (
        <Side beside={menu} row={openers.effort} width={256}>
          <EffortList
            efforts={current.model.efforts}
            chosen={choice.effort}
            note={keeps}
            focus={focus}
            onPick={(effort) => choose({ ...choice, effort })}
            onBack={closeSide}
          />
        </Side>
      )}
    </>,
    document.body,
  )
}

/** Before every row, so that all of them begin at one line: a check at what is chosen now. */
const Tick = ({ on }: { on: boolean }) => (
  <span className={styles.tick}>{on && <Icon src={iconDone} size={12} colour="currentColor" />}</span>
)

const Divider = () => (
  <div className={shared.divider}>
    <div className={shared.line} />
  </div>
)
