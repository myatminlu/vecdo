import { useRef, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconClose from '../assets/icon-close-12.svg'
import styles from './Filter.module.css'
import { allOf, type Filter, filterDetail, filterLabel, filterNames, filterOrder, toggled } from './filtering.ts'
import { Menu, type MenuRow, type MenuSection } from './Menu.tsx'
import { Icon } from './parts.tsx'

// The one filter of the app, as the owner asked on 2026-12-30: several things can be chosen of each kind, its list stays
// open while the user chooses, what is chosen is said in a few letters, and one press shows everything again. What the
// choice means is in filtering.ts.
//
// - `FilterButton`: one kind of things above a list, like the projects of "Done without asking".
// - `filterRow`: the same as a row of a menu that has other rows too, like the menu of the sidebar.
// - `FilterChips`: what is filtered now, under the button of such a menu.
// - `FilteredOut`: at the end of a list, how much of it is not shown.

/** Wide enough for the names of most projects with their icons. */
const WIDTH = 260

/**
 * The list of a filter: all, and each thing with a tick when it is chosen. `first`: what was chosen when the list opened,
 * which comes first in a long one.
 */
export function filterSections(filter: Filter, first: readonly string[] = []): MenuSection[] {
  const { options, chosen, onChoose, none } = filter
  const order = filterOrder(options, first)
  const row = ({ id, name, icon, lead, detail }: Filter['options'][number]): MenuRow => ({
    ...{ key: id, name, toggles: true, selected: chosen.includes(id) },
    // The whole name, where it is cut.
    title: detail ? `${name} · ${detail}` : name,
    ...(icon ? { icon } : {}),
    ...(lead ? { lead } : {}),
    ...(detail ? { detail } : {}),
    onPick: () => onChoose(toggled(chosen, id)),
  })
  return [
    {
      key: 'all',
      searched: false,
      rows: [
        {
          ...{ key: 'all', name: allOf(filter), toggles: true, selected: chosen.length === 0 },
          onPick: () => onChoose([]),
        },
      ],
    },
    { key: 'chosen', searched: true, rows: order.first.map(row) },
    { key: 'rest', searched: true, rows: order.rest.map(row), ...(none ? { note: none } : {}) },
  ]
}

/** Within a sentence, like "Show all projects again". */
const lowerFirst = (words: string) => `${words.charAt(0).toLowerCase()}${words.slice(1)}`

/** The words in the search field of its list, where it has one. */
const searchOf = ({ many, usual }: Filter) => (usual ? {} : { search: `Search ${many}` })

/** A row of a menu that opens the list of a filter beside it, with what it is set to, like "Filter by project, 2 of 28". */
export function filterRow(filter: Filter, first?: readonly string[]): MenuRow {
  return {
    ...{ key: `filter-${filter.one}`, name: `Filter by ${filter.one}`, detail: filterDetail(filter) },
    title: filter.chosen.length > 1 ? filterNames(filter) : undefined,
    opens: { width: WIDTH, ...searchOf(filter), sections: filterSections(filter, first) },
  }
}

/**
 * What one kind of things is filtered by: "All projects", or the first name and how many more, like "vecdo +1". Its name
 * opens the list, and × shows all again.
 */
export function FilterButton({
  filter,
  small = false,
  align = 'left',
  onOpen,
}: {
  filter: Filter
  /** A chip under a heading, where there is little room, like in the sidebar. */
  small?: boolean
  /** Which edge the list lines up with, like that of a menu. */
  align?: 'left' | 'right'
  /** Its list opens or closes: a chip has to stay while the user still chooses in it. */
  onOpen?: (open: boolean) => void
}) {
  const button = useRef<HTMLButtonElement>(null)
  /** What was chosen when the list opened, `null` while it is closed. */
  const [first, setFirst] = useState<readonly string[] | null>(null)
  const { name, more } = filterLabel(filter)
  const on = filter.chosen.length > 0
  const names = on ? filterNames(filter) : (filter.usual?.name ?? 'all')
  const again = `Show ${lowerFirst(allOf(filter))} again`
  const open = (next: boolean) => {
    setFirst(next ? filter.chosen : null)
    onOpen?.(next)
  }
  return (
    <span className={`${styles.filter} ${small ? styles.small : ''} ${on ? styles.on : ''}`}>
      <button
        ref={button}
        type="button"
        className={styles.value}
        aria-haspopup="menu"
        aria-expanded={first !== null}
        aria-label={`Filter by ${filter.one}: ${names}`}
        title={on ? names : undefined}
        onClick={() => open(first === null)}
      >
        <span className={styles.name}>{name}</span>
        {more > 0 && <span className={styles.more}>+{more}</span>}
        {!on && <Icon src={iconChevronDown} size={12} />}
      </button>
      {on && (
        <button
          type="button"
          className={styles.clear}
          aria-label={again}
          title={again}
          onClick={() => {
            filter.onChoose([])
            // This button goes with the filter.
            button.current?.focus()
          }}
        >
          <Icon src={iconClose} size={12} />
        </button>
      )}
      {first && (
        <Menu
          anchor={button}
          align={align}
          width={WIDTH}
          {...searchOf(filter)}
          sections={filterSections(filter, first)}
          onClose={(by) => {
            open(false)
            if (by === 'keys') button.current?.focus()
          }}
        />
      )}
    </span>
  )
}

/** How many kinds of things are filtered now. */
const setOf = (filters: readonly Filter[]) => filters.filter(({ chosen }) => chosen.length > 0)

/**
 * What a list is filtered by now, one chip for each kind, so that nobody forgets it, and with several of them one press
 * that shows everything. Nothing while no filter is on, so that it takes no room then.
 */
export function FilterChips({
  filters,
  className = '',
  onClear,
}: {
  filters: readonly Filter[]
  className?: string
  /** Shows everything again. */
  onClear: () => void
}) {
  /** The kind whose list is open: its chip stays while the user takes the last tick away to set another. */
  const [opened, setOpened] = useState<string | null>(null)
  const shown = filters.filter(({ one, chosen }) => chosen.length > 0 || one === opened)
  if (shown.length === 0) return null
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form, and these are the filters of a list
    <div className={`${styles.chips} ${className}`} role="group" aria-label="Filters">
      <span className={styles.each}>
        {shown.map((filter) => (
          <FilterButton key={filter.one} small filter={filter} onOpen={(open) => setOpened(open ? filter.one : null)} />
        ))}
      </span>
      {setOf(filters).length > 1 && (
        <button type="button" className={styles.words} title="Show everything again" onClick={onClear}>
          Clear
        </button>
      )}
    </div>
  )
}

/**
 * At the end of a filtered list: how much of it is not shown, so that nothing seems lost, and one press that shows it.
 * Nothing when the filters leave nothing out.
 */
export function FilteredOut({
  filters,
  count,
  what = '',
  onClear,
}: {
  filters: readonly Filter[]
  count: number
  /** What is counted, when that is not clear, like "unread". */
  what?: string
  onClear: () => void
}) {
  const on = setOf(filters).length
  if (on === 0 || count === 0) return null
  return (
    <div className={styles.out}>
      <span className={styles.outCount}>{[count, what, 'filtered out'].filter(Boolean).join(' ')}</span>
      <button type="button" className={styles.words} onClick={onClear}>
        {on > 1 ? 'Clear filters' : 'Clear filter'}
      </button>
    </div>
  )
}
