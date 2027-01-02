import type { EngineClient } from '@vecdo/client'
import { type BotAway, lasted, type VecdoBot, type Workspace } from '@vecdo/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import iconAway from '../assets/icon-away-12.svg'
import { SideHead, showPart } from '../board/SideHead.tsx'
import { useSideView } from '../board/side-view.ts'
import type { LogPart } from '../decisions/plan.ts'
import { Button, Icon } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import styles from './AwayPart.module.css'
import { type AwaySays, awaySays, FIRST_TROUBLE, logTime, type TroubleRow, troubleRows } from './away.ts'
import { useSaying } from './LearnedLine.tsx'
import { isSoon, useAskedAway, useWhileAway } from './useWhileAway.ts'

interface PartProps {
  client: EngineClient
  bot: VecdoBot
  workspaces: readonly Workspace[]
  onOpenTask: (workspaceId: string) => void
  /** Shows a part of the log of Vecdo Bot, one by one, or what was done without asking. */
  onSee?: ((part: LogPart | 'done') => void) | undefined
}

/**
 * "While you were away", a part beside the chat of Vecdo Bot: what happened while everything was handed over and the user
 * was not there. Until 2027-01-02 it stood in that chat, where the owner found it in the way. Folded, as it is at first, it
 * is one line that says how long that was, and a mark with a number only for what went wrong that no other part says: which
 * tasks wait, stand still or failed stands in the lists above it. Nothing shows while there is nothing to tell, and it goes
 * with "Got it".
 */
export function AwayPart({ client, bot, workspaces, onOpenTask, onSee }: PartProps) {
  const { away, gotIt } = useWhileAway(client, bot)
  const listed = useMemo(
    () => new Set(workspaces.filter(({ archivedAt }) => archivedAt === null).map(({ id }) => id)),
    [workspaces],
  )
  const says = away && awaySays(away, Date.now(), (id) => listed.has(id))
  if (!away || !says) return null
  return <Part {...{ away, says, gotIt, onOpenTask, onSee }} />
}

function Part({
  away,
  says,
  gotIt,
  onOpenTask,
  onSee,
}: Pick<PartProps, 'onOpenTask' | 'onSee'> & { away: BotAway; says: AwaySays; gotIt: () => Promise<void> }) {
  const open = useSideView().open.includes('away')
  const part = useRef<HTMLElement>(null)
  const asked = useAskedAway()
  useEffect(() => {
    if (isSoon(asked)) showPart(part.current)
  }, [asked])
  const { busy, problem, say } = useSaying()
  const { ms, span, trouble, rows } = says
  const wrong = troubleRows(trouble, Date.now())
  // "Got it" puts away what went wrong with the rest, so one more of that is something to read before it.
  const meant = useMeant(JSON.stringify(wrong))
  /** Who pressed it with a key goes on from what takes its place. */
  const puts = async () => {
    const after = part.current?.querySelector(':focus-visible') && part.current.nextElementSibling
    await gotIt()
    after?.querySelector('button')?.focus()
  }
  const name = ms === null ? 'You may have missed' : 'While you were away'
  const failed = wrong.some(({ tone }) => tone === 'failed')
  return (
    <section ref={part} data-part="away" aria-label={name}>
      <SideHead part="away" mark={<Icon src={iconAway} size={12} colour="var(--text-quiet)" />} name={name}>
        {ms !== null && <span className={styles.lasted}>{lasted(ms)}</span>}
        {wrong.length > 0 && (
          <span className={styles.wrong} title={`${wrong.length} to look at that no list has`}>
            <span className={styles.mark} data-tone={failed ? 'failed' : 'waiting'} aria-hidden />
            {wrong.length}
          </span>
        )}
      </SideHead>
      {open && (
        <div ref={meant} className={styles.inside}>
          {span && <p className={styles.span}>{span}</p>}
          {wrong.length > 0 && <Trouble rows={wrong} onOpenTask={onOpenTask} />}
          {rows.length > 0 && (
            <dl className={styles.rows}>
              {rows.map(({ name, text, see }) => (
                <div key={name} className={styles.row}>
                  <dt className={styles.name}>{name}</dt>
                  <dd className={styles.text}>
                    {text}{' '}
                    {see && onSee && (
                      <button
                        type="button"
                        className={styles.link}
                        aria-label={`See them: ${name}`}
                        data-shows
                        onClick={() => onSee(see === 'done' ? see : { what: see, ...logTime(away) })}
                      >
                        See them
                      </button>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {problem && (
            <p role="alert" className={styles.problem}>
              {problem}
            </p>
          )}
          <Button look="secondary" disabled={busy} title="Puts this away" onClick={() => say(puts)}>
            {problem ? 'Try again' : 'Got it'}
          </Button>
        </div>
      )}
    </section>
  )
}

/** What went wrong that no list has, one by one. */
function Trouble({ rows, onOpenTask }: { rows: TroubleRow[]; onOpenTask: (workspaceId: string) => void }) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, FIRST_TROUBLE)
  return (
    <div className={styles.trouble}>
      {shown.map(({ key, tone, name, project, what, detail, since, workspaceId }) => {
        const words = (
          <>
            <span className={styles.mark} data-tone={tone} aria-hidden />
            <span className={styles.about}>
              <span className={styles.task}>{[name, project].filter(Boolean).join(' · ')}</span>
              <span className={styles.what}>{[what, detail, since].filter(Boolean).join(' · ')}</span>
            </span>
          </>
        )
        return workspaceId ? (
          <button
            key={key}
            type="button"
            className={styles.item}
            title="Open this task"
            data-shows
            onClick={() => onOpenTask(workspaceId)}
          >
            {words}
          </button>
        ) : (
          <div key={key} className={styles.item}>
            {words}
          </div>
        )
      })}
      {shown.length < rows.length && (
        <button type="button" className={styles.more} data-shows onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
    </div>
  )
}
