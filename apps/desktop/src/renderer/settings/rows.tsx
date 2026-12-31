import { type ReactNode, type Ref, useId, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconDisclosure from '../assets/icon-disclosure.svg'
import { Icon } from '../parts/parts.tsx'
import styles from './rows.module.css'

// The parts of the design that every Settings page uses.

/** Settings / Heading: above one list, with a note and a button or without them. */
export function SettingsHeading({ title, note, action }: { title: string; note?: string; action?: ReactNode }) {
  return (
    <div className={action ? styles.headingWithButton : styles.heading}>
      <span className={styles.headingTitle}>{title}</span>
      {note !== undefined && <span className={styles.headingNote}>{note}</span>}
      {action}
    </div>
  )
}

/** What only some want to read: a heading that opens it. Closed at first, so that the page says what counts for all. */
export function SettingsFold({
  title,
  note,
  onClose,
  children,
}: {
  title: string
  note?: string
  onClose?: () => void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const inside = useId()
  return (
    <>
      <button
        type="button"
        className={styles.fold}
        aria-expanded={open}
        aria-controls={open ? inside : undefined}
        onClick={() => {
          setOpen(!open)
          if (open) onClose?.()
        }}
      >
        <Icon src={iconDisclosure} size={12} className={styles.foldMark} />
        <span className={styles.headingTitle}>{title}</span>
        {note !== undefined && <span className={styles.headingNote}>{note}</span>}
      </button>
      {open && <div id={inside}>{children}</div>}
    </>
  )
}

/** A list of Settings / Row or Settings / Account in a card. Each row after the first has a line above it. */
export function SettingsList({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <section className={styles.list} aria-label={label}>
      {children}
    </section>
  )
}

/** Settings / Row: one setting with its control on the right. */
export function SettingsRow({
  name,
  codeName,
  marks,
  detail,
  code,
  wrap,
  control,
}: {
  name: string
  /** The name is a command, in Geist Mono, whole. */
  codeName?: boolean
  /** What stands next to the name, like the chip "this one" of a device. */
  marks?: ReactNode
  /** The quiet line under the name. */
  detail?: ReactNode
  /** The detail is a path, in Geist Mono. */
  code?: boolean
  /** The detail is a whole explanation, which wraps instead of being cut, like what a switch of safety does. */
  wrap?: boolean
  control: ReactNode
}) {
  return (
    <div className={wrap ? styles.rowWrap : styles.row}>
      <span className={styles.text}>
        {marks === undefined ? (
          <span className={codeName ? styles.nameCode : styles.name}>{name}</span>
        ) : (
          <span className={styles.nameLine}>
            <span className={styles.name}>{name}</span>
            {marks}
          </span>
        )}
        {detail !== undefined && (
          <span className={code ? styles.detailCode : wrap ? styles.detailWrap : styles.detail}>{detail}</span>
        )}
      </span>
      {control}
    </div>
  )
}

/** Choice: the value of a setting that opens a menu. `name`: of what, for screen readers, where several say the same. */
export function Choice({
  label,
  name,
  open,
  disabled = false,
  onClick,
  ref,
}: {
  label: string
  name?: string
  open: boolean
  disabled?: boolean
  onClick: () => void
  ref?: Ref<HTMLButtonElement>
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={styles.choice}
      aria-label={name && `${name}: ${label}`}
      aria-haspopup="menu"
      aria-expanded={open}
      disabled={disabled}
      onClick={onClick}
    >
      <span className={styles.choiceLabel}>{label}</span>
      <Icon src={iconChevronDown} size={12} />
    </button>
  )
}

/** Control=Text: a setting that cannot be changed, like "Always on". */
export function FixedValue({ children }: { children: ReactNode }) {
  return <span className={styles.fixed}>{children}</span>
}
