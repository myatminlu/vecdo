import { type Account, EFFORT_NAMES, FAMILY_NAMES, type Family, type Settings } from '@vecdo/protocol'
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
  moved,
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
 * effort each was last used with and the shortcut of its place. More models, Account and Effort open a menu next to it,
 * also when the pointer rests on them. The order only sets the shortcuts, and never makes Vecdo choose a model. Dragging
 * a row by its handle moves it.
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
  const accountRow = useRef<HTMLButtonElement>(null)
  const effortRow = useRef<HTMLButtonElement>(null)
  const place = usePlace(anchor, menu)
  const [words, setWords] = useState('')
  const [highlighted, setHighlighted] = useState(-1)
  const [side, setSide] = useState<'more' | 'account' | 'effort' | null>(null)
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null)
  const moreRow = useRef<HTMLButtonElement>(null)
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** The menu next to it after the pointer has rested a moment, `null` to close it. */
  const rest = (which: typeof side) => {
    clearTimeout(hover.current)
    hover.current = setTimeout(() => setSide(which), HOVER_MS)
  }
  const open = (which: typeof side) => {
    clearTimeout(hover.current)
    setSide(side === which ? null : which)
  }
  useEffect(() => () => clearTimeout(hover.current), [])

  const models = modelChoices(accounts, settings.modelOrder)
  const current = models.find((m) => choice && m.family === choice.account.family && m.model.id === choice.model)
  const { main, more } = menuOf(models, settings.menuModels, current)
  const chosenMenu = settings.menuModels.length > 0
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

  const listed = wanted ? foundModels : main
  const extra = more.length > 0 ? 1 : 0
  const keys = (event: KeyboardEvent) => {
    const rows = listed.length + (wanted ? 0 : extra + 2)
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
      setSide(sideAt(highlighted))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const model = listed[highlighted === -1 && wanted ? 0 : highlighted]
      if (model) chooseModel(model)
      else if (!wanted && highlighted >= listed.length) setSide(sideAt(highlighted))
    }
  }
  /** The menu that the row at this place below the models opens. */
  const sideAt = (index: number) =>
    (['more', 'account', 'effort'] as const).slice(1 - extra)[index - listed.length] ?? null

  const modelRow = (model: ModelChoice, index: number, handle: boolean) => {
    const selected = model === current
    const effort = selected ? choice?.effort : effortFor(model.model, rememberedEffort(model.key))
    const shortcut = main.includes(model) ? shortcutOf(main.indexOf(model)) : null
    return (
      <button
        key={model.key}
        type="button"
        role="menuitem"
        className={`${handle ? styles.model : styles.found} ${index === highlighted ? styles.highlighted : ''}`}
        draggable={handle}
        onMouseEnter={() => {
          setHighlighted(index)
          rest(null)
        }}
        onClick={() => chooseModel(model)}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move'
          setDrag({ from: index, over: index })
        }}
        onDragOver={(event) => {
          if (!drag) return
          event.preventDefault()
          if (drag.over !== index) setDrag({ ...drag, over: index })
        }}
        onDrop={(event) => {
          event.preventDefault()
          if (drag && drag.from !== drag.over) {
            const order = moved(main, drag.from, drag.over)
            onOrder(chosenMenu ? order.filter((key) => settings.menuModels.includes(key)) : order, chosenMenu)
          }
          setDrag(null)
        }}
        onDragEnd={() => setDrag(null)}
      >
        {handle && (
          <span className={styles.handle} title="Drag to move">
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
  const ordered =
    drag && drag.from !== drag.over
      ? moved(main, drag.from, drag.over).flatMap((key) => main.find((m) => m.key === key) ?? [])
      : main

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
              {extra > 0 && (
                <button
                  ref={moreRow}
                  type="button"
                  className={`${styles.opens} ${highlighted === listed.length || side === 'more' ? styles.highlighted : ''}`}
                  aria-expanded={side === 'more'}
                  onMouseEnter={() => {
                    setHighlighted(listed.length)
                    rest('more')
                  }}
                  onClick={() => open('more')}
                >
                  <span className={styles.name}>More models</span>
                  <span className={styles.space} />
                  <span className={styles.quiet}>{more.length}</span>
                  <Icon src={iconChevron} size={14} />
                </button>
              )}
              <button
                ref={accountRow}
                type="button"
                className={`${styles.opens} ${highlighted === listed.length + extra || side === 'account' ? styles.highlighted : ''}`}
                aria-expanded={side === 'account'}
                onMouseEnter={() => {
                  setHighlighted(listed.length + extra)
                  rest('account')
                }}
                onClick={() => open('account')}
              >
                <span className={styles.name}>Account</span>
                <span className={styles.space} />
                <span className={styles.quiet}>{choice?.account.label ?? 'None'}</span>
                <Icon src={iconChevron} size={14} />
              </button>
              <button
                ref={effortRow}
                type="button"
                className={`${styles.opens} ${highlighted === listed.length + extra + 1 || side === 'effort' ? styles.highlighted : ''}`}
                aria-expanded={side === 'effort'}
                disabled={!current || current.model.efforts.length === 0}
                onMouseEnter={() => {
                  setHighlighted(listed.length + extra + 1)
                  rest('effort')
                }}
                onClick={() => open('effort')}
              >
                <span className={styles.name}>Effort</span>
                <span className={styles.space} />
                <span className={styles.quiet}>{choice?.effort ? EFFORT_NAMES[choice.effort] : 'Automatic'}</span>
                <Icon src={iconChevron} size={14} />
              </button>
            </>
          )}
        </div>
      </div>
      {side === 'more' && (
        <Side beside={menu} row={moreRow} width={250}>
          {FAMILIES_OF(more).map((family) => (
            <div key={family}>
              <p className={styles.provider}>
                {MODEL_LOGOS[family] && <Icon src={MODEL_LOGOS[family] ?? ''} size={14} />}
                {FAMILY_NAMES[family]}
              </p>
              {more
                .filter((model) => model.family === family)
                .map((model) => (
                  <button
                    key={model.key}
                    type="button"
                    role="menuitem"
                    className={styles.choice}
                    onClick={() => chooseModel(model)}
                  >
                    <span className={styles.name}>{model.model.name}</span>
                  </button>
                ))}
            </div>
          ))}
        </Side>
      )}
      {side === 'account' && (
        <Side beside={menu} row={accountRow} width={260}>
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
        </Side>
      )}
      {side === 'effort' && current && choice && (
        <Side beside={menu} row={effortRow} width={210}>
          <p className={styles.explanation}>More effort gives better answers, but uses up the plan faster.</p>
          {current.model.efforts.map((effort) => (
            <button
              key={effort}
              type="button"
              role="menuitem"
              className={styles.choice}
              onClick={() => {
                rememberEffort(current.key, effort)
                onChoose({ ...choice, effort })
                onClose()
              }}
            >
              <span className={styles.name}>{EFFORT_NAMES[effort]}</span>
              {choice.effort === effort && <Icon src={iconCheck} />}
            </button>
          ))}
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
  children,
}: {
  beside: RefObject<HTMLElement | null>
  row: RefObject<HTMLElement | null>
  width: number
  children: React.ReactNode
}) {
  const side = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null)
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
      className={styles.side}
      style={place ? { top: place.top, left: place.left, width } : { visibility: 'hidden', width }}
      role="menu"
    >
      {children}
    </div>
  )
}

/** The agents of some models, in the order of the menu. */
const FAMILIES_OF = (models: ModelChoice[]) => [...new Set(models.map((model) => model.family))]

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
