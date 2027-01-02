import { ago, type Decision, latestOf, needsForPull, stateOf } from '@vecdo/protocol'
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import iconClock from '../assets/icon-clock-12.svg'
import { readPick } from '../composer/drafts.ts'
import { adviceForDecision } from '../decider/plan.ts'
import type { MenuRow } from '../parts/Menu.tsx'
import { openPull } from '../parts/Pull.tsx'
import { Button, HiddenMark, Icon } from '../parts/parts.tsx'
import { useSteady } from '../parts/steady.ts'
import { TaskMark } from '../parts/TaskMark.tsx'
import { markOf, NAME_OF_MARK, standsWords } from '../parts/task-marks.ts'
import { isSecondHalf, useMeant } from '../parts/useMeant.ts'
import { hiddenWords } from '../shell/hiding.ts'
import { familyQuestions, type Member, membersOf } from '../shell/lead.ts'
import { useIsOpen } from '../shell/open-task.ts'
import { latestWords, type Task } from '../shell/plan.ts'
import { type EngineData, type EngineState, useChat } from '../state/engine-state.ts'
import type { Read } from '../state/feed.ts'
import { useProblemOf } from '../task/answering.ts'
import { type AnswersWith, continues, holdsAsks, isCutOff, sendAnswer, signsIn } from '../task/card-answers.ts'
import { DecisionCard } from '../task/DecisionCard.tsx'
import { lookOf } from '../task/decisions.ts'
import { goesOnWhen } from '../task/goes-on.ts'
import { LeftCard } from '../task/LeftCard.tsx'
import { isUnsent, type SendsAnswers } from '../task/left.ts'
import { useKept } from '../task/left-answers.ts'
import { Markdown } from '../task/Markdown.tsx'
import { usePageFrame, WholePage } from '../task/PagePreview.tsx'
import { Locator } from '../task/paths.ts'
import { pageOfQuestion, type ShownPage, shownFor } from '../task/shown.ts'
import { taskChoice } from '../task/TaskView.tsx'
import { blocksAfter, knownOf, transcript } from '../task/transcript.ts'
import styles from './NeedsYou.module.css'
import { cardsOf, firstWords, goesWith, type LeftBlock, type Placed, saidBefore, sinceWords } from './needs-you.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What was read of a chat, as its events and as the blocks that the chat shows. */
function useSaid({ start, before, events }: Read) {
  const known = useMemo(() => knownOf({ before, events }), [before, events])
  const blocks = useMemo(() => blocksAfter(transcript(known), start), [known, start])
  return { known, blocks }
}

/** What each task of the page gets from it. */
export interface PageOfTasks {
  state: EngineState
  data: EngineData
  /** All tasks: a main chat has the questions of those that it split off. */
  tasks: Task[]
  onOpen: (workspaceId: string) => void
  /** Takes out of the Decision Box what the last answer of a chat asked at a time. */
  onPutAway?: ((task: Task, at: number) => void) | undefined
  /** Opens the list of what is set aside for the user, `null` where there is none. */
  onAside: (() => void) | null
  /** Says over all pages why an answer did not go, once its task is not here any more. */
  onNote?: ((note: string) => void) | undefined
  /** "Hand to Vecdo Bot" of a task, or "Take back from Vecdo Bot", as on the cards of its chat. */
  handOver?: ((task: Task) => MenuRow | undefined) | undefined
  /** Whether the keys were in this task last, by its workspace, and nothing has them now: what had them is gone. */
  lostKeys: (workspaceId: string) => boolean
}

/**
 * The name of a task, which takes the keys once what had them is gone with what was answered, so that they go on there and
 * not from the top of the page again. `what`: what stands under the name now.
 */
function useKeysBack({ lostKeys }: PageOfTasks, workspaceId: string, what = ''): RefObject<HTMLButtonElement | null> {
  const name = useRef<HTMLButtonElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: when it comes, and when something else stands there
  useLayoutEffect(() => {
    if (lostKeys(workspaceId)) name.current?.focus({ preventScroll: true })
  }, [what])
  return name
}

/** What is read of the chat of a task as long as it stands on the page, and what an answer goes with. */
interface ChatOfTask extends ReturnType<typeof useSaid> {
  read: Read
  /** The account, model and effort that the composer of the chat would send with now. */
  answersWith: () => AnswersWith
  onAnswers: SendsAnswers
  /** The cards that asked them something here last, by their ids. */
  asked: RefObject<ReadonlySet<string>>
}

/** A task on the page of all that needs the user: with its cards, or one quiet line once it does not need them any more. */
export function TaskOfPage({ open, ...one }: PageOfTasks & Placed) {
  const { state, data } = one
  const { task } = one.entry
  const { chat } = task
  const read = useChat(state, chat.id)
  const answersWith = () => ({
    next: taskChoice(task, data, readPick(`chat:${chat.id}`)),
    where: 'in its chat',
  })
  const onAnswers: SendsAnswers = useSteady((words: string, id: string) =>
    sendAnswer(state.client, chat, answersWith(), { id, words }),
  )
  const asked = useRef<ReadonlySet<string>>(new Set())
  const both = { ...one, ...useSaid(read), read, answersWith, onAnswers, asked }
  return open ? <TaskAsks {...both} /> : <TaskLine {...both} />
}

/**
 * One that needs the user: what its agent said, in two lines, and the cards of its chat, which are answered right here and
 * count the same. Nobody has to know which chat a question came from. One that goes on by itself is short: with what, and
 * when, and "Change" opens its card.
 */
function TaskAsks({ entry, group, ...page }: PageOfTasks & ChatOfTask & Omit<Placed, 'open'>) {
  const { state, data, tasks, onOpen, onPutAway, onAside, onNote } = page
  const { read, known, blocks, answersWith, onAnswers, asked } = page
  const { client } = state
  const { task, need, left, updatedAt } = entry
  const { workspace, chat } = task
  const section = useRef<HTMLElement>(null)
  const isOpen = useIsOpen(workspace.id)
  const [changes, setChanges] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const refused = useProblemOf(chat, setProblem, onNote)
  const tells = (problem: string | null) => (problem === null ? setProblem(null) : refused(problem))
  /** The page that the user looks at, like mock-ups to choose from. */
  const [over, setOver] = useState<{ page: ShownPage; of: Task } | null>(null)

  const stands = stateOf(chat)
  const { goesOn, stays, asks, waitsFor } = stands
  /** The pull request that waits for them, like to be merged, and why it does not go on by itself. */
  const pull = needsForPull(stands) ? chat.pulls?.[0] : undefined
  const why = needsForPull(stands) ? stands.detail : null
  // It needs them for something else than an answer, like a step that waits for their yes, or at its limit. What they put
  // away before stays open in its chat, and is asked here no more.
  const noAnswer = asks === undefined && waitsFor !== undefined && waitsFor !== 'answer'
  // A card that was answered says so where it stood, until the task goes on.
  const [seen] = useState(() => new Set<string>())
  const cards = cardsOf(blocks, seen).filter(({ open, left }) => !(noAnswer && open && left !== null))
  const open = cards.findLast((card) => card.open)
  useEffect(() => {
    for (const card of cards) if (card.open) seen.add(card.id)
    asked.current = seen
  })

  const { workspaces, chats, waiting } = data
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tasks are made of these two
  const members = useMemo(() => membersOf(workspace.id, tasks, chats), [workspace.id, workspaces, chats])
  const questions = familyQuestions(workspace.id, members, waiting, chats)
  const own = questions.find(({ member }) => member === null)
  const said = useMemo(() => (open || own ? saidBefore(blocks, open) : null), [blocks, open, own])
  const name = useKeysBack(
    page,
    workspace.id,
    [...questions.map(({ decision }) => decision.id), ...cards.flatMap(({ id, open }) => (open ? [id] : []))].join(),
  )

  const hold = useMemo(() => holdsAsks(client, chat.id), [client, chat.id])
  const signIn = useSteady((name: string, signal: AbortSignal) =>
    signsIn(client, data.servers, chat.lastTurn?.accountId ?? answersWith().next?.account.id ?? null)(name, signal),
  )
  const answerQuestion = useSteady(async (id: string, answer: string) => {
    await client.request('decision.answer', { id, answer })
  })
  /** A page shows here, over the window. A document only its chat shows. */
  const look = (of: Task, shown: ShownPage) =>
    shown.kind === 'html' ? setOver({ page: shown, of }) : onOpen(of.workspace.id)
  const lookHere = useSteady((shown: ShownPage) => look(task, shown))

  const isFolded = group === 'goes' && goesOn !== undefined && !changes
  // "Change" is gone with the short form: the card takes the keys as soon as it is there.
  const toCard = useRef(false)
  useLayoutEffect(() => {
    if (isFolded || !toCard.current) return
    toCard.current = false
    section.current?.querySelector<HTMLElement>('[data-left]')?.focus({ preventScroll: true })
  }, [isFolded])
  const project = data.projects.find(({ id }) => id === workspace.projectId)
  const things = cards.flatMap(({ open, left }) => (open && left ? left.items : [])).length
  const isAsked = questions.length > 0 || (asks !== undefined && cards.some(({ left }) => left !== null))
  /** A note of its chat says already what it needs and what helps, like at a limit. */
  const isTold = waitsFor === 'you' && cards.some(({ open, left }) => open && left === null)
  return (
    <section ref={section} className={styles.task} data-needs={workspace.id} aria-label={chat.title}>
      <div className={styles.head}>
        <TaskMark
          is={left === undefined ? 'needs' : markOf(chat)}
          colour="var(--status-waiting)"
          says={left === undefined ? `${NAME_OF_MARK.needs}: ${need}` : standsWords(chat)}
        />
        <h3 className={styles.name}>
          <button
            ref={name}
            type="button"
            className={styles.title}
            aria-current={isOpen || undefined}
            title={[chat.title, project?.name, 'Open its chat'].filter(Boolean).join('\n')}
            onClick={() => onOpen(workspace.id)}
          >
            {chat.title}
          </button>
        </h3>
        {project && <span className={styles.project}>{project.name}</span>}
        {/* One that the user hid is here only because it needs them. */}
        <HiddenMark words={hiddenWords(task)} />
        <span className={styles.time} title={latestWords(updatedAt)}>
          {ago(updatedAt)}
        </span>
        {onPutAway && asks && (
          <button
            type="button"
            className={styles.quietButton}
            title="Take it out of the Decision Box. It stays in the chat."
            aria-label={`Put away what ${chat.title} asks`}
            onClick={(event) => {
              if (!isSecondHalf(event)) onPutAway(task, asks.at)
            }}
          >
            Put away
          </button>
        )}
      </div>

      <div className={styles.body}>
        {isFolded ? (
          <GoesOn
            need={need}
            went={goesWith(cards, goesOn)}
            at={goesOn.at}
            onChange={() => {
              toCard.current = true
              setChanges(true)
            }}
          />
        ) : (
          <>
            {said !== null && <Said key={open?.id ?? 'now'} text={said} />}
            {questions.map(({ decision, member }) =>
              member ? (
                <AskedByMember
                  key={decision.id}
                  {...{ page, decision, member }}
                  onProblem={tells}
                  onPage={(shown) => look(member.task, shown)}
                  onOpen={() => onOpen(member.task.workspace.id)}
                />
              ) : (
                <Asked
                  key={decision.id}
                  {...{ page, decision, task, known, blocks }}
                  onProblem={tells}
                  onPage={lookHere}
                />
              ),
            )}
            {cards.map((block) => (
              <LeftCard
                key={block.id}
                id={block.id}
                left={block.left}
                text={block.text}
                open={block.open}
                answered={block.answered}
                source={block.source}
                again={block.again ?? false}
                carry={block.carry}
                replyId={block.replyId ?? null}
                dropped={block.dropped ?? false}
                onAnswers={onAnswers}
                onAnswerQuestion={answerQuestion}
                onSignIn={signIn}
                page={block.page ?? null}
                onPage={lookHere}
                goesOn={block.open && goesOn?.turnId === block.turnId ? goesOn : null}
                stays={block.open && stays?.turnId === block.turnId ? stays : null}
                at={block.at ?? null}
                over={block.over}
                elsewhere={block.elsewhere ?? null}
                pulls={chat.pulls}
                onHold={hold}
              />
            ))}
            {/* What an earlier answer asked, which no card has any more: what they answer here is for that too. */}
            {asks && things > 0 && asks.count > things && (
              <button type="button" className={styles.moreSaid} onClick={() => onOpen(workspace.id)}>
                +{asks.count - things} more in its chat
              </button>
            )}
            {!isAsked && (
              <Need
                words={
                  isTold
                    ? null
                    : `${need}${left !== undefined && left > 1 ? ` +${left - 1}` : ''}${why ? ` · ${why}` : ''}`
                }
                onContinue={
                  noAnswer && waitsFor === 'you' && isCutOff(chat)
                    ? (id) =>
                        continues(client, chat, answersWith(), id).catch((error: unknown) => tells(messageOf(error)))
                    : null
                }
              >
                {pull && (
                  <Button look="secondary" title="Opens it on GitHub" onClick={() => openPull(pull.url)}>
                    Open #{pull.number}
                  </Button>
                )}
                {/* Until its chat is read, nobody knows whether it can be answered here. */}
                {(read.opened || read.problem !== null) &&
                  (waitsFor === 'step' && onAside ? (
                    <Button look="secondary" onClick={onAside}>
                      Show what is set aside
                    </Button>
                  ) : (
                    <Button look="secondary" onClick={() => onOpen(workspace.id)}>
                      Open its chat
                    </Button>
                  ))}
              </Need>
            )}
          </>
        )}
        {(problem ?? read.problem) && (
          <p className={styles.problem} role="alert">
            {problem ?? read.problem}
          </p>
        )}
      </div>
      {over && (
        <PageOver
          state={state}
          {...over}
          onOpen={() => onOpen(over.of.workspace.id)}
          onClose={() => setOver(null)}
          onProblem={setProblem}
        />
      )}
    </section>
  )
}

/** What a task needs that no card here can take, and what helps: "Continue" where it was cut off, and the way to it. */
function Need({
  words,
  onContinue,
  children,
}: {
  words: string | null
  /** Lets it go on, with this id for the message. It says itself why it could not. */
  onContinue: ((id: string) => Promise<void>) | null
  children: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  // It starts work, and stands where something else did when a card before it went.
  const meant = useMeant('continue')
  return (
    <div className={styles.need}>
      {words && <p className={styles.needWords}>{words}</p>}
      {onContinue && (
        <span ref={meant} className={styles.meant}>
          <Button
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void onContinue(crypto.randomUUID()).finally(() => setBusy(false))
            }}
          >
            Continue
          </Button>
        </span>
      )}
      {children}
    </div>
  )
}

/** One that goes on by itself: with what, when, and the way to its card. */
function GoesOn({
  need,
  went,
  at,
  onChange,
}: {
  need: string
  /** Empty until its chat is read. */
  went: readonly { what: string; answer: string }[]
  at: number
  onChange: () => void
}) {
  return (
    <div className={styles.goes}>
      {went.length === 0 ? (
        <p className={styles.asked}>{need}</p>
      ) : (
        <ul className={styles.went}>
          {went.map(({ what, answer }) => (
            <li key={what} className={styles.one}>
              <span className={styles.asked}>{what}</span>
              <span className={styles.answer}>→ {answer}</span>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.when}>
        <Icon src={iconClock} size={12} colour="var(--status-waiting)" />
        <span className={styles.whenWords}>Goes on {goesOnWhen(at)}</span>
        <button type="button" className={styles.quietButton} title="Choose something else" onClick={onChange}>
          Change
        </button>
      </div>
    </div>
  )
}

/** What the agent said before it asked: its first words, and all of it at a press. */
function Said({ text }: { text: string }) {
  const [all, setAll] = useState(false)
  const first = useMemo(() => firstWords(text), [text])
  // Words that fill no two lines in the narrowest window are all there already.
  const more = first !== text.trim() || first.length > 80
  if (!first && !more) return null
  return (
    <div className={styles.said}>
      {all ? <Markdown text={text} decideApart /> : first && <p className={styles.first}>{first}</p>}
      {more && (
        <button type="button" className={styles.moreSaid} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show less' : 'Show all it said'}
        </button>
      )}
    </div>
  )
}

interface OneAsked {
  page: PageOfTasks
  decision: Decision
  onProblem: (problem: string | null) => void
  onPage: (page: ShownPage) => void
}

/** What a task that a main chat split off waits for: with what that task said, which the main chat does not have. */
function AskedByMember({ member, onOpen, ...one }: OneAsked & { member: Member; onOpen: () => void }) {
  const { task } = member
  const { known, blocks } = useSaid(useChat(one.page.state, one.decision.chatId))
  const said = useMemo(() => saidBefore(blocks, undefined), [blocks])
  return (
    <>
      {said !== null && <Said text={said} />}
      <Asked {...one} {...{ task, known, blocks }} by={`${member.number} · ${task.chat.title}`} onOpen={onOpen} />
    </>
  )
}

/** What an agent waits for now: its card, as in its chat, with nothing to go through, because each has its own here. */
function Asked({
  page: { state, data, handOver },
  decision,
  task,
  known,
  blocks,
  by = '',
  onProblem,
  onPage,
  onOpen,
}: OneAsked &
  ReturnType<typeof useSaid> & {
    /** The one that asks. */
    task: Task
    /** Its number and name, where it is not the task under whose name this stands. */
    by?: string
    onOpen?: () => void
  }) {
  const { client } = state
  const { workspace, chat } = task
  const [folded, setFolded] = useState(false)
  const showed = useMemo(() => shownFor(known, decision), [known, decision])
  const page = useMemo(() => pageOfQuestion(known, decision), [known, decision])
  const read = useCallback((id: string) => client.request('attachment.read', { id }), [client])
  const locator = useMemo(
    () => new Locator((paths) => client.request('workspace.locate', { id: workspace.id, paths })),
    [client, workspace.id],
  )
  // Where one press does something at once, it has to be meant for what stands there now: the cards move up when one
  // before them is answered. What the card asks it looks after itself, and this after all of it, like Stop in its one line.
  const meant = useMeant(decision.id)
  const acts = lookOf(decision) !== 'question'
  const { lastTurn: turn } = chat
  const stop = () => {
    if (turn) client.request('turn.stop', { id: turn.id }).catch((error: unknown) => onProblem(messageOf(error)))
  }
  return (
    <div ref={acts ? meant : undefined}>
      <DecisionCard
        decision={decision}
        account={data.allAccounts.find(({ id }) => id === decision.accountId)?.label ?? 'An account that was removed'}
        task={by}
        position={1}
        count={1}
        onMove={() => {}}
        onAnswer={async (answer) => {
          onProblem(null)
          try {
            await client.request('decision.answer', { id: decision.id, answer })
            return true
          } catch (error) {
            onProblem(messageOf(error))
            return false
          }
        }}
        folder={workspace.path}
        decider={adviceForDecision(data.deciderRuns, blocks, decision.id)}
        folded={folded}
        onFold={setFolded}
        onStop={turn?.status === 'running' ? stop : null}
        shown={showed.files}
        page={page}
        onPage={onPage}
        read={read}
        locator={locator}
        onOpenTask={onOpen ?? null}
        handOver={handOver?.(task) ?? null}
      />
    </div>
  )
}

/** A page that an agent showed with what it asks, over the whole window: its chat, beside which it would be, is not here. */
function PageOver({
  state,
  page,
  of,
  onOpen,
  onClose,
  onProblem,
}: {
  state: EngineState
  page: ShownPage
  of: Task
  onOpen: () => void
  onClose: () => void
  onProblem: (problem: string) => void
}) {
  const { client } = state
  const { projectId } = of.workspace
  const [text, setText] = useState<string | null>(null)
  const frame = usePageFrame(text)
  const fails = useSteady((error: unknown) => {
    onProblem(messageOf(error))
    onClose()
  })
  useEffect(() => {
    let gone = false
    client.request('artifact.read', { projectId, name: page.name, chatId: of.chat.id }).then(
      (found) => !gone && setText(found.text),
      (error: unknown) => !gone && fails(error),
    )
    return () => {
      gone = true
    }
  }, [client, projectId, page.name, of.chat.id, fails])
  return frame && <WholePage title={page.title} frame={frame} opens="Open its chat" onOpen={onOpen} onClose={onClose} />
}

/** One that does not need them any more: what became of it, in one quiet line where its cards stood. */
function TaskLine({ entry, blocks, asked, onAnswers, ...page }: PageOfTasks & ChatOfTask & Omit<Placed, 'open'>) {
  const { workspace, chat } = entry.task
  const { data, onOpen } = page
  const at = latestOf(chat)
  const project = data.projects.find(({ id }) => id === workspace.projectId)
  const name = useKeysBack(page, workspace.id)
  return (
    <div className={styles.answered} data-needs={workspace.id}>
      <div className={styles.line}>
        <TaskMark is={markOf(chat)} colour="var(--status-running)" says={standsWords(chat)} />
        <button
          ref={name}
          type="button"
          className={styles.lineTitle}
          title={[chat.title, project?.name, 'Open its chat'].filter(Boolean).join('\n')}
          onClick={() => onOpen(workspace.id)}
        >
          {chat.title}
        </button>
        <span className={styles.since}>{sinceWords(chat)}</span>
        {project && <span className={styles.project}>{project.name}</span>}
        <HiddenMark words={hiddenWords(entry.task)} />
        <span className={styles.time} title={latestWords(at)}>
          {ago(at)}
        </span>
      </div>
      {blocks.map(
        (block) =>
          block.type === 'left' &&
          asked.current.has(block.id) && <NotSent key={block.id} card={block} onAnswers={onAnswers} />,
      )}
    </div>
  )
}

/**
 * What they picked in a card and did not send, because something else woke its task before that: it must not look as if it
 * went. The card says so with its Send, as in the chat.
 */
function NotSent({ card, onAnswers }: { card: LeftBlock; onAnswers: SendsAnswers }) {
  const kept = useKept(card.id)
  if (!isUnsent(card, kept)) return null
  const { id, left, text, open, answered, source, replyId = null } = card
  return (
    <div className={styles.body}>
      <LeftCard {...{ id, left, text, open, answered, source, replyId, onAnswers }} />
    </div>
  )
}
