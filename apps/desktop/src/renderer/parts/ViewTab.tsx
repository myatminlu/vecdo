import { type MouseEvent, useRef } from 'react'
import iconClose from '../assets/icon-close-12.svg'
import { Dot, Icon } from './parts.tsx'
import { isSecondHalf } from './useMeant.ts'
import styles from './ViewTab.module.css'

/** A finger is on nothing before it presses, so it never saw a Close that comes only with the pointer. */
const isFinger = ({ nativeEvent }: MouseEvent) => 'pointerType' in nativeEvent && nativeEvent.pointerType === 'touch'

/**
 * Review / View tab: a tab inside one task, like Chat and each file opened next to it, and the tabs of the tool panel.
 * One that can be closed has Close: the selected one always, and each of the others, as the owner asked on 2027-01-01,
 * while the pointer or the keys are on it. That closes it where it is, without showing it first. A middle click closes one
 * too. The second half of a double click does nothing, because after the first another tab may stand there.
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
  /** Its menu, by a right click or the key of menus, like the tabs of a browser. It opens at the tab, its `anchor`. */
  onMenu?: (anchor: HTMLElement) => void
}) {
  const kind = selected ? styles.selected : onClose ? styles.closes : styles.tab
  const classes = [kind, arriving && styles.arriving, scrolls && styles.kept]
  const tab = useRef<HTMLButtonElement>(null)
  /** What the other buttons of the mouse do on all of it, so also at its end, where its Close lies over it. */
  const anywhere = {
    onAuxClick: (event: MouseEvent) => {
      if (event.button === 1) onClose?.()
    },
    onContextMenu:
      onMenu &&
      ((event: MouseEvent) => {
        event.preventDefault()
        if (tab.current) onMenu(tab.current)
      }),
  }
  return (
    <span className={[...classes, lit && styles.lit].filter(Boolean).join(' ')} data-tab>
      <button
        ref={tab}
        type="button"
        role="tab"
        aria-selected={selected}
        data-shortcut={shortcut}
        className={styles.button}
        title={title ?? (onClose ? 'A middle click closes it' : undefined)}
        onClick={(event) => {
          if (!isSecondHalf(event)) onSelect()
        }}
        {...anywhere}
      >
        <Icon src={icon} size={14} />
        <span className={styles.label}>
          <span className={styles.name}>{name}</span>
          {dot && <Dot colour="var(--status-running)" label={dot} />}
        </span>
      </button>
      {onClose && (
        <button
          type="button"
          className={styles.close}
          aria-label={`Close ${name}`}
          onClick={(event) => {
            if (isSecondHalf(event)) return
            if (!selected && isFinger(event)) onSelect()
            else onClose()
          }}
          {...anywhere}
        >
          <Icon src={iconClose} size={12} />
        </button>
      )}
    </span>
  )
}
