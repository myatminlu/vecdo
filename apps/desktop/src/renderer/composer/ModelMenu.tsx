import {
  type Account,
  EFFORT_NAMES,
  type Effort,
  FAMILY_NAMES,
  type Family,
  isPaused,
  isUsedUp,
  type Settings,
} from '@vecdo/protocol'
import { createContext, type KeyboardEvent, type RefObject, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { resetOf, usedUpWords } from '../accounts/plan.ts'
import iconCheck from '../assets/icon-check-16.svg'
import iconDrag from '../assets/icon-drag.svg'
import iconKey from '../assets/icon-key.svg'
import iconChevron from '../assets/icon-next.svg'
import iconSearch from '../assets/icon-search-14.svg'
import modelAntigravity from '../assets/model-antigravity.svg'
import modelClaude from '../assets/model-claude.svg'
import modelCodex from '../assets/model-codex.svg'
import { AccountTile, Icon, KeyMark, logoColour, PauseMark, WarnMark } from '../parts/parts.tsx'
import { MARGIN, usePlacement, useSidePlacement } from '../parts/placement.ts'
import { useSortable } from '../parts/sortable.ts'
import { onMac } from '../where.ts'
import {
  accountGroups,
  type Choice,
  choiceForAccount,
  effortFor,
  findsModel,
  lastModelOf,
  leftLabel,
  type ModelChoice,
  menuOf,
  modelsFor,
  modelsOfAccount,
  pickModel,
  reordered,
  shortcutOf,
} from './choice.ts'
import { useKeysBack } from './cursor.ts'
import { rememberEffort, rememberedEffort } from './efforts.ts'
import { composing } from './MessageEditor.tsx'
import styles from './ModelMenu.module.css'

/** The logos of the providers, for the models and the headings of the menu. */
export const MODEL_LOGOS: Partial<Record<Family, string>> = {
  claude: modelClaude,
  codex: modelCodex,
  antigravity: modelAntigravity,
}

/** Opens Settings › Default models, from every model menu. `null` where there are no settings. */
export const EditModels = createContext<(() => void) | null>(null)

/** The menu of models next to the main one is at most this tall, and scrolls. */
const MOST_SIDE_HEIGHT = 420
/** The rows below the models, in this order: who runs it, which model, and how much it thinks. */
const SIDES = ['account', 'model', 'effort'] as const
type SideName = (typeof SIDES)[number]
/** How long the pointer rests on a row before its menu opens, so that passing over it on the way opens nothing. */
const HOVER_MS = 120
/** The menu of accounts, wide enough for what is left of each and when it resets. */
const ACCOUNTS_WIDTH = 340

/** Why something of the menu cannot be chosen there: a few words for its row, and the sentence behind them. */
export interface Why {
  short: string
  long: string
}

/**
 * What a choice is for that is no choice of a chat, like that of Vecdo Bot itself. It is not remembered for chats. The
 * menu is the same as that of a chat, as the owner asked on 2026-12-28, and what it cannot use is greyed there, with why.
 */
export interface OwnChoice {
  /** Quiet words before the account on the button, like "Bot itself". */
  label: string
  /** What the choice is for and what it is not, in the menu. */
  note: string
  /** The accounts that it can use, each with the models and efforts that it can work with there. */
  offered: Account[]
  /** Why not one that is not `offered`. `null` where the row of the account says it itself, like "Not signed in". */
  notAccount: (account: Account) => Why | null
  /** Why not a model that no account of `offered` runs. */
  notModel: (model: ModelChoice) => Why
  /** The one agent whose accounts it can use, and why not those of the others, for a box that connects the first one. */
  only: { family: Family; why: string }
  /** Leaves the choice to Vecdo, and whether it is left to it now. */
  automatic: { chosen: boolean; detail: string; onPick: () => void }
  /** Opens where the user ticks the accounts that it may use. */
  onTick?: (() => void) | undefined
}

/**
 * Menu / Models: the models the user chose for the menu, else all of them, in the order the user gave them, with the
 * effort each was last used with and the shortcut of its place. Account, Model and Effort open a menu next to it, also
 * when the pointer rests on them: Model has the models of the chosen account, and Effort the levels of the chosen model.
 * The order only sets the shortcuts, and never makes Vecdo choose a model. Dragging a row by its handle moves it.
 */
export function ModelMenu({
  anchor,
  accounts,
  settings,
  choice,
  onChoose,
  onOrder,
  onAddAccount,
  own,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  accounts: Account[]
  settings: Settings
  choice: Choice | null
  onChoose: (choice: Choice) => void
  /** `chosen`: the order of the models the user chose for the menu, else of all models. */
  onOrder?: ((order: string[], chosen: boolean) => void) | undefined
  onAddAccount?: (() => void) | undefined
  own?: OwnChoice | undefined
  onClose: () => void
}) {
  useKeysBack()
  const menu = useRef<HTMLDivElement>(null)
  const openers = {
    account: useRef<HTMLButtonElement>(null),
    model: useRef<HTMLButtonElement>(null),
    effort: useRef<HTMLButtonElement>(null),
  }
  const placement = usePlacement(anchor, menu)
  const editModels = useContext(EditModels)
  const remembered = (key: string) => (own ? undefined : rememberedEffort(key))
  const [words, setWords] = useState('')
  const [highlighted, setHighlighted] = useState(-1)
  const [side, setSide] = useState<SideName | null>(null)
  /** Whether the menu next to it was opened with a click or a key, so that the keys go to it. */
  const [sideFocus, setSideFocus] = useState(false)
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** The menu next to it after the pointer has rested a moment, `null` to close it. */
  const rest = (which: SideName | null) => {
    clearTimeout(hover.current)
    hover.current = setTimeout(() => {
      setSide(which)
      setSideFocus(false)
    }, HOVER_MS)
  }
  // A click opens it also when the pointer has just opened it by resting on the row, and does not close it again.
  const open = (which: SideName | null) => {
    clearTimeout(hover.current)
    setSide(which)
    setSideFocus(true)
  }
  useEffect(() => () => clearTimeout(hover.current), [])

  const models = modelsFor(accounts, settings.modelOrder, own?.offered)
  const current = models.find((m) => choice && m.family === choice.account.family && m.model.id === choice.model)
  const { main } = menuOf(models, settings.menuModels, current)
  // All models of the account, also those that are barred here.
  const works = choice && (accounts.find(({ id }) => id === choice.account.id) ?? choice.account)
  const ofAccount = works ? modelsOfAccount(works, models) : models
  const chosenMenu = settings.menuModels.length > 0
  const sortable = useSortable({
    axis: 'y',
    keys: main.map(({ key }) => key),
    // Those of an account that is signed out for now are not among them, and keep their places.
    onMove: (order) =>
      onOrder?.(
        chosenMenu
          ? reordered(
              settings.menuModels,
              order.filter((key) => settings.menuModels.includes(key)),
            )
          : reordered(settings.modelOrder, order),
        chosenMenu,
      ),
  })
  const wanted = words.trim().toLowerCase()
  const foundModels = wanted ? models.filter((m) => findsModel(m, wanted, FAMILY_NAMES[m.family])) : models
  const foundAccounts = wanted
    ? accounts.filter((a) => a.removedAt === null && a.label.toLowerCase().includes(wanted))
    : []

  useEffect(() => {
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      const inMenus = [...document.querySelectorAll('[data-model-menu]')].some((node) => node.contains(target))
      if (!inMenus && !anchor.current?.contains(target)) onClose()
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [anchor, onClose])

  const chooseModel = (model: ModelChoice) => {
    if (model.barred) return // its row says why
    const next = pickModel(choice, own?.offered ?? accounts, model, remembered(model.key))
    if (!next) return setSide('account') // only keys can run it: the user picks one
    onChoose(next)
    onClose()
  }

  // Any account, also of another agent: its model is the one it was last used with.
  const choiceWith = ({ id }: Account) => {
    const account = (own?.offered ?? accounts).find((one) => one.id === id)
    return account ? choiceForAccount(account, models, current, choice, settings, remembered) : null
  }
  const chooseAccount = (account: Account) => {
    const next = choiceWith(account)
    if (!next) return
    onChoose(next)
    onClose()
  }
  const canChooseAccount = (account: Account) => choiceWith(account) !== null
  const notAccount = (account: Account) => (own && !canChooseAccount(account) ? own.notAccount(account) : null)

  const pickEffort = (effort: Effort) => {
    if (!current || !choice) return
    if (!own) rememberEffort(current.key, effort)
    onChoose({ ...choice, effort })
    onClose()
  }

  const listed = wanted ? foundModels : main
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    // Enter then ends the word that is being written in the search, and picks nothing.
    if (composing(event)) return
    const rows = listed.length + (wanted ? 0 : SIDES.length)
    if (event.key === 'Escape') {
      event.preventDefault()
      if (side) setSide(null)
      else onClose()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setHighlighted(highlighted === -1 ? (step === 1 ? 0 : rows - 1) : (highlighted + step + rows) % rows)
      setSide(null)
    } else if (event.key === 'ArrowRight' && !wanted && highlighted >= listed.length) {
      event.preventDefault()
      open(sideAt(highlighted))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const model = listed[highlighted === -1 && wanted ? 0 : highlighted]
      if (model) chooseModel(model)
      else if (!wanted && highlighted >= listed.length) open(sideAt(highlighted))
    }
  }
  /** The menu that the row at this place below the models opens. */
  const sideAt = (index: number) => SIDES[index - listed.length] ?? null
  const closeSide = () => {
    setSide(null)
    menu.current?.querySelector('input')?.focus()
  }

  const modelRow = (model: ModelChoice, index: number, handle: boolean) => {
    const selected = model === current
    const why = model.barred && own ? own.notModel(model) : null
    const effort = why ? null : selected ? choice?.effort : effortFor(model.model, remembered(model.key))
    const shortcut = main.includes(model) ? shortcutOf(main.indexOf(model), onMac) : null
    const dragged = handle && sortable.isDragged(model.key)
    return (
      <button
        key={model.key}
        {...(handle ? sortable.item(model.key) : {})}
        type="button"
        role="menuitem"
        // Not `disabled`: it can be dragged all the same, because the order is that of the chats.
        aria-disabled={why ? true : undefined}
        title={why?.long}
        className={`${handle ? styles.model : styles.found} ${index === highlighted && !sortable.dragging ? styles.highlighted : ''} ${dragged ? styles.dragged : ''} ${why ? styles.barred : ''}`}
        onMouseEnter={() => {
          if (sortable.dragging) return
          setHighlighted(index)
          rest(null)
        }}
        onClick={() => chooseModel(model)}
      >
        {handle && (
          <span className={styles.handle} title="Drag to move" {...sortable.handle(model.key)}>
            <Icon src={iconDrag} />
          </span>
        )}
        {MODEL_LOGOS[model.family] ? (
          <Icon src={MODEL_LOGOS[model.family] ?? ''} colour={logoColour(model.family)} />
        ) : (
          <span className={styles.noLogo} />
        )}
        <span className={styles.name}>{model.model.name}</span>
        {effort && <span className={styles.quiet}>{EFFORT_NAMES[effort]}</span>}
        <span className={styles.space} />
        {why ? (
          <span className={styles.why}>{why.short}</span>
        ) : selected ? (
          <Icon src={iconCheck} />
        ) : (
          shortcut && <span className={styles.shortcut}>{shortcut}</span>
        )}
      </button>
    )
  }

  // While a row is dragged, the others make room where it would land, like "Moving a model" of the design.
  const ordered = sortable.order.flatMap((key) => main.find((m) => m.key === key) ?? [])

  return createPortal(
    <>
      <div ref={menu} data-model-menu className={styles.menu} {...placement} role="menu" onKeyDown={keys}>
        <label className={`${styles.search} ${wanted ? styles.typed : ''}`}>
          <Icon src={iconSearch} size={14} />
          <input
            className={styles.searchInput}
            placeholder="Search models and accounts"
            value={words}
            // biome-ignore lint/a11y/noAutofocus: a menu that opens is where the keys go
            autoFocus
            onChange={(event) => {
              setWords(event.target.value)
              setHighlighted(event.target.value.trim() ? 0 : -1)
              setSide(null)
            }}
          />
        </label>
        <div className={styles.rows}>
          {wanted ? (
            <>
              {foundModels.length > 0 && <p className={styles.heading}>Models</p>}
              {foundModels.map((model, index) => modelRow(model, index, false))}
              {foundAccounts.length > 0 && <p className={`${styles.heading} ${styles.later}`}>Accounts</p>}
              {foundAccounts.map((account) => {
                const left = leftLabel(account, lastModelOf(account, settings))
                const why = notAccount(account)
                return (
                  <button
                    key={account.id}
                    type="button"
                    role="menuitem"
                    className={`${styles.account} ${why ? styles.barred : ''}`}
                    title={why?.long}
                    disabled={!canChooseAccount(account)}
                    onClick={() => chooseAccount(account)}
                  >
                    <AccountTile account={account} />
                    <span className={styles.name}>{account.label}</span>
                    {account.kind === 'key' && <KeyMark />}
                    {isPaused(account) && <PauseMark />}
                    {lastModelOf(account, settings) && (
                      <span className={styles.quiet}>{lastModelOf(account, settings)}</span>
                    )}
                    <span className={styles.space} />
                    {why ? (
                      <span className={styles.why}>{why.short}</span>
                    ) : (
                      <span className={left.low ? styles.low : styles.soft}>{left.text}</span>
                    )}
                    <span className={styles.noCheck} />
                  </button>
                )
              })}
              {foundModels.length === 0 && foundAccounts.length === 0 && (
                <p className={styles.note}>Nothing is called like that</p>
              )}
            </>
          ) : (
            <div className={styles.models}>
              {ordered.map((model, index) => modelRow(model, index, onOrder !== undefined))}
            </div>
          )}
          {!wanted && (
            <>
              <div className={styles.divider}>
                <div className={styles.line} />
              </div>
              {SIDES.map((which, at) => {
                const index = listed.length + at
                const value =
                  which === 'account'
                    ? (choice?.account.label ?? 'None')
                    : which === 'model'
                      ? (current?.model.name ?? choice?.model ?? 'None')
                      : choice?.effort
                        ? EFFORT_NAMES[choice.effort]
                        : 'Automatic'
                return (
                  <button
                    key={which}
                    ref={openers[which]}
                    type="button"
                    className={`${styles.opens} ${highlighted === index || side === which ? styles.highlighted : ''}`}
                    aria-expanded={side === which}
                    disabled={
                      (which === 'effort' && (!current || current.model.efforts.length === 0)) ||
                      (which === 'model' && ofAccount.length === 0)
                    }
                    onMouseEnter={() => {
                      setHighlighted(index)
                      rest(which)
                    }}
                    onClick={() => open(which)}
                  >
                    <span className={styles.name}>{SIDE_NAMES[which]}</span>
                    <span className={styles.space} />
                    <span className={styles.quiet}>{value}</span>
                    <Icon src={iconChevron} size={14} />
                  </button>
                )
              })}
              {own && (
                <>
                  <div className={styles.divider}>
                    <div className={styles.line} />
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.opens}
                    onMouseEnter={() => {
                      setHighlighted(-1)
                      rest(null)
                    }}
                    onClick={() => {
                      own.automatic.onPick()
                      onClose()
                    }}
                  >
                    <span className={styles.name}>Let Vecdo choose</span>
                    <span className={styles.space} />
                    <span className={styles.quiet}>{own.automatic.detail}</span>
                    {own.automatic.chosen && <Icon src={iconCheck} />}
                  </button>
                  <p className={styles.explanation}>{own.note}</p>
                </>
              )}
              {editModels && (
                <>
                  <div className={styles.divider}>
                    <div className={styles.line} />
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.opens}
                    onMouseEnter={() => {
                      setHighlighted(-1)
                      rest(null)
                    }}
                    onClick={() => {
                      onClose()
                      editModels()
                    }}
                  >
                    <span className={styles.name}>Edit default models</span>
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>
      {side === 'model' && (
        <Side beside={menu} row={openers.model} width={260} tall>
          <ModelList
            models={ofAccount}
            current={current ?? null}
            whyNot={(model) => (model.barred && own ? own.notModel(model) : null)}
            focus={sideFocus}
            onPick={chooseModel}
            onBack={closeSide}
          />
        </Side>
      )}
      {side === 'account' && (
        <Side beside={menu} row={openers.account} width={ACCOUNTS_WIDTH} tall>
          <div className={styles.sideRows}>
            <AccountList
              accounts={accounts}
              model={current?.model.id ?? null}
              selected={choice?.account.id ?? null}
              canChoose={canChooseAccount}
              whyNot={notAccount}
              onPick={chooseAccount}
              onAdd={
                onAddAccount &&
                (() => {
                  onClose()
                  onAddAccount()
                })
              }
              onTick={
                own?.onTick &&
                (() => {
                  onClose()
                  own.onTick?.()
                })
              }
            />
          </div>
        </Side>
      )}
      {side === 'effort' && current && choice && (
        <Side beside={menu} row={openers.effort} width={256}>
          <p className={styles.explanation}>More effort gives better answers, but uses up the plan faster.</p>
          {current.model.efforts
            .filter((effort) => effort !== 'ultracode')
            .map((effort) => (
              <EffortRow key={effort} effort={effort} chosen={choice.effort === effort} onPick={pickEffort} />
            ))}
          {current.model.efforts.includes('ultracode') && (
            <>
              <div className={styles.divider}>
                <div className={styles.line} />
              </div>
              <EffortRow effort="ultracode" chosen={choice.effort === 'ultracode'} onPick={pickEffort} />
              <p className={styles.explanation}>
                The model plans the task, and many agents work on its parts together. For big tasks: it uses up the plan
                much faster.
              </p>
            </>
          )}
        </Side>
      )}
    </>,
    document.body,
  )
}

/** A menu next to the main one, with its bottom where the row that opened it ends, like in the design. */
function Side({
  beside,
  row,
  width,
  tall = false,
  children,
}: {
  beside: RefObject<HTMLElement | null>
  row: RefObject<HTMLElement | null>
  width: number
  /** It can have many rows: it is at most `MOST_SIDE_HEIGHT` tall, and they scroll. */
  tall?: boolean
  children: React.ReactNode
}) {
  const side = useRef<HTMLDivElement>(null)
  const place = useSidePlacement(beside, row, side, 'last')
  const maxHeight = Math.min(tall ? MOST_SIDE_HEIGHT : Number.POSITIVE_INFINITY, window.innerHeight - 2 * MARGIN)
  return (
    <div
      ref={side}
      data-model-menu
      className={`${styles.side} ${tall ? styles.tall : ''}`}
      {...place}
      style={{ ...place.style, width, maxHeight }}
      role="menu"
    >
      {children}
    </div>
  )
}

/** The names of the rows below the models. */
const SIDE_NAMES: Record<SideName, string> = { account: 'Account', model: 'Model', effort: 'Effort' }

/** Menu / Effort: one level, with a check when it is the chosen one. */
function EffortRow({ effort, chosen, onPick }: { effort: Effort; chosen: boolean; onPick: (effort: Effort) => void }) {
  return (
    <button type="button" role="menuitem" className={styles.choice} onClick={() => onPick(effort)}>
      <span className={styles.name}>{EFFORT_NAMES[effort]}</span>
      {chosen && <Icon src={iconCheck} />}
    </button>
  )
}

/**
 * Menu / Model: the models of the chosen account, those its CLI counts among the older ones after a heading, with a
 * search on top. Arrow keys move through them while the search has the keys.
 */
function ModelList({
  models,
  current,
  whyNot,
  focus,
  onPick,
  onBack,
}: {
  models: ModelChoice[]
  current: ModelChoice | null
  /** Why a model cannot be chosen here. `null`: it can. */
  whyNot: (model: ModelChoice) => Why | null
  /** Whether the search takes the keys at once, when it was opened with a click or a key. */
  focus: boolean
  onPick: (model: ModelChoice) => void
  onBack: () => void
}) {
  const [words, setWords] = useState('')
  const [highlighted, setHighlighted] = useState(-1)
  const list = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  // Opened by the pointer resting on its row, and then clicked: the keys go to it now.
  useEffect(() => {
    if (focus) field.current?.focus()
  }, [focus])
  const wanted = words.trim().toLowerCase()
  const found = wanted ? models.filter((m) => findsModel(m, wanted, FAMILY_NAMES[m.family])) : models
  const firstOlder = found.findIndex(({ model }) => model.older)
  useEffect(() => {
    list.current?.querySelector(`[data-index="${highlighted}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlighted])
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (composing(event)) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (found.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setHighlighted((highlighted + step + found.length) % found.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const model = found[highlighted === -1 ? 0 : highlighted]
      if (model) onPick(model)
    } else if (event.key === 'Escape' || (event.key === 'ArrowLeft' && !words)) {
      event.preventDefault()
      event.stopPropagation()
      onBack()
    }
  }
  return (
    <>
      <label className={`${styles.search} ${wanted ? styles.typed : ''}`}>
        <Icon src={iconSearch} size={14} />
        <input
          ref={field}
          className={styles.searchInput}
          placeholder="Search models"
          aria-label="Search the models of the account"
          value={words}
          // biome-ignore lint/a11y/noAutofocus: opened with a click or a key, the keys go to it
          autoFocus={focus}
          onKeyDown={keys}
          onChange={(event) => {
            setWords(event.target.value)
            setHighlighted(event.target.value.trim() ? 0 : -1)
          }}
        />
      </label>
      <div ref={list} className={styles.sideRows}>
        {found.map((model, index) => {
          const why = whyNot(model)
          return (
            <div key={model.key}>
              {index === firstOlder && (
                <p className={`${styles.heading} ${index > 0 ? styles.later : ''}`}>Older models</p>
              )}
              <button
                type="button"
                role="menuitem"
                data-index={index}
                aria-disabled={why ? true : undefined}
                title={why?.long}
                className={`${styles.choice} ${index === highlighted ? styles.highlighted : ''} ${why ? styles.barred : ''}`}
                onMouseEnter={() => setHighlighted(index)}
                onClick={() => onPick(model)}
              >
                <span className={styles.name}>{model.model.name}</span>
                {why ? <span className={styles.why}>{why.short}</span> : model === current && <Icon src={iconCheck} />}
              </button>
            </div>
          )
        })}
        {found.length === 0 && <p className={styles.note}>No model is called like that</p>}
      </div>
    </>
  )
}

/**
 * Menu / Accounts: every account, the logins of each agent under its logo and then the API keys, each with what is left
 * and when its limit that runs out first resets, on one line.
 */
function AccountList({
  accounts,
  model,
  selected,
  canChoose,
  whyNot,
  onPick,
  onAdd,
  onTick,
}: {
  accounts: Account[]
  /** The model in use, for what is left of each account. */
  model: string | null
  selected: string | null
  canChoose: (account: Account) => boolean
  /** Why one cannot be chosen here, in the place of what is left of it, which helps nobody then. */
  whyNot: (account: Account) => Why | null
  onPick: (account: Account) => void
  onAdd: (() => void) | undefined
  /** Opens where the user ticks the accounts of Vecdo Bot, in its menu. */
  onTick: (() => void) | undefined
}) {
  const row = (account: Account) => {
    const left = leftLabel(account, model)
    const resets = left.old?.age ?? resetOf(account, model)
    const key = account.kind === 'key'
    const why = whyNot(account)
    return (
      <button
        key={account.id}
        type="button"
        role="menuitem"
        className={`${styles.account} ${why ? styles.barred : ''}`}
        title={why?.long}
        disabled={!canChoose(account)}
        onClick={() => onPick(account)}
      >
        <AccountTile account={account} />
        <span className={styles.name}>{account.label}</span>
        {isPaused(account) && <PauseMark />}
        <span className={styles.space} />
        {why ? (
          <span className={styles.why}>{why.short}</span>
        ) : (
          <>
            {isUsedUp(account) && <WarnMark words={usedUpWords()} />}
            {/* The amounts of a key need the room, and every key starts again on the same day. */}
            <span
              className={left.low ? styles.low : styles.soft}
              title={key && resets !== '—' ? `Starts again on ${resets}` : undefined}
            >
              {left.old?.left ?? left.text}
            </span>
          </>
        )}
        {!why && !key && resets !== null && (
          <span className={styles.resets} title={left.old || resets === '—' ? undefined : `Resets ${resets}`}>
            {resets}
          </span>
        )}
        {account.id === selected ? <Icon src={iconCheck} /> : <span className={styles.noCheck} />}
      </button>
    )
  }
  return (
    <>
      {accountGroups(accounts).map(({ family, accounts: group }, index) => (
        <div key={family}>
          <p className={`${styles.provider} ${index > 0 ? styles.later : ''}`}>
            {family === 'keys' ? (
              <span className={styles.keyIcon}>
                <Icon src={iconKey} size={11.2} />
              </span>
            ) : (
              MODEL_LOGOS[family] && <Icon src={MODEL_LOGOS[family] ?? ''} size={14} colour={logoColour(family)} />
            )}
            {family === 'keys' ? 'API keys' : FAMILY_NAMES[family]}
          </p>
          {group.map(row)}
        </div>
      ))}
      {(onAdd || onTick) && (
        <div className={styles.divider}>
          <div className={styles.line} />
        </div>
      )}
      {onAdd && (
        <button type="button" className={styles.choice} onClick={onAdd}>
          <span className={styles.name}>Add account</span>
        </button>
      )}
      {onTick && (
        <button type="button" className={styles.choice} onClick={onTick}>
          <span className={styles.name}>Tick accounts for the bot</span>
        </button>
      )}
    </>
  )
}
