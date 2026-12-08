import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import iconCheck from '../assets/icon-check-16.svg'
import iconSearch from '../assets/icon-search-14.svg'
import styles from './Menu.module.css'
import { Icon } from './parts.tsx'
import { usePlacement } from './placement.ts'

/** A row of a menu: Menu / Place of the design. */
export interface MenuRow {
  key: string
  icon: string
  name: string
  /** Quiet, on the right, like the branch of a repository or "No git". */
  detail?: string
  selected?: boolean
  /** A row that is turned on and off, like one of several choices: the menu stays open after it. */
  toggles?: boolean
  onPick: () => void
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

/**
 * A menu next to a button, like the folders and branches under the composer: a search field, then sections of rows with
 * a line between them. It opens below the button, or above it at the bottom of the window. The arrow keys and Enter
 * choose, Escape and a click elsewhere close it.
 */
export function Menu({
  anchor,
  align = 'left',
  search,
  sections,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  /** Which edge of the button the menu lines up with. A button at the right of a page opens it to the left. */
  align?: 'left' | 'right'
  /** The words in the empty search field. Without them there is no search, like for a few actions. */
  search?: string
  sections: MenuSection[]
  onClose: () => void
}) {
  const menu = useRef<HTMLDivElement>(null)
  const [words, setWords] = useState('')
  /** The row under the pointer or chosen with the keys. None at first, like in the design; a search picks its first row. */
  const [highlighted, setHighlighted] = useState(-1)
  // Without a search the menu itself takes the keys, for the arrows.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it opens
  useEffect(() => {
    if (search === undefined) menu.current?.focus()
  }, [])

  useEffect(() => {
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      if (!menu.current?.contains(target) && !anchor.current?.contains(target)) onClose()
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [anchor, onClose])

  const wanted = words.trim().toLowerCase()
  const shown = sections
    .map((section) => ({
      ...section,
      rows:
        section.searched && wanted ? section.rows.filter((r) => r.name.toLowerCase().includes(wanted)) : section.rows,
    }))
    .filter((section) => section.rows.length > 0 || (section.note && !wanted))
  const nothing = wanted !== '' && !shown.some((section) => section.searched && section.rows.length > 0)
  const rows = shown.flatMap((section) => section.rows)
  const at = Math.min(highlighted, rows.length - 1)
  // Measured again when rows come, like branches that are still being looked for.
  const placement = usePlacement(anchor, menu, {
    align,
    content: sections.map((section) => `${section.rows.length}${section.note ?? ''}`).join(),
  })

  const pick = (row: MenuRow | undefined) => {
    if (!row) return
    row.onPick()
    if (!row.toggles) onClose()
  }

  const keys = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (rows.length === 0) return
      const down = event.key === 'ArrowDown'
      setHighlighted(at === -1 ? (down ? 0 : rows.length - 1) : (at + (down ? 1 : -1) + rows.length) % rows.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pick(rows[at])
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  return createPortal(
    <div ref={menu} className={styles.menu} {...placement} role="menu" tabIndex={-1} onKeyDown={keys}>
      {search !== undefined && (
        <label className={styles.search}>
          <Icon src={iconSearch} size={14} />
          <input
            className={styles.searchInput}
            placeholder={search}
            value={words}
            // biome-ignore lint/a11y/noAutofocus: a menu that opens is where the keys go
            autoFocus
            onChange={(event) => {
              setWords(event.target.value)
              setHighlighted(event.target.value.trim() ? 0 : -1)
            }}
          />
        </label>
      )}
      <div className={styles.rows}>
        {nothing && <p className={styles.note}>Nothing is called like that</p>}
        {shown.map((section, index) => (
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
              const className = `${styles.row} ${index === at ? styles.highlighted : ''}`
              const inside = (
                <>
                  <Icon src={row.icon} />
                  <span className={styles.name}>{row.name}</span>
                  <span className={styles.space} />
                  {row.detail && <span className={styles.detail}>{row.detail}</span>}
                  {row.selected ? <Icon src={iconCheck} /> : <span className={styles.noCheck} />}
                </>
              )
              return row.toggles ? (
                <button
                  key={row.key}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={Boolean(row.selected)}
                  className={className}
                  onMouseEnter={() => setHighlighted(index)}
                  onClick={() => pick(row)}
                >
                  {inside}
                </button>
              ) : (
                <button
                  key={row.key}
                  type="button"
                  role="menuitem"
                  className={className}
                  onMouseEnter={() => setHighlighted(index)}
                  onClick={() => pick(row)}
                >
                  {inside}
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  )
}
