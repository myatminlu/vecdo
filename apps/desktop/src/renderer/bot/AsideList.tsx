import type { BotAside, Decision } from '@vecdo/protocol'
import { type ReactNode, useContext, useState } from 'react'
import { isPermission } from '../decisions/plan.ts'
import { Button } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import { commandOf } from '../task/decisions.ts'
import { VecdoLine } from '../task/WakeLine.tsx'
import styles from './AsideList.module.css'
import {
  asideFacts,
  asideItems,
  asideOf,
  asideTitle,
  asideWhy,
  decidedWords,
  firstAside,
  insteadWords,
  SetAside,
} from './aside.ts'
import { useSaying } from './LearnedLine.tsx'

const NONE: ReadonlyMap<string, BotAside> = new Map()

/**
 * At the end of the chat of Vecdo Bot, as the owner chose on 2026-12-24, and in the Decision Box: what was set aside for
 * them while they handed over everything or gave full permission, and are not asked, each with its whole command and why
 * nobody did it. "Do it" lets its task do exactly that, once, and "Drop" is their no. `moves`: how much stands over it,
 * because what comes in there moves it. `none`: what stands there instead when there is nothing, on a page of its own.
 */
export function AsideList({ moves, none }: { moves: number; none?: ReactNode }) {
  const here = useContext(SetAside)
  const [all, setAll] = useState(false)
  /** What the user decided here, which stays where it was and says what became of it. */
  const [decided, setDecided] = useState(NONE)
  const items = here ? asideItems(here.list ?? [], decided, here.decisionOf) : []
  const shown = all ? items : firstAside(items)
  const waiting = items.filter(({ state }) => state === 'open').length
  const meant = useMeant([moves, ...shown.map(({ aside, state }) => `${aside.decisionId} ${state}`)].join())
  if (!here || items.length === 0) return none ?? null
  return (
    <div className={none ? undefined : styles.end}>
      <section ref={meant} className={styles.card} aria-label="Set aside for you">
        <p className={styles.heading}>Set aside for you · {waiting > 0 ? waiting : 'nothing waits any more'}</p>
        {waiting > 0 && (
          <p className={styles.what}>
            Nobody does this without you. “Do it” lets its task do exactly that, once, within a day.
          </p>
        )}
        {shown.map(({ aside, state }) => (
          <AsideRow
            key={aside.decisionId}
            aside={aside}
            folder={here.folderOf(aside.workspaceId)}
            became={decidedWords(state, aside.asks === true)}
            named
            onDecide={() => setDecided((now) => new Map(now).set(aside.decisionId, aside))}
          />
        ))}
        {shown.length < items.length && (
          <button type="button" className={styles.more} onClick={() => setAll(true)}>
            Show all {waiting}
          </button>
        )}
      </section>
    </div>
  )
}

/** One of them. `became`: it is decided already, and only says so. `named`: with its task, which it opens. */
function AsideRow({
  aside,
  folder,
  became = null,
  named = false,
  onDecide,
}: {
  aside: BotAside
  folder: string | null
  became?: string | null
  named?: boolean
  onDecide?: () => void
}) {
  const here = useContext(SetAside)
  const { busy, problem, say } = useSaying()
  if (!here) return null
  const { decisionId, workspaceId, name, project, category, cut } = aside
  const title = asideTitle(aside.title)
  const why = asideWhy(aside)
  const task = [project, name].filter(Boolean).join(' · ')
  const about = named && (
    <button
      type="button"
      className={styles.task}
      title="Open this task"
      data-copy="skip"
      onClick={() => here.openTask(workspaceId)}
    >
      {task}
    </button>
  )
  if (became)
    return (
      <div className={styles.row} data-decided>
        <p className={styles.words}>
          <b>{title}</b> · {became} {about}
        </p>
      </div>
    )
  const decision = here.decisionOf(decisionId)
  const detail = decision?.detail ?? aside.detail
  // Nobody lets a task do what they could not read to its end.
  const unread = cut === true && !decision
  const decide = (does: (id: string) => Promise<unknown>) => {
    onDecide?.()
    say(() => does(decisionId))
  }
  return (
    <div className={styles.row}>
      <div className={styles.head}>
        <div className={styles.words}>
          <b>{title}</b>
          {(about || why) && (
            <p>
              {about}
              {about && why && ' · '}
              {why}
            </p>
          )}
        </div>
        <div className={styles.buttons} data-copy="skip">
          <Button look="ghost" disabled={busy} aria-label={`Drop: ${title}`} onClick={() => decide(here.drop)}>
            Drop
          </Button>
          {!unread && (
            <Button look="secondary" disabled={busy} aria-label={`Do it: ${title}`} onClick={() => decide(here.letDo)}>
              Do it
            </Button>
          )}
        </div>
      </div>
      {detail && (isPermission({ category }) ? <Command detail={detail} folder={folder} /> : <p>{detail}</p>)}
      {unread && <p>Only its beginning is here. Open its task to read all of it and to let it.</p>}
      {asideFacts(aside, decision?.authority).map((fact) => (
        <p key={fact}>{fact}</p>
      ))}
      {problem && (
        <p role="alert" className={styles.problem}>
          {problem}
        </p>
      )}
    </div>
  )
}

/** The command, or what a tool is given: the beginning of a long one, and all of it after a press. */
function Command({ detail, folder }: { detail: string; folder: string | null }) {
  const [whole, setWhole] = useState(false)
  const { text, start, cut, lines } = commandOf(detail, folder)
  return (
    <div className={styles.command}>
      <pre className={whole ? styles.whole : styles.code}>{whole || !cut ? text : start}</pre>
      {cut && (
        <button type="button" className={styles.more} data-copy="skip" onClick={() => setWhole(!whole)}>
          {whole ? 'Show less' : lines > 1 ? `Show all ${lines} lines` : 'Show all of it'}
        </button>
      )}
    </div>
  )
}

/**
 * In the chat of a task, where nobody answered because the user is not asked now: what became of the question, as a quiet
 * line of Vecdo that opens to its command. What still waits on their list they decide here too.
 */
export function InsteadLine({
  question,
  answered,
  at,
  decision,
  folder,
}: {
  question: string
  answered: { instead?: string | undefined; answer: string }
  at: number
  /** `null` until the window has it. */
  decision: Decision | null
  folder: string | null
}) {
  const here = useContext(SetAside)
  const state = decision?.aside?.state ?? null
  const meant = useMeant(String(state))
  const aside = here?.list?.find(({ decisionId }) => decisionId === decision?.id) ?? (decision && asideOf(decision))
  if (here && aside && state === 'open')
    return (
      <section ref={meant} className={styles.card} aria-label="Set aside for you">
        <p className={styles.heading}>Set aside for you</p>
        <AsideRow aside={aside} folder={folder} />
      </section>
    )
  const first = decision?.aside?.of ? (here?.decisionOf(decision.aside.of) ?? null) : null
  const permission = decision !== null && isPermission(decision)
  return (
    <VecdoLine
      title={permission ? asideTitle(question) : question}
      words={insteadWords(answered, decision, first) ?? ''}
      at={at}
      more={permission && decision.detail && <Command detail={decision.detail} folder={folder} />}
    />
  )
}
