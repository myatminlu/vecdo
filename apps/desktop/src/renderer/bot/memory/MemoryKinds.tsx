import type { BotGoal, BotMemory } from '@vecdo/protocol'
import type { ReactNode } from 'react'
import iconChevronRight from '../../assets/icon-chevron-right-12.svg'
import iconDocs from '../../assets/icon-docs-14.svg'
import iconEnough from '../../assets/icon-enough.svg'
import iconFolder from '../../assets/icon-folder.svg'
import iconListChecks from '../../assets/icon-list-checks.svg'
import iconNotes from '../../assets/icon-notes-12.svg'
import iconRestore from '../../assets/icon-restore.svg'
import iconYou from '../../assets/icon-you.svg'
import { Icon } from '../../parts/parts.tsx'
import { rowTime } from '../../parts/row-time.ts'
import { isSecondHalf } from '../../parts/useMeant.ts'
import styles from './Memory.module.css'
import {
  type FoundRow,
  findsIn,
  foundIn,
  groupsOf,
  type KindIcon,
  kindName,
  marked,
  planName,
  type Row,
  TODO,
  timeOf,
} from './memory.ts'

const ICONS: Record<KindIcon, string> = {
  ...{ orders: iconYou, decided: iconEnough, facts: iconNotes, project: iconFolder, other: iconNotes },
  ...{ todo: iconListChecks, plans: iconDocs, lately: iconRestore },
}

const Chevron = () => <Icon src={iconChevronRight} size={12} />

/** The first view: the kinds of what it remembers, in groups by whose they are. */
export function MemoryKinds({
  memory,
  goals,
  onOpen,
}: {
  memory: BotMemory
  goals: readonly BotGoal[]
  onOpen: (id: string) => void
}) {
  return groupsOf(memory, goals).map(({ name, rows }) => (
    <section key={name} className={styles.group} aria-label={name || undefined}>
      {name && <h2 className={styles.groupName}>{name}</h2>}
      {rows.map(({ id, is, name, about, needs, count }) => (
        <button
          key={id}
          type="button"
          className={styles.kind}
          data-row={id}
          onClick={(event) => !isSecondHalf(event) && onOpen(id)}
        >
          <span className={styles.icon}>
            <Icon src={ICONS[is]} colour="var(--text-soft)" />
          </span>
          <span className={styles.about}>
            <span className={styles.name}>{name}</span>
            <span className={styles.says} data-needs={needs || undefined}>
              {about}
            </span>
          </span>
          {count !== null && <span className={styles.count}>{count}</span>}
          <Chevron />
        </button>
      ))}
    </section>
  ))
}

/** A text with what was looked for in it marked. */
const Marked = ({ text, finds }: { text: string; finds: readonly string[] }) =>
  marked(text, finds).map(({ at, text, on }) =>
    on ? (
      <mark key={at} className={styles.found}>
        {text}
      </mark>
    ) : (
      <span key={at}>{text}</span>
    ),
  )

/** All in which the words stand that the user looks for, from every kind. */
export function MemoryFound({
  memory,
  find,
  now,
  onRow,
  onPlan,
}: {
  memory: BotMemory
  find: string
  now: number
  onRow: (row: Row) => void
  onPlan: (name: string) => void
}) {
  const { notes, todo, plans } = foundIn(memory, find)
  const finds = findsIn(find)
  if (notes.length + todo.length + plans.length === 0)
    return <p className={styles.none}>Nothing with “{find.trim()}”.</p>
  const rowOf = ({ row, text, quote }: FoundRow) => (
    <li key={row.key} className={styles.row}>
      <button
        type="button"
        className={styles.open}
        data-row={row.key}
        onClick={(event) => !isSecondHalf(event) && onRow(row)}
      >
        <span className={styles.what}>
          <Marked {...{ text, finds }} />
        </span>
        {quote !== null && (
          <span className={styles.quoted}>
            <Marked text={quote} finds={finds} />
          </span>
        )}
        <span className={styles.of}>{[whereOf(memory, row), timeOf(row.entry, now)].join(' · ')}</span>
      </button>
    </li>
  )
  return (
    <>
      {notes.length > 0 && (
        <Results name="Notes" count={notes.length}>
          {notes.map(rowOf)}
        </Results>
      )}
      {todo.length > 0 && (
        <Results name="Todo list" count={todo.length}>
          {todo.map(rowOf)}
        </Results>
      )}
      {plans.length > 0 && (
        <Results name="Plans" count={plans.length}>
          {plans.map(({ name, changed, line }) => (
            <li key={name}>
              <PlanButton {...{ name, changed, now }} onOpen={onPlan}>
                <span className={styles.name}>
                  <Marked text={planName(name)} finds={finds} />
                </span>
                {line !== null && (
                  <span className={styles.says}>
                    <Marked text={line} finds={finds} />
                  </span>
                )}
              </PlanButton>
            </li>
          ))}
        </Results>
      )}
    </>
  )
}

/** Where an entry stands: its kind, or the goal whose step it is. */
function whereOf(memory: BotMemory, { kind, at, steps, entry }: Row): string {
  if (kind !== TODO) return kindName(memory, kind)
  if (steps !== undefined) return 'A goal'
  return `A step of “${memory.todo[at ?? -1]?.goal?.words ?? entry.under}”`
}

const Results = ({ name, count, children }: { name: string; count: number; children: ReactNode }) => (
  <section className={styles.group} aria-label={name}>
    <h2 className={styles.groupName}>
      {name}
      <span className={styles.count}>{count}</span>
    </h2>
    <ul className={styles.rows}>{children}</ul>
  </section>
)

/** The line of a plan: its name, and when it was written last. */
export function PlanButton({
  name,
  changed,
  now,
  onOpen,
  children,
}: {
  name: string
  changed: number | null
  now: number
  onOpen: (name: string) => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={styles.short}
      data-row={name}
      onClick={(event) => !isSecondHalf(event) && onOpen(name)}
    >
      <span className={styles.icon}>
        <Icon src={iconDocs} colour="var(--text-soft)" />
      </span>
      <span className={styles.about}>{children}</span>
      {changed !== null && <span className={styles.when}>{rowTime(changed, now)}</span>}
      <Chevron />
    </button>
  )
}
