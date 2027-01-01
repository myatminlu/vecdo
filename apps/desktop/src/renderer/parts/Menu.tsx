import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import iconCheck from '../assets/icon-check-16.svg'
import iconNext from '../assets/icon-next.svg'
import iconSearch from '../assets/icon-search-14.svg'
import { useKeysBack } from '../composer/cursor.ts'
import { composing } from '../composer/MessageEditor.tsx'
import styles from './Menu.module.css'
import { Icon } from './parts.tsx'
import { usePlacement, useSidePlacement } from './placement.ts'

/** A row of a menu: Menu / Place of the design. */
export interface MenuRow {
  key: string
  /** Rows of choices, like those of Sort by in the sidebar, have none. */
  icon?: string
  /** The colour of the icon, like that of the logo of an agent: the quiet grey unless given, `null` for its own colours. */
  iconColour?: string | null
  name: string
  /**
   * Quiet, under its name, like where a repository is. The name of such a row is never cut: it takes the lines it needs,
   * because the user chooses by it, as the owner asked on 2026-12-23.
   */
  under?: string
  /** Quiet, on the right, like the branch of a repository, "No git", or what a row that opens a menu is set to now. */
  detail?: string
  /** All that it stands for, like every word of an idea, in which the search looks for each of its words too. */
  finds?: string
  selected?: boolean
  /** A row that is turned on and off, like one of several choices: the menu stays open after it. */
  toggles?: boolean
  /** The menu stays open after it, to say what it did, like Show of a secret, whose value the heading then has. */
  stays?: boolean
  /** Seen, but it does nothing now, like Reset to defaults while nothing was changed. */
  disabled?: boolean
  /** Opens a menu beside this one, with a chevron, instead of doing something. */
  opens?: SideMenu
  /** Cannot be undone, like Delete: its name is red. */
  danger?: boolean
  /** Said quietly, like "Clean up 9 merged branches…" at the end of the menu of branches. */
  quiet?: boolean
  /** A small label before `detail`, like "↓3" or a quiet "merged" in the menu of branches. */
  badge?: { text: string; quiet?: boolean }
  /** What the row means, when the pointer rests on it. */
  title?: string
  /** The same in a few quiet words under its name, for a choice that nobody should have to rest the pointer on. */
  note?: string
  /** Before its name instead of an icon, like the letter tile of an account in the list of all tabs. */
  lead?: ReactNode
  /** After its detail, like what a tab has that the user has not seen. */
  end?: ReactNode
  onPick?: () => void
}

export interface MenuSection {
  key: string
  heading?: string
  rows: MenuRow[]
  /** Whether the search field filters its rows. Actions like "Open a folder" always stay. */
  searched: boolean
  /** Said instead of rows, like while they load. */
  note?: string
}

/** A menu beside another one, like Sort by of the sidebar: rows of choices, with a search for a long list. */
export interface SideMenu {
  sections: MenuSection[]
  /** The words in its empty search field. Without them there is no search. */
  search?: string
  /** 200 when not given. */
  width?: number
}

/** How long the pointer rests on a row before its menu opens, so that passing over it on the way opens nothing. */
const HOVER_MS = 120

/** In the place of the row that is lit: the first that the search found, whatever comes and goes meanwhile. */
const FOUND = -2

/** The same letters however they were typed: a Burmese keyboard may write the signs of one in another order. */
const plain = (text: string) => text.normalize('NFC').toLowerCase()

function isFound({ name, under, finds }: MenuRow, wanted: string): boolean {
  if (plain(`${name}\n${under ?? ''}`).includes(wanted)) return true
  if (finds === undefined) return false
  const all = plain(finds)
  return wanted.split(/\s+/).every((word) => all.includes(word))
}

/**
 * What Enter means after a search: the first row that it found, or else one under them that can be done instead, like
 * "Add a folder…". Never one above them that always stays, like "All projects", which nobody searched for.
 */
function firstFound(sections: readonly MenuSection[], shown: readonly MenuSection[]): MenuRow | undefined {
  const first = sections.findIndex(({ searched }) => searched)
  const below = new Set(sections.slice(first + 1).map(({ key }) => key))
  return (
    shown.find(({ searched, rows }) => searched && rows.length > 0)?.rows[0] ??
    shown.find(({ key, searched, rows }) => !searched && below.has(key) && rows.length > 0)?.rows[0]
  )
}

/**
 * A menu next to a button, like the folders and branches under the composer: a search field, then sections of rows with
 * a line between them. It opens below the button, or above it at the bottom of the window. A row with a chevron opens a
 * menu beside it, when it is clicked, chosen with the keys, or when the pointer rests on it. The arrow keys and Enter
 * choose, the right and left arrows go into the menu beside it and back, Escape and a click elsewhere close it.
 */
export function Menu({
  anchor,
  align = 'left',
  search,
  sections,
  width,
  fits = false,
  searchEnd,
  status,
  pinLast = false,
  overDialog = false,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  /** Which edge of the button the menu lines up with. A button at the right of a page opens it to the left. */
  align?: 'left' | 'right'
  /** The words in the empty search field. Without them there is no search, like for a few actions. */
  search?: string
  sections: MenuSection[]
  /** 300 when not given, like the menus of folders and branches. */
  width?: number
  /** At least `width`, and wider where the name of a row needs it, like "Change account of 24 tasks…". */
  fits?: boolean
  /** At the end of the search field, like Sync in the menu of branches. */
  searchEnd?: ReactNode
  /** Between the search field and the rows, like the line of Sync in the menu of branches. */
  status?: ReactNode
  /** Its last section stays under the rows that scroll, like Close all at the end of the list of all tabs. */
  pinLast?: boolean
  /** Its button is in a dialog, over which it opens. */
  overDialog?: boolean
  /**
   * `keys`: with a key, Escape or the one that chose a row, unless what that row did took the keyboard elsewhere. The
   * keys then belong to the button that opened it again.
   */
  onClose: (by?: 'keys') => void
}) {
  useKeysBack()
  const menu = useRef<HTMLDivElement>(null)
  const sideBox = useRef<HTMLDivElement>(null)
  /**
   * The row whose menu is open beside this one. `focus`: the keys go into it, after a click or a key. `keys`: it was
   * opened with a key, so that its chosen row is lit for the arrows; a click leaves that to the pointer.
   */
  const [side, setSide] = useState<{ key: string; focus: boolean; keys: boolean } | null>(null)
  const openers = useRef(new Map<string, HTMLElement>())
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(hover.current), [])

  useEffect(() => {
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      const inside = [menu, sideBox, anchor].some((box) => box.current?.contains(target))
      if (!inside) onClose()
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [anchor, onClose])

  // Measured again when rows come, like branches that are still being looked for.
  const placement = usePlacement(anchor, menu, {
    align,
    content: `${sections.map((section) => `${section.rows.length}${section.note ?? ''}`).join()}${status ? '+' : ''}`,
  })

  /** Opens the menu of a row after the pointer has rested on it a moment, or closes the open one (`null`). */
  const rest = (key: string | null) => {
    clearTimeout(hover.current)
    hover.current = setTimeout(() => setSide(key ? { key, focus: false, keys: false } : null), HOVER_MS)
  }
  const open = (key: string, keys: boolean) => {
    clearTimeout(hover.current)
    setSide({ key, focus: true, keys })
  }
  const back = () => {
    setSide(null)
    const field = menu.current?.querySelector('input')
    if (field) field.focus()
    else menu.current?.focus()
  }
  const opened = side && sections.flatMap((section) => section.rows).find((row) => row.key === side.key)

  return createPortal(
    <>
      <Panel
        box={menu}
        place={overDialog ? { ...placement, style: { ...placement.style, zIndex: 21 } } : placement}
        width={width}
        fits={fits}
        search={search}
        searchEnd={searchEnd}
        status={status}
        sections={sections}
        pinLast={pinLast}
        focusFirst={false}
        opened={side?.key ?? null}
        openers={openers.current}
        onOpen={open}
        onRest={rest}
        onEscape={() => (side ? setSide(null) : onClose('keys'))}
        onClose={onClose}
      />
      {opened?.opens && (
        <Side
          key={opened.key}
          beside={menu}
          box={sideBox}
          opener={openers.current.get(opened.key) ?? null}
          menu={opened.opens}
          focus={side?.focus ?? false}
          keys={side?.keys ?? false}
          onEnter={() => clearTimeout(hover.current)}
          onBack={back}
          onClose={onClose}
        />
      )}
    </>,
    document.body,
  )
}

/** The menu beside the main one, its first row level with the row that opened it. */
function Side({
  beside,
  box,
  opener,
  menu,
  focus,
  keys,
  onEnter,
  onBack,
  onClose,
}: {
  beside: RefObject<HTMLElement | null>
  box: RefObject<HTMLDivElement | null>
  opener: HTMLElement | null
  menu: SideMenu
  /** Opened with a click or a key: the keys go into it. Only the pointer resting on its row leaves them where they are. */
  focus: boolean
  /** Opened with a key: its chosen row is lit, for the arrows. */
  keys: boolean
  onEnter: () => void
  onBack: () => void
  onClose: (by?: 'keys') => void
}) {
  const place = useSidePlacement(beside, opener, box)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it opens
  useEffect(() => {
    if (focus && menu.search === undefined) box.current?.focus()
  }, [])
  return (
    <Panel
      box={box}
      place={place}
      width={menu.width ?? 200}
      search={menu.search}
      sections={menu.sections}
      focusFirst={keys}
      autoFocus={focus}
      onEnter={onEnter}
      onBack={onBack}
      onEscape={onBack}
      onClose={onClose}
    />
  )
}

/** The box of a menu with its search and its rows, which takes the keys while the focus is in it. */
function Panel({
  box,
  place,
  width,
  fits = false,
  search,
  searchEnd,
  status,
  sections,
  pinLast = false,
  focusFirst,
  autoFocus = true,
  opened = null,
  openers,
  onOpen,
  onRest,
  onEnter,
  onBack,
  onEscape,
  onClose,
}: {
  box: RefObject<HTMLDivElement | null>
  place: { style: CSSProperties; 'data-popup'?: string }
  width?: number
  fits?: boolean
  search?: string
  searchEnd?: ReactNode
  status?: ReactNode
  sections: MenuSection[]
  pinLast?: boolean
  /** Starts on its chosen row, else its first, as when it was opened with the keys. */
  focusFirst: boolean
  autoFocus?: boolean
  /** The row whose menu is open beside it, which looks chosen meanwhile. */
  opened?: string | null
  openers?: Map<string, HTMLElement>
  /** `keys`: opened with a key rather than a click. */
  onOpen?: (key: string, keys: boolean) => void
  onRest?: (key: string | null) => void
  onEnter?: () => void
  /** Back to the menu it is beside, with the left arrow. */
  onBack?: () => void
  onEscape: () => void
  onClose: (by?: 'keys') => void
}) {
  const [words, setWords] = useState('')
  const field = useRef<HTMLInputElement>(null)
  /** For the ids of its rows: the keys stay in the search or on the menu, and screen readers are told which row is lit. */
  const id = useId()
  const all = sections.flatMap((section) => section.rows)
  /** The row under the pointer or chosen with the keys. None at first, like in the design; a search lights what it found. */
  const [highlighted, setHighlighted] = useState(() => {
    if (!focusFirst) return -1
    const chosen = all.findIndex((row) => row.selected && !row.disabled)
    return chosen === -1 ? all.findIndex((row) => !row.disabled) : chosen
  })
  // Without a search the menu itself takes the keys, for the arrows.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it opens
  useEffect(() => {
    if (search === undefined && autoFocus && !onBack) box.current?.focus()
  }, [])

  const wanted = plain(words.trim())
  const shown = sections
    .map((section) => ({
      ...section,
      rows: section.searched && wanted ? section.rows.filter((row) => isFound(row, wanted)) : section.rows,
    }))
    .filter((section) => section.rows.length > 0 || (section.note && !wanted))
  const nothing = wanted !== '' && !shown.some((section) => section.searched && section.rows.length > 0)
  const rows = shown.flatMap((section) => section.rows)
  const at =
    highlighted === FOUND
      ? rows.indexOf(firstFound(sections, shown) as MenuRow)
      : Math.min(highlighted, rows.length - 1)
  const rowId = (index: number) => `${id}-${index}`

  /** `pointed`: with the pointer, which takes the keys away from the search. */
  const pick = (row: MenuRow | undefined, { keys = false, pointed = false } = {}) => {
    if (!row || row.disabled) return
    if (row.opens) return onOpen?.(row.key, keys)
    row.onPick?.()
    if (!row.toggles && !row.stays)
      return onClose(!pointed && box.current?.contains(document.activeElement) ? 'keys' : undefined)
    if (!row.toggles) return
    // What is typed next is a new search, so that several things are found one after the other. A row that was reached
    // with Tab keeps the keys: in Chromium, "select" would take them too.
    if (pointed) field.current?.focus()
    if (document.activeElement === field.current) field.current?.select()
  }

  /** The next row that can be chosen, down or up from `from`, round the ends. */
  const next = (from: number, step: 1 | -1) => {
    for (let i = 1; i <= rows.length; i++) {
      const index = (from + step * i + rows.length * 2) % rows.length
      if (!rows[index]?.disabled) return index
    }
    return -1
  }

  const keys = (event: KeyboardEvent<HTMLElement>) => {
    // Enter then ends the word that is being written in the search, like one in Burmese, and picks nothing.
    if (composing(event)) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (rows.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      const chosen = next(at === -1 ? (step === 1 ? -1 : rows.length) : at, step)
      setHighlighted(chosen)
      onRest?.(null)
      // In a long list it stays in view.
      requestAnimationFrame(() =>
        box.current?.querySelector(`[data-row="${chosen}"]`)?.scrollIntoView({ block: 'nearest' }),
      )
    } else if (event.key === 'ArrowRight' && rows[at]?.opens) {
      event.preventDefault()
      onOpen?.(rows[at].key, true)
    } else if (event.key === 'ArrowLeft' && onBack && !words) {
      event.preventDefault()
      onBack()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pick(rows[at], { keys: true })
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onEscape()
    }
  }

  /** The last section stays under the rows that scroll, like Close all at the end of the list of all tabs. */
  const pinned = pinLast && shown.length > 1 ? shown.at(-1) : undefined
  const drawSection = (section: MenuSection, index: number) => (
    <div key={section.key}>
      {index > 0 && (
        <div className={styles.divider}>
          <div className={styles.line} />
        </div>
      )}
      {section.heading && <p className={styles.heading}>{section.heading}</p>}
      {section.note && section.rows.length === 0 && <p className={styles.note}>{section.note}</p>}
      {section.rows.map((row) => {
        const index = rows.indexOf(row)
        const lit = index === at || opened === row.key
        const lines = row.under !== undefined ? styles.tall : row.note ? styles.noted : ''
        const common = {
          id: rowId(index),
          title: row.title,
          className: `${styles.row} ${lines} ${lit && !row.disabled ? styles.highlighted : ''}`,
          'data-row': index,
          disabled: row.disabled,
          onMouseEnter: () => {
            if (row.disabled) return
            setHighlighted(index)
            onRest?.(row.opens ? row.key : null)
          },
          // Reached with Tab, it is the one that Enter means.
          onFocus: () => setHighlighted(index),
          onClick: ({ detail }: React.MouseEvent) => pick(row, { pointed: detail > 0 }),
        }
        const inside = (
          <>
            {row.icon && <Icon src={row.icon} colour={row.iconColour} />}
            {row.lead}
            <RowName row={row} />
            <span className={styles.space} />
            {row.badge && <span className={row.badge.quiet ? styles.quietBadge : styles.badge}>{row.badge.text}</span>}
            {row.detail && <span className={styles.detail}>{row.detail}</span>}
            {row.end}
            {row.opens ? (
              <Icon src={iconNext} size={14} />
            ) : row.selected ? (
              <Icon src={iconCheck} />
            ) : (
              <span className={styles.noCheck} />
            )}
          </>
        )
        if (row.opens)
          return (
            <button
              key={row.key}
              ref={(node) => {
                if (node) openers?.set(row.key, node)
                else openers?.delete(row.key)
              }}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={opened === row.key}
              {...common}
            >
              {inside}
            </button>
          )
        return row.toggles ? (
          <button key={row.key} type="button" role="menuitemcheckbox" aria-checked={Boolean(row.selected)} {...common}>
            {inside}
          </button>
        ) : (
          <button key={row.key} type="button" role="menuitem" aria-current={row.selected || undefined} {...common}>
            {inside}
          </button>
        )
      })}
    </div>
  )

  return (
    <div
      ref={box}
      className={`${styles.menu} ${fits ? styles.fits : ''}`}
      {...place}
      style={{ ...place.style, [fits ? 'minWidth' : 'width']: width }}
      role="menu"
      aria-activedescendant={search === undefined && at >= 0 ? rowId(at) : undefined}
      tabIndex={-1}
      onKeyDown={keys}
      onMouseEnter={onEnter}
    >
      {search !== undefined && (
        <label className={`${styles.search} ${searchEnd ? styles.searchWithEnd : ''}`}>
          <Icon src={iconSearch} size={14} />
          <input
            ref={field}
            className={styles.searchInput}
            placeholder={search}
            aria-controls={`${id}-rows`}
            aria-activedescendant={at >= 0 ? rowId(at) : undefined}
            value={words}
            // biome-ignore lint/a11y/noAutofocus: a menu that opens is where the keys go
            autoFocus={autoFocus}
            onChange={(event) => {
              setWords(event.target.value)
              setHighlighted(event.target.value.trim() ? FOUND : -1)
            }}
          />
          {searchEnd}
        </label>
      )}
      {status}
      <div id={`${id}-rows`} className={styles.rows}>
        {nothing && <p className={styles.note}>Nothing is called like that</p>}
        {(pinned ? shown.slice(0, -1) : shown).map(drawSection)}
      </div>
      {pinned && <div className={styles.pinned}>{drawSection(pinned, 1)}</div>}
    </div>
  )
}

/** The name of a row, with its quiet words under it when it has some. */
function RowName({ row: { name, under, note, danger, quiet } }: { row: MenuRow }) {
  if (under !== undefined)
    return (
      <span className={styles.lines}>
        <span className={styles.wholeName}>{name}</span>
        <span className={styles.under}>{under}</span>
      </span>
    )
  const named = <span className={danger ? styles.dangerName : quiet ? styles.quietName : styles.name}>{name}</span>
  if (!note) return named
  return (
    <span className={styles.words}>
      {named}
      <span className={styles.rowNote}>{note}</span>
    </span>
  )
}
