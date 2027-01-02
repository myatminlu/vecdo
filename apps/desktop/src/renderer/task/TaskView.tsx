import {
  type Account,
  CONTINUE,
  EFFORT_NAMES,
  type PassedOn,
  type Quote,
  type ReplyTo,
  stateOf,
  todoOf,
  workOf,
} from '@vecdo/protocol'
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { lastName } from '../../shared/paths.ts'
import { isLow } from '../accounts/plan.ts'
import { lessMotion } from '../appearance/prefs.ts'
import iconChat from '../assets/icon-chat.svg'
import iconFile from '../assets/icon-file-14.svg'
import { BotMark } from '../bot/BotMark.tsx'
import { looksFirst } from '../bot/plan.ts'
import { uploadsOf } from '../composer/attachments.ts'
import { Composer } from '../composer/Composer.tsx'
import { keptFile, type Outgoing, outgoing, secretsOfOthers, shifted, wordsOnly } from '../composer/chips.ts'
import { activeChoice, type Choice, type Picked, pickedOf, resolvePicked, startChoice } from '../composer/choice.ts'
import { type Command, ownCommand } from '../composer/commands.ts'
import { useKeysBack, writesOn } from '../composer/cursor.ts'
import { readPick, savePick, useDraft, useDraftAbout, useDraftPick, useDraftReply } from '../composer/drafts.ts'
import { spentWithKeys } from '../composer/limits.ts'
import { backToComposer, focusComposer, hasWords } from '../composer/MessageEditor.tsx'
import { hasMessage, send as sendAway, usePressOnce, useSending } from '../composer/sending.ts'
import { useMentions } from '../composer/useMentions.ts'
import { adviceForDecision } from '../decider/plan.ts'
import type { Rate } from '../decider/Rating.tsx'
import { MarkDone } from '../done/DoneButton.tsx'
import { bridge } from '../engine.ts'
import { isEmpty, modelName, usageAge, usageLeft } from '../new-conversation/plan.ts'
import { DiffView } from '../panel/DiffView.tsx'
import { fileKey, foldersOf, isSameFile, type TaskFile } from '../panel/files.ts'
import { PanelEdge } from '../panel/PanelEdge.tsx'
import { attachmentTab, type FileTab, openPage, type PageTab, showPage, type TaskPages } from '../panel/pages.ts'
import { ToolPanel } from '../panel/ToolPanel.tsx'
import { isOfShell } from '../panel/terminal-keys.ts'
import {
  keepPanelWidth,
  keptPanelWidth,
  type PanelState,
  panelMost,
  panelWidth,
  showTool,
  type Tool,
} from '../panel/tools.ts'
import { useWidthOf, useWindowWidth } from '../panel/width.ts'
import { Menu, type MenuRow } from '../parts/Menu.tsx'
import { isInFront, type Pane } from '../parts/pane.ts'
import { accountColour, Button } from '../parts/parts.tsx'
import { Slide } from '../parts/Slide.tsx'
import { type StopsLeft, stopsLeft } from '../parts/StopLeft.tsx'
import { useSteady } from '../parts/steady.ts'
import { markOf, NAME_OF_MARK } from '../parts/task-marks.ts'
import { ViewTab } from '../parts/ViewTab.tsx'
import { isPreviewableFile } from '../parts/viewer.ts'
import { PermissionChip } from '../permission/FullPermission.tsx'
import { familyQuestions, leadOf, type Member, membersOf } from '../shell/lead.ts'
import { type Task, tasksOf } from '../shell/plan.ts'
import { shortcutOf, taskKeyOf } from '../shell/shortcuts.ts'
import { TwoChats } from '../shell/two-chats.ts'
import { useAnswered } from '../state/answered.ts'
import { type EngineData, type EngineState, useChat, useLines } from '../state/engine-state.ts'
import { MESSAGES, NOT_READ, type Shows } from '../state/feed.ts'
import { sameDeep, useMembers } from '../state/same.ts'
import { addressedIn, withTasks } from './addressed.ts'
import { useAllThere } from './all-there.ts'
import { useProblemOf } from './answering.ts'
import { useAtEnd, wayBackShows } from './at-end.ts'
import { keepsBox, useBoxStays } from './box-stays.ts'
import { Conversation } from './Conversation.tsx'
import { holdsAsks, isCutOff, sendAnswer, signsIn } from './card-answers.ts'
import { DecisionCard } from './DecisionCard.tsx'
import type { SaysOfDocs } from './Docs.tsx'
import { Earlier, KeepsPlace, nearsStart } from './Earlier.tsx'
import { GoOnCard } from './Enough.tsx'
import { canEnd, goesOnHow, inRounds, markedNow } from './enough.ts'
import { familyLines, readSince, splitsOf, withFamily } from './family.ts'
import { type ChatPreview, OpenPreview } from './file-preview.ts'
import { foldsNow, isFolded, setFolds, settled, useFolds, withFold } from './fold.ts'
import type { HoldsAsks } from './LeftCard.tsx'
import { LimitCard } from './LimitCard.tsx'
import { Moving } from './MovedLine.tsx'
import { differs, limitMove, saysOfKey } from './moving.ts'
import { useNames } from './names.ts'
import { timeOf } from './new-part.ts'
import { sendingBlocks } from './on-its-way.ts'
import { PutInFolder } from './PutInFolder.tsx'
import { Locator } from './paths.ts'
import { TaskPlaces } from './places.tsx'
import { type Place, replyToOf, showLater, shownLater } from './replies.ts'
import type { SecretActions } from './Secret.tsx'
import { SwitchBar } from './SwitchBar.tsx'
import { pageOfQuestion, type ShownFor, shownFor } from './shown.ts'
import type { TaskPlace } from './steps.ts'
import type { SaysYes, SendsYes } from './steps-card.ts'
import { TasksTool } from './TasksTool.tsx'
import styles from './TaskView.module.css'
import {
  type Block,
  blocksAfter,
  countSince,
  filesVersion,
  jobsOf,
  knownOf,
  lastChecks,
  transcript,
} from './transcript.ts'
import { useNewPart } from './useNewPart.ts'
import { type Way, WayButton } from './WayButton.tsx'

const NO_BLOCKS: Block[] = []
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function TaskFiles({
  places,
  preview,
  children,
}: {
  places: TaskPlace[]
  preview: ((value: ChatPreview) => void) | null
  children: ReactNode
}) {
  return (
    <TaskPlaces.Provider value={places}>
      <OpenPreview.Provider value={preview}>{children}</OpenPreview.Provider>
    </TaskPlaces.Provider>
  )
}

/** The account, model and effort of the next message of a task: those chosen for it, or of its last turn, else what a new task starts with. */
export function nextTurnOf(task: Task, data: EngineData): Choice | null {
  const running = task.chat.status === 'running' || task.chat.lastTurn?.status === 'running'
  const nextUp = task.chat.next
  // What the user chose since, like with their words to Vecdo Bot, unless that login is gone.
  const chosen = !running && nextUp && data.accounts.some(({ id }) => id === nextUp.accountId) ? nextUp : null
  const last = chosen ?? task.chat.lastTurn
  const account =
    last &&
    (data.accounts.find((a) => a.id === last.accountId) ??
      (running ? data.allAccounts.find((a) => a.id === last.accountId) : undefined))
  if (last && account) {
    // A running turn keeps its actual model. For the next one check the refreshed CLI catalog.
    if (running) return { account, model: last.model, effort: last.effort }
    return resolvePicked(last, [account]) ?? startChoice([account], data.settings)
  }
  return startChoice(data.accounts, data.settings)
}

/**
 * The composer choice of a task. While a turn is running, steering messages go to the active turn without starting a
 * new one, so an unavailable draft pick falls back to the running turn rather than blocking steering.
 */
export function taskChoice(task: Task, data: EngineData, picked: Picked | null): Choice | null {
  const fallback = () => nextTurnOf(task, data)
  const running = task.chat.status === 'running' || task.chat.lastTurn?.status === 'running'
  return activeChoice(picked, data.accounts, fallback) ?? (running ? fallback() : null)
}

/** Where the chat shows when it is opened once more: what the task asks, or a message that another chat quoted. */
export interface Nudge {
  /** Another number for each time. */
  n: number
  to: 'question' | 'message'
}

/** Screen 1: the open tasks as tabs, the chat of one, and its decision and composer at the bottom. */
export function TaskView({
  state,
  data,
  task,
  tabBar,
  onAddAccount,
  onCommand,
  panel,
  onPanel,
  whole = false,
  onWhole,
  wholeNews = null,
  tucked = false,
  pages,
  onPages,
  mac,
  onOpenTask,
  onOpenSkill,
  onResume,
  onOpenBot,
  botAnswers = '',
  tasksOfBot = false,
  handOver,
  onNote,
  pane = 'page',
  nudge = null,
}: {
  state: EngineState
  data: EngineData
  task: Task
  /** The open tasks of the project as tabs, this one among them. */
  tabBar: ReactNode
  onAddAccount: () => void
  /** What the composer does itself, like "/mcp". */
  onCommand: (command: Command) => void
  /** The tool panel on the right, with the same tools for every task. */
  panel: PanelState
  onPanel: (panel: PanelState) => void
  /**
   * The panel lies over the whole window, the chat under it where it was, as the owner chose on 2026-12-10 (1A), or only
   * over this `chat`, where there is no room for it beside that.
   */
  whole?: boolean | 'chat'
  /** None where the panel stands beside its chat and another chat beside that. */
  onWhole?: ((whole: boolean) => void) | undefined
  /** What the chat has that the user has not seen while the panel is over it, for Back to the chat, and its words. */
  wholeNews?: { icon: ReactNode; label: string } | null
  /** The user left the panel open, and it only waits until another chat makes room for it again. */
  tucked?: boolean
  /** The pages of this task opened beside the chat, as tabs of the panel. */
  pages: TaskPages
  onPages: (change: (pages: TaskPages) => TaskPages) => void
  mac: boolean
  /**
   * Shows another task, like one of the tasks of this main chat, or the main chat of this task. `quoted`: for a message of
   * it that is quoted here (`showLater`).
   */
  onOpenTask: (workspaceId: string, quoted?: boolean) => void
  /** Opens a skill that the agent used in Settings › MCP and skills. */
  onOpenSkill: (name: string) => void
  /** Goes on with this task after the user paused it, with what it waited for. */
  onResume?: (chatId: string) => void
  /** Vecdo Bot leads this task: opens its chat. */
  onOpenBot?: (() => void) | undefined
  /** What it does with the questions of this task (`questionWords`). */
  botAnswers?: string
  /** It manages the tasks of this main chat too, not the chat. */
  tasksOfBot?: boolean
  /** "Hand to Vecdo Bot" of a task, or "Take back from Vecdo Bot": none while the bot is off. */
  handOver?: ((task: Task) => MenuRow | undefined) | undefined
  /** Says something over all pages, like what became of an answer here once the user is elsewhere. */
  onNote?: (note: string) => void
  /** Whether it is the page, or the chat that came in beside one. */
  pane?: Pane
  nudge?: Nudge | null
}) {
  const { client } = state
  const { chat } = task
  /** The chat of another task is on the screen too. */
  const twoChats = useContext(TwoChats)
  const mentioned = useMentions(client, task.workspace.projectId, task.workspace.id, data.settings?.skillsOff)
  // Its newest part, and what is before that once the user scrolls up.
  const read = useChat(state, chat.id)
  const { start, before, events, problem: readProblem } = read
  const known = useMemo(() => knownOf({ before, events }), [before, events])
  const marked = useMemo(() => markedNow(events, chat), [events, chat])
  const told = useMemo(() => transcript(marked ? [...known, marked] : known), [known, marked])
  const blocks = useMemo(() => blocksAfter(told, start), [told, start])
  const jobs = useMemo(() => jobsOf(known), [known])
  /** How long the last turn has really worked, from its events, so that a reload shows the same. */
  const worked = useMemo(() => workOf(known), [known])
  const version = useMemo(() => filesVersion(known), [known])
  // What is typed and not sent yet stays with the chat, also when another one is shown or its tab is closed.
  const draftKey = `chat:${chat.id}`
  const [text, setText] = useDraft(draftKey)
  /** The message that the next one replies to, of this chat or of one of its tasks. */
  const [reply, setReply] = useDraftReply(draftKey)
  /** The lines of a file that the next message is about. */
  const [about, setAbout] = useDraftAbout(draftKey)
  const pressOnce = usePressOnce()
  const [problem, setProblem] = useState<string | null>(null)
  const refused = useProblemOf(chat, setProblem, onNote)
  const windowWidth = useWindowWidth()
  /** The row of the chat and the panel, and how wide it is, for how wide the panel may be. */
  const row = useRef<HTMLDivElement>(null)
  /** The chat, under the panel while that lies over the whole window. */
  const chatView = useRef<HTMLDivElement>(null)
  const room = useWidthOf(row)
  /**
   * The message box of this chat gets the keys, or the field of the answer in its place: never that of the chat beside it,
   * and not once the user went there meanwhile.
   */
  const toBox = (end = true) => {
    if (isInFront(row.current)) focusComposer(end, row.current)
  }
  /** The same after a press on something of this chat that is gone with it: they write on where they were. */
  const backToBox = () => {
    if (isInFront(row.current)) backToComposer(row.current)
  }
  /** How wide the user made the panel by dragging its edge, the same for every task on this computer. */
  const [chosenWidth, setChosenWidth] = useState(keptPanelWidth)
  const [resizing, setResizing] = useState(false)
  const [shown, setShown] = useState(0)
  const [bounces, setBounces] = useState(0)
  /** The files opened from the changes as tabs next to Chat, and the one shown; `null` is the chat. */
  const [files, setFiles] = useState<TaskFile[]>([])
  const [shownFile, setShownFile] = useState<TaskFile | null>(null)
  const nameOf = useNames(data.allAccounts)
  // A main chat: the tasks it split off, which it manages, their events, and the lines of them among its own blocks.
  const all = useMemo(() => tasksOf(data.workspaces, data.chats), [data.workspaces, data.chats])
  const members = useMembers(task.workspace.id, all, data.chats)
  // "@" offers them too. As they are when it is typed, so that a task that goes on does not ask for the rows again.
  const membersNow = useRef(members)
  membersNow.current = members
  const mentions = useMemo(() => withTasks(mentioned, () => membersNow.current), [mentioned])
  const memberReads = useLines(
    state,
    members.map(({ task: member }) => member.chat.id),
  )
  const answered = useAnswered(state, [task.chat.id, ...members.map(({ task: member }) => member.chat.id)])
  const questions = familyQuestions(task.workspace.id, members, data.waiting, data.chats)
  const questionKey = questions.map(({ decision }) => decision.id).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the questions are in their key
  const lines = useMemo(() => {
    const order = new Map(questions.map(({ decision }, n) => [decision.id, n]))
    return members.flatMap((member) => {
      const { start: from, ...rest } = memberReads.get(member.task.chat.id) ?? NOT_READ
      return familyLines(member, knownOf(rest), order, from)
    })
  }, [members, memberReads, questionKey])
  const allThere = useAllThere(chat.id, [read, ...memberReads.values()])
  const isThere = members.length === 0 || allThere
  const since = useMemo(
    () => (isThere ? readSince([{ start, events }, ...memberReads.values()]) : null),
    [isThere, start, events, memberReads],
  )
  const shownBlocks = useMemo(() => {
    if (!isThere) return NO_BLOCKS
    if (members.length === 0) return blocks
    return withFamily(blocks, marked ? [...events, marked] : events, lines, splitsOf(members), since)
  }, [isThere, members, blocks, events, marked, lines, since])
  // What the user sent and the engine does not have yet stands at the end already.
  const { sending, problem: notSent } = useSending(draftKey, (message) => {
    if (message.to !== null && !memberReads.has(message.to)) return false
    const { opened, events: ofIt } = message.to === null ? read : (memberReads.get(message.to) ?? NOT_READ)
    return opened ? hasMessage(ofIt, message.id) : null
  })
  const withSending = useMemo(
    () => (sending.length > 0 ? [...shownBlocks, ...sendingBlocks(sending, members)] : shownBlocks),
    [shownBlocks, sending, members],
  )
  const { end, up } = useAtEnd(shownBlocks.at(-1)?.key)
  // What is before that comes when the user scrolls up, or goes to a message there. Of a main chat it waits for those of
  // it and its tasks of which the least is read (`readSince`).
  const family = [chat.id, ...memberReads.keys()]
  const readOf = (id: string) => (id === chat.id ? read : (memberReads.get(id) ?? NOT_READ))
  const showsOf = (id: string): Shows => (id === chat.id ? 'all' : 'lines')
  const behind = since === null ? [] : family.filter((id) => readOf(id).start > 0 && readOf(id).events[0]?.at === since)
  const earlier = {
    reading: behind.some((id) => readOf(id).earlier.reading),
    problem: behind.map((id) => readOf(id).earlier.problem).find((why) => why !== null) ?? null,
  }
  const readEarlier = () => {
    for (const id of behind) void state.earlier(id, showsOf(id))
  }
  /** Reads it once the user comes near to it, or where the chat does not fill its box. After a problem they say when. */
  const readAhead = () => {
    const box = end.scroller.current
    if (box && behind.length > 0 && !earlier.reading && earlier.problem === null && nearsStart(box)) readEarlier()
  }
  /** Reads back to a message of the chat or of one of its tasks, which then shows (`shownLater`). */
  const readBackTo = async ({ chatId, seq, at }: Place) => {
    await state.earlier(chatId, showsOf(chatId), { seq })
    // In a main chat it shows once all of it is read back to that time.
    for (;;) {
      const later = family.flatMap((id) => {
        const { start: from, events: ofIt } = state.read(id, showsOf(id))
        return from > 0 && (ofIt[0]?.at ?? 0) > at ? [{ id, from }] : []
      })
      await Promise.all(later.map(({ id }) => state.earlier(id, showsOf(id), { messages: 5 * MESSAGES })))
      if (later.every(({ id, from }) => state.read(id, showsOf(id)).start === from)) return
    }
  }
  const isRunning = chat.status === 'running'
  const isLead = members.length > 0
  const readNow = useMemo(
    () => ({
      // A main chat is there once its tasks are.
      ...(isThere ? { events, start } : { events: [], start: 0 }),
      ...{ blocks: withSending, running: isRunning, since: isLead ? since : null },
    }),
    [isThere, events, start, withSending, isRunning, isLead, since],
  )
  /** What is new to the user here, with the line above it. */
  const news = useNewPart({
    ...{ chat, shown: readNow, hidden: shownFile !== null, sends: sending.length > 0, up, end },
    readBack: async (to) => {
      if (!isLead) return state.earlier(chat.id, 'all', { seq: to.seq + 1 })
      // What its tasks did since then belongs to it, and only the event itself says when that was.
      const seq = Math.max(1, to.seq)
      await state.earlier(chat.id, 'all', { seq })
      const own = state.read(chat.id)
      if (own.start < seq) await readBackTo({ chatId: chat.id, seq, at: timeOf(own, to) })
    },
  })
  /** How much came below what they read, also where the last that they saw there is gone, like a question once it is answered. */
  const cameBelow = Math.max(news.fresh, up ? countSince(shownBlocks, up.since) : 0)
  const way: Way | null = news.way
    ? { to: 'new', ...news.way }
    : wayBackShows(up, cameBelow, chat.lastTurn?.status === 'running')
      ? { to: 'end', count: news.fresh }
      : null
  // A task of a main chat: the main chat, and its number there.
  const leadId = leadOf(task, data.chats)
  const lead = leadId ? (all.find(({ workspace }) => workspace.id === leadId) ?? null) : null
  const ownNumber = lead
    ? membersOf(lead.workspace.id, all, data.chats).find((member) => member.task.workspace.id === task.workspace.id)
        ?.number
    : undefined
  /** To whom the composer sends: a task of this main chat, by its workspace, else the main chat itself. */
  const [target, setTarget] = useState<string | null>(null)
  // A reply goes to whom it replies, for this one message, unless the user chooses another one in To.
  const replyKey = reply ? `${reply.chatId}:${reply.seq}` : ''
  const [replyGoes, setReplyGoes] = useState<{ reply: string; to: string | null } | null>(null)
  const repliedTo = members.find((member) => member.task.chat.id === reply?.chatId)?.task.workspace.id ?? null
  const goesTo = !reply ? target : replyGoes?.reply === replyKey ? replyGoes.to : repliedTo
  const targetMember = members.find((member) => member.task.workspace.id === goesTo) ?? null
  /** To whom the message goes that is typed now: "@2" at its start goes before what is chosen in To, also in a reply. */
  const toMember = addressedIn(text, members)?.member ?? targetMember
  /** Chosen in To, which counts now: a "@2" at the start of the words goes. */
  const chooseTo = (to: string | null) => {
    const direct = addressedIn(text, members)
    if (direct) setText(direct.rest)
    if (reply) setReplyGoes({ reply: replyKey, to })
    else setTarget(to)
  }
  const toAnchor = useRef<HTMLElement | null>(null)
  const [choosingTo, setChoosingTo] = useState(false)

  const ownDecisions = data.waiting.filter((decision) => decision.chatId === chat.id)
  // In a main chat the questions of its tasks wait here too, the one asked first first.
  const decisions = members.length > 0 ? questions.map(({ decision }) => decision) : ownDecisions
  const askerOf = (id: string) => questions.find(({ decision }) => decision.id === id)?.member ?? null
  /** What the user says of an answer of the Decider. */
  const rate = useCallback<Rate>(
    async (run, rating, wanted, why) => {
      await client.request('decider.rate', { id: run.id, rating, wanted, why })
    },
    [client],
  )
  const decider = useMemo(
    () => ({ chatId: chat.id, runs: data.deciderRuns, onRate: rate }),
    [chat.id, data.deciderRuns, rate],
  )
  const at = Math.min(shown, Math.max(0, decisions.length - 1))
  const decision = decisions[at] ?? null
  // Its card folded while the user reads, until they open it again or a new decision comes.
  const folds = useFolds()
  const waitingIds = decisions.map(({ id }) => id)
  const waitingKey = waitingIds.join()
  /** The box stays under the folded card, because the user wrote in it when the decision came. */
  const boxStays = useBoxStays(chat.id, waitingIds, chatView)
  /** The decision that the user answers in place of the box. */
  const asks = boxStays ? null : decision
  const folded = decision !== null && (boxStays || isFolded(folds, chat.id, waitingIds))
  const fold = (next: boolean) => {
    setFolds(withFold(foldsNow(), chat.id, waitingIds, next))
    if (next && keepsBox(chat.id)) requestAnimationFrame(() => toBox(false))
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: the decisions that wait are in their key
  useEffect(() => setFolds(settled(foldsNow(), chat.id, waitingIds)), [chat.id, waitingKey])
  // What the user picked in the menu of the composer for this task, else what its last turn used.
  const [picked, setPicked] = useDraftPick(draftKey)
  const next = taskChoice(task, data, picked)
  const left = next ? usageLeft(next.account, next.model) : null
  const works = chat.status === 'running'
  /** Also while a question waits over the box that stayed: what is sent goes to the turn that asked it. */
  const running = works || (boxStays && chat.lastTurn?.status === 'running')
  // Who works on the running turn now, beside what the user has picked meanwhile.
  const working = nextTurnOf(task, data)
  const pickKey = picked ? JSON.stringify([chat.lastTurn?.id, picked]) : ''
  const [later, setLater] = useState('')
  // What a limit stopped here, and who can go on with it. "Not now" puts it away until something else stops.
  const move = useMemo(
    () => (data.settings ? limitMove(task, members, data.accounts, data.settings) : null),
    [task, members, data.accounts, data.settings],
  )
  const moveKey = move ? move.stopped.map(({ chatId }) => chatId).join() + (chat.lastTurn?.id ?? '') : ''
  const [movedAway, setMovedAway] = useState('')
  const limitCard = movedAway !== moveKey && task.workspace.archivedAt === null && !decision ? move : null
  // Pixel V of a running turn takes the colour of the agent of its account, the colour of running when it is gone.
  const worker = data.accounts.find(({ id }) => id === chat.lastTurn?.accountId)
  const workingColour = worker ? accountColour(worker) : 'var(--status-running)'
  const turnRuns = chat.lastTurn?.status === 'running' ? chat.lastTurn : null
  const [turnRunning, runsSince] = [turnRuns?.id ?? null, turnRuns?.createdAt ?? 0]
  const waitsForUser = ownDecisions.length > 0
  const looks = ownDecisions.map(looksFirst)
  const waitsFor = looks.includes(null) ? null : (looks[0] ?? null)
  // As in every list: an agent of which nothing came for hours is not shown as one that works.
  const { is, what } = stateOf(chat)
  const stuck = is === 'problem' ? what : null
  const hasTodo = todoOf(chat) !== null
  // They marked it as done while it ran, and what ran for it ends now.
  const ends = chat.enough?.untold === true
  /** The turn that runs now, for the line at the end of the chat. */
  const turn = useMemo(
    () =>
      turnRunning === null
        ? null
        : {
            id: turnRunning,
            // Until its events have come, since it started.
            worked: worked ?? { ms: 0, since: runsSince },
            waiting: waitsForUser,
            ...(waitsFor ? { waitsFor } : {}),
            ...(stuck ? { stuck } : {}),
            colour: workingColour,
            todo: hasTodo,
            ...(ends ? { waiting: false, label: 'Ending what still runs' } : {}),
          },
    [turnRunning, runsSince, worked, waitsForUser, waitsFor, stuck, workingColour, hasTodo, ends],
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: another task starts at its end
  useLayoutEffect(() => {
    end.follow()
    setTarget(null)
    asked.current = null
    setFiles([])
    setShownFile(null)
    setProblem(null)
    setShown(0)
  }, [chat.id])
  // A chat shows its end, and keeps following what comes in while it is shown there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new block, a new decision or its card folding is what moves it
  useLayoutEffect(() => {
    const showsEnd = end.look()
    readAhead()
    // One that is open for days and shows its end does not grow for ever.
    if (showsEnd) for (const id of family) state.cut(id, showsOf(id))
  }, [withSending, decision?.id, folded])
  // A quote in another task opened this one, and what it quotes is before what is read of it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the chat is there
  useEffect(() => {
    const later = shownLater()
    if (read.opened && later?.chatId === chat.id && later.seq <= start) void readBackTo(later)
  }, [chat.id, read.opened])
  // Opened for what it asks, or once more while it is on the screen: there the user sees at once what they came for.
  const nudged = useRef<Nudge | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each time, when the chat is there
  useEffect(() => {
    if (!nudge || !read.opened || nudged.current === nudge) return
    nudged.current = nudge
    const later = shownLater()
    if (nudge.to === 'question') showQuestion()
    else if (later?.chatId === chat.id && later.seq <= start) void readBackTo(later)
  }, [nudge, chat.id, read.opened])

  // A main chat shows its tasks in the panel, once by itself; after that the user decides. Not in one that came in beside
  // the page: there is the chat that they opened first.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when it becomes a main chat, or another one is shown
  useEffect(() => {
    if (members.length === 0 || pane !== 'page') return
    const shownKey = 'vecdo.tasksShown'
    const shown: unknown = JSON.parse(localStorage.getItem(shownKey) ?? '[]')
    const ids = Array.isArray(shown) ? shown.filter((id): id is string => typeof id === 'string') : []
    if (ids.includes(task.workspace.id)) return
    localStorage.setItem(shownKey, JSON.stringify([...ids, task.workspace.id].slice(-200)))
    showInPanel('tasks')
  }, [members.length > 0, task.workspace.id])

  /** What a message sends besides its words: its files and folders, and where its words name them. */
  const withChips = ({ chips, files, folders }: Outgoing) => ({
    attachments: uploadsOf(files),
    ...(folders.length > 0 ? { folders } : {}),
    ...(chips.length > 0 ? { chips } : {}),
  })

  /** A message to the agent of this chat, with the login, model and effort of the composer. */
  const toItself = (message: Outgoing, account: Account | null = next?.account ?? null) => {
    if (!next || !account) {
      throw new Error(
        picked
          ? 'The chosen account or model is no longer available. Choose another account or model.'
          : 'Choose an available account and model first.',
      )
    }
    return {
      ...{ chatId: chat.id, accountId: account.id, model: next.model, effort: next.effort },
      ...{ text: message.words, ...withChips(message) },
    }
  }

  /** The last words that Vecdo put together for the user, until the engine has them: asked again, they are the same. */
  const asked = useRef<{ words: string; id: string } | null>(null)
  /** Sends such words, like "Continue". They are none that the user wrote (`EngineClient.write`). */
  const say = async (words: string) => {
    if (asked.current?.words !== words) asked.current = { words, id: crypto.randomUUID() }
    const { id } = asked.current
    await client.request('turn.start', { id, ...toItself(wordsOnly(words)) })
    if (asked.current?.id === id) asked.current = null
  }

  /** A message to a task of this main chat, with the account and model it works with. */
  const toTask = (member: Member, message: Outgoing) => {
    const last = member.task.chat.next ?? member.task.chat.lastTurn
    const account = data.accounts.find(({ id }) => id === last?.accountId) ?? next?.account
    const model = last?.model ?? next?.model
    if (!account || !model) throw new Error('Choose an available account and model first.')
    return {
      ...{ chatId: member.task.chat.id, accountId: account.id, model, effort: last?.effort ?? null },
      ...{ text: message.words, ...withChips(message) },
    }
  }

  /** Sends with the choice of the composer, or with another login picked at 0%, which the choice becomes then. */
  const send = async (other?: Account) => {
    const message = outgoing(text)
    const words = asks ? text.trim() : message.words
    if (!words) return
    const command = ownCommand(words)
    if (command) {
      setText('')
      return onCommand(command)
    }
    setProblem(null)
    // "@2 …" in a main chat goes to its task 2, like choosing it in To.
    const direct = asks ? null : addressedIn(words, members)
    const to = asks ? null : (direct?.member ?? targetMember)
    if (direct && !direct.rest) return setProblem(`Write what task ${direct.member.number} should do.`)
    const [strange] = secretsOfOthers(text, to?.task.chat.id ?? chat.id)
    if (strange) {
      return setProblem(
        `The agent of ${to ? `task ${to.number}` : 'the main chat'} cannot read the secret ${strange}, which is of another task. Choose who it goes to first, then add the secret there.`,
      )
    }
    // While the agent works, the message goes to it, with the account that works.
    if (!asks && !to && !running && !other && next && isEmpty(next.account, next.model)) return setBounces(bounces + 1)
    try {
      end.follow()
      // While the agent waits for a decision, what the user writes answers it, in their own words.
      if (asks) {
        await client.request('decision.answer', { id: asks.id, answer: words })
        return setText('')
      }
      // Without "@2 " in front, and its chips where they are then.
      const rest = direct?.rest ?? words
      const cut = words.length - rest.length
      const params = {
        ...(to
          ? toTask(to, { ...message, words: rest, chips: shifted(message.chips, -cut) })
          : { ...toItself(message, other), about }),
        ...(reply ? { replyTo: replyToOf(reply, to?.task.chat.id ?? chat.id) } : {}),
      }
      const pick = other && next ? pickedOf({ ...next, account: other }) : picked
      if (other) setPicked(pick)
      if (!pressOnce()) return
      // It is empty at once, and what does not go comes back, to the same task as well.
      const typed = to && !direct ? `@${to.number} ${text}` : text
      const went = await sendAway(
        draftKey,
        { text: typed, reply, about: to ? null : about, to: to?.task.chat.id ?? null },
        (id) => client.write({ id, ...params }),
      )
      // It was for that turn, unless the user has chosen another one since.
      if (went && !to && !running && pick && sameDeep(readPick(draftKey), pick)) savePick(draftKey, null)
    } catch (error) {
      setProblem(messageOf(error))
    }
  }

  /** Answers the decision of the card, and says whether that went, so that the card keeps what is not sent yet. */
  const answer = async (words: string): Promise<boolean> => {
    if (!decision) return false
    setProblem(null)
    // Once it is answered, they write on where they were.
    writesOn(draftKey)
    try {
      await client.request('decision.answer', { id: decision.id, answer: words })
      return true
    } catch (error) {
      refused(messageOf(error))
      return false
    }
  }

  // ⌘L writes a message, also the answer of a folded card, ⌘. stops the agent, ⌘↓ goes to the latest message.
  const keys = useRef({
    ...{ running, stop: () => {}, latest: () => {}, folded, open: () => {} },
    ...{ whole, leaveWhole: () => {}, write: (_: boolean) => {} },
  })
  /** Brings the chat back from under the panel. */
  const leaveWhole = () => onWhole?.(false)
  useEffect(() => {
    const mac = (bridge?.platform ?? 'darwin') === 'darwin'
    const press = (event: KeyboardEvent) => {
      const {
        running,
        folded: cardFolded,
        latest,
        stop: stopIt,
        open,
        write,
        whole: overChat,
        leaveWhole,
      } = keys.current
      const key = taskKeyOf(shortcutOf(event, mac), {
        running,
        folded: cardFolded,
        inWords: hasWords(document.activeElement),
      })
      // Another chat can be on the screen beside this one, and a key is only for the one in front.
      if (!key || isOfShell(event, mac) || !isInFront(row.current)) return
      event.preventDefault()
      if (key === 'stop') return stopIt()
      /** The chat is under the panel while that lies over the whole window: it comes back first, then this happens. */
      const inChat = (then: () => void) => {
        if (!overChat) return then()
        leaveWhole()
        requestAnimationFrame(then)
      }
      if (key === 'latest') inChat(latest)
      else if (key === 'write') inChat(() => write(false))
      else
        inChat(() => {
          // A folded card opens first, so that its field can take the cursor once it shows, after what was kept in it.
          open()
          requestAnimationFrame(() => write(true))
        })
    }
    window.addEventListener('keydown', press, true)
    return () => window.removeEventListener('keydown', press, true)
  }, [])

  const readAttachment = useCallback(
    // Of a message on its way the engine does not have the files yet.
    async (id: string) => keptFile(id) ?? (await client.request('attachment.read', { id })),
    [client],
  )
  // The passwords and keys of the task, as the owner decided on 2026-12-10: the chat shows or copies one for a moment,
  // and the composer gives the task one as a chip. The values stay with the engine.
  const secrets = useMemo<SecretActions>(
    () => ({
      chatId: chat.id,
      reveal: (name) => client.request('secret.reveal', { chatId: chat.id, name }).then(({ value }) => value),
      where: (name) =>
        client
          .request('secret.list', { chatId: chat.id })
          .then((all) => all.find((secret) => secret.name === name)?.path ?? null),
    }),
    [client, chat.id],
  )
  // A secret is of the task that the message goes to, whose agent alone can read it.
  const givenTo = toMember?.task.chat.id ?? chat.id
  const giveSecret = useMemo(
    () => ({
      chatId: givenTo,
      add: (name: string, value: string) =>
        client
          .request('secret.add', { chatId: givenTo, name, value })
          .then((kept) => ({ name: kept.name, path: kept.path })),
    }),
    [client, givenTo],
  )
  /** What the composer needs for the files and folders of its chips: the engine looks at folders and keeps sent files. */
  const chips = useMemo(
    () => ({
      describe: (path: string) => client.request('folder.describe', { path }),
      readSent: (id: string) => client.request('attachment.read', { id }),
      onProblem: setProblem,
    }),
    [client],
  )
  // Where the files and folders are that the chat names, asked of the engine together and kept for the task, from the
  // first drawing of another task on. Each time the task may have changed its files, what was not there is looked for
  // again.
  const asking = useRef(client)
  asking.current = client
  const lastLocator = useRef<{ id: string; locator: Locator } | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is what makes it look again
  const locator = useMemo(() => {
    const id = task.workspace.id
    const last = lastLocator.current
    const next =
      last?.id === id
        ? last.locator.next()
        : new Locator((paths) => asking.current.request('workspace.locate', { id, paths }))
    lastLocator.current = { id, locator: next }
    return next
  }, [task.workspace.id, version])
  // Where the files of the tasks of a main chat are, each in its own workspace, for Show in Finder of what they showed.
  // Like that of this task, each looks again for what was not there once its task may have changed its files.
  const [memberLocators] = useState(() => new Map<string, { version: number; locator: Locator }>())
  const memberVersions = useMemo(
    () =>
      new Map(
        members.map(({ task: member }) => [
          member.workspace.id,
          filesVersion(knownOf(memberReads.get(member.chat.id) ?? NOT_READ)),
        ]),
      ),
    [members, memberReads],
  )
  const locatorOf = useCallback(
    (workspaceId: string) => {
      if (workspaceId === task.workspace.id) return locator
      const version = memberVersions.get(workspaceId) ?? 0
      const known = memberLocators.get(workspaceId)
      if (known?.version === version) return known.locator
      const made =
        known?.locator.next() ??
        new Locator((paths) => asking.current.request('workspace.locate', { id: workspaceId, paths }))
      memberLocators.set(workspaceId, { version, locator: made })
      return made
    },
    [locator, task.workspace.id, memberVersions, memberLocators],
  )
  // What was shown for the question, from the chat that asked it: this one, or a task's, of which its lines do not say
  // how much its agent did since.
  const asker = useChat(state, decision && decision.chatId !== chat.id ? decision.chatId : null)
  const askedOfTask = useMemo(() => knownOf(asker), [asker])
  const askedIn = decision ? (decision.chatId === chat.id ? known : askedOfTask) : null
  const showedFor = useMemo<ShownFor>(
    () => (decision && askedIn ? shownFor(askedIn, decision) : { files: [], page: null }),
    [decision, askedIn],
  )
  const askedPage = useMemo(() => (decision && askedIn ? pageOfQuestion(askedIn, decision) : null), [decision, askedIn])
  const askedWhere = decision ? (askerOf(decision.id)?.task.workspace.id ?? task.workspace.id) : task.workspace.id
  const readArtifact = useCallback(
    (name: string) =>
      client.request('artifact.read', { projectId: task.workspace.projectId, name, chatId: task.chat.id }),
    [client, task.workspace.projectId, task.chat.id],
  )
  // Where this task is, for the lines of the chat that say it went to another project, with Undo.
  const moving = useMemo(
    () => ({
      projectId: task.workspace.projectId,
      move: (projectId: string, tasks: readonly string[]) =>
        client.request('workspace.move', { id: task.workspace.id, projectId, tasks: [...tasks] }),
    }),
    [client, task.workspace.projectId, task.workspace.id],
  )

  /** Starts an answer to a point that the agent left to the user, after what is typed already. */
  const replyTo = useSteady((point: string) => {
    setText(`${text.trim() ? `${text.trimEnd()}\n` : ''}${point} — `)
    requestAnimationFrame(() => toBox())
  })

  /** Begins a reply to a message of the chat. The words that are typed already stay. */
  const beginReply = useSteady((quote: Quote) => {
    setReply(quote)
    setReplyGoes(null)
    requestAnimationFrame(() => toBox(false))
  })
  /**
   * Shows a quoted message that is not here: from before what is read of the chat, or of another task, like of the main
   * chat, in that task.
   */
  const openQuote = useSteady(async (quote: Quote) => {
    const from = data.chats.find(({ id }) => id === quote.chatId)
    if (!from) return
    showLater(quote)
    if (family.includes(from.id) && (quote.seq <= readOf(from.id).start || quote.at < (since ?? 0))) {
      await readBackTo(quote)
      // Drawn by then, it has shown. What a task said in the middle of its work is no line of its main chat.
      await new Promise((resolve) => setTimeout(resolve, 100))
      if (shownLater()?.seq !== quote.seq) return
    }
    if (from.id === chat.id) return showLater(null)
    onOpenTask(from.workspaceId, true)
  })

  /** Shows what the user wrote in the chat of Vecdo Bot, which that passed on to this task. */
  const openPassed = useSteady((passed: PassedOn) => {
    showLater(passed)
    onOpenBot?.()
  })

  /** Sends the answers that the user gave in a card, as one message of theirs, with the choice of the composer. */
  const answerLeft = useSteady(async (words: string, id: string, to?: ReplyTo) => {
    const sent = end.sending()
    await sendAnswer(client, chat, { next, where: 'below' }, { id, words, to })
    sent()
  })

  /** Sends the yes of the user to what Vecdo showed as left out, as a reply to exactly that. */
  const sayYes: SendsYes = useSteady(({ words, to }: SaysYes, id: string) => answerLeft(words, id, to))

  /** Ends what this task had left running, like a server. */
  const stopLeft: StopsLeft = useSteady((ids, data) => stopsLeft(client)(ids, data))

  /** What the last answer asks waits for the user, or goes on now with what its agent recommends. */
  const holdAsks: HoldsAsks = useSteady((what, turnId) => holdsAsks(client, chat.id)(what, turnId))

  /** Answers a question that waits, from the card of what the Decider left to the user. */
  const answerQuestion = useSteady(async (decisionId: string, answer: string) => {
    await client.request('decision.answer', { id: decisionId, answer })
  })

  /** Signs the account of the task in to an MCP server, by the name an agent gave it in its status. */
  const signIn = useSteady((name: string, signal: AbortSignal) =>
    signsIn(client, data.servers, chat.lastTurn?.accountId ?? next?.account.id ?? null)(name, signal),
  )

  /** Runs a command of an answer in the terminal of the task, which the panel shows. The user's own shell. */
  const runInTerminal = useSteady((command: string) => {
    const workspaceId = task.workspace.id
    const id = state.terminalOf(workspaceId)
    showInPanel('terminal')
    client
      .request('terminal.open', { id, workspaceId, cols: 100, rows: 30 })
      .then(() => client.request('terminal.write', { id, data: `${command.split('\n').join('\r')}\r` }))
      .catch((error: unknown) => setProblem(messageOf(error)))
  })

  const stop = useSteady(() => {
    const turn = chat.lastTurn
    if (turn) client.request('turn.stop', { id: turn.id }).catch((error: unknown) => setProblem(messageOf(error)))
  })
  /** Back to the end of the chat, which it follows again from there. */
  const toLatest = () => end.toEnd(lessMotion() ? 'auto' : 'smooth')
  keys.current = {
    ...{ running, stop, latest: toLatest, folded, open: () => fold(false) },
    ...{ whole, leaveWhole, write: toBox },
  }

  const openDiff = useSteady((file: TaskFile) => {
    // A file opened from the panel over the whole window shows beside the chat, so the panel goes back there first.
    if (whole) leaveWhole()
    setFiles((open) => (open.some((other) => isSameFile(other, file)) ? open : [...open, file]))
    setShownFile(file)
  })

  /** Shows a tool in the panel, also in place of a page. */
  function showInPanel(tool: Tool) {
    if (pages.shown !== null) onPages((now) => showPage(now, null))
    onPanel(showTool(panel, tool))
  }

  /**
   * Opens a page that an agent showed beside the chat, as a tab of the panel, which slides in with it when it was closed.
   * The chat stays where it is.
   */
  const openBeside = useSteady((page: PageTab | FileTab) => {
    onPages((now) => openPage(now, page))
    if (!panel.open) onPanel({ ...panel, open: true })
  })
  const previewAttachment = useSteady((preview: ChatPreview) => {
    const tab = attachmentTab(preview)
    if (tab) openBeside(tab)
  })
  const openFile = useSteady((file: TaskFile) => {
    if (task.workspace.archivedAt !== null || !isPreviewableFile(file.path)) return openDiff(file)
    openBeside({ name: `workspace:${fileKey(file)}`, title: lastName(file.path), kind: 'workspace', file })
  })
  /** The page shown in the open panel, whose card in the chat shows that it is open there. */
  const pageBeside = pages.list.find(({ name }) => name === pages.shown) ?? null

  // The folders of the task, and the other repositories of its project that it may change as well.
  const project = data.projects.find(({ id }) => id === task.workspace.projectId)
  /**
   * The folders of the task on the disk, its own first, each named after its repository, for the files and folders of
   * the steps of agents and the links of the chat.
   */
  const { path: ownPath, repositories } = task.workspace
  const projectPath = project?.path
  const places = useMemo<TaskPlace[]>(
    () => [
      { repository: null, path: ownPath, ...(projectPath === undefined ? {} : { name: lastName(projectPath) }) },
      ...repositories.map(({ repository, path }) => ({ repository, path, name: lastName(repository) })),
    ],
    [ownPath, projectPath, repositories],
  )
  /** A folder that a command worked in, shown open and lit among the files of the panel. */
  const [revealed, setRevealed] = useState<{ repository: string | null; path: string; at: number } | null>(null)
  const showFolder = useSteady((place: { repository: string | null; path: string }) => {
    showInPanel('files')
    setRevealed({ ...place, at: Date.now() })
  })

  const closeFile = (file: TaskFile) => {
    const rest = files.filter((other) => !isSameFile(other, file))
    setFiles(rest)
    if (isSameFile(shownFile, file)) setShownFile(rest.at(-1) ?? null)
  }

  // Each named after its repository, also the task's own, while the project may be named after its product.
  const folders = foldersOf(project ? lastName(project.path) : 'This task', task.workspace.repositories)
  const others = (project?.repositories ?? []).filter(
    (path) => !task.workspace.repositories.some(({ repository }) => repository === path),
  )
  const also = (repository: string) => {
    setProblem(null)
    client
      .request('workspace.addRepository', { id: task.workspace.id, repository })
      .catch((error: unknown) => setProblem(messageOf(error)))
  }

  const canGoOn = isCutOff(chat) || (chat.status === 'paused' && onResume !== undefined)
  const goOn = useSteady(() => {
    // A paused task goes on with what it waited for, which a message of the user would not bring back.
    if (!isCutOff(chat)) return onResume?.(chat.id)
    setProblem(null)
    say(CONTINUE).catch((error: unknown) => setProblem(messageOf(error)))
  })
  // The user takes back that the work here is over, or marks it as done: that goes, and the keys stay where they write.
  const undoEnough = useSteady(async () => {
    await client.request('chat.enough', { id: chat.id, on: false })
    backToBox()
  })
  const rounds = useMemo(() => running && inRounds(blocks), [running, blocks])
  const markable = task.workspace.archivedAt === null && canEnd(chat, { rounds, led: onOpenBot !== undefined })
  const onMark = useSteady(() => {
    // The line of the chat that says it has Undo, and stands at its end: that shows, unless they moved since.
    const shows = end.sending()
    return () => {
      shows()
      backToBox()
    }
  })
  const marks = { chatId: chat.id, title: chat.title, onPress: onMark }
  // biome-ignore lint/correctness/useExhaustiveDependencies: of `marks` only these change
  const markDone = useMemo(() => (markable ? <MarkDone {...marks} here /> : null), [markable, chat.id, chat.title])
  const saysOfDocs = useSteady<Parameters<SaysOfDocs>, Promise<void>>(async (answer, asked) => {
    await client.request('chat.docs', { id: chat.id, answer, asked })
    // The line goes, and the keys stay where the user writes.
    backToBox()
  })
  /** It goes on although they had stopped it, because they say so to the question about it. */
  const goOnNow = async () => {
    const { goOn: asks } = chat
    const how = asks && goesOnHow(asks, chat).by
    if (how === 'followUp' && asks?.followUp) await client.request('followup.start', { id: asks.followUp })
    else if (how === 'resume' && onResume) onResume(chat.id)
    else if (how === 'opens') await undoEnough()
    else await say(CONTINUE)
  }
  // What the chat is given stays the same, so that a letter in the composer draws nothing of it.
  const openTask = useSteady((workspaceId: string) => onOpenTask(workspaceId))
  const openSkill = useSteady(onOpenSkill)
  /** The user goes to answer the question of a line: a folded card opens. */
  const goToQuestion = useSteady((order: number) => {
    setShown(order)
    fold(false)
  })
  const followNoMore = useCallback(() => end.leave(), [end])
  /** Shows what waits for the user here: the card of a question, else what the last answer asks, from its beginning. */
  function showQuestion() {
    setShownFile(null)
    if (decision) return goToQuestion(0)
    requestAnimationFrame(() => {
      const card = [...(end.scroller.current?.querySelectorAll<HTMLElement>('[data-left]') ?? [])].at(-1)
      // One that asks nothing is where they write next.
      if (!card) return toBox(false)
      followNoMore()
      card.scrollIntoView?.({ block: 'start' })
    })
  }

  // An archived task has no folder to look into until it is restored.
  const panelOpen = panel.open && task.workspace.archivedAt === null
  useKeysBack({
    on: (panelOpen || tucked) && (panel.shown === 'terminal' || panel.shown === 'browser'),
    beside: true,
  })
  /** The task of this page, and whether the panel was open already when it came: then nobody opened it here. */
  const came = useRef({ task: task.workspace.id, withPanel: panel.open })
  if (came.current.task !== task.workspace.id) came.current = { task: task.workspace.id, withPanel: panel.open }
  else if (!panel.open && !tucked) came.current.withPanel = false
  const width = panelWidth(chosenWidth, pageBeside !== null || panel.shown === 'browser', room, windowWidth)
  const chooseWidth = (chosen: number | null) => {
    setChosenWidth(chosen)
    keepPanelWidth(chosen)
  }

  const wholeNow = Boolean(whole) && panelOpen
  /**
   * What the panel does in the chat, like Message and Answer of the tasks of a main chat: over the whole window the panel
   * goes back beside the chat first, so that it is seen, and the composer can take the keys once it shows.
   */
  const inSight = (then: () => void) => {
    if (!wholeNow) return then()
    leaveWhole()
    requestAnimationFrame(then)
  }
  // The keys stay in reach: from the chat, which goes under the panel, they go to the button that brings it back.
  useLayoutEffect(() => {
    if (wholeNow && chatView.current?.contains(document.activeElement))
      row.current?.querySelector<HTMLElement>('[data-whole-toggle]')?.focus()
  }, [wholeNow])
  const view = (
    <TaskFiles places={places} preview={task.workspace.archivedAt === null ? previewAttachment : null}>
      <div
        ref={row}
        className={styles.beside}
        data-whole={wholeNow || undefined}
        style={{ '--panel-width': `${width}px` } as CSSProperties}
      >
        <div ref={chatView} className={styles.view} aria-hidden={wholeNow || undefined}>
          {tabBar}

          <div className={styles.body}>
            <div className={styles.task}>
              {files.length > 0 && (
                <div className={styles.views} role="tablist">
                  <ViewTab
                    icon={iconChat}
                    name="Chat"
                    selected={shownFile === null}
                    onSelect={() => setShownFile(null)}
                  />
                  {files.map((file) => (
                    <ViewTab
                      key={fileKey(file)}
                      icon={iconFile}
                      name={lastName(file.path)}
                      selected={isSameFile(shownFile, file)}
                      title={file.repository ? `${file.path} in ${lastName(file.repository)}` : file.path}
                      onSelect={() => setShownFile(file)}
                      onClose={() => closeFile(file)}
                    />
                  ))}
                </div>
              )}
              {shownFile !== null && (
                <DiffView
                  state={state}
                  workspaceId={task.workspace.id}
                  repository={shownFile.repository}
                  path={shownFile.path}
                  version={version}
                  onAsk={(lines) => setAbout(lines)}
                  onPreview={task.workspace.archivedAt === null ? openFile : undefined}
                />
              )}
              {onOpenBot && !lead && shownFile === null && (
                <div className={styles.partOf} data-bot="led">
                  <BotMark />
                  <span className={styles.partText}>
                    Led by <b className={styles.partLead}>Vecdo Bot</b>, which watches it and may write to it.{' '}
                    {botAnswers}
                  </span>
                  <button type="button" className={styles.partOpen} onClick={onOpenBot}>
                    Open Vecdo Bot
                  </button>
                </div>
              )}
              {lead && shownFile === null && (
                <div className={styles.partOf}>
                  {ownNumber !== undefined && <span className={styles.partNumber}>{ownNumber}</span>}
                  <span className={styles.partText}>
                    Part of <b className={styles.partLead}>{lead.chat.title}</b>. Its questions and messages are there
                    too, in order with the other tasks.
                  </span>
                  <button type="button" className={styles.partOpen} onClick={() => onOpenTask(lead.workspace.id)}>
                    Open the main chat
                  </button>
                </div>
              )}
              <div
                ref={end.box}
                className={shownFile === null ? styles.scroll : styles.hidden}
                onScroll={(event) => {
                  if (end.scrolled(event)) readAhead()
                }}
              >
                <Earlier key={chat.id} more={since !== null} {...earlier} onRead={readEarlier} />
                <KeepsPlace box={end.scroller} of={chat.id} first={shownBlocks[0]?.key}>
                  <Conversation
                    blocks={withSending}
                    nameOf={nameOf}
                    turn={turn}
                    jobs={turn ? jobs : null}
                    onStop={stop}
                    folder={task.workspace.path}
                    computer={project?.computer ?? false}
                    onContinue={canGoOn ? goOn : null}
                    lined={chat.lined ?? null}
                    onRun={runInTerminal}
                    onReply={replyTo}
                    places={places}
                    onOpenFile={openFile}
                    onShowFolder={showFolder}
                    locator={locator}
                    readAttachment={readAttachment}
                    readArtifact={readArtifact}
                    decider={decider}
                    fromTerminal={data.fromTerminal}
                    byBot={data.byBot}
                    answered={answered}
                    onArtifact={openBeside}
                    beside={panelOpen ? (pageBeside?.name ?? null) : null}
                    onOpenTask={openTask}
                    tasksOfBot={tasksOfBot}
                    onQuestion={goToQuestion}
                    locatorOf={locatorOf}
                    onAnswers={answerLeft}
                    onAnswerQuestion={answerQuestion}
                    onSignIn={signIn}
                    secrets={secrets}
                    skills={data.skills}
                    onOpenSkill={openSkill}
                    limitCard={limitCard !== null && saysOfKey(limitCard, chat.id)}
                    chatId={chat.id}
                    // While a question waits, its card stands where the composer is, and nothing goes in an archived task.
                    onReplyTo={asks || task.workspace.archivedAt !== null ? undefined : beginReply}
                    onQuote={openQuote}
                    onPassed={onOpenBot ? openPassed : undefined}
                    onYes={task.workspace.archivedAt === null ? sayYes : undefined}
                    onStopLeft={stopLeft}
                    onUndoEnough={chat.enough && task.workspace.archivedAt === null ? undoEnough : null}
                    markDone={markDone}
                    docs={task.workspace.archivedAt === null ? (chat.docs ?? null) : null}
                    onDocs={saysOfDocs}
                    onJump={followNoMore}
                    goesOn={stateOf(chat).goesOn ?? null}
                    stays={stateOf(chat).stays ?? null}
                    onHold={task.workspace.archivedAt === null ? holdAsks : undefined}
                    newLine={news.inChat}
                    pulls={chat.pulls}
                  />
                </KeepsPlace>
                {readProblem && <p className={styles.problem}>{readProblem}</p>}
              </div>

              <div className={shownFile === null ? styles.dockUnderChat : styles.dock}>
                {way && shownFile === null && (
                  <WayButton
                    way={way}
                    working={['works', 'needs'].includes(markOf(chat))}
                    waiting={stateOf(chat).is === 'needs'}
                    colour={workingColour}
                    onNew={news.go}
                    onEnd={news.toEnd}
                  />
                )}
                {decision && (
                  <DecisionCard
                    key={decision.id}
                    decision={decision}
                    account={nameOf(decision.accountId).name}
                    task={(() => {
                      const asker = askerOf(decision.id)
                      return asker ? `${asker.number} · ${asker.task.chat.title}` : chat.title
                    })()}
                    position={at + 1}
                    count={decisions.length}
                    onMove={(step) => setShown((at + step + decisions.length) % decisions.length)}
                    onAnswer={answer}
                    folder={task.workspace.path}
                    decider={adviceForDecision(data.deciderRuns, shownBlocks, decision.id)}
                    folded={folded}
                    onFold={fold}
                    // The Stop of the bar under the open card, which the folded line stands in for.
                    onStop={!boxStays && chat.lastTurn?.status === 'running' ? stop : null}
                    shown={showedFor.files}
                    page={askedPage}
                    onPage={(page) => {
                      // A page of a task of a main chat is of the project of that task.
                      const asker = askerOf(decision.id)
                      const { workspace, chat: from } = asker?.task ?? {}
                      openBeside({ ...page, ...(from ? { projectId: workspace?.projectId, chatId: from.id } : {}) })
                    }}
                    read={readAttachment}
                    locator={locatorOf(askedWhere)}
                    handOver={handOver?.(askerOf(decision.id)?.task ?? task) ?? null}
                  />
                )}
                {task.workspace.archivedAt !== null ? (
                  <ArchivedBar
                    at={task.workspace.archivedAt}
                    onRestore={() =>
                      client.request('workspace.restore', { id: task.workspace.id }).then(
                        () => undefined,
                        (error: unknown) => setProblem(messageOf(error)),
                      )
                    }
                  />
                ) : asks ? (
                  // While a decision waits, it is answered in its card, also in the user's own words. Folded, the card
                  // is one line, with Stop the task in it, and nothing else stands here.
                  folded ? null : (
                    <div className={styles.waits}>
                      <span>The composer comes back once you answer.</span>
                      {/* The chat says it waits, but its turn still runs. */}
                      {chat.lastTurn?.status === 'running' && (
                        <button type="button" className={styles.waitsStop} onClick={stop}>
                          Stop the task
                        </button>
                      )}
                    </div>
                  )
                ) : (
                  <>
                    {limitCard && data.settings && (
                      <LimitCard
                        key={moveKey}
                        state={state}
                        settings={data.settings}
                        move={limitCard}
                        onClose={() => setMovedAway(moveKey)}
                      />
                    )}
                    {chat.goOn && (
                      <GoOnCard
                        key={chat.goOn.at}
                        goOn={chat.goOn}
                        chat={chat}
                        onGoOn={goOnNow}
                        onLeave={async () => {
                          await client.request('chat.enough', { id: chat.id, on: true, asked: chat.goOn?.at })
                        }}
                      />
                    )}
                    {works && next && chat.lastTurn && picked && later !== pickKey && differs(picked, working) && (
                      <SwitchBar
                        key={pickKey}
                        choice={next}
                        onLater={() => setLater(pickKey)}
                        onSwitch={async () => {
                          const { account, model, effort } = next
                          const id = chat.lastTurn?.id ?? ''
                          setProblem(null)
                          try {
                            await client.request('turn.switch', { id, accountId: account.id, model, effort })
                          } catch (error) {
                            setProblem(messageOf(error))
                            throw error
                          }
                        }}
                      />
                    )}
                    {task.workspace.copy && project && !project.computer && !running && chat.lastTurn && (
                      <PutInFolder
                        key={chat.lastTurn.id}
                        client={client}
                        workspaceId={task.workspace.id}
                        project={project}
                      />
                    )}
                    <Composer
                      text={text}
                      onText={setText}
                      draftKey={draftKey}
                      whose={chat.title}
                      placeholder={
                        toMember
                          ? `Tell task ${toMember.number} what to do`
                          : `${running ? 'Tell it more while it works' : 'Add a follow-up'}${members.length > 0 ? ', or @ and the number of a task' : ''}`
                      }
                      account={next?.account ?? null}
                      model={next ? modelName(next.account, next.model) : null}
                      effort={next?.effort ? EFFORT_NAMES[next.effort] : null}
                      left={left}
                      age={next ? usageAge(next.account, next.model) : null}
                      low={next ? isLow(next.account, next.model) : false}
                      running={running}
                      onSend={() => void send()}
                      onStop={stop}
                      permission={<PermissionChip project={project ?? null} chatId={chat.id} />}
                      enough={
                        // Who writes what they want does not end it: Send comes beside Stop then, and takes its place.
                        // Over a file that covers the chat the window says it, because its line is out of sight.
                        !(running && text.trim()) &&
                        markable && <MarkDone look="icon" {...marks} here={shownFile === null} />
                      }
                      mentions={mentions}
                      to={
                        members.length > 0
                          ? {
                              label: toMember?.task.chat.title ?? (twoChats ? chat.title : 'Main chat'),
                              number: toMember?.number ?? null,
                              onChoose: (anchor) => {
                                toAnchor.current = anchor
                                setChoosingTo(!choosingTo)
                              },
                            }
                          : undefined
                      }
                      chips={chips}
                      secrets={giveSecret}
                      reply={reply ? { quote: reply, onRemove: () => setReply(null) } : undefined}
                      reference={
                        about
                          ? {
                              label: `${about.path.split('/').at(-1)} ${about.from}–${about.to}`,
                              onRemove: () => setAbout(null),
                            }
                          : undefined
                      }
                      bounces={bounces}
                      limits={
                        next && data.settings
                          ? {
                              model: next.model,
                              context: chat.context,
                              accounts: data.accounts,
                              settings: data.settings,
                              spent: () => spentWithKeys(client, task.workspace.id),
                              onSendWith: (other) => void send(other),
                            }
                          : undefined
                      }
                      picker={
                        data.settings
                          ? {
                              accounts: data.accounts,
                              settings: data.settings,
                              choice: next,
                              onChoose: (choice) => {
                                setPicked(pickedOf(choice))
                                setProblem(null)
                              },
                              onAddAccount,
                              onOrder: (order, chosen) =>
                                void client
                                  .request('settings.set', chosen ? { menuModels: order } : { modelOrder: order })
                                  .catch((error: unknown) => setProblem(messageOf(error))),
                            }
                          : undefined
                      }
                    />
                  </>
                )}
                {(problem ?? notSent) && (
                  <p className={styles.problem} role="alert">
                    {problem ?? notSent}
                  </p>
                )}
                {choosingTo && (
                  <Menu
                    anchor={toAnchor}
                    width={300}
                    sections={[
                      {
                        key: 'main',
                        searched: false,
                        rows: [
                          {
                            key: 'main',
                            name: 'Main chat',
                            detail: 'its own agent',
                            selected: toMember === null,
                            onPick: () => chooseTo(null),
                          },
                        ],
                      },
                      {
                        key: 'tasks',
                        heading: 'Or one of its tasks',
                        searched: false,
                        rows: members.map((member) => ({
                          key: member.task.workspace.id,
                          name: `${member.number} · ${member.task.chat.title}`,
                          detail: NAME_OF_MARK[markOf(member.task.chat)],
                          selected: toMember === member,
                          onPick: () => chooseTo(member.task.workspace.id),
                        })),
                      },
                    ]}
                    onClose={() => setChoosingTo(false)}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
        {panelOpen && !wholeNow && (
          <PanelEdge
            row={row}
            width={width}
            most={panelMost(room)}
            onResizing={setResizing}
            onWidth={chooseWidth}
            onReset={() => chooseWidth(null)}
          />
        )}
        <Slide
          open={panelOpen}
          side="right"
          width="var(--panel-width)"
          still={resizing}
          whole={wholeNow}
          keeps={tucked}
        >
          <ToolPanel
            whole={wholeNow && whole}
            onWhole={onWhole}
            news={wholeNews}
            state={state}
            workspaceId={task.workspace.id}
            projectId={task.workspace.projectId}
            chatId={task.chat.id}
            {...{ folders, others, version, panel, onPanel, pages, onPages, mac }}
            byUser={!came.current.withPanel}
            revealed={revealed}
            checks={lastChecks(told)}
            opened={shownFile}
            onOpen={openDiff}
            onPreview={openFile}
            onAlso={also}
            busy={running || decision !== null}
            onAskAgent={say}
            tasks={
              members.length > 0
                ? {
                    count: members.length,
                    view: (
                      <TasksTool
                        members={members}
                        questions={questions}
                        pages={[
                          { client, chatId: chat.id, member: null, start, events },
                          ...members.map((member) => {
                            const { start: from, events: ofIt } = memberReads.get(member.task.chat.id) ?? NOT_READ
                            return { client, chatId: member.task.chat.id, member, start: from, events: ofIt }
                          }),
                        ]}
                        doing={doingOf(members, lines)}
                        onOpen={openTask}
                        onMessage={(member) => {
                          chooseTo(member.task.workspace.id)
                          inSight(() => toBox(false))
                        }}
                        onStop={(member) => {
                          const turn = member.task.chat.lastTurn
                          if (turn?.status === 'running')
                            client
                              .request('turn.stop', { id: turn.id })
                              .catch((error: unknown) => setProblem(messageOf(error)))
                        }}
                        onAnswer={(order) => {
                          setShown(order)
                          fold(false)
                          inSight(toLatest)
                        }}
                        onPlan={openBeside}
                      />
                    ),
                  }
                : undefined
            }
          />
        </Slide>
      </div>
    </TaskFiles>
  )
  return <Moving value={task.workspace.archivedAt === null ? moving : null}>{view}</Moving>
}

/** What each task of a main chat does now or said last, for its card in the panel. */
function doingOf(members: Member[], lines: ReturnType<typeof familyLines>): ReadonlyMap<string, string> {
  return new Map(
    members.map(({ task: member, number }) => {
      if (member.chat.status === 'running') return [member.workspace.id, todoOf(member.chat)?.text ?? 'Working on it']
      const said = lines.findLast((line) => line.member === number && line.kind === 'said')
      const first = said?.kind === 'said' ? said.text.split('\n').find((part) => part.trim()) : undefined
      return [member.workspace.id, first?.replace(/[#*`>_]/g, '').trim() ?? '']
    }),
  )
}

/**
 * Instead of the composer, in a task that is archived: since when, what was kept, and Restore, which brings its folder
 * back so that it can go on.
 */
function ArchivedBar({ at, onRestore }: { at: number; onRestore: () => Promise<void> }) {
  const [restoring, setRestoring] = useState(false)
  const day = new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return (
    <div className={styles.archived}>
      <span className={styles.archivedText}>
        Archived on {day}. Its folder was removed to free the disk; its chat, branch and changes are kept.
      </span>
      <Button
        disabled={restoring}
        onClick={() => {
          setRestoring(true)
          void onRestore().finally(() => setRestoring(false))
        }}
      >
        {restoring ? 'Restoring…' : 'Restore'}
      </Button>
    </div>
  )
}
