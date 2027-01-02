import { useContext, useRef, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import { useEveryMinute } from '../state/same.ts'
import { list } from '../task/transcript.ts'
import { HandRow, HandRows } from './HandRows.tsx'
import { useHowLong } from './HowLongPick.tsx'
import { firstChoice, type HandedProject, type HandedTask, HandOvers, howMany, withLater } from './hand-overs.ts'
import styles from './LearnedLine.module.css'
import { useSaying } from './LearnedLine.tsx'
import { untilWord } from './plan.ts'

/** What is on a card: whole projects, and tasks by themselves. */
interface Things {
  projects: HandedProject[]
  tasks: HandedTask[]
}

/**
 * In the chat of Vecdo Bot: the tasks and projects that the user asked it to lead, as the owner chose it on 2026-12-23.
 * All of it is from the data of the engine, and from the bot only the time that it read in the words of the user, which
 * they see and can change here. Only the press of its button hands them over, which the app signs. Afterwards it is a
 * line that takes them back, and one that the user passed over asks no more by itself.
 */
export function LeadCard({
  id,
  workspaceIds,
  projectIds = [],
  until = null,
  text,
  passed = false,
}: {
  /** Which card it is, so that what the user chose on it stays while they look at something else. */
  id?: string
  workspaceIds: readonly string[]
  projectIds?: readonly string[] | undefined
  /** The time that the user named, `null` when they named none. */
  until?: number | null | undefined
  /** All of it in words, for where nothing can be handed over. */
  text: string
  /** The user wrote something of their own after it. */
  passed?: boolean
}) {
  const here = useContext(HandOvers)
  const { busy, problem, say } = useSaying()
  /** Whether it asks, by what the user did with it in this window. `null`: nothing yet. */
  const [asks, setAsks] = useState<boolean | null>(null)
  const current: Things = {
    projects: projectIds.flatMap((id) => here?.project(id) ?? []),
    tasks: workspaceIds.flatMap((id) => here?.task(id) ?? []),
  }
  // While they are handed over one after the other, the card stays as it was when its button was pressed.
  const held = useRef(current)
  if (!busy) held.current = current
  if (!here) return <p className={styles.line}>{text}</p>
  const { led, open } = divided(held.current)
  if (countOf(led) + countOf(open) === 0)
    return <p className={styles.line}>What this card is about is gone or archived.</p>

  const all = ({ projects, tasks }: Things, to: boolean, ends?: number | null) =>
    say(async () => {
      await Promise.all([
        ...projects.map(({ id }) => here.handProject(id, to, ends)),
        ...tasks.map(({ id }) => here.hand(id, to, ends)),
      ])
      // Once it was handed over it does not ask again by itself, also not when the user takes it back.
      setAsks(false)
    })
  const asking = countOf(open) > 0 && (asks ?? !passed)
  return (
    <>
      {countOf(led) > 0 && (
        <div className={styles.line}>
          <span className={styles.chip}>handed over</span>
          <span className={styles.words}>
            Vecdo Bot leads {namesOf(led)}
            {endsWord(led)}.{problem && !asking && <span className={styles.state}> {problem}</span>}
          </span>
          <span className={styles.back} data-copy="skip">
            <Button look="ghost" disabled={busy} title={BACK} onClick={() => all(led, false)}>
              Take back
            </Button>
          </span>
        </div>
      )}
      {asking && (
        <Asking
          id={id}
          open={open}
          asked={until}
          busy={busy}
          problem={problem}
          onHand={(ends) => all(open, true, ends)}
          onLeave={() => setAsks(false)}
        />
      )}
      {countOf(open) > 0 && !asking && (
        <div className={styles.line}>
          <span className={styles.words}>
            {namesOf(open)} {countOf(open) === 1 ? 'is' : 'are'} not handed over.
          </span>
          <span className={styles.back} data-copy="skip">
            <Button look="ghost" disabled={busy} onClick={() => setAsks(true)}>
              Show the card
            </Button>
          </span>
        </div>
      )}
    </>
  )
}

const BACK = 'Yours again at once, and it works on as your own.'

/** The card as long as it asks. */
function Asking({
  id,
  open,
  asked,
  busy,
  problem,
  onHand,
  onLeave,
}: {
  id: string | undefined
  open: Things
  asked: number | null
  busy: boolean
  problem: string | null
  onHand: (until: number | null) => void
  onLeave: () => void
}) {
  // What is signed is the time that stands there, so it moves on with the clock.
  useEveryMinute()
  const now = Date.now()
  const here = useContext(HandOvers)
  const { until, picker } = useHowLong(firstChoice(asked, now).how, now, { named: asked, card: id })
  const { projects, tasks } = open
  const one = countOf(open) === 1
  const title = `Hand ${one ? namesOf(open) : `over ${howMany(projects.length, tasks.length)}`} to Vecdo Bot?`
  const full = [
    ...new Set([
      ...projects.flatMap((project) => (project.full ? [project.name] : [])),
      ...tasks.flatMap((task) => (task.full ? [task.project] : [])),
    ]),
  ]
  return (
    <section className={styles.card} aria-label={title}>
      <span className={styles.asks}>Hand over?</span>
      <p className={styles.title}>{title}</p>
      <HandRows
        one={projects.length === 0 && one}
        picked={picker}
        answering={here?.answering === true}
        full={one || full.length === 0 ? full.length > 0 : `${list(full)} ${full.length === 1 ? 'has' : 'have'} it`}
      >
        {projects.length > 0 && (
          <HandRow name={projects.length === 1 ? 'Project' : 'Projects'}>
            {projects.map(({ id, name, tasks: many, kept }) => (
              <span key={id} className={styles.thing}>
                {name} · {withLater(many, kept)}
              </span>
            ))}
          </HandRow>
        )}
        {tasks.length > 0 && (
          <HandRow name={tasks.length === 1 ? 'Task' : 'Tasks'}>
            {tasks.map(({ id, name, project }) => (
              <span key={id} className={styles.thing}>
                {project} · {name}
              </span>
            ))}
          </HandRow>
        )}
      </HandRows>
      {problem && <p className={styles.problem}>{problem}</p>}
      <div className={styles.foot} data-copy="skip">
        <Button look="ghost" disabled={busy} onClick={onLeave}>
          Not now
        </Button>
        <Button
          disabled={busy || !here?.on || until === undefined}
          title={here?.on ? undefined : 'Vecdo Bot is off'}
          onClick={() => until !== undefined && onHand(until)}
        >
          Hand over
        </Button>
      </div>
    </section>
  )
}

const countOf = ({ projects, tasks }: Things) => projects.length + tasks.length

/** What the bot leads by now, and what not yet. */
function divided({ projects, tasks }: Things): { led: Things; open: Things } {
  const those = (yes: boolean): Things => ({
    projects: projects.filter(({ led }) => led === yes),
    tasks: tasks.filter(({ led }) => led === yes),
  })
  return { led: those(true), open: those(false) }
}

/** The names of up to three, else how many. */
function namesOf({ projects, tasks }: Things): string {
  if (projects.length + tasks.length > 3) return howMany(projects.length, tasks.length)
  return list([...projects.map(({ name }) => name), ...tasks.map(({ name }) => `“${name}”`)])
}

/** Until when, where it is the same for all of them. How each stands is on the board. */
function endsWord({ projects, tasks }: Things): string {
  const [first, ...others] = [...projects, ...tasks].map(({ until }) => until)
  if (first === undefined || others.some((until) => until !== first)) return ''
  return ` until ${first === null ? 'you take it back' : untilWord(first)}`
}
