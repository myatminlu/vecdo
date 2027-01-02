import type { ComputerLook, ComputerNow } from '@vecdo/protocol'
import { computerSays, memoryText } from '@vecdo/protocol'
import { type ReactNode, useState } from 'react'
import { Segmented } from '../parts/parts.tsx'
import { StopLeft, type StopsLeft } from '../parts/StopLeft.tsx'
import styles from './Computer.module.css'
import {
  appRows,
  coresText,
  factsText,
  leftRows,
  leftSays,
  machineRows,
  type PlainRow,
  partsOf,
  sortedBy,
  taskRows,
  UNKNOWN,
  type UseBy,
} from './computer.ts'
import type { Seen } from './useComputer.ts'

/** How many rows of a list show before the user asks for all of them. */
const SHOWN = 12

/** How full something is. Its number is beside it in words. */
function Meter({ percent, tone }: { percent: number; tone: string | null }) {
  return (
    <span className={styles.meter} aria-hidden>
      <span className={styles.full} data-tone={tone ?? undefined} style={{ width: `${percent}%` }} />
    </span>
  )
}

/**
 * The tab Computer beside the chat of Vecdo Bot: how this computer is and what uses it, by task and by app, what
 * finished tasks left running, and the simulators and containers. Only what a task surely started can be stopped here.
 */
export function ComputerView({
  now,
  seen: { look, problem },
  ends,
  onOpenTask,
  onStop,
}: {
  /** The numbers over the tasks, which are there before the first look at all programs is. */
  now: ComputerNow | null
  seen: Seen<ComputerLook>
  /** Whether Vecdo ends by itself what nobody uses. An older engine does not say it. */
  ends?: boolean | undefined
  onOpenTask: (workspaceId: string) => void
  onStop?: StopsLeft | undefined
}) {
  const [whose, setWhose] = useState<'tasks' | 'apps'>('tasks')
  const [by, setBy] = useState<UseBy>('cores')
  const latest = look && (!now || look.at >= now.at) ? look : now
  if (!latest) return <p className={styles.alone}>{problem ?? 'Looking at this computer…'}</p>
  const says = computerSays(latest)
  const rows = look && (whose === 'tasks' ? taskRows(look) : appRows(look))
  const left = look && leftRows(look)
  const machines = look && machineRows(look)
  const sort = (column: UseBy, name: string) => (
    <button
      type="button"
      className={styles.sort}
      aria-pressed={by === column}
      title={by === column ? undefined : `The most ${name} first`}
      onClick={() => setBy(column)}
    >
      {name}
      {by === column && ' ↓'}
    </button>
  )
  return (
    <div className={styles.view}>
      <div className={styles.inside}>
        <p className={styles.says} data-level={says.level}>
          <b>{says.title}</b> {says.text}
        </p>
        <div>
          <div className={styles.tiles}>
            {partsOf(latest).map(({ key, name, value, note, percent, tone }) => (
              <div key={key} className={styles.tile}>
                <span className={styles.tileName}>{name}</span>
                <span className={styles.value} data-tone={tone ?? undefined}>
                  {value}
                </span>
                <span className={styles.note}>{note}</span>
                {percent !== null && <Meter percent={percent} tone={tone} />}
              </div>
            ))}
          </div>
          <p className={styles.hint}>{look ? factsText(look) : (problem ?? 'Looking at what runs…')}</p>
          {look && problem && <p className={styles.hint}>Vecdo could not look again: {problem}</p>}
        </div>

        {look && (
          <>
            <section aria-label="What uses it">
              <div className={styles.heading}>
                <span>WHAT USES IT</span>
                <span className={styles.switch}>
                  <Segmented
                    label="What uses this computer"
                    choices={[
                      { value: 'tasks', label: 'Tasks' },
                      { value: 'apps', label: 'Other apps' },
                    ]}
                    value={whose}
                    onChange={setWhose}
                  />
                </span>
              </div>
              <div className={styles.columns}>
                <span />
                {sort('cores', 'CPU')}
                {sort('memory', 'Memory')}
              </div>
              <Rows
                key={whose}
                columns
                rows={rows && sortedBy(rows, by)}
                none={whose === 'tasks' ? 'No program of a task runs now.' : 'Nothing.'}
                onOpen={whose === 'tasks' ? onOpenTask : null}
                end={(row) => (
                  <>
                    <span className={styles.number} data-by={by === 'cores' || undefined}>
                      {coresText(row.cores)}
                    </span>
                    <span className={styles.number} data-by={by === 'memory' || undefined}>
                      {memoryText(row.memory)}
                    </span>
                  </>
                )}
              />
              {look[whose]?.some(({ ports }) => ports === null) && (
                <p className={styles.hint}>Which ports they listen on is not known now.</p>
              )}
            </section>

            <section aria-label="Left behind by finished tasks">
              <div className={styles.heading}>LEFT BEHIND BY FINISHED TASKS</div>
              <Rows
                rows={left}
                none="Nothing."
                onOpen={onOpenTask}
                end={wordOf}
                beside={({ own }) => onStop && own.length > 0 && <StopLeft programs={own} onStop={onStop} />}
              />
              {left && left.length > 0 && <p className={styles.hint}>{leftSays(ends)}</p>}
            </section>

            <section aria-label="Simulators and containers">
              <div className={styles.heading}>SIMULATORS AND CONTAINERS</div>
              <Rows rows={machines} none="None run now." onOpen={null} end={wordOf} />
            </section>
          </>
        )}
      </div>
    </div>
  )
}

const wordOf = ({ word }: PlainRow) => <span className={styles.word}>{word}</span>

/**
 * Rows with what each is, and its numbers at the right: `columns` for two under their heads. `beside`: what can be done
 * with one, after its row. Of many only the first ones show, until the user asks for all.
 */
function Rows<T extends { key: string; name: string; about: string; title?: string }>({
  rows,
  none,
  columns = false,
  onOpen,
  end,
  beside,
}: {
  /** `null`: this system did not say it. */
  rows: T[] | null
  /** What to say when there are none. */
  none: string
  columns?: boolean
  /** A click on a row opens the task that its key is of. */
  onOpen: ((key: string) => void) | null
  end: (row: T) => ReactNode
  beside?: (row: T) => ReactNode
}) {
  const [all, setAll] = useState(false)
  if (!rows || rows.length === 0) return <p className={styles.hint}>{rows ? none : UNKNOWN}</p>
  return (
    <>
      {(all ? rows : rows.slice(0, SHOWN)).map((row) => {
        const about = {
          className: columns ? styles.use : styles.plain,
          title: row.title ?? [row.name, row.about].filter(Boolean).join('\n'),
        }
        const words = (
          <>
            <span className={styles.who}>
              <span className={styles.whoName}>{row.name}</span>
              {row.about && <span className={styles.about}>{row.about}</span>}
            </span>
            {end(row)}
          </>
        )
        const line = onOpen ? (
          <button key={row.key} type="button" {...about} onClick={() => onOpen(row.key)}>
            {words}
          </button>
        ) : (
          <div key={row.key} {...about}>
            {words}
          </div>
        )
        if (!beside) return line
        return (
          <div key={row.key} className={styles.withPress}>
            {line}
            {beside(row)}
          </div>
        )
      })}
      {rows.length > SHOWN && (
        <button type="button" className={styles.more} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </>
  )
}
