import type { Account, Settings } from '@vecdo/protocol'
import { type FocusEvent, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import iconArchive from '../assets/icon-archive.svg'
import iconDown from '../assets/icon-chevron-down-14.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconEffort from '../assets/icon-effort.svg'
import iconEnough from '../assets/icon-enough.svg'
import iconHide from '../assets/icon-hide.svg'
import iconSelect from '../assets/icon-list-checks.svg'
import iconModels from '../assets/icon-models.svg'
import iconPause from '../assets/icon-pause.svg'
import iconRestore from '../assets/icon-restore.svg'
import iconResume from '../assets/icon-resume.svg'
import iconShow from '../assets/icon-show.svg'
import iconTrash from '../assets/icon-trash.svg'
import iconUsers from '../assets/icon-users.svg'
import type { MenuRow } from '../parts/Menu.tsx'
import { CheckBox, Icon } from '../parts/parts.tsx'
import { isSecondHalf } from '../parts/useMeant.ts'
import type { Task } from '../shell/plan.ts'
import { ChangeMenu } from './ChangeMenu.tsx'
import { type Act, type Now, type Offered, offeredFor, type Picked, pickedOf, tasksWords } from './plan.ts'
import { isMore, useChosen } from './Selection.tsx'
import styles from './SelectionBar.module.css'
import type { TaskSelection } from './store.ts'
import type { Choosing, Many } from './useMany.tsx'

// The bar under the page while tasks are chosen: how many they are, what is chosen and not shown, and what can be done
// with them. Only what means something to one of them is there, with for how many it is where that is not all of them, so
// that nobody finds out only afterwards. The menu of a chosen task has the same.

/** `of`: how it is said of several tasks in the menu of one of them, where its name alone does not say it. */
const LOOKS: Record<Exclude<Act, 'change'>, { name: string; icon: string; of?: (tasks: string) => string }> = {
  done: { name: 'Done', icon: iconEnough, of: (tasks) => `Mark ${tasks} as done` },
  hide: { name: 'Hide', icon: iconHide },
  show: { name: 'Show', icon: iconShow },
  archive: { name: 'Archive', icon: iconArchive },
  restore: { name: 'Restore', icon: iconRestore },
  pause: { name: 'Pause', icon: iconPause },
  resume: { name: 'Resume', icon: iconResume },
  remove: { name: 'Delete', icon: iconTrash },
}

const CHOICES: { menu: Choosing; name: string; icon: string }[] = [
  { menu: 'account', name: 'Account', icon: iconUsers },
  { menu: 'model', name: 'Model', icon: iconModels },
  { menu: 'effort', name: 'Effort', icon: iconEffort },
]

const nothingHasKeys = () => document.activeElement === null || document.activeElement === document.body

/** Whether a key is for the words of a field or for the terminal. */
const isTyped = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('input, textarea, select, [contenteditable], .xterm') !== null

export function SelectionBar({
  selection,
  many,
  now,
  accounts,
  settings,
}: {
  selection: TaskSelection
  many: Many
  /** The tasks as the lists show them. */
  now: Now
  accounts: Account[]
  settings: Settings | null
}) {
  const chosen = useChosen(selection)
  const { ids, along } = chosen
  const picked = useMemo(() => pickedOf({ ids, along }, now), [ids, along, now])
  const offered = useMemo(() => offeredFor(picked.tasks, now), [picked, now])
  // One that is gone is not chosen any more, whoever deleted it.
  useEffect(() => {
    const there = new Set(now.tasks.map(({ workspace }) => workspace.id))
    selection.drop([...selection.now().all].filter((id) => !there.has(id)))
  }, [selection, now.tasks])
  const { doing } = many
  // While something is done to them the buttons stay as they were pressed, and do not count down with it.
  const pressed = useRef(offered)
  if (doing === null) pressed.current = offered
  const { length: count } = picked.tasks
  const there = chosen.asked || count > 0 || doing !== null
  return (
    <>
      {/* Always there, so that a screen reader hears how many are chosen, from the first one on. */}
      <span className={styles.hidden} role="status">
        {doing ? `${doing.words} ${tasksWords(doing.of)}` : there ? `${tasksWords(count)} selected` : ''}
      </span>
      {there && <Bar {...{ selection, chosen, picked, offered: pressed.current, many, accounts, settings }} />}
    </>
  )
}

function Bar({
  selection,
  chosen,
  picked,
  offered,
  many,
  accounts,
  settings,
}: {
  selection: TaskSelection
  chosen: ReturnType<typeof useChosen>
  picked: Picked
  offered: Offered[]
  many: Many
  accounts: Account[]
  settings: Settings | null
}) {
  const bar = useRef<HTMLElement>(null)
  /** What had the keys before the bar got them. */
  const before = useRef<HTMLElement | null>(null)
  /** The keys are in the bar, or in what it opened. */
  const held = useRef(false)
  const { doing, menu, openMenu } = many

  // ⌘A means the tasks while some are chosen, wherever the keys are but in a field.
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.code !== 'KeyA' || !isMore(event) || event.shiftKey || event.altKey) return
      if (event.defaultPrevented || isTyped(event.target)) return
      event.preventDefault()
      selection.chooseAll()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [selection])

  // What had them can be gone, like "Hide" once all are hidden, or the dialog that asked first. Then the bar has them.
  useLayoutEffect(() => {
    if (held.current && nothingHasKeys()) bar.current?.focus({ preventScroll: true })
  })
  // It goes itself once nothing is chosen any more: they go back to where they were, else to the first task.
  useLayoutEffect(
    () => () => {
      if (!held.current) return
      requestAnimationFrame(() => {
        if (!nothingHasKeys()) return
        const to = before.current?.isConnected ? before.current : document.querySelector<HTMLElement>('[data-select]')
        to?.focus({ preventScroll: true })
      })
    },
    [],
  )
  const onFocus = ({ relatedTarget: from }: FocusEvent) => {
    if (!held.current && from instanceof HTMLElement) before.current = from
    held.current = true
  }
  const onBlur = ({ relatedTarget: to }: FocusEvent) => {
    // Another window has them for a while, or what the bar opened: a menu, or a dialog that asks something first.
    if (!document.hasFocus() || (to instanceof Element && to.closest('[role="alertdialog"], [role="menu"]'))) return
    held.current = to instanceof Element && bar.current?.contains(to) === true
  }

  const change = offered.find(({ act }) => act === 'change')
  const [remove, others] = [offered.find(({ act }) => act === 'remove'), offered.filter(({ act }) => act !== 'remove')]
  return (
    <div className={styles.room}>
      <section ref={bar} className={styles.bar} aria-label="Selected tasks" tabIndex={-1} {...{ onFocus, onBlur }}>
        <div className={styles.about}>
          {doing ? <Progress {...doing} /> : <Counts {...{ selection, chosen, picked }} />}
        </div>
        {offered.length > 0 && (
          <div className={styles.actions}>
            {others.map((one) =>
              one.act === 'change' ? (
                CHOICES.map((choice) => (
                  <Choice
                    key={choice.menu}
                    {...choice}
                    offered={one}
                    disabled={doing !== null}
                    isOpen={menu === choice.menu}
                    onOpen={(open) => openMenu(open ? choice.menu : null)}
                    {...{ accounts, settings }}
                    onChange={many.change}
                  />
                ))
              ) : (
                <Action
                  key={one.act}
                  {...LOOKS[one.act]}
                  {...{ one }}
                  disabled={doing !== null}
                  onClick={() => many.act(one, picked)}
                />
              ),
            )}
            {remove && (
              <>
                {others.length > 0 && <span className={styles.between} />}
                <Action
                  {...{ name: 'Delete…', icon: iconTrash, one: remove, danger: true }}
                  disabled={doing !== null}
                  onClick={() => many.act(remove, picked)}
                />
              </>
            )}
          </div>
        )}
      </section>
      {/* Its tasks can be gone from the screen while a menu is open, and then it closes. */}
      {menu && !change && <Closed onClosed={() => openMenu(null)} />}
    </div>
  )
}

/** Says once that a menu has nothing to be about any more. */
function Closed({ onClosed }: { onClosed: () => void }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: once
  useEffect(onClosed, [])
  return null
}

function Counts({
  selection,
  chosen: { all, ids, there, along, asked },
  picked: { ticked, own, tasks },
}: {
  selection: TaskSelection
  chosen: ReturnType<typeof useChosen>
  picked: Picked
}) {
  const unseen = all.size - ids.length
  const mains = ticked.filter(({ chat }) => own.some(({ workspace }) => workspace.leadChatId === chat.id)).length
  return (
    <>
      <button
        type="button"
        className={styles.clear}
        aria-label="Clear the selection"
        title="Clear the selection (Esc)"
        onClick={() => selection.clear()}
      >
        <Icon src={iconClose} size={12} />
      </button>
      <span className={styles.count}>{tasks.length > 0 ? `${tasks.length} selected` : 'Select tasks'}</span>
      {asked && tasks.length === 0 && <span>Tick them, and what can be done with them is here.</span>}
      {unseen > 0 && (
        <span title="A filter, a fold or another page leaves them out now, so nothing is done with them.">
          {unseen} not shown
        </span>
      )}
      {!there.every && there.count > 0 && (
        <button type="button" className={styles.link} onClick={() => selection.chooseAll()}>
          Select all {there.count}
        </button>
      )}
      {own.length > 0 && (
        // biome-ignore lint/a11y/noLabelWithoutControl: the box is in it
        <label className={styles.along} title={own.map(({ chat }) => chat.title).join('\n')}>
          <CheckBox checked={along} onChange={(on) => selection.take(on)} />
          {`With ${mains === 1 ? 'its' : 'their'} ${tasksWords(own.length)}`}
        </label>
      )}
    </>
  )
}

function Progress({ words, count, of, stopping, stop }: NonNullable<Many['doing']>) {
  return (
    <>
      <span className={styles.count}>{of > 1 ? `${words} ${count} of ${of}…` : `${words}…`}</span>
      {(stop || stopping) && (
        <button type="button" className={styles.link} disabled={!stop || stopping} onClick={stop ?? undefined}>
          {stopping ? 'Stopping…' : 'Stop'}
        </button>
      )}
    </>
  )
}

function Action({
  name,
  icon,
  one: { tasks, count, title },
  danger = false,
  disabled,
  onClick,
}: {
  name: string
  icon: string
  one: Offered
  danger?: boolean
  disabled: boolean
  onClick: () => void
}) {
  // One that means something and cannot be done now is there all the same: its tooltip says what is in the way. The keys
  // reach it too, and do not fall off it while it is done.
  const none = tasks.length === 0
  const off = disabled || none
  return (
    <button
      type="button"
      className={`${styles.action} ${danger ? styles.danger : ''}`}
      title={title}
      aria-disabled={off}
      // One that is gone with its press leaves its place to the next one, like "Done" to "Hide".
      onClick={(event) => {
        if (!off && !isSecondHalf(event)) onClick()
      }}
    >
      <Icon src={icon} size={14} colour="currentColor" className={styles.icon} />
      {name}
      {count !== null && !none && <span className={styles.some}>{count}</span>}
    </button>
  )
}

/** A button that opens the menu of another account, model or effort. */
function Choice({
  menu,
  name,
  icon,
  offered: { tasks, count, title },
  disabled,
  isOpen,
  onOpen,
  accounts,
  settings,
  onChange,
}: {
  menu: Choosing
  name: string
  icon: string
  offered: Offered
  disabled: boolean
  isOpen: boolean
  onOpen: (open: boolean) => void
  accounts: Account[]
  settings: Settings | null
  onChange: Many['change']
}) {
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={button}
        type="button"
        className={styles.action}
        title={isOpen ? undefined : title}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-disabled={disabled}
        onClick={disabled ? undefined : () => onOpen(!isOpen)}
      >
        <Icon src={icon} size={14} colour="currentColor" className={styles.icon} />
        {name}
        {count !== null && <span className={styles.some}>{count}</span>}
        <Icon src={iconDown} size={14} />
      </button>
      {isOpen && !disabled && (
        <ChangeMenu
          what={menu}
          anchor={button}
          {...{ tasks, accounts, settings, onChange }}
          onClose={(by) => {
            onOpen(false)
            if (by === 'keys') button.current?.focus()
          }}
        />
      )}
    </>
  )
}

/**
 * What the menu of a task begins with: the way to choose it. In the one of a task that is chosen with others, all that
 * can be done with these instead (`whole`), so that nobody takes "Archive" there for only the one that they clicked.
 */
export function chosenRows(
  { workspace: { id } }: Task,
  { selection, many, now }: { selection: TaskSelection; many: Many; now: Now },
): { rows: MenuRow[]; whole: boolean } {
  const chosen = selection.now()
  if (!chosen.ids.includes(id) || chosen.ids.length < 2) {
    const name = selection.has(id) ? 'Unselect' : 'Select'
    return { whole: false, rows: [{ key: 'select', icon: iconSelect, name, onPick: () => selection.toggle(id) }] }
  }
  const picked = pickedOf(chosen, now)
  const rows = offeredFor(picked.tasks, now).flatMap((one): MenuRow[] => {
    const of = tasksWords(one.tasks.length)
    const disabled = many.doing !== null || one.tasks.length === 0
    if (one.act === 'change')
      return CHOICES.map(({ menu, icon }) => ({
        ...{ key: menu, icon, name: `Change ${menu} of ${of}…`, title: one.title, disabled },
        onPick: () => many.openMenu(menu),
      }))
    const { name, icon, of: says = (tasks: string) => `${name} ${tasks}` } = LOOKS[one.act]
    const words = one.tasks.length === 0 ? name : says(of)
    return [
      {
        ...{ key: one.act, icon, title: one.title, disabled },
        ...(one.act === 'remove' ? { name: `${words}…`, danger: true } : { name: words }),
        onPick: () => many.act(one, picked),
      },
    ]
  })
  return { whole: true, rows }
}
