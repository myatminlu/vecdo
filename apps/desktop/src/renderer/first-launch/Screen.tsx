import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef } from 'react'
import iconCheck from '../assets/icon-check.svg'
import iconNext from '../assets/icon-chevron-right.svg'
import { Button, Icon } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import styles from './FirstLaunch.module.css'

/** The one main button of a screen. */
export interface Main {
  label: string
  onPress: () => void
  disabled?: boolean
}

/**
 * One screen of the setup: a question, what it is about, and at the end of the window the way back and the way on. The
 * keys begin at the question, so that who hears the screen hears it, or in a field with `data-first`, and Enter presses
 * the main button from there, which can also be one with `data-main` in the middle. A press counts only for what stood
 * there when it began, so the second half of a double click never answers the next question (`useMeant`).
 */
export function Screen({
  is,
  title,
  text,
  onBack,
  main,
  beside,
  over,
  dropped,
  children,
}: {
  /** Which screen it is, also when it changes in its place, like from waiting to done. */
  is: string
  title: ReactNode
  text?: ReactNode
  onBack?: (() => void) | undefined
  main?: Main | undefined
  /** Beside the way back, like Cancel. */
  beside?: ReactNode
  /** Right above the way on, like why Start did not work. */
  over?: ReactNode
  /** A folder can be let go anywhere on it. */
  dropped?: ((files: FileList) => void) | undefined
  children?: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const screen = useRef<HTMLFormElement>(null)
  const meant = useMeant(is)
  // The same one all the time: a new one would let every button wait anew after each letter that the user types.
  const ref = useCallback(
    (form: HTMLFormElement | null) => {
      screen.current = form
      return meant(form)
    },
    [meant],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: each screen once, when it comes
  useEffect(() => {
    const first = screen.current?.querySelector<HTMLElement>('[data-first]') ?? heading.current
    first?.focus({ preventScroll: true })
  }, [is])
  const onEnter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.target !== heading.current) return
    screen.current?.querySelector<HTMLButtonElement>('button[data-main]')?.click()
  }
  const isOver = (on: boolean) => screen.current?.toggleAttribute('data-drop', on)
  return (
    <form
      ref={ref}
      className={styles.screen}
      noValidate
      onKeyDown={onEnter}
      onSubmit={(event) => {
        event.preventDefault()
        if (main && !main.disabled) main.onPress()
      }}
      {...(dropped && {
        onDragOver: (event) => {
          event.preventDefault()
          isOver(true)
        },
        onDragLeave: () => isOver(false),
        onDrop: (event) => {
          event.preventDefault()
          isOver(false)
          dropped(event.dataTransfer.files)
        },
      })}
    >
      <div className={styles.middle}>
        <h1 ref={heading} tabIndex={-1} className={styles.title}>
          {title}
        </h1>
        {text && <p className={styles.text}>{text}</p>}
        {children}
      </div>
      <div className={styles.foot}>
        {over}
        <div className={styles.footRow}>
          {onBack && (
            <Button look="ghost" onClick={onBack}>
              Back
            </Button>
          )}
          {beside}
          <span className={styles.space} />
          {main && (
            <span className={styles.main}>
              <Button look="ember" type="submit" data-main="" disabled={main.disabled}>
                {main.label}
              </Button>
            </span>
          )}
        </div>
      </div>
    </form>
  )
}

/** What goes on, or what went wrong (`warn`), with an icon and what one can do about it. */
export function Box({ icon, warn = false, children }: { icon: ReactNode; warn?: boolean; children: ReactNode }) {
  return (
    <div className={styles.box} data-look={warn ? 'warn' : undefined} role={warn ? 'alert' : 'status'}>
      {icon}
      <div className={styles.boxWords}>{children}</div>
    </div>
  )
}

/** One of a list, of which one is chosen. */
export function Choice({
  group,
  checked,
  icon,
  name,
  small,
  soft = false,
  mid,
  end,
  title,
  onPick,
}: {
  group: string
  checked: boolean
  icon: string
  name: string
  /** A second line, for a choice that needs more words. */
  small?: string
  soft?: boolean
  mid?: ReactNode
  end?: ReactNode
  title?: string
  onPick: () => void
}) {
  return (
    <label className={small ? styles.high : styles.row} title={title}>
      <input type="radio" className={styles.radio} name={group} checked={checked} onChange={onPick} />
      <Icon src={icon} />
      {small ? (
        <span className={styles.words}>
          <span className={styles.rowName}>{name}</span>
          <span className={styles.small}>{small}</span>
        </span>
      ) : (
        <span className={soft ? styles.softName : styles.rowName}>{name}</span>
      )}
      {mid && <span className={styles.mid}>{mid}</span>}
      {end && <span className={styles.end}>{end}</span>}
    </label>
  )
}

/** Another way, as a row that is pressed. */
export function Way({
  lead,
  name,
  small,
  onPress,
}: {
  lead: ReactNode
  name: string
  small?: ReactNode
  onPress: () => void
}) {
  return (
    <button type="button" className={styles.high} onClick={onPress}>
      {lead}
      <span className={styles.words}>
        <span className={styles.rowName}>{name}</span>
        {small && <span className={styles.small}>{small}</span>}
      </span>
      <Icon src={iconNext} />
    </button>
  )
}

/** What the user has or takes: a card with a tick. */
export function Taken({
  lead,
  name,
  small,
  children,
}: {
  lead: ReactNode
  name: string
  small?: ReactNode
  children?: ReactNode
}) {
  return (
    <section className={styles.chosen}>
      <div className={styles.chosenHead}>
        <span className={styles.tick}>
          <Icon src={iconCheck} size={12} colour="var(--action-text)" />
        </span>
        {lead}
        <span className={styles.words}>
          <span className={styles.name}>{name}</span>
          {small && <span className={styles.small}>{small}</span>}
        </span>
      </div>
      {children && <div className={styles.chosenBody}>{children}</div>}
    </section>
  )
}
