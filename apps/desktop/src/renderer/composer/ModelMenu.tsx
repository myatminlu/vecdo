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
import { createContext, type KeyboardEvent, type RefObject, useContext, useRef, useState } from 'react'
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
import { usePlacement } from '../parts/placement.ts'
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
import { EffortList, ModelList, Side, useOutside, useSide } from './SideMenus.tsx'

/** The logos of the providers, for the models and the headings of the menu. */
export const MODEL_LOGOS: Partial<Record<Family, string>> = {
  claude: modelClaude,
  codex: modelCodex,
  antigravity: modelAntigravity,
}

/** Opens Settings › Default models, from every model menu. `null` where there are no settings. */
export const EditModels = createContext<(() => void) | null>(null)

/** The rows below the models, in this order: who runs it, which model, and how much it thinks. */
const SIDES = ['account', 'model', 'effort'] as const
type SideName = (typeof SIDES)[number]
/** The menu of accounts, wide enough for what is left of each and when it resets. */
const ACCOUNTS_WIDTH = 340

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
  onOrder?: ((order: string[], chosen: boolean) => void) | undefined
  onAddAccount?: (() => void) | undefined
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
  const [words, setWords] = useState('')
  const [highlighted, setHighlighted] = useState(-1)
  const { side, focus: sideFocus, rest, open } = useSide<SideName>()
  useOutside(anchor, onClose)

  const models = modelsFor(accounts, settings.modelOrder)
  const current = models.find((m) => choice && m.family === choice.account.family && m.model.id === choice.model)
  const { main } = menuOf(models, settings.menuModels, current)
  const ofAccount = choice ? modelsOfAccount(choice.account, models) : models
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

  const chooseModel = (model: ModelChoice) => {
    const next = pickModel(choice, accounts, model, rememberedEffort(model.key))
    if (!next) return open('account') // only keys can run it: the user picks one
    onChoose(next)
    onClose()
  }

  // Any account, also of another agent: its model is the one it was last used with.
  const choiceWith = (account: Account) =>
    choiceForAccount(account, models, current, choice, settings, rememberedEffort)
  const chooseAccount = (account: Account) => {
    const next = choiceWith(account)
    if (!next) return
    onChoose(next)
    onClose()
  }
  const canChooseAccount = (account: Account) => choiceWith(account) !== null

  const pickEffort = (effort: Effort) => {
    if (!current || !choice) return
    rememberEffort(current.key, effort)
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
      if (side) open(null)
      else onClose()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setHighlighted(highlighted === -1 ? (step === 1 ? 0 : rows - 1) : (highlighted + step + rows) % rows)
      open(null)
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
    open(null)
    menu.current?.querySelector('input')?.focus()
  }

  const modelRow = (model: ModelChoice, index: number, handle: boolean) => {
    const selected = model === current
    const effort = selected ? choice?.effort : effortFor(model.model, rememberedEffort(model.key))
    const shortcut = main.includes(model) ? shortcutOf(main.indexOf(model), onMac) : null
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
          <Icon src={MODEL_LOGOS[model.family] ?? ''} colour={logoColour(model.family)} />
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
              open(null)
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
              onPick={chooseAccount}
              onAdd={
                onAddAccount &&
                (() => {
                  onClose()
                  onAddAccount()
                })
              }
            />
          </div>
        </Side>
      )}
      {side === 'effort' && current && choice && (
        <Side beside={menu} row={openers.effort} width={256}>
          <EffortList
            efforts={current.model.efforts}
            chosen={choice.effort}
            focus={sideFocus}
            onPick={pickEffort}
            onBack={closeSide}
          />
        </Side>
      )}
    </>,
    document.body,
  )
}

/** The names of the rows below the models. */
const SIDE_NAMES: Record<SideName, string> = { account: 'Account', model: 'Model', effort: 'Effort' }

/**
 * Menu / Accounts: every account, the logins of each agent under its logo and then the API keys, each with what is left
 * and when its limit that runs out first resets, on one line.
 */
function AccountList({
  accounts,
  model,
  selected,
  canChoose,
  onPick,
  onAdd,
}: {
  accounts: Account[]
  /** The model in use, for what is left of each account. */
  model: string | null
  selected: string | null
  canChoose: (account: Account) => boolean
  onPick: (account: Account) => void
  onAdd: (() => void) | undefined
}) {
  const row = (account: Account) => {
    const left = leftLabel(account, model)
    const resets = left.old?.age ?? resetOf(account, model)
    const key = account.kind === 'key'
    return (
      <button
        key={account.id}
        type="button"
        role="menuitem"
        className={styles.account}
        disabled={!canChoose(account)}
        onClick={() => onPick(account)}
      >
        <AccountTile account={account} />
        <span className={styles.name}>{account.label}</span>
        {isPaused(account) && <PauseMark />}
        <span className={styles.space} />
        {isUsedUp(account) && <WarnMark words={usedUpWords()} />}
        {/* The amounts of a key need the room, and every key starts again on the same day. */}
        <span
          className={left.low ? styles.low : styles.soft}
          title={key && resets !== '—' ? `Starts again on ${resets}` : undefined}
        >
          {left.old?.left ?? left.text}
        </span>
        {!key && resets !== null && (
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
      {onAdd && (
        <>
          <div className={styles.divider}>
            <div className={styles.line} />
          </div>
          <button type="button" className={styles.choice} onClick={onAdd}>
            <span className={styles.name}>Add account</span>
          </button>
        </>
      )}
    </>
  )
}
