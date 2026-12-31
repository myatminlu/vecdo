import {
  type BotAside,
  type BotGoal,
  type BotLeft,
  type BotSettings,
  type BotTask,
  isStepOver,
  type Manages,
  standsInOrder,
  stepStandsLine,
  type VecdoBot,
} from '@vecdo/protocol'
import { type ReactNode, useContext, useState } from 'react'
import type { Picker } from '../composer/Composer.tsx'
import { Button, KeyMark, WarnMark } from '../parts/parts.tsx'
import { asideName, byWeight, SetAside } from './aside.ts'
import styles from './Board.module.css'
import { BotMark } from './BotMark.tsx'
import { EverythingOnBoard } from './Everything.tsx'
import { count, Everything } from './everything.ts'
import { Families } from './Families.tsx'
import { StandsMark } from './GoalStands.tsx'
import { standsOf, standsOfStep } from './goal-stands.ts'
import { goalCount, goalOver } from './goals.ts'
import { type HandedRow, HandOvers } from './hand-overs.ts'
import { useSaying } from './LearnedLine.tsx'
import {
  boardRows,
  keyWord,
  loginWord,
  numbersOf,
  pullHint,
  pullWord,
  type Tone,
  untilWord,
  waitingLeft,
} from './plan.ts'
import { WorksOn } from './WorksOn.tsx'

/** How many tasks of a line show at most. The number at the right counts all of them. */
const SHOWN = 12
/** Of what is set aside only a few, which matter most: nobody has to do anything about it. */
const ASIDE_SHOWN = 3

/**
 * The board beside the chat of Vecdo Bot, over all projects: what tasks do, the pull requests of its tasks, the logins
 * it may use, its brakes and its todo list. The engine makes it from its database, never from what an agent claims.
 */
export function Board({
  bot,
  handed,
  own,
  picker,
  notes,
  computer = null,
  onOpenTask,
  onManage,
  onOpenProject,
  onOpenLink,
}: {
  bot: VecdoBot
  /** What the user handed over to it, to take back here (`handedRows`). */
  handed: readonly HandedRow[]
  /** Its settings: what is kept of every login, and what the user chose for the bot itself. */
  own: BotSettings
  /** Changes with what the bot itself works. `null` before the settings are here. */
  picker: Picker | null
  /** What there is to know about that choice now (`choiceNotes`). */
  notes: string[]
  /** How this computer is, which all tasks share (ComputerPart.tsx). */
  computer?: ReactNode
  onOpenTask: (workspaceId: string) => void
  /** The user says who manages the tasks of a main chat. */
  onManage: (workspaceId: string, who: Manages) => void
  onOpenProject: (projectId: string) => void
  onOpenLink: (url: string) => void
}) {
  const { board } = bot
  const { families = [] } = board
  const everything = useContext(Everything)
  const numbers = numbersOf(board)
  const { keep } = own
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (key: string) =>
    setOpen((now) => {
      const next = new Set(now)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const { agents, wakes, tasks } = board.brakes
  return (
    <aside className={styles.board} aria-label="Board of Vecdo Bot">
      <Part title={`BOARD · ${count(board.tasks, 'task')} in ${count(board.projects, 'project')}`} note="now">
        {boardRows(bot).map(({ key, name, tasks }) => (
          <div key={key}>
            <button
              type="button"
              className={`${styles.line} ${tasks.length === 0 ? styles.none : ''}`}
              aria-expanded={open.has(key)}
              disabled={tasks.length === 0}
              onClick={() => toggle(key)}
            >
              <Dot tone={key} />
              <span className={styles.name}>{name}</span>
              <span className={styles.number}>{tasks.length}</span>
            </button>
            {open.has(key) && tasks.length > 0 && <Tasks tasks={tasks} numbers={numbers} onOpen={onOpenTask} />}
          </div>
        ))}
      </Part>

      <Asides aside={board.aside ?? []} left={useContext(SetAside)?.left ?? []} onOpen={onOpenTask} />

      {families.length > 0 && (
        <Part title={`MAIN CHATS · ${families.length}`}>
          <Families families={families} onOpen={onOpenTask} onManage={onManage} />
        </Part>
      )}

      {computer}

      {bot.on && (everything || handed.length > 0) && (
        <Part title="HANDED OVER">
          <EverythingOnBoard />
          {handed.slice(0, SHOWN).map((row) => (
            <Handed
              key={row.id}
              row={row}
              onOpen={() => (row.kind === 'project' ? onOpenProject(row.id) : onOpenTask(row.id))}
            />
          ))}
          {handed.length > SHOWN && <span className={styles.more}>and {handed.length - SHOWN} more</span>}
        </Part>
      )}

      {picker && (
        <Part title="BOT ITSELF · WORKS ON">
          <WorksOn own={own} picker={picker} wide />
          {notes.map((note) => (
            <p key={note} className={styles.held} role="status">
              {note}
            </p>
          ))}
        </Part>
      )}

      {board.pulls.length > 0 && (
        <Part title="PULL REQUESTS">
          {board.pulls.map((pull) => {
            const { text, tone } = pullWord(pull)
            return (
              <button
                key={`${pull.url}`}
                type="button"
                className={styles.line}
                title={pullHint(pull)}
                onClick={() => onOpenLink(pull.url)}
              >
                <span className={styles.name}>
                  {pull.project} #{pull.number}
                </span>
                <span className={styles.word} data-tone={tone ?? undefined}>
                  {text}
                </span>
              </button>
            )
          })}
        </Part>
      )}

      {(board.waits ?? []).length > 0 && (
        <Part title="WAITS FOR">
          {(board.waits ?? []).slice(0, SHOWN).map((wait) => (
            <div key={wait.id} className={styles.line} title={wait.why}>
              <span className={styles.name}>{wait.what ?? wait.why}</span>
              {wait.at !== null && <span className={styles.word}>{untilWord(wait.at)}</span>}
            </div>
          ))}
          {(board.waits ?? []).length > SHOWN && (
            <span className={styles.more}>and {(board.waits ?? []).length - SHOWN} more</span>
          )}
        </Part>
      )}

      <Part title={`ACCOUNTS · kept for you ${keep}%`}>
        {board.logins.length === 0 && <p className={styles.empty}>No account is ticked in Settings › Vecdo Bot.</p>}
        {board.logins.map((login) => {
          const { text, closed, why } = loginWord(login, keep)
          return (
            <div key={login.accountId} title={why ?? undefined}>
              <div className={styles.line}>
                <span className={styles.name}>{login.label}</span>
                <span className={styles.word} data-tone={closed ? 'waiting' : undefined}>
                  {text}
                </span>
              </div>
              {login.left !== null && (
                <div className={styles.bar} aria-hidden>
                  <span
                    className={styles.left}
                    data-closed={closed || undefined}
                    style={{ width: `${Math.min(100, Math.max(0, login.left))}%` }}
                  />
                  <span className={styles.kept} style={{ left: `${keep}%` }} />
                </div>
              )}
            </div>
          )
        })}
        {(board.keys ?? []).map((key) => {
          const { text, percent, low, why } = keyWord(key)
          return (
            <div key={key.accountId}>
              <div className={styles.line}>
                <span className={styles.keyName}>
                  <span className={styles.name}>{key.label}</span>
                  <KeyMark />
                </span>
                {why && <WarnMark words={why} />}
                <span className={styles.word} data-tone={low ? 'waiting' : undefined}>
                  {text}
                </span>
              </div>
              {percent !== null && (
                <div className={styles.bar} aria-hidden>
                  <span className={styles.left} data-closed={low || undefined} style={{ width: `${percent}%` }} />
                </div>
              )}
            </div>
          )
        })}
      </Part>

      <Part title="TODAY">
        <Brake name={agents.of === null ? 'Agents now' : 'Agents at once'} {...agents} />
        <Brake name="Tasks started" {...tasks} />
        <Brake name="Wake-ups" {...wakes} />
      </Part>

      <Part
        title={
          board.goals.length > 0
            ? `TODO · ${board.goals.length === 1 ? '1 goal' : `${board.goals.length} goals`}`
            : 'TODO'
        }
      >
        {board.goals.length === 0 && <p className={styles.empty}>Tell it a goal, and its steps stand here.</p>}
        {keyed(goalsInOrder(board.goals).map((goal) => ({ text: `goal ${goal.title}`, goal }))).map(({ key, goal }) => {
          return <Goal key={key} goal={goal} open={open.has(key)} onToggle={() => toggle(key)} onOpen={onOpenTask} />
        })}
      </Part>
    </aside>
  )
}

function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className={styles.part} aria-label={title}>
      <div className={styles.heading}>
        <span className={styles.headingText}>{title}</span>
        {note && (
          <span title="It changes by itself. Made from the database of Vecdo, never from what an agent says.">
            {note}
          </span>
        )}
      </div>
      {children}
    </section>
  )
}

const Dot = ({ tone }: { tone: Tone }) => <span className={styles.dot} data-tone={tone} aria-hidden />

/**
 * What is set aside for the user, who is not asked now: each opens its task, where its whole command stands and they
 * decide it. Nothing is decided on the board, where only its name fits.
 */
function Asides({
  aside,
  left,
  onOpen,
}: {
  aside: readonly BotAside[]
  left: readonly BotLeft[]
  onOpen: (workspaceId: string) => void
}) {
  const all = [
    ...byWeight(aside).map((one) => {
      const { name, which } = asideName(one)
      return { ...one, key: one.decisionId, says: [name, which].filter(Boolean).join(' · ') }
    }),
    ...left.map((one) => ({ ...one, key: one.chatId, says: one.asks[0]?.text ?? '' })),
  ]
  if (all.length === 0) return null
  // With full permission nothing of it waits for them.
  const onlyTold = aside.length + waitingLeft(left).length === 0
  return (
    <Part title={`${onlyTold ? 'OPEN QUESTIONS' : 'SET ASIDE'} · ${all.length}`}>
      {all.slice(0, ASIDE_SHOWN).map(({ key, workspaceId, says, project, name }) => (
        <button
          key={key}
          type="button"
          className={styles.handedWhat}
          title={
            onlyTold
              ? 'Open its task. Write there or here what you want.'
              : 'Open its task, where you decide it. It stands at the end of this chat too.'
          }
          onClick={() => onOpen(workspaceId)}
        >
          <span className={styles.handedName}>{says}</span>
          <span className={styles.handedUntil}>{[project, name].filter(Boolean).join(' · ')}</span>
        </button>
      ))}
      {all.length > ASIDE_SHOWN && <span className={styles.more}>and {all.length - ASIDE_SHOWN} more</span>}
    </Part>
  )
}

/** The tasks of a line, each with its project, and the mark of the bot when it leads the task. */
function Tasks({
  tasks,
  numbers,
  onOpen,
}: {
  tasks: BotTask[]
  numbers: ReturnType<typeof numbersOf>
  onOpen: (workspaceId: string) => void
}) {
  return (
    <div className={styles.tasks}>
      {tasks.slice(0, SHOWN).map((task) => {
        const of = numbers.get(task.chatId)
        return (
          <button
            key={task.chatId}
            type="button"
            className={styles.task}
            title={[`${task.project} · ${task.name}`, of && `Task ${of.number} of ${of.main}`, task.detail]
              .filter(Boolean)
              .join('\n')}
            onClick={() => onOpen(task.workspaceId)}
          >
            {of && <span className={styles.badge}>{of.number}</span>}
            <span className={styles.name}>{task.name}</span>
            {task.led && <BotMark led />}
          </button>
        )
      })}
      {tasks.length > SHOWN && <span className={styles.more}>and {tasks.length - SHOWN} more</span>}
    </div>
  )
}

/** A project or a task that the user handed over: until when, and "Take back", which makes it theirs again at once. */
function Handed({ row: { kind, id, name, until }, onOpen }: { row: HandedRow; onOpen: () => void }) {
  const here = useContext(HandOvers)
  const { busy, problem, say } = useSaying()
  return (
    <div className={styles.handed}>
      <button type="button" className={styles.handedWhat} title={name} onClick={onOpen}>
        <span className={styles.handedName}>{kind === 'project' ? `All of ${name}` : name}</span>
        <span className={styles.handedUntil}>until {until ? untilWord(until) : 'you take it back'}</span>
      </button>
      {here && (
        <Button
          look="ghost"
          disabled={busy}
          aria-label={`Take back ${name}`}
          title={
            problem ?? `${kind === 'project' ? 'All its tasks are' : 'It is'} yours again, and work on as your own`
          }
          onClick={() => say(() => (kind === 'project' ? here.handProject(id, false) : here.hand(id, false)))}
        >
          {problem ? 'Try again' : 'Take back'}
        </Button>
      )}
    </div>
  )
}

/** `of` `null`: no number holds it, so it is only a count. */
function Brake({ name, used, of }: { name: string; used: number; of: number | null }) {
  const reached = of !== null && used >= of
  const title = of === null ? 'Only a count: nothing limits it' : reached ? 'This brake holds it now' : undefined
  return (
    <div className={styles.line} title={title}>
      <span className={styles.name}>{name}</span>
      <span className={styles.of}>
        <b className={styles.word} data-tone={reached ? 'waiting' : undefined}>
          {used}
        </b>
        {of !== null && ` / ${of}`}
      </span>
    </div>
  )
}

/** The bot can write the same step or goal twice, so each has a key of its own: its words, with a count when they repeat. */
function keyed<T extends { text: string }>(steps: readonly T[]): (T & { key: string })[] {
  const seen = new Map<string, number>()
  return steps.map((step) => {
    const times = (seen.get(step.text) ?? 0) + 1
    seen.set(step.text, times)
    return { ...step, key: `${step.text} ${times}` }
  })
}

/** What needs the user first, as at the end of the chat, and last what is over, of which the chat has the report. */
function goalsInOrder(goals: readonly BotGoal[]): BotGoal[] {
  const isOver = ({ now }: BotGoal) => now?.reported === true
  const going = goals.filter((goal) => !isOver(goal))
  return [...standsInOrder(going, (goal) => standsOf(goal).is), ...goals.filter(isOver)]
}

/**
 * A goal that the bot wrote down, with how it stands and how many of its steps are done, and the steps when it is opened. A
 * step has its tick from the engine: what nobody tested has another mark, and what is only said to be done has none.
 */
function Goal({
  goal,
  open,
  onToggle,
  onOpen,
}: {
  goal: BotGoal
  open: boolean
  onToggle: () => void
  onOpen: (workspaceId: string) => void
}) {
  const { title, steps } = goal
  return (
    <div>
      <button type="button" className={styles.line} aria-expanded={open} title={title} onClick={onToggle}>
        {goal.now && !goal.now.reported && <StandsMark is={standsOf(goal).is} />}
        <span className={styles.name}>{title}</span>
        <span className={styles.of} role="img" aria-label={goalCount(goal)}>
          {goalOver(goal)}
        </span>
      </button>
      {open && steps.length > 0 && (
        <div className={styles.tasks}>
          {keyed(steps).map(({ key, text, done, task, now }) => {
            const ticked = now ? isStepOver(now.is) : done
            const stands = standsOfStep({ now, done })
            const how = now ? (stands ? stepStandsLine(stands) : now.what) : null
            const parts = (
              <>
                <span className={styles.tick} aria-hidden>
                  {now?.is === 'untested' ? '◌' : ticked ? '✓' : '·'}
                </span>
                <span>
                  {text}
                  {how && <span className={styles.how}>{` · ${how}`}</span>}
                </span>
              </>
            )
            return task ? (
              <button
                key={key}
                type="button"
                className={`${styles.task} ${styles.step}`}
                data-done={ticked || undefined}
                title={`${task.project} · ${task.name}`}
                onClick={() => onOpen(task.workspaceId)}
              >
                {parts}
              </button>
            ) : (
              <span key={key} className={styles.step} data-done={ticked || undefined}>
                {parts}
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}
