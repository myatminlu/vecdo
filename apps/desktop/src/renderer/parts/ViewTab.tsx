import type { MouseEvent } from 'react'
import iconClose from '../assets/icon-close-12.svg'
import { Dot, Icon } from './parts.tsx'
import styles from './ViewTab.module.css'

/**
 * Review / View tab: a tab inside one task, like Chat and each file opened next to it, and the tabs of the tool panel.
 * The selected one has Close, when it can be closed; a middle click closes one too.
 */
export function ViewTab({
  icon,
  name,
  selected,
  title,
  shortcut,
  arriving = false,
  scrolls = false,
  lit = false,
  dot,
  onSelect,
  onClose,
  onMenu,
}: {
  icon: string
  name: string
  selected: boolean
  title?: string
  /** Its key, like "⇧⌘D", shown while ⌘ is held. */
  shortcut?: string
  /** It was just opened, like a page beside the chat, and slides in from the side. */
  arriving?: boolean
  /** In a row that scrolls sideways, like the tabs of the panel: it keeps its name, up to 220 wide, instead of shrinking. */
  scrolls?: boolean
  /** Its menu is open. */
  lit?: boolean
  /**
   * A quiet dot after its name, for something new in it, like what an agent did in the browser. Its words are for screen
   * readers.
   */
  dot?: string
  onSelect: () => void
  onClose?: () => void
  /** Its menu, by a right click or the key of menus, like the tabs of a browser. */
  onMenu?: (event: MouseEvent<HTMLElement>) => void
}) {
  const classes = [selected ? styles.selected : styles.tab, arriving && styles.arriving, scrolls && styles.kept]
  return (
    <span className={[...classes, lit && styles.lit].filter(Boolean).join(' ')} data-tab>
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        data-shortcut={shortcut}
        className={styles.button}
        title={title ?? (onClose ? 'A middle click closes it' : undefined)}
        onClick={onSelect}
        onAuxClick={(event) => event.button === 1 && onClose?.()}
        onContextMenu={
          onMenu &&
          ((event) => {
            event.preventDefault()
            onMenu(event)
          })
        }
      >
        <Icon src={icon} size={14} />
        <span className={styles.name}>{name}</span>
        {dot && <Dot colour="var(--status-running)" label={dot} />}
      </button>
      {selected && onClose && (
        <button type="button" className={styles.close} aria-label={`Close ${name}`} onClick={onClose}>
          <Icon src={iconClose} size={12} />
        </button>
      )}
    </span>
  )
}
