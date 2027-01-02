import { EFFORT_NAMES, type Effort, FAMILY_NAMES } from '@vecdo/protocol'
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import iconCheck from '../assets/icon-check-16.svg'
import iconSearch from '../assets/icon-search-14.svg'
import { Icon } from '../parts/parts.tsx'
import { MARGIN, useSidePlacement } from '../parts/placement.ts'
import { findsModel, type ModelChoice } from './choice.ts'
import { composing } from './MessageEditor.tsx'
import styles from './ModelMenu.module.css'

// What the menu of a chat (`ModelMenu.tsx`) and that of Vecdo Bot itself (`OwnMenu.tsx`) open next to them: the models and
// the levels of effort, and how such a menu opens and closes.

/** Why something of a menu cannot be chosen there: a few words for its row, and the sentence behind them. */
export interface Why {
  short: string
  long: string
}

/** The menu of models next to the main one is at most this tall, and scrolls. */
const MOST_SIDE_HEIGHT = 420
/** How long the pointer rests on a row before its menu opens, so that passing over it on the way opens nothing. */
const HOVER_MS = 120

/** Which menu is open next to the main one, and what opens and closes it. */
export function useSide<Name extends string>() {
  const [side, setSide] = useState<Name | null>(null)
  /** Whether it was opened with a click or a key, so that the keys go to it. */
  const [focus, setFocus] = useState(false)
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(hover.current), [])
  /** The menu next to it after the pointer has rested a moment, `null` to close it. */
  const rest = (which: Name | null) => {
    clearTimeout(hover.current)
    hover.current = setTimeout(() => {
      setSide(which)
      setFocus(false)
    }, HOVER_MS)
  }
  // A click opens it also when the pointer has just opened it by resting on the row, and does not close it again.
  const open = (which: Name | null) => {
    clearTimeout(hover.current)
    setSide(which)
    setFocus(true)
  }
  return { side, focus, rest, open }
}

/** Closes a menu with a press outside of it, of what it opened next to it and of its button. */
export function useOutside(anchor: RefObject<HTMLElement | null>, onClose: () => void): void {
  useEffect(() => {
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      const inMenus = [...document.querySelectorAll('[data-model-menu]')].some((node) => node.contains(target))
      if (!inMenus && !anchor.current?.contains(target)) onClose()
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [anchor, onClose])
}

/** The rows of a menu that can have the keys, also those that say why they cannot be chosen. */
const rowsIn = (menu: HTMLElement | null) => [
  ...(menu?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:enabled') ?? []),
]

/** Gives the keys to the row of a menu that is chosen now, else to its first one. */
export function giveRowKeys(menu: HTMLElement | null): void {
  const rows = rowsIn(menu)
  const chosen = rows.find((row) => row.getAttribute('aria-checked') === 'true')
  ;(chosen ?? rows[0])?.focus()
}

/** The arrows, Home and End in a menu whose rows have the keys themselves. Gives whether the key was one of these. */
export function goesToRow(event: KeyboardEvent<HTMLElement>): boolean {
  const rows = rowsIn(event.currentTarget)
  const at = rows.indexOf(document.activeElement as HTMLButtonElement)
  const places: Record<string, number> = {
    ...{ ArrowDown: (at + 1) % rows.length, ArrowUp: (at > 0 ? at : rows.length) - 1 },
    ...{ Home: 0, End: rows.length - 1 },
  }
  const to = places[event.key]
  if (to === undefined) return false
  event.preventDefault()
  rows[to]?.focus()
  return true
}

/** A menu next to the main one, with its bottom where the row that opened it ends, like in the design. */
export function Side({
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
  children: ReactNode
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

/**
 * Menu / Model: the models of the chosen account, those its CLI counts among the older ones after a heading, with a
 * search on top. Arrow keys move through them while the search has the keys. What is `barred` there comes last, with why.
 */
export function ModelList({
  models,
  current,
  barred,
  note,
  shortcutFor,
  focus,
  onPick,
  onBack,
}: {
  models: ModelChoice[]
  current: ModelChoice | null
  /** For a menu in which not each model can be chosen: the heading of those that cannot, and why not each of them. */
  barred?: { heading: string; why: (model: ModelChoice) => Why }
  /** What a choice here does besides, over all of them. */
  note?: string | null
  /** The shortcut of a model, where the main menu does not show them. */
  shortcutFor?: (model: ModelChoice) => string | null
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
  const isFound = (model: ModelChoice) => !wanted || findsModel(model, wanted, FAMILY_NAMES[model.family])
  const able = models.filter((model) => !model.barred && isFound(model))
  const groups = [
    { heading: null, models: able.filter(({ model }) => !model.older) },
    { heading: 'Older models', models: able.filter(({ model }) => model.older) },
    { heading: barred?.heading ?? null, models: models.filter((model) => model.barred && isFound(model)) },
  ]
  const found = groups.flatMap((group) => group.models)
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
  const row = (model: ModelChoice) => {
    const index = found.indexOf(model)
    const why = model.barred ? barred?.why(model) : undefined
    const shortcut = shortcutFor?.(model)
    return (
      <button
        key={model.key}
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
        {why ? (
          <span className={styles.why}>{why.short}</span>
        ) : model === current ? (
          <Icon src={iconCheck} />
        ) : (
          shortcut && <span className={styles.shortcut}>{shortcut}</span>
        )}
      </button>
    )
  }
  return (
    <>
      {note && <p className={styles.explanation}>{note}</p>}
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
        {groups.map(
          (group) =>
            group.models.length > 0 && (
              <div key={group.heading}>
                {group.heading && (
                  <p className={`${styles.heading} ${group.models[0] === found[0] ? '' : styles.later}`}>
                    {group.heading}
                  </p>
                )}
                {group.models.map(row)}
              </div>
            ),
        )}
        {found.length === 0 && <p className={styles.note}>No model is called like that</p>}
      </div>
    </>
  )
}

/** Menu / Effort: what effort does, and the levels of a model, with a check at the one that is chosen. */
export function EffortList({
  efforts,
  chosen,
  note,
  focus,
  onPick,
  onBack,
}: {
  efforts: Effort[]
  chosen: Effort | null
  /** What a choice here does besides. */
  note?: string | null
  /** Whether the levels take the keys at once, when it was opened with a click or a key. */
  focus: boolean
  onPick: (effort: Effort) => void
  onBack: () => void
}) {
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focus) giveRowKeys(list.current)
  }, [focus])
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (goesToRow(event) || (event.key !== 'Escape' && event.key !== 'ArrowLeft')) return
    event.preventDefault()
    event.stopPropagation()
    onBack()
  }
  const row = (effort: Effort) => (
    <button
      key={effort}
      type="button"
      role="menuitemradio"
      aria-checked={effort === chosen}
      className={styles.choice}
      onClick={() => onPick(effort)}
    >
      <span className={styles.name}>{EFFORT_NAMES[effort]}</span>
      {effort === chosen && <Icon src={iconCheck} />}
    </button>
  )
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: its rows have the keys, which go from one to the next
    <div ref={list} onKeyDown={keys}>
      <p className={styles.explanation}>
        More effort gives better answers, but uses up the plan faster.{note ? ` ${note}` : ''}
      </p>
      {efforts.filter((effort) => effort !== 'ultracode').map(row)}
      {efforts.includes('ultracode') && (
        <>
          <div className={styles.divider}>
            <div className={styles.line} />
          </div>
          {row('ultracode')}
          <p className={styles.explanation}>
            The model plans the task, and many agents work on its parts together. For big tasks: it uses up the plan
            much faster.
          </p>
        </>
      )}
    </div>
  )
}
