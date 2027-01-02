import type { BotPull, BotSettings, Manages, VecdoBot } from '@vecdo/protocol'
import { type ReactNode, useContext } from 'react'
import { SideHead } from '../board/SideHead.tsx'
import { useSideView } from '../board/side-view.ts'
import type { Picker } from '../composer/Composer.tsx'
import { PullChip } from '../parts/Pull.tsx'
import { Button, KeyMark, WarnMark } from '../parts/parts.tsx'
import { MarkCounts } from '../parts/TaskMark.tsx'
import type { MarkCount } from '../parts/task-marks.ts'
import styles from './Board.module.css'
import { BotMark } from './BotMark.tsx'
import { EverythingBeside, HandedMark } from './Everything.tsx'
import { Everything } from './everything.ts'
import { Families } from './Families.tsx'
import { type HandedRow, HandOvers } from './hand-overs.ts'
import { useSaying } from './LearnedLine.tsx'
import { agentsHint, BOT_NAME, keyWord, loginWord, pullHint, pullPlace, untilWord } from './plan.ts'
import { WorksOn } from './WorksOn.tsx'

/** How many of a kind show at most. The line below them says how many more there are. */
const SHOWN = 12

/**
 * All that is about Vecdo Bot itself, as the last part of what stands beside its chat: what it may lead, what it works on,
 * the main chats and pull requests of its tasks, the logins it may use and its brakes. What its tasks do stands above it, on
 * the Board (SideList.tsx), and its goals are a part of their own (GoalCards.tsx). It is one line until the user opens it,
 * because nothing in it needs them. The engine makes it from its database, never from what an agent claims.
 */
export function Board({
  bot,
  places = null,
  handed,
  own,
  picker,
  notes,
  onOpenTask,
  onManage,
  onOpenProject,
}: {
  bot: VecdoBot
  /** The agents that have a place, by how the task of each stands (`agentsAt`). Without it only their number. */
  places?: readonly MarkCount[] | null
  /** What the user handed over to it, to take back here (`handedRows`). */
  handed: readonly HandedRow[]
  /** Its settings: what is kept of every login, and what the user chose for the bot itself. */
  own: BotSettings
  /** Changes with what the bot itself works. `null` before the settings are here. */
  picker: Picker | null
  /** What there is to know about that choice now (`choiceNotes`). */
  notes: string[]
  onOpenTask: (workspaceId: string) => void
  /** The user says who manages the tasks of a main chat. */
  onManage: (workspaceId: string, who: Manages) => void
  onOpenProject: (projectId: string) => void
}) {
  const { board } = bot
  const { families = [], waits = [] } = board
  const everything = useContext(Everything)
  const open = useSideView().open.includes('bot')
  const { keep } = own
  const { agents, wakes, tasks } = board.brakes
  return (
    <section data-part="bot" aria-label={BOT_NAME}>
      <SideHead part="bot" mark={<BotMark />} name={BOT_NAME}>
        {/* What counts now says so also while the rest is folded. */}
        <HandedMark />
        {isReached(agents) && <Agents places={places} agents={agents} />}
        {isReached(tasks) && <Reached {...tasks} what="tasks today" />}
      </SideHead>
      {open && (
        <div className={styles.parts}>
          {bot.on && (everything || handed.length > 0) && (
            <Part title="Handed over">
              <EverythingBeside />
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
            <Part title="Works on">
              <WorksOn own={own} picker={picker} wide />
              {notes.map((note) => (
                <p key={note} className={styles.held} role="status">
                  {note}
                </p>
              ))}
            </Part>
          )}

          {families.length > 0 && (
            <Part title={`Main chats · ${families.length}`}>
              <Families families={families} onOpen={onOpenTask} onManage={onManage} />
            </Part>
          )}

          {board.pulls.length > 0 && (
            <Part title="Pull requests">
              {board.pulls.map((pull) => (
                <PullLine key={pull.url} pull={pull} />
              ))}
            </Part>
          )}

          {waits.length > 0 && (
            <Part title="Waits for">
              {waits.slice(0, SHOWN).map((wait) => (
                <div key={wait.id} className={styles.line} title={wait.why}>
                  <span className={styles.name}>{wait.what ?? wait.why}</span>
                  {wait.at !== null && <span className={styles.word}>{untilWord(wait.at)}</span>}
                </div>
              ))}
              {waits.length > SHOWN && <span className={styles.more}>and {waits.length - SHOWN} more</span>}
            </Part>
          )}

          <Part title={`Accounts · kept for you ${keep}%`}>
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

          <Part title="Today">
            <div className={styles.line}>
              <span className={styles.name}>{agents.of === null ? 'Agents now' : 'Agents at once'}</span>
              <Agents places={places} agents={agents} />
            </div>
            <Brake name="Tasks started" {...tasks} />
            <Brake name="Wake-ups" {...wakes} />
          </Part>
        </div>
      )}
    </section>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.part} aria-label={title}>
      <h4 className={styles.heading}>{title}</h4>
      {children}
    </section>
  )
}

/** A pull request of one of its tasks: its mark says how it stands, and words only when it goes in by the advice of Vecdo. */
function PullLine({ pull }: { pull: BotPull }) {
  const place = pullPlace(pull)
  return (
    <div className={styles.line} title={pullHint(pull)}>
      <PullChip url={pull.url} number={pull.number} />
      <span className={styles.name}>{pull.title}</span>
      {place && <span className={styles.word}>{place}</span>}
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

/** How much of a brake is used. `of` `null`: no number holds it, so it is only a count. */
interface Used {
  used: number
  of: number | null
}

const isReached = ({ used, of }: Used): boolean => of !== null && used >= of

const HOLDS = 'This brake holds it now'

/**
 * How many agents have a place, each way in which their tasks stand by its mark, and how many the user allows: one whose
 * tests run has one too and waits itself, so one number for all of them would say that they work.
 */
const Agents = ({
  places,
  agents,
}: {
  places: readonly MarkCount[] | null
  agents: VecdoBot['board']['brakes']['agents']
}) => (
  <span className={styles.agents} title={agentsHint(places, agents)}>
    {places && places.length > 0 ? <MarkCounts counts={places} /> : agents.used}
    {agents.of !== null && (
      <span className={styles.word} data-tone={isReached(agents) ? 'waiting' : undefined}>
        limit {agents.of}
      </span>
    )}
  </span>
)

/** A brake that holds the bot, in the heading of all that is about it. */
const Reached = ({ used, of, what }: Used & { what: string }) => (
  <span className={styles.word} data-tone="waiting" title={HOLDS}>
    {used} / {of} {what}
  </span>
)

function Brake({ name, used, of }: Used & { name: string }) {
  const reached = isReached({ used, of })
  const title = of === null ? 'Only a count: nothing limits it' : reached ? HOLDS : undefined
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
