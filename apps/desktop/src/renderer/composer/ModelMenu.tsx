import { type Account, EFFORT_NAMES, type Effort, FAMILY_NAMES, type Family, type Settings } from '@vecdo/protocol'
import { type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import iconCheck from '../assets/icon-check-16.svg'
import iconDrag from '../assets/icon-drag.svg'
import iconKey from '../assets/icon-key.svg'
import iconChevron from '../assets/icon-next.svg'
import iconSearch from '../assets/icon-search-14.svg'
import modelAntigravity from '../assets/model-antigravity.svg'
import modelClaude from '../assets/model-claude.svg'
import modelCodex from '../assets/model-codex.svg'
import { Icon, Tile } from '../parts/parts.tsx'
import { useSortable } from '../parts/sortable.ts'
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
  modelChoices,
  modelsOfAccount,
  pickModel,
  shortcutOf,
} from './choice.ts'
import { rememberEffort, rememberedEffort } from './efforts.ts'
import styles from './ModelMenu.module.css'

/** The logos of the providers, for the models and the headings of the menu. */
export const MODEL_LOGOS: Partial<Record<Family, string>> = {
  claude: modelClaude,
  codex: modelCodex,
  antigravity: modelAntigravity,
}

const GAP = 6
const MARGIN = 16
/** The menu of models next to the main one is at most this tall, and scrolls. */
const MOST_SIDE_HEIGHT = 420
/** The rows below the models, in this order: who runs it, which model, and how much it thinks. */
const SIDES = ['account', 'model', 'effort'] as const
type SideName = (typeof SIDES)[number]
/** How long the pointer rests on a row before its menu opens, so that passing over it on the way opens nothing. */
const HOVER_MS = 120

/** Where a menu goes next to its button: below it when it fits, else above it. */
function usePlace(anchor: RefObject<HTMLElement | null>, menu: RefObject<HTMLElement | null>) {
  const [place, setPlace] = useState<{ top: number; left: number; maxHeight: number } | null>(null)
  useLayoutEffect(() => {
    const measure = () => {
      const button = anchor.current?.getBoundingClientRect()
      const height = menu.current?.offsetHeight ?? 0
      if (!button) return
      const below = window.innerHeight - button.bottom - GAP - MARGIN
      const above = button.top - GAP - MARGIN
      const down = height <= below || below >= above
      setPlace({
        left: Math.max(MARGIN, Math.min(button.left, window.innerWidth - MARGIN - (menu.current?.offsetWidth ?? 0))),
        top: down ? button.bottom + GAP : Math.max(MARGIN, button.top - GAP - Math.min(height, above)),
        maxHeight: down ? below : above,
      })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [anchor, menu])
  return place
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
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  accounts: Account[]
  settings: Settings
  choice: Choice | null
  onChoose: (choice: Choice) => void
  /** `chosen`: the order of the models the user chose for the menu, else of all models. */
  onOrder: (order: string[], chosen: boolean) => void
  onAddAccount: () => void
  onClose: () => void
}) {
  const menu = useRef<HTMLDivElement>(null)
  const openers = {
    account: useRef<HTMLButtonElement>(null),
    model: useRef<HTMLButtonElement>(null),
    effort: useRef<HTMLButtonElement>(null),
  }
  const place = usePlace(anchor, menu)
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
  const open = (which: SideName | null) => {
    clearTimeout(hover.current)
    setSide(side === which ? null : which)
    setSideFocus(true)
  }
  useEffect(() => () => clearTimeout(hover.current), [])

  const models = modelChoices(accounts, settings.modelOrder)
  const current = models.find((m) => choice && m.family === choice.account.family && m.model.id === choice.model)
  const { main } = menuOf(models, settings.menuModels, current)
  const ofAccount = choice ? modelsOfAccount(choice.account, models) : models
  const chosenMenu = settings.menuModels.length > 0
  const sortable = useSortable({
    axis: 'y',
    keys: main.map(({ key }) => key),
    onMove: (order) =>
      onOrder(chosenMenu ? order.filter((key) => settings.menuModels.includes(key)) : order, chosenMenu),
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
    const next = pickModel(choice, accounts, model, rememberedEffort(model.key))
    if (!next) return setSide('account') // only keys can run it: the user picks one
    onChoose(next)
    onClose()
  }

  // Any account, also of another agent: its model is the one it was last used with.
  const chooseAccount = (account: Account) => {
    const next = choiceForAccount(account, models, current, choice, settings, rememberedEffort)
    if (!next) return
    onChoose(next)
    onClose()
  }

  const pickEffort = (effort: Effort) => {
    if (!current || !choice) return
    rememberEffort(current.key, effort)
    onChoose({ ...choice, effort })
    onClose()
  }

  const listed = wanted ? foundModels : main
  const keys = (event: KeyboardEvent) => {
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
    const effort = selected ? choice?.effort : effortFor(model.model, rememberedEffort(model.key))
    const shortcut = main.includes(model) ? shortcutOf(main.indexOf(model)) : null
    const dragged = handle && sortable.isDragged(model.key)
    return (
      <button
        key={model.key}
        {...(handle ? sortable.item(model.key) : {})}
        type="button"
        role="menuitem"
        className={`${handle ? styles.model : styles.found} ${index === highlighted && !sortable.dragging ? styles.highlighted : ''} ${dragged ? styles.dragged : ''}`}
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
          <Icon src={MODEL_LOGOS[model.family] ?? ''} />
        ) : (
          <span className={styles.noLogo} />
        )}
        <span className={styles.name}>{model.model.name}</span>
        {effort && <span className={styles.quiet}>{EFFORT_NAMES[effort]}</span>}
        <span className={styles.space} />
        {selected ? <Icon src={iconCheck} /> : shortcut && <span className={styles.shortcut}>{shortcut}</span>}
      </button>
    )
  }

  // While a row is dragged, the others make room where it would land, like "Moving a model" of the design.
  const ordered = sortable.order.flatMap((key) => main.find((m) => m.key === key) ?? [])

  return createPortal(
    <>
      <div
        ref={menu}
        data-model-menu
        className={styles.menu}
        style={place ? { top: place.top, left: place.left, maxHeight: place.maxHeight } : { visibility: 'hidden' }}
        role="menu"
        onKeyDown={keys}
      >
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
                return (
                  <button
                    key={account.id}
                    type="button"
                    role="menuitem"
                    className={styles.account}
                    onClick={() => chooseAccount(account)}
                  >
                    <Tile name={account.label} family={account.family} />
                    <span className={styles.name}>{account.label}</span>
                    {lastModelOf(account, settings) && (
                      <span className={styles.quiet}>{lastModelOf(account, settings)}</span>
                    )}
                    <span className={styles.space} />
                    <span className={left.low ? styles.low : styles.soft}>{left.text}</span>
                    <span className={styles.noCheck} />
                  </button>
                )
              })}
              {foundModels.length === 0 && foundAccounts.length === 0 && (
                <p className={styles.note}>Nothing is called like that</p>
              )}
            </>
          ) : (
            <div className={styles.models}>{ordered.map((model, index) => modelRow(model, index, true))}</div>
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
            </>
          )}
        </div>
      </div>
      {side === 'model' && (
        <Side beside={menu} row={openers.model} width={260} tall>
          <ModelList
            models={ofAccount}
            current={current ?? null}
            focus={sideFocus}
            onPick={chooseModel}
            onBack={closeSide}
          />
        </Side>
      )}
      {side === 'account' && (
        <Side beside={menu} row={openers.account} width={260} tall>
          <div className={styles.sideRows}>
            <AccountList
              accounts={accounts}
              model={current?.model.id ?? null}
              selected={choice?.account.id ?? null}
              onPick={chooseAccount}
              onAdd={() => {
                onClose()
                onAddAccount()
              }}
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
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null)
  const maxHeight = Math.min(tall ? MOST_SIDE_HEIGHT : Number.POSITIVE_INFINITY, window.innerHeight - 2 * MARGIN)
  // Measured once when it opens: a search in it keeps its place.
  useLayoutEffect(() => {
    const menu = beside.current?.getBoundingClientRect()
    const opener = row.current?.getBoundingClientRect()
    const height = side.current?.offsetHeight ?? 0
    if (!menu || !opener) return
    const right = menu.right + GAP
    const left = right + width + MARGIN > window.innerWidth ? menu.left - GAP - width : right
    const top = Math.max(MARGIN, Math.min(opener.bottom + 8 - height, window.innerHeight - MARGIN - height))
    setPlace({ top, left })
  }, [beside, row, width])
  return (
    <div
      ref={side}
      data-model-menu
      className={`${styles.side} ${tall ? styles.tall : ''}`}
      style={
        place ? { top: place.top, left: place.left, width, maxHeight } : { visibility: 'hidden', width, maxHeight }
      }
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
  focus,
  onPick,
  onBack,
}: {
  models: ModelChoice[]
  current: ModelChoice | null
  /** Whether the search takes the keys at once, when it was opened with a click or a key. */
  focus: boolean
  onPick: (model: ModelChoice) => void
  onBack: () => void
}) {
  const [words, setWords] = useState('')
  const [highlighted, setHighlighted] = useState(-1)
  const list = useRef<HTMLDivElement>(null)
  const wanted = words.trim().toLowerCase()
  const found = wanted ? models.filter((m) => findsModel(m, wanted, FAMILY_NAMES[m.family])) : models
  const firstOlder = found.findIndex(({ model }) => model.older)
  useEffect(() => {
    list.current?.querySelector(`[data-index="${highlighted}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlighted])
  const keys = (event: KeyboardEvent) => {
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
        {found.map((model, index) => (
          <div key={model.key}>
            {index === firstOlder && (
              <p className={`${styles.heading} ${index > 0 ? styles.later : ''}`}>Older models</p>
            )}
            <button
              type="button"
              role="menuitem"
              data-index={index}
              className={`${styles.choice} ${index === highlighted ? styles.highlighted : ''}`}
              onMouseEnter={() => setHighlighted(index)}
              onClick={() => onPick(model)}
            >
              <span className={styles.name}>{model.model.name}</span>
              {model === current && <Icon src={iconCheck} />}
            </button>
          </div>
        ))}
        {found.length === 0 && <p className={styles.note}>No model is called like that</p>}
      </div>
    </>
  )
}

/** Menu / Accounts: every account, the logins of each agent under its logo and then the API keys. */
function AccountList({
  accounts,
  model,
  selected,
  onPick,
  onAdd,
}: {
  accounts: Account[]
  /** The model in use, for what is left of each account. */
  model: string | null
  selected: string | null
  onPick: (account: Account) => void
  onAdd: () => void
}) {
  const row = (account: Account) => {
    const left = leftLabel(account, model)
    return (
      <button key={account.id} type="button" role="menuitem" className={styles.account} onClick={() => onPick(account)}>
        <Tile name={account.label} family={account.kind === 'key' ? 'echo' : account.family} />
        <span className={styles.name}>{account.label}</span>
        <span className={styles.space} />
        <span className={left.low ? styles.low : styles.soft}>{left.text}</span>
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
                <img src={iconKey} width={11.2} height={11.2} alt="" />
              </span>
            ) : (
              MODEL_LOGOS[family] && <Icon src={MODEL_LOGOS[family] ?? ''} size={14} />
            )}
            {family === 'keys' ? 'API keys' : FAMILY_NAMES[family]}
          </p>
          {group.map(row)}
        </div>
      ))}
      <div className={styles.divider}>
        <div className={styles.line} />
      </div>
      <button type="button" className={styles.choice} onClick={onAdd}>
        <span className={styles.name}>Add account</span>
      </button>
    </>
  )
}
