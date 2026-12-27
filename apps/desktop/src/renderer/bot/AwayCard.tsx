import { type BotAway, troubleCount, troubleWords } from '@vecdo/protocol'
import { type Ref, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down-14.svg'
import iconChevronUp from '../assets/icon-chevron-up-14.svg'
import type { LogPart } from '../decisions/plan.ts'
import { Button, Icon } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import styles from './AwayCard.module.css'
import {
  awayRows,
  awaySpan,
  awayTitle,
  beforeWords,
  FIRST_TROUBLE,
  foldedAway,
  type TroubleRow,
  troubleRows,
} from './away.ts'
import { useSaying } from './LearnedLine.tsx'
import { untilWord } from './plan.ts'

/**
 * "While you were away" at the end of the chat of Vecdo Bot, as the owner chose on 2026-12-24: what happened while
 * everything was handed over and they were not asked. What went wrong or stands still comes first, each with its task to
 * open, then what finished, was allowed and was answered, in numbers of the engine. It stays until "Got it", or until
 * they hand everything over anew: then the chat keeps its numbers.
 */
export function AwayCard({
  away,
  folded,
  onFold,
  onGotIt,
  onOpenTask,
  onSee,
  ref,
}: {
  away: BotAway
  /** Only a line of it shows, while the user is here and goes on. */
  folded: boolean
  onFold: (folded: boolean) => void
  onGotIt: () => Promise<void>
  onOpenTask: (workspaceId: string) => void
  /** Shows a part of the log of Vecdo Bot, one by one, or what was done without asking. */
  onSee?: ((part: LogPart | 'done') => void) | undefined
  ref?: Ref<HTMLElement>
}) {
  const { busy, problem, say } = useSaying()
  const now = Date.now()
  const rows = troubleRows(away.trouble, now)
  // "Got it" puts away what went wrong with the rest, so one more of that is something to read before it.
  const meant = useMeant(JSON.stringify([away.bot, away.troubles, rows]))
  if (folded) {
    const { wrong, rest, tone } = foldedAway(away)
    return (
      <div ref={meant} className={styles.end}>
        <button type="button" className={styles.line} aria-expanded={false} data-shows onClick={() => onFold(false)}>
          <span className={styles.lineTitle}>{awayTitle(away)}</span>
          <span className={styles.lineWords}>
            {wrong && <span className={tone === 'failed' ? styles.wrong : styles.stands}>{wrong}</span>}
            {wrong && rest && ' · '}
            {rest}
          </span>
          <Icon src={iconChevronDown} size={14} colour="currentColor" />
        </button>
      </div>
    )
  }
  const { from, to, open, bot, before } = away
  const earlier = beforeWords(before)
  return (
    <div ref={meant} className={styles.end}>
      <section ref={ref} className={styles.card} aria-label="While you were away">
        <div className={styles.head}>
          <div className={styles.titles}>
            <p className={styles.title}>{awayTitle(away)}</p>
            <p className={styles.span}>{awaySpan(away, now)}</p>
          </div>
          <button
            type="button"
            className={styles.fold}
            aria-label="Fold to a line"
            title="Fold to a line"
            aria-expanded
            data-copy="skip"
            data-shows
            onClick={() => onFold(true)}
          >
            <Icon src={iconChevronUp} size={14} colour="currentColor" />
          </button>
        </div>
        {bot && (
          <div className={styles.bot}>
            <p className={styles.wrong}>
              {bot.what} · since {untilWord(bot.at, now)}
            </p>
            {bot.detail && <p>{bot.detail}</p>}
          </div>
        )}
        <Trouble away={away} rows={rows} onOpenTask={onOpenTask} />
        <dl className={styles.rows}>
          {awayRows(away, now).map(({ name, text, see }) => (
            <div key={name} className={styles.row}>
              <dt className={styles.name}>{name}</dt>
              <dd className={styles.text}>
                {text}{' '}
                {see && onSee && (
                  <button
                    type="button"
                    className={styles.link}
                    data-copy="skip"
                    data-shows
                    onClick={() => onSee(see === 'done' ? see : { what: see, from, to: open ? null : to })}
                  >
                    See them
                  </button>
                )}
              </dd>
            </div>
          ))}
        </dl>
        {earlier && <p className={styles.quiet}>{earlier}</p>}
        {problem && (
          <p role="alert" className={styles.problem}>
            {problem}
          </p>
        )}
        <div className={styles.foot} data-copy="skip">
          <Button
            look="secondary"
            disabled={busy}
            title="It goes away. What happens from now on comes in a new one."
            onClick={() => say(onGotIt)}
          >
            {problem ? 'Try again' : 'Got it'}
          </Button>
        </div>
      </section>
    </div>
  )
}

/** What went wrong or stands still, one by one, and how many of each in all. Nothing shows while there is none. */
function Trouble({
  away: { troubles },
  rows,
  onOpenTask,
}: {
  away: Pick<BotAway, 'troubles'>
  rows: TroubleRow[]
  onOpenTask: (workspaceId: string) => void
}) {
  const [all, setAll] = useState(false)
  if (rows.length === 0) return null
  const shown = all ? rows : rows.slice(0, FIRST_TROUBLE)
  const others = troubleCount(troubles) - rows.length
  return (
    <div className={styles.trouble}>
      <p className={troubles.failed > 0 ? styles.wrong : styles.stands}>{troubleWords(troubles)}</p>
      {shown.map(({ key, tone, name, project, what, detail, since, workspaceId }) => {
        const words = (
          <>
            <span className={styles.mark} data-tone={tone} aria-hidden />
            <span className={styles.about}>
              <span className={styles.task}>{[name, project].filter(Boolean).join(' · ')}</span>
              <span className={styles.what}>{[what, detail].filter(Boolean).join(' · ')}</span>
            </span>
            <span className={styles.since}>{since}</span>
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
        <button type="button" className={styles.more} data-copy="skip" data-shows onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
      {all && others > 0 && <p className={styles.quiet}>and {others} more, which do not show here</p>}
    </div>
  )
}
