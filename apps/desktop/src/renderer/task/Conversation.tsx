import {
  type Account,
  type ArtifactKind,
  type Attachment,
  askingPart,
  atTime,
  type DeciderRun,
  type Decision,
  type DocsOffer,
  EFFORT_NAMES,
  type GoesOn,
  type Job,
  type Lined,
  letDoLine,
  linedWords,
  mayContinue,
  type News,
  type PassedOn,
  pausedBy,
  problemsIn,
  type Quote,
  type Reference,
  type SharedFolder,
  type StatusKind,
  stoppedBy,
  type TaskPull,
  type TextChip,
  type WaitsYours,
  type Worked,
  waitsWords,
  workedUntil,
} from '@vecdo/protocol'
import {
  createContext,
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { shortPath } from '../../shared/paths.ts'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconClock from '../assets/icon-clock-12.svg'
import iconCopy from '../assets/icon-copy.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconFileThere from '../assets/icon-file-linked-14.svg'
import iconFolder from '../assets/icon-folder-14.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconMic from '../assets/icon-mic.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import iconSkill from '../assets/icon-skill.svg'
import iconZap from '../assets/icon-zap-12.svg'
import { AppAskedLine } from '../bot/AppAskedLine.tsx'
import { InsteadLine } from '../bot/AsideList.tsx'
import { asideTitle, insteadWords } from '../bot/aside.ts'
import { BotAnswered } from '../bot/BotSays.tsx'
import { EverythingCard, EverythingLine } from '../bot/Everything.tsx'
import { isAboutAll } from '../bot/everything.ts'
import { GoalSaidLine, StuckGoals } from '../bot/GoalSaid.tsx'
import { withStuckTogether } from '../bot/goals.ts'
import { HandedLine } from '../bot/HandedLine.tsx'
import { LeadCard } from '../bot/LeadCard.tsx'
import { LearnedLine } from '../bot/LearnedLine.tsx'
import { LendCard } from '../bot/LendCard.tsx'
import { PreparedCard } from '../bot/PreparedCard.tsx'
import { BOT_NAME, BY_THE_BOT } from '../bot/plan.ts'
import { RenamedLine } from '../bot/RenamedLine.tsx'
import { SwitchedLine } from '../bot/SwitchedLine.tsx'
import { placeFacts, sizeOf } from '../composer/attachments.ts'
import { keptFile, shownOf } from '../composer/chips.ts'
import { DeciderAnswer, DeciderMessage } from '../decider/DeciderAnswer.tsx'
import { MergeCard } from '../decider/MergeCard.tsx'
import { runOfDecision, runOfMessage } from '../decider/plan.ts'
import type { Rate } from '../decider/Rating.tsx'
import { countedOnce, FROM_TERMINAL, inOwnWords, isPermission } from '../decisions/plan.ts'
import { bridge } from '../engine.ts'
import { modelName } from '../new-conversation/plan.ts'
import type { TaskFile } from '../panel/files.ts'
import type { PageTab } from '../panel/pages.ts'
import type { MenuRow } from '../parts/Menu.tsx'
import { useOptionKey } from '../parts/optionKey.ts'
import { PixelV, StillV } from '../parts/PixelV.tsx'
import { AccountTile, Button, Icon } from '../parts/parts.tsx'
import { usePicture } from '../parts/picture.ts'
import { QuoteLine } from '../parts/QuoteLine.tsx'
import type { StopsLeft } from '../parts/StopLeft.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import type { AnswerLead } from '../parts/TaskNames.tsx'
import { type MarkTone, markOf as markOfTask, NAME_OF_MARK, standsWords, toneOfMark } from '../parts/task-marks.ts'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import { type Origin, Viewer } from '../parts/Viewer.tsx'
import { kindOfFile } from '../parts/viewer.ts'
import type { Member } from '../shell/lead.ts'
import { keysOf } from '../shell/shortcuts.ts'
import { useAtEnd } from './at-end.ts'
import { BackupLine } from './BackupLine.tsx'
import { CheckMark } from './CheckMark.tsx'
import { ChipWords, named } from './ChipWords.tsx'
import styles from './Conversation.module.css'
import {
  blocksOfElement,
  type ChipPlaces,
  copiedOfBlocks,
  copySelection,
  markdownOf,
  statusBlocks,
  statusIn,
} from './copying.ts'
import { DeliveredList } from './Delivered.tsx'
import { DockerLine } from './DockerLine.tsx'
import { DocsLine, type SaysOfDocs } from './Docs.tsx'
import { DoneLine } from './DoneLine.tsx'
import { type HandedOver, markdownOfHandedOver } from './delivered.ts'
import { EnoughLine } from './Enough.tsx'
import { ENDS_WITH_IT, lastEnough, STAYS_ENDED, whatIsLeft } from './enough.ts'
import { FollowUpCard } from './FollowUpCard.tsx'
import type { FamilyLine } from './family.ts'
import { useFileViewer } from './file-preview.ts'
import { WentOnLine } from './GoesOn.tsx'
import { type HoldsAsks, LeftCard, type SignsIn } from './LeftCard.tsx'
import { LeftLine } from './LeftLine.tsx'
import type { SendsAnswers } from './left.ts'
import { type Kept, keptOf, useKept } from './left-answers.ts'
import { Linked, Markdown, WebLink } from './Markdown.tsx'
import { MovedLine } from './MovedLine.tsx'
import { NewLine } from './NewLine.tsx'
import { withLine } from './new-part.ts'
import { PagePreview } from './PagePreview.tsx'
import { PassedWords } from './PassedWords.tsx'
import { copyOfPermission, PermissionAnswer } from './Permission.tsx'
import { PreferenceLine } from './PreferenceLine.tsx'
import type { Locator } from './paths.ts'
import { type ChatLinks, REVEAL_LABEL, useLocated, useOnDisk, useWhereOf } from './places.tsx'
import { onShowLater, partOf, placeOf, quoteOfBlock, showLater, shownLater } from './replies.ts'
import { type SecretActions, SecretCard } from './Secret.tsx'
import { SelectionReply } from './SelectionReply.tsx'
import { ShownFiles } from './ShownFiles.tsx'
import { DidLine, StepsCard } from './StepsCard.tsx'
import { fileOfStep, folderOfStep, type PlaceInTask, type TaskPlace } from './steps.ts'
import type { SendsYes } from './steps-card.ts'
import {
  type Added,
  type AnswerBlock,
  activityLine,
  answerWords,
  type Block,
  checksIn,
  checksLook,
  checksWaitLine,
  checkWords,
  currentThought,
  dockerWait,
  doingLine,
  elapsed,
  hasFailed,
  isOwnWords,
  JUST_NOW_MS,
  notRunNote,
  sentAt,
  skillLine,
  stepsOf,
  stepVerb,
  type ToolStep,
  thoughtsNow,
  thoughtText,
  timeOfDay,
  timesOf,
  withAnswersTogether,
  withoutFolder,
  workedFor,
} from './transcript.ts'
import { UnreadLine } from './UnreadLine.tsx'
import type { LineInChat } from './useNewPart.ts'
import { AboutAnswer, QuietWakes, toldOf } from './WakeFold.tsx'
import { VecdoLine, WakeLine } from './WakeLine.tsx'
import { type Lead, type Wake, withWakesFolded } from './wakes.ts'
import { rangeOf } from './words-in.ts'

/** The same while a chat folds no wake-ups. */
const NO_LEADS: ReadonlyMap<string, Lead> = new Map()
/** The same list while a chat has no answer from the terminal, so that nothing is made again for it. */
const NO_DECISIONS: Decision[] = []
/** The same while nothing was answered in a chat, or its decisions have not come yet. */
const NONE_ANSWERED: ReadonlyMap<string, Decision> = new Map()
/** The same while the user opened no line of a chat. */
const NOTHING_OPENED: ReadonlySet<string> = new Set()
const NONE_WAITS: ReadonlySet<string> = new Set()

/** The name of an account, also of one that was removed. */
export type NameOf = (accountId: string) => { name: string; account: Account | null }

/**
 * The turn that runs now, see `Conversation`. `id`: whose checks may wait for their turn. `label`: what goes on there, in
 * place of what its agent does.
 */
type RunningTurn = {
  id?: string
  worked: Worked
  waiting: boolean
  colour: string
  label?: string
  waitsFor?: string
  /** That nothing moves in it any more although it runs, in the words of the engine: no clock and no light runs then. */
  stuck?: string
  todo?: boolean
}

/**
 * The blocks of a chat, as screen 1 draws them. All that it is given stays the same while nothing of the chat changes, so
 * that a letter in the composer, or news of another task, draws nothing of it (`chat-redraws.test.ts`).
 */
export const Conversation = memo(function Conversation({
  blocks,
  nameOf,
  turn,
  jobs = null,
  onStop,
  folder,
  computer = false,
  onContinue,
  lined = null,
  onRun,
  onReply,
  places = [],
  onOpenFile,
  onShowFolder,
  locator = null,
  readAttachment,
  readArtifact,
  decider,
  fromTerminal = NO_DECISIONS,
  byBot = NO_DECISIONS,
  answered = NONE_ANSWERED,
  onArtifact,
  beside = null,
  onOpenTask,
  tasksOfBot = false,
  onQuestion,
  locatorOf,
  onAnswers,
  onAnswerQuestion,
  onSignIn,
  foldsWakes = false,
  secrets = null,
  skills = null,
  onOpenSkill,
  limitCard = false,
  onRef,
  chatId = '',
  agent,
  onReplyTo,
  onQuote,
  onPassed,
  onYes,
  onStopLeft,
  onUndoEnough = null,
  markDone = null,
  docs = null,
  onDocs,
  onJump,
  goesOn = null,
  stays = null,
  onHold,
  newLine = null,
  waiting = NONE_WAITS,
  pulls,
}: {
  blocks: Block[]
  nameOf: NameOf
  /**
   * The turn that runs now, how long it has really worked, whether it waits for the user, and the colour of the agent
   * that runs it. `waitsFor`: what stands there while it waits for somebody else. `null` when none runs.
   */
  turn: RunningTurn | null
  /** What the agent of the running turn runs in the background, and whether the turn waits for it. */
  jobs?: { jobs: Job[]; waiting: boolean } | null
  /** Stops the turn that runs, with what it runs in the background. */
  onStop?: () => void
  /** The folder of the task, which commands show without. */
  folder: string | null
  /** A chat of This computer, whose Undo puts back only the files of its own folder. */
  computer?: boolean
  /** Goes on with a turn that was cut off. `null` when the last turn was not. */
  onContinue: (() => void) | null
  /** While the task waits for its turn to go on by itself: where it is in that line. */
  lined?: Lined | null
  /** Runs a command of an answer in the terminal of the task. */
  onRun?: (command: string) => void
  /** Starts an answer to a point that the user decides, from the status at the end of an answer. */
  onReply?: (point: string) => void
  /** The folders of the task on the disk, its own first, so that the files and folders of its steps can be shown. */
  places?: TaskPlace[]
  /** Opens a file that a step read or edited beside the chat. */
  onOpenFile?: (file: TaskFile) => void
  /** Shows a folder that a command worked in among the files of the task. */
  onShowFolder?: (place: PlaceInTask) => void
  /** Where the files and folders are that the answers name, so that they open a menu, and the originals of files. */
  locator?: Locator | null
  /** The content of a file of a message, for its picture. */
  readAttachment?: (id: string) => Promise<{ mediaType: string; data: string }>
  /** A page that an agent showed, to show it live in the chat. */
  readArtifact?: (name: string) => Promise<{ kind: ArtifactKind; text: string }>
  /** What the Decider thought in this chat, and how the user rates it. */
  decider?: { chatId: string; runs: DeciderRun[]; onRate: Rate }
  /** The decisions that were answered with `vecdo` in a terminal, whose answers here say so. */
  fromTerminal?: Decision[]
  /** Those that Vecdo Bot answered in the user's place, with why. */
  byBot?: Decision[]
  /** The answered decisions of the chat and of its tasks, by their id, so that a permission says what was allowed. */
  answered?: ReadonlyMap<string, Decision>
  /** Opens a page that the agent showed beside the chat, as a tab of the tool panel. */
  onArtifact?: (artifact: PageTab) => void
  /** The name of the page that the open panel shows beside the chat, whose card here says so. */
  beside?: string | null
  /** In a main chat: opens one of its tasks by itself. */
  onOpenTask?: (workspaceId: string) => void
  /** In a main chat: whether Vecdo Bot manages its tasks now, not the chat. */
  tasksOfBot?: boolean
  /** In a main chat: shows the question at this place among those that wait, above the composer. */
  onQuestion?: (order: number) => void
  /** In a main chat: where the files of one of its tasks are, by its workspace, for Show in Finder. */
  locatorOf?: (workspaceId: string) => Locator
  /** Sends the answers given in a card of what was left to the user, as one message with this id. */
  onAnswers?: SendsAnswers | undefined
  /** Answers a question that waits, from the card of what the Decider left to the user. */
  onAnswerQuestion?: ((decisionId: string, answer: string) => Promise<void>) | undefined
  /** Signs the login of the task in to an MCP server, by its name, for a point that asks only that. */
  onSignIn?: SignsIn | undefined
  /** The times that Vecdo woke the chat and there was nothing to tell the user stand behind one line. */
  foldsWakes?: boolean
  /** What the chat does with the secrets of its task: shows or copies one for a moment. */
  secrets?: SecretActions | null
  /** The skills of the user, whose description shows on the line of a skill that the agent used. */
  skills?: { name: string; description: string }[] | null
  /** Opens a skill that the agent used in Settings › MCP and skills. */
  onOpenSkill?: (name: string) => void
  /** The card above the composer says why the chat does not go on after a limit, so its note does not say it once more. */
  limitCard?: boolean
  /** Opens what the user picked with "@" or "/" in a message to Vecdo Bot. */
  onRef?: (ref: Reference) => void
  /** Which chat it is, for replies to its messages. */
  chatId?: string
  /** What its agent is called in a quote, like Vecdo Bot. */
  agent?: string
  /** Begins a reply to a message, or to the words of it that are selected. Without it, like in an archived task, none. */
  onReplyTo?: ((quote: Quote) => void) | undefined
  /** Shows a quoted message that is not among these blocks, like one of another task. */
  onQuote?: (quote: Quote) => void
  /** Shows what the user wrote in the chat of Vecdo Bot, where that passed it on to this task. */
  onPassed?: ((passed: PassedOn) => void) | undefined
  /** Sends the yes of the user to what Vecdo shows as left out. Without it, like in an archived task, none. */
  onYes?: SendsYes | undefined
  /** Ends what the task had left running, like a server. */
  onStopLeft?: StopsLeft | undefined
  /** Takes back that the user ended the work here, or lets it rest. `null` while that does not hold. */
  onUndoEnough?: (() => Promise<void>) | null
  /** The button that marks the task as done, for the card that says what is left. `null` where that means nothing. */
  markDone?: ReactNode
  /** The documents of the project that its finished work left behind, which it offers once at its end. */
  docs?: DocsOffer | null
  onDocs?: SaysOfDocs
  /** The chat is about to show a message further up, so that it follows its end no longer. */
  onJump?: () => void
  /** When the task goes on without the user, with what its last answer asks (`TaskState.goesOn`), and what holds that. */
  goesOn?: GoesOn | null
  /** What of it waits for them all the same, with why (`TaskState.stays`). */
  stays?: WaitsYours | null
  onHold?: HoldsAsks | undefined
  /** The line above what is new (useNewPart.ts). */
  newLine?: LineInChat | null
  /** The messages of the user that the last turn left without an answer, by their keys (`notAnswered`). */
  waiting?: ReadonlySet<string>
  /** The pull requests of its task, as GitHub says. */
  pulls?: readonly TaskPull[] | undefined
}) {
  // Each chat for itself, because the lines of all chats have the same keys, and as the user left it when they come back.
  const [openedIn, setOpenedIn] = useState<Record<string, ReadonlySet<string>>>({})
  const opened = openedIn[chatId] ?? NOTHING_OPENED
  const toggle = (key: string) => {
    const next = new Set(opened)
    if (!next.delete(key)) next.add(key)
    setOpenedIn({ ...openedIn, [chatId]: next })
  }
  /** Kept by the wake-ups in it, because more of them can come into the same line, also from before. */
  const openWakes = (wakes: readonly Wake[], open: boolean) => {
    const next = new Set(opened)
    for (const { key } of wakes) next.delete(key)
    if (open && wakes[0]) next.add(wakes[0].key)
    setOpenedIn({ ...openedIn, [chatId]: next })
  }
  /** What stands above an answer: the tasks that it is about, where Vecdo woke the chat for it. */
  const leadOf = (answer: string, draw: (step: Block) => ReactNode): AnswerLead | null | undefined => {
    if (!foldsWakes) return undefined
    const lead = leads.get(answer)
    if (!lead) return null
    const { key, woke } = lead.wake
    const around = { lead, draw, open: opened.has(key), onOpen: () => toggle(key) }
    return { tasks: toldOf(woke), line: (names) => <AboutAnswer {...around} names={names} /> }
  }
  // How the last turn ended keeps its Continue, also with a card after it that says what the user can do, or a note of
  // Vecdo, like why its task stays paused.
  const lastKey = blocks.findLast(
    (block) =>
      !['left', 'steps', 'did', 'enough'].includes(block.type) &&
      !(block.type === 'note' && /^(notice|docker)$/.test(block.note.kind)),
  )?.key
  // An answer of the Decider or of Vecdo Bot keeps its own look, with why it was given: it is none of the user. So does
  // what nobody answered.
  const notOfUser = (block: AnswerBlock) =>
    block.byBot === true ||
    block.instead !== undefined ||
    (decider !== null && decider !== undefined && runOfDecision(decider.runs, block.decisionId)?.status === 'decided')
  const together = withStuckTogether(withAnswersTogether(blocks, notOfUser))
  const folded = foldsWakes ? withWakesFolded(together) : null
  const shown = withLine(folded?.shown ?? together, newLine?.above ?? null)
  const leads = folded?.leads ?? NO_LEADS
  const terminal = useMemo(() => new Map(fromTerminal.map((decision) => [decision.id, decision])), [fromTerminal])
  /** Where the chat says last that the user ended the work here, which they can take back while it holds. */
  const lastEnd = lastEnough(blocks)
  // Waiting questions are answered in the bottom DecisionCard with DeciderAdvice; avoid duplicating a giant LeftCard in chat.
  const isDrawn = (card: Extract<Block, { type: 'left' }>) =>
    !card.superseded && !card.left?.decisionId && !(limitCard && card.atLimit && card.open)
  const leaves = whatIsLeft(blocks, isDrawn)
  const footOf = (card: string) => (leaves.card === card ? markDone : null)
  const overOf = ({ key, cutOff }: Extract<Block, { type: 'text' }>) =>
    leaves.ended === key ? ENDS_WITH_IT : cutOff && STAYS_ENDED
  // A page shown again under the same name replaces it: only the last one is live, the earlier ones say so.
  const lastOfPage = new Map(
    blocks.flatMap((block) => (block.type === 'artifact' ? [[block.name, block.key] as const] : [])),
  )

  // A rule that the bot offers again, like in its week, is asked only where it stands last.
  const lastOfRule = new Map(
    blocks.flatMap((block) => (block.type === 'learned' ? block.rules.map((id) => [id, block.key] as const) : [])),
  )

  // The same for a project that its chat names every seven days, because it is handed over without an end.
  const lastOfProject = new Map(
    blocks.flatMap((block) =>
      block.type === 'handed' && block.did === 'week' ? block.projectIds.map((id) => [id, block.key] as const) : [],
    ),
  )

  // The user wrote on without handing over what these cards ask for, so they ask no more by themselves. That everything
  // was handed over since answers only a card for that: what came with it says so on its own card.
  const passedBy = (answers: (block: Block) => boolean, all: boolean) =>
    blocks
      .slice(0, blocks.findLastIndex(answers) + 1)
      .flatMap((block) => (block.type === 'lead.asked' && !!block.everything === all ? [block.key] : []))
  const passed = new Set([
    ...passedBy((block) => isOwnWords(block) || isAboutAll(block), true),
    ...passedBy(isOwnWords, false),
  ])

  // Everything at once is asked for, and said of it what the user can do then, only where that stands last.
  const lastOfAll = new Set([
    blocks.findLast((block) => block.type === 'lead.asked' && block.everything)?.key,
    blocks.findLast((block) => block.type === 'handed' && block.everything)?.key,
  ])

  // What opens a page keeps its identity, whatever the chat was given this time.
  const artifactNow = useRef(onArtifact)
  artifactNow.current = onArtifact
  const openArtifact = useCallback<NonNullable<typeof onArtifact>>((page) => artifactNow.current?.(page), [])
  // The same while nothing of it changes, so that the answers are not read again.
  const links = useMemo<ChatLinks | null>(
    () => (locator ? { locator, onOpenFile, onShowFolder, read: readAttachment, onArtifact: openArtifact } : null),
    [locator, onOpenFile, onShowFolder, readAttachment, openArtifact],
  )
  const root = useRef<HTMLDivElement>(null)
  /** What the agent said in each turn, for Reply and Copy on the line that ends it, and under each of several answers. */
  const said = saidByEnd(blocks)
  // What a message is given stays the same, so that a long chat is not drawn again for every letter in the composer.
  const now = useRef({ blocks, chatId, onReplyTo, onQuote, onJump })
  now.current = { blocks, chatId, onReplyTo, onQuote, onJump }
  const reply = useCallback((key: string, words?: string) => {
    const block = now.current.blocks.find((one) => one.key === key)
    const quote = block ? quoteOfBlock(block, now.current.chatId) : null
    if (quote) now.current.onReplyTo?.(words ? partOf(quote, words) : quote)
  }, [])
  /** Whether a quoted message is here, which is then shown for a moment in another colour. */
  const show = useCallback((quote: Pick<Quote, 'chatId' | 'seq'> & Partial<Pick<Quote, 'part' | 'text'>>) => {
    const key = placeOf(quote, now.current.blocks, now.current.chatId)
    const element = key && root.current?.querySelector<HTMLElement>(`[data-message="${CSS.escape(key)}"]`)
    if (!element) return false
    now.current.onJump?.()
    // One of several questions in a message is told apart from the others.
    const words = quote.part ? element.querySelector<HTMLElement>('[data-words]') : null
    if (!words || !flashWords(words, quote.text ?? '')) flash(element)
    return true
  }, [])
  const openQuote = useCallback(
    (quote: Quote) => {
      if (!show(quote)) now.current.onQuote?.(quote)
    },
    [show],
  )
  // One of another task, or of a part of the chat that was not read yet, shows once it is here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: new blocks may bring it
  useEffect(() => {
    const later = shownLater()
    if (later?.chatId === chatId && show(later)) showLater(null)
  }, [blocks, chatId])
  // Also where it is on the screen already, beside the chat in which it is quoted.
  useEffect(
    () =>
      onShowLater(() => {
        const later = shownLater()
        if (later?.chatId === now.current.chatId && show(later)) showLater(null)
      }),
    [show],
  )
  const onReplyKey = onReplyTo ? reply : undefined

  return (
    <StepPlaces.Provider value={{ places, onOpenFile, onShowFolder, locator }}>
      <div
        ref={root}
        className={styles.conversation}
        // A copy area: a selection from here into the card of a question under the chat reads both.
        data-copy-area
        onCopy={(event) => copySelection(event.nativeEvent, event.currentTarget, CHIP_PLACES)}
      >
        {shown.map(function draw(block): ReactNode {
          switch (block.type) {
            case 'new':
              return newLine && <NewLine key={block.key} line={newLine.line} />
            case 'quiet': {
              const { key, wakes, tasks } = block
              const isOpen = wakes.some((wake) => opened.has(wake.key))
              return (
                <QuietWakes
                  key={key}
                  {...{ wakes, tasks, draw }}
                  open={isOpen}
                  onOpen={() => openWakes(wakes, !isOpen)}
                />
              )
            }
            case 'answers':
              return (
                <AnswersCard
                  key={block.key}
                  answers={block.answers}
                  terminal={terminal}
                  answered={answered}
                  folder={folder}
                />
              )
            case 'user': {
              // Vecdo woke the chat about its tasks: its own quiet line, never a message of the user.
              if (block.woke)
                return (
                  <WakeLine
                    key={block.key}
                    woke={block.woke}
                    at={block.at}
                    open={opened.has(block.key)}
                    onToggle={() => toggle(block.key)}
                    onOpenTask={onOpenTask}
                  />
                )
              // What the user let the task do, as Vecdo told it: they pressed a button and wrote nothing.
              if (block.letDo) return <VecdoLine key={block.key} words={letDoLine(block.letDo)} at={block.at} />
              if (block.wentOn)
                return (
                  <WentOnLine
                    key={block.key}
                    went={block.wentOn}
                    at={block.at}
                    shows={block.onlyHere ?? false}
                    onReply={onReply}
                  />
                )
              const run = block.byDecider && decider ? runOfMessage(decider.runs, decider.chatId, block.text) : null
              return (
                <div key={block.key} data-message={block.key}>
                  <UserMessage
                    text={block.text}
                    at={block.at}
                    reference={
                      block.about && `${block.about.path.split('/').at(-1)} ${block.about.from}–${block.about.to}`
                    }
                    added={block.added?.state ?? null}
                    attachments={block.attachments}
                    folders={block.folders}
                    chips={block.chips}
                    readAttachment={readAttachment}
                    secrets={secrets}
                    onRef={onRef}
                    byDecider={block.byDecider ?? false}
                    byBot={block.byBot ?? false}
                    byVoice={block.byVoice ?? false}
                    byVecdo={block.byVecdo ?? false}
                    fromPhone={block.fromPhone ?? null}
                    followUp={block.followUp ?? null}
                    byAutomation={block.byAutomation ?? false}
                    news={block.news}
                    quote={block.quote}
                    passes={block.passes}
                    onPassed={onPassed}
                    agent={agent}
                    onQuote={openQuote}
                    messageKey={block.key}
                    waits={waiting.has(block.key)}
                    onReply={block.added?.state === 'sending' ? undefined : onReplyKey}
                  />
                  {run && decider && <DeciderMessage run={run} onRate={decider.onRate} />}
                </div>
              )
            }
            case 'text':
              return (
                <div key={block.key} data-said={block.key} data-message={block.key}>
                  {block.to && block.to.length > 0 && (
                    <div className={styles.answersTo}>
                      {block.to.map((quote) => (
                        <QuoteLine key={quote.seq} quote={quote} onOpen={() => openQuote(quote)} />
                      ))}
                    </div>
                  )}
                  {block.card ? (
                    <Report
                      text={block.text}
                      lead={leadOf(block.key, draw)}
                      card={block.card.id}
                      apart={block.card.apart}
                      replyId={block.card.replyId ?? null}
                      onRun={onRun}
                      onReply={onReply}
                      links={links}
                      handedOver={block.handedOver ?? null}
                      foot={footOf(block.key)}
                      over={overOf(block)}
                    />
                  ) : (
                    <Markdown
                      text={block.text}
                      lead={leadOf(block.key, draw)}
                      onRun={onRun}
                      onReply={onReply}
                      links={links}
                      handedOver={block.handedOver ?? null}
                      foot={footOf(block.key)}
                      over={overOf(block)}
                    />
                  )}
                  {said.has(block.key) && (
                    <div className={styles.answerEnds} data-copy="skip">
                      <AfterSaid said={said.get(block.key)} root={root} onReply={onReplyKey} alone />
                    </div>
                  )}
                </div>
              )
            case 'delivered':
              // After an answer without a status, what it handed over is a card of its own, and still part of what the
              // agent said, for Copy at the end of the turn.
              return (
                <div key={block.key} data-said={block.key}>
                  <DeliveredList
                    handedOver={block.handedOver}
                    read={readAttachment}
                    locator={locator}
                    onArtifact={onArtifact}
                    onShowFolder={onShowFolder}
                  />
                </div>
              )
            case 'activity': {
              const line = activityLine(block, (id: string) => nameOf(id).name)
              const checks = checksLook(block)
              const failed = block.tools.some(hasFailed) || checks === 'fails'
              // What a check lacked is for who wants to know, with the mouse or in its steps.
              const lacks = block.checks.filter(({ needs }) => needs).map((one) => `${one.name}: ${checkWords(one)}`)
              return (
                <div key={block.key} className={styles.activityBlock} data-copy="skip">
                  <button
                    type="button"
                    className={styles.activity}
                    aria-expanded={opened.has(block.key)}
                    title={lacks.length > 0 ? lacks.join('\n') : undefined}
                    onClick={() => toggle(block.key)}
                  >
                    {failed ? (
                      <span className={styles.markFailed} />
                    ) : (
                      checks === 'lacks' && <span className={styles.markSkipped} />
                    )}
                    <span className={styles.activityText}>{line || 'Working'}</span>
                    <span className={opened.has(block.key) ? styles.chevronOpen : styles.chevron}>
                      <Icon src={iconChevronRight} size={12} />
                    </span>
                  </button>
                  {opened.has(block.key) && <Steps block={block} nameOf={nameOf} folder={folder} />}
                </div>
              )
            }
            case 'skill': {
              const { before, times, description, known, failed } = skillLine(block, skills ?? [])
              // As the owner chose on 2026-12-10 (7C): their icon in the colour of the words, and the name a little stronger.
              const parts = (
                <>
                  {failed && <span className={styles.markFailed} />}
                  <Icon src={iconSkill} size={16} colour="var(--text-main)" />
                  <span className={styles.skillText}>
                    {before} <span className={styles.skillName}>{block.name}</span>
                  </span>
                  {times && <span className={styles.skillTimes}>{times}</span>}
                </>
              )
              // A skill that Vecdo does not list, like one that Claude Code brings itself, has nothing to open.
              if (!known || !onOpenSkill)
                return (
                  <div key={block.key} className={styles.skillQuiet} data-copy="skip">
                    {parts}
                  </div>
                )
              return (
                <button
                  key={block.key}
                  type="button"
                  className={styles.skill}
                  title={description ?? undefined}
                  data-copy="skip"
                  onClick={() => onOpenSkill(block.name)}
                >
                  {parts}
                </button>
              )
            }
            case 'preference':
              return <PreferenceLine key={block.key} id={block.id} text={block.text} />
            case 'backup': {
              const { key, type: _, ...kept } = block
              return <BackupLine key={key} {...kept} />
            }
            case 'lead.asked':
              return block.everything ? (
                <EverythingCard
                  key={block.key}
                  id={block.key}
                  until={block.until}
                  text={block.text}
                  passed={passed.has(block.key)}
                  last={lastOfAll.has(block.key)}
                />
              ) : (
                <LeadCard
                  key={block.key}
                  id={block.key}
                  workspaceIds={block.workspaceIds}
                  projectIds={block.projectIds}
                  until={block.until}
                  text={block.text}
                  passed={passed.has(block.key)}
                />
              )
            case 'lend.asked':
              return <LendCard key={block.key} accountId={block.accountId} text={block.text} />
            case 'card.asked':
              return (
                <PreparedCard
                  key={block.key}
                  id={block.cardId}
                  kind={block.kind}
                  words={block.words}
                  text={block.text}
                />
              )
            case 'app.asked':
              return <AppAskedLine key={block.key} id={block.id} at={block.at} ask={block.ask} text={block.text} />
            case 'tasks.renamed':
              return <RenamedLine key={block.key} renamed={block.renamed} text={block.text} />
            case 'tasks.switched': {
              const { key, type: _, ...switched } = block
              return <SwitchedLine key={key} {...switched} />
            }
            case 'learned':
              return (
                <LearnedLine
                  key={block.key}
                  did={block.did}
                  text={block.text}
                  rules={block.rules}
                  last={block.rules.filter((id) => lastOfRule.get(id) === block.key)}
                />
              )
            case 'unread':
              return <UnreadLine key={block.key} ran={block.ran} folder={folder} />
            case 'done':
              return <DoneLine key={block.key} steps={block.steps} folder={folder} chatId={chatId} />
            case 'moved': {
              const { key, type: _, ...moved } = block
              return <MovedLine key={key} {...moved} />
            }
            case 'handed':
              return block.everything ? (
                <EverythingLine key={block.key} did={block.did} text={block.text} last={lastOfAll.has(block.key)} />
              ) : (
                <HandedLine
                  key={block.key}
                  did={block.did}
                  text={block.text}
                  projectIds={block.projectIds}
                  last={block.projectIds.filter((id) => lastOfProject.get(id) === block.key)}
                />
              )
            case 'stuck':
              return <StuckGoals key={block.key} goals={block.goals} />
            case 'goal':
              return (
                <GoalSaidLine
                  key={block.key}
                  did={block.did}
                  needs={block.needs}
                  title={block.title}
                  text={block.text}
                  report={block.report}
                  picture={({ file, title }) => (
                    <AgentFile file={file} title={title} from={null} read={readAttachment} />
                  )}
                  onOpenTask={onOpenTask}
                />
              )
            case 'followup':
              return <FollowUpCard key={block.key} block={block} />
            case 'artifact':
              if (block.kind === 'html' && readArtifact && lastOfPage.get(block.name) === block.key)
                return (
                  <PagePreview
                    key={block.key}
                    name={block.name}
                    title={block.title}
                    read={readArtifact}
                    beside={beside === block.name}
                    onOpen={() => onArtifact?.(block)}
                  />
                )
              return (
                <button
                  key={block.key}
                  type="button"
                  className={styles.artifact}
                  title="Preview it beside the chat"
                  onClick={() => onArtifact?.(block)}
                >
                  <span className={styles.artifactIcon}>
                    <Icon src={iconFile} size={14} />
                  </span>
                  <span className={styles.artifactText}>
                    <span className={styles.artifactTitle}>{block.title}</span>
                    <span className={styles.artifactKind} data-copy="skip">
                      {block.kind === 'html' ? 'Page' : 'Document'}
                      {lastOfPage.get(block.name) !== block.key && ' · shown again below'}
                    </span>
                  </span>
                  <span className={styles.artifactOpen} data-copy="skip">
                    Preview
                  </span>
                </button>
              )
            case 'merge': {
              const run = decider?.runs.find(({ id }) => id === block.runId) ?? null
              return <MergeCard key={block.key} merge={block.merge} run={run} onRate={decider?.onRate} />
            }
            case 'file':
              return (
                <AgentFile
                  key={block.key}
                  file={block.file}
                  title={block.title}
                  from={block.from}
                  read={readAttachment}
                />
              )
            case 'member':
              return (
                <MemberLine
                  key={block.key}
                  line={block.line}
                  onArtifact={onArtifact}
                  onQuestion={onQuestion}
                  read={readAttachment}
                  locatorOf={locatorOf}
                  messageKey={block.key}
                  onReply={onReplyKey}
                  onQuote={openQuote}
                  answered={answered}
                />
              )
            case 'split':
              return <SplitCard key={block.key} members={block.members} ofBot={tasksOfBot} onOpen={onOpenTask} />
            case 'secret':
              return <SecretCard key={block.key} name={block.name} note={block.note} by={block.by} actions={secrets} />
            case 'left':
              if (!isDrawn(block)) return null
              return (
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
                  ended={block.ended ?? false}
                  onAnswers={onAnswers}
                  onAnswerQuestion={onAnswerQuestion}
                  onSignIn={onSignIn}
                  page={block.page ?? null}
                  onPage={openArtifact}
                  goesOn={block.open && goesOn?.turnId === block.turnId ? goesOn : null}
                  stays={block.open && stays?.turnId === block.turnId ? stays : null}
                  at={block.at ?? null}
                  over={block.over}
                  elsewhere={block.elsewhere ?? null}
                  pulls={pulls}
                  onHold={onHold}
                  foot={footOf(block.id)}
                />
              )
            case 'steps':
              return (
                <div key={block.key} data-message={block.key}>
                  <StepsCard shown={block} onYes={onYes} />
                </div>
              )
            case 'did':
              return block.steps.map((step) => <DidLine key={`${block.key}:${step.log ?? step.id}`} step={step} />)
            case 'enough': {
              const { key, text, on, now } = block
              const isNewest = key === lastEnd?.key
              const undo = isNewest && on ? onUndoEnough : null
              return <EnoughLine key={key} {...{ text, on, now, isNewest }} onUndo={undo} />
            }
            case 'worked':
              return (
                <EndOfTurn
                  key={block.key}
                  block={block}
                  copy={<AfterSaid said={said.get(block.key)} root={root} onReply={onReplyKey} />}
                />
              )
            case 'answer': {
              if (block.instead)
                return (
                  <InsteadLine
                    key={block.key}
                    question={block.question}
                    answered={block}
                    at={block.at}
                    decision={answered.get(block.decisionId) ?? byBot.find(({ id }) => id === block.decisionId) ?? null}
                    folder={folder}
                  />
                )
              if (block.byBot) {
                const why = byBot.find(({ id }) => id === block.decisionId) ?? null
                return <BotAnswered key={block.key} question={block.question} answer={block.answer} decision={why} />
              }
              const run = decider ? runOfDecision(decider.runs, block.decisionId) : null
              if (run?.status === 'decided' && decider)
                return <DeciderAnswer key={block.key} run={run} question={block.question} onRate={decider.onRate} />
              const from = terminal.get(block.decisionId)
              const permission = permissionOf(answered, block.decisionId)
              if (permission) {
                // Their own words mean no, and the agent hears them: they stand under it as what the user wrote.
                const words = inOwnWords(permission)
                return (
                  <div key={block.key} className={styles.answered}>
                    <div className={styles.permission}>
                      <PermissionAnswer decision={permission} folder={folder} />
                    </div>
                    {words ? (
                      <UserMessage
                        text={block.answer}
                        at={block.at}
                        reference={null}
                        added={null}
                        fromTerminal={from !== undefined}
                      />
                    ) : (
                      <PermissionFoot
                        at={block.at}
                        copy={copyOfPermission(permission, folder)}
                        fromTerminal={from !== undefined}
                      />
                    )}
                  </div>
                )
              }
              return (
                <div key={block.key} className={styles.answered}>
                  {block.question && <p className={styles.question}>{block.question}</p>}
                  <UserMessage
                    text={(from && countedOnce(from)) ?? block.answer}
                    at={block.at}
                    reference={null}
                    added={null}
                    fromTerminal={from !== undefined}
                  />
                </div>
              )
            }
            case 'note': {
              const { note } = block
              if (note.kind === 'switched') {
                const from = nameOf(note.from)
                const to = nameOf(note.to)
                if (note.byUser) {
                  const { model, effort } = note.byUser
                  const name = to.account ? modelName(to.account, model) : model
                  const how = [name, effort && EFFORT_NAMES[effort].toLowerCase()].filter(Boolean).join(', ')
                  const same = from.account && to.account && from.account.family === to.account.family
                  return (
                    <Note key={block.key} account={to.account}>
                      {`You switched to ${to.name} · ${how} at ${timeOfDay(note.at)}${note.byUser.byBot ? ', as you wrote to Vecdo Bot' : ''}.${same ? '' : ' It goes on from what was asked, said and done so far.'}`}
                    </Note>
                  )
                }
                return (
                  <Note key={block.key} account={to.account}>
                    {`${from.name} reached its limit at ${timeOfDay(note.at)}. Continued on ${to.name} with the full history.`}
                  </Note>
                )
              }
              if (note.kind === 'moved') {
                const to = nameOf(note.to)
                return (
                  <Note key={block.key} account={to.account}>
                    {`${nameOf(note.from).name} is paused. ${to.name} went on at ${timeOfDay(note.at)} from where it stopped.`}
                  </Note>
                )
              }
              if (note.kind === 'notice') return <Note key={block.key}>{note.text}</Note>
              if (note.kind === 'leftRunning')
                return <LeftLine key={block.key} note={note} onYes={onYes} onStop={onStopLeft} />
              if (note.kind === 'docker')
                return (
                  <DockerLine
                    key={block.key}
                    note={note}
                    open={opened.has(block.key)}
                    onToggle={() => toggle(block.key)}
                  />
                )
              if (note.kind === 'undone') {
                return (
                  <Note key={block.key}>
                    {computer
                      ? 'Undone. The files of its own folder are as they were before the last message. What it did on this computer stays as it is.'
                      : 'Undone. The files are as they were before the last message.'}
                  </Note>
                )
              }
              const copy = <AfterSaid said={said.get(block.key)} root={root} onReply={onReplyKey} />
              if (note.kind === 'failed') {
                return (
                  <Ended
                    key={block.key}
                    ms={note.ms}
                    problem
                    // An error that may pass, after which Vecdo tried again as often as it does: it can go on when it has.
                    // After a limit a note under it says why it does not go on by itself.
                    action={block.key === lastKey && mayContinue(note.reason) ? onContinue : null}
                    copy={copy}
                  >
                    {`Stopped: ${note.message}`}
                  </Ended>
                )
              }
              if (note.kind === 'waits') {
                const go = block.key === lastKey ? onContinue : null
                const id = note.over ? (note.reached ?? note.accountId) : note.accountId
                return <AtLimit key={block.key} note={note} name={nameOf(id).name} onGo={go} copy={copy} />
              }
              if (note.kind === 'paused') {
                const who = `${pausedBy(note)}${note.by === 'account' ? ',' : ''}`
                return (
                  <Ended
                    key={block.key}
                    ms={note.ms}
                    paused
                    action={block.key === lastKey ? onContinue : null}
                    copy={copy}
                  >
                    {`${who} at ${timeOfDay(note.at)}. ${note.detail || 'Nothing was lost.'}`}
                  </Ended>
                )
              }
              if (note.by === 'user') {
                const isLeft = block.key === lastKey && waiting.size > 0
                return (
                  <Ended
                    key={block.key}
                    ms={note.ms}
                    copy={copy}
                    left={isLeft ? waiting.size : 0}
                    action={isLeft ? onContinue : null}
                  >
                    {stoppedBy(note)}
                  </Ended>
                )
              }
              return (
                <Ended
                  key={block.key}
                  ms={note.ms}
                  problem
                  action={block.key === lastKey ? onContinue : null}
                  copy={copy}
                >
                  Cut off, because the engine was stopped
                </Ended>
              )
            }
          }
          return null
        })}
        {lined && <Note>{linedWords(lined, turn !== null)}</Note>}
        {turn && !lined && (
          <Working blocks={blocks} turn={turn} jobs={jobs} onStop={onStop} folder={folder} nameOf={nameOf} />
        )}
        {docs && onDocs && !turn && !lined && <DocsLine key={docs.at} offer={docs} onAnswer={onDocs} />}
      </div>
      {onReplyTo && <SelectionReply root={root} onReply={reply} />}
    </StepPlaces.Provider>
  )
})

/** The folders of the task and what a click on a file or a folder of a step does, for the steps deep in the chat. */
const StepPlaces = createContext<{
  places: TaskPlace[]
  onOpenFile?: ((file: TaskFile) => void) | undefined
  onShowFolder?: ((place: PlaceInTask) => void) | undefined
  locator?: Locator | null
}>({ places: [] })

/**
 * The line at the end while a turn runs: Pixel V in the colour of the agent, the clock of how long the turn has worked,
 * and what the agent does now. The clock counts on every frame without drawing the chat again, and stands still while
 * the turn waits for the user, whose card says how long it has waited.
 */
function Working({
  blocks,
  turn,
  jobs,
  onStop,
  folder,
  nameOf,
}: {
  blocks: Block[]
  turn: RunningTurn
  jobs: { jobs: Job[]; waiting: boolean } | null
  onStop: (() => void) | undefined
  folder: string | null
  nameOf: NameOf
}) {
  const clock = useRef<HTMLSpanElement>(null)
  const [listed, setListed] = useState(false)
  const [open, setOpen] = useState(thinkingOpen)
  const openThinking = (now: boolean) => {
    setOpen(now)
    keepThinkingOpen(now)
  }
  const last = blocks.at(-1)
  // After an error that passes, nothing works until Vecdo tries again: at its time, or when the internet is back.
  const retry = last?.type === 'note' && last.note.kind === 'notice' ? last.note.retry : undefined
  useDrawnAt(retry?.at ?? null)
  // While the turn waits for jobs in the background, the clock is theirs: since the first of them started. The turn
  // counts that time as work.
  const waitsForJobs = jobs?.waiting === true && jobs.jobs.length > 0 && !turn.waiting && !turn.label
  const jobsSince = waitsForJobs ? Math.min(...(jobs?.jobs ?? []).map((job) => job.since)) : null
  const { ms, since } = turn.worked
  useEffect(() => {
    const tick = () => {
      if (clock.current) clock.current.textContent = elapsed(clockAt({ ms, since }, jobsSince, Date.now()))
    }
    tick()
    if (jobsSince === null && since === null) return // it waits for the user
    const timer = setInterval(tick, 100)
    return () => clearInterval(timer)
  }, [jobsSince, ms, since])
  if (waitsForJobs && jobs) {
    const [only] = jobs.jobs
    const many = jobs.jobs.length > 1
    // The user has something to do, which the status of the answer above says: no clock runs as if the agent worked.
    const todo = turn.todo === true
    return (
      <div className={styles.waitsBlock} aria-live="polite" data-copy="skip">
        <div className={styles.working}>
          {turn.stuck && !todo ? <StillV size={14} /> : <PixelV colour={turn.colour} waiting={todo} />}
          {todo ? (
            <span className={styles.workingWaiting}>Waiting for you</span>
          ) : turn.stuck ? (
            <span className={styles.workingStands}>{turn.stuck}</span>
          ) : (
            <span ref={clock} className={styles.clock}>
              {elapsed(clockAt(turn.worked, jobsSince, Date.now()))}
            </span>
          )}
          <button
            type="button"
            className={styles.waitsFor}
            aria-expanded={listed}
            disabled={!many}
            onClick={() => setListed(!listed)}
          >
            {todo ? (
              <span className={styles.inBackground}>
                {many ? `· ${jobs.jobs.length} jobs` : `· ${only?.title}`} in the background
              </span>
            ) : many ? (
              `Waiting for ${jobs.jobs.length} jobs it started`
            ) : (
              <>
                Waiting for a job it started: <span className={styles.jobTitle}>{only?.title}</span>
              </>
            )}
            {many && (
              <span className={listed ? styles.chevronOpen : styles.chevron}>
                <Icon src={iconChevronRight} size={12} />
              </span>
            )}
          </button>
          {onStop && (
            <Button look="secondary" onClick={onStop}>
              Stop
            </Button>
          )}
        </div>
        {many && listed && (
          <ul className={styles.jobs}>
            {jobs.jobs.map((job) => (
              <li key={job.id}>
                <span className={styles.jobTitle}>{job.title}</span>
                <span className={styles.jobSince}>
                  <TimeSince at={job.since} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }
  const doing =
    last?.type === 'activity'
      ? withoutFolder(
          doingLine(last, (id) => nameOf(id).name),
          folder,
        )
      : last?.type === 'skill' && last.uses.some(({ ok }) => ok === null)
        ? `Activating the skill ${last.name}`
        : null
  const trying = !retry
    ? null
    : retry.at === null
      ? 'Waiting for the internet'
      : Date.now() < retry.at
        ? 'Waiting to try again'
        : 'Trying again'
  // Nothing works while the checks wait for their turn, and the user has nothing to do: no light runs, no word shines.
  const checksWait = turn.waiting ? null : checksWaitLine(blocks, turn.id)
  // The same while Docker waits for memory or power. What it is, is in the line of that.
  const docker = turn.waiting ? null : dockerWait(blocks, turn.id)
  const stuck = turn.waiting ? null : (turn.stuck ?? null)
  const stands = checksWait !== null || docker === 'waits' || stuck !== null
  const label = turn.waiting
    ? (turn.waitsFor ?? 'Waiting for you')
    : checksWait ||
      (docker && 'Waiting for Docker') ||
      stuck ||
      turn.label ||
      trying ||
      doing ||
      (last?.type === 'text' ? 'Writing' : 'Thinking')
  const running = jobs?.jobs.length ?? 0
  const thought = turn.waiting || stands || docker ? null : currentThought(blocks)
  return (
    <div className={styles.workingBlock} data-copy="skip">
      <div className={styles.working} aria-live="polite">
        {stands ? <StillV size={14} /> : <PixelV colour={turn.colour} waiting={turn.waiting} />}
        <span ref={clock} className={styles.clock}>
          {elapsed(clockAt(turn.worked, jobsSince, Date.now()))}
        </span>
        {thought ? (
          <button
            type="button"
            className={styles.thinkingToggle}
            aria-expanded={open}
            title={open ? 'Show only the last of what it thinks' : 'Show all that it thinks'}
            onClick={() => openThinking(!open)}
          >
            <span className={styles.workingText}>{label}</span>
            <span className={open ? styles.chevronOpen : styles.chevron}>
              <Icon src={iconChevronRight} size={12} />
            </span>
          </button>
        ) : (
          <span className={turn.waiting ? styles.workingWaiting : stands ? styles.workingStands : styles.workingText}>
            {label}
          </span>
        )}
        {running > 0 && <span className={styles.inBackground}>· {running} in the background</span>}
      </div>
      {thought &&
        (open ? (
          <WholeThought paragraphs={thoughtsNow(blocks)} />
        ) : (
          <button type="button" className={styles.thoughtNow} onClick={() => openThinking(true)}>
            <span key={thought} className={styles.thoughtLines}>
              {thought}
            </span>
          </button>
        ))}
    </div>
  )
}

const THINKING_KEY = 'vecdo.thinking'

/** Whether the user reads all that agents think while they work, as they left it last, in every task. */
function thinkingOpen(): boolean {
  try {
    return localStorage.getItem(THINKING_KEY) === 'open'
  } catch {
    return false
  }
}

function keepThinkingOpen(open: boolean): void {
  try {
    if (open) localStorage.setItem(THINKING_KEY, 'open')
    else localStorage.removeItem(THINKING_KEY)
  } catch {
    // A full storage: open for now.
  }
}

/** All that the agent thinks at its steps now. It follows the end, unless the user has scrolled up to read. */
function WholeThought({ paragraphs }: { paragraphs: string[] }) {
  const { end } = useAtEnd()
  // biome-ignore lint/correctness/useExhaustiveDependencies: each time there is more of it
  useLayoutEffect(() => void end.look(), [paragraphs.join('\n')])
  return (
    <section
      ref={end.box}
      className={styles.thoughtWhole}
      aria-label="What it thinks"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, also with the keys
      tabIndex={0}
      onScroll={(event) => void end.scrolled(event)}
    >
      {paragraphs.map((paragraph, n) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: they only come at the end
        <p key={n} className={n === paragraphs.length - 1 ? styles.thoughtLast : styles.thoughtBefore}>
          {paragraph}
        </p>
      ))}
    </section>
  )
}

/** The time on the clock of the working line: how long the turn has worked, or how long the jobs that it waits for ran. */
const clockAt = (worked: Worked, jobsSince: number | null, now: number) =>
  jobsSince === null ? workedUntil(worked, now) : now - jobsSince

/** The words of chips in a copy: where their files came from, short with ~, as the composer copies them. */
const CHIP_PLACES: ChipPlaces = {
  fromOf: (id) => keptFile(id)?.from ?? null,
  get home() {
    return bridge?.home ?? null
  },
}

/**
 * What the agent said in a turn: the keys and Markdown of its text blocks, with the card of an answer whose status
 * leaves things to the user, and what an answer handed over, also when that is a card of its own, without words.
 */
type Said = { key: string; text: string; card: TextCard | null; handedOver: HandedOver | null }[]

/** The card of an answer that leaves things to the user, see `Report`. */
type TextCard = NonNullable<Extract<Block, { type: 'text' }>['card']>

/**
 * What the agent said in each turn, by the key of the line that ends the turn: Done, or how it stopped. Where it answered
 * each of several messages by itself, that is only the last answer, and those before it stand by what each ends with.
 */
function saidByEnd(blocks: Block[]): Map<string, Said> {
  const ends = new Map<string, Said>()
  let said: Said = []
  /** Whether it said for whom these words are, and whether it did something after them. */
  let isApart = false
  let isDoing = false
  for (const block of blocks) {
    if (block.type === 'text') {
      const last = said.at(-1)
      if (block.to) {
        // What an agent says before it does something is no answer, but where it said for whom it is.
        if (last && (isApart || !isDoing)) ends.set(last.key, said)
        said = []
        isApart = true
      }
      isDoing = false
      said.push({ key: block.key, text: block.text, card: block.card ?? null, handedOver: block.handedOver ?? null })
    } else if (block.type === 'delivered') {
      said.push({ key: block.key, text: '', card: null, handedOver: block.handedOver })
    } else if (block.type === 'activity') isDoing = true
    else if (block.type === 'user' && !block.added) {
      said = []
      isApart = false
    } else if (
      block.type === 'worked' ||
      (block.type === 'note' && /^(failed|waits|stopped|paused)$/.test(block.note.kind))
    ) {
      ends.set(block.key, said)
      said = []
      isApart = false
    }
  }
  return ends
}

/** Shows a message in the middle of the chat, in the colour of a selection that fades. */
function flash(element: HTMLElement) {
  const show = () => element.scrollIntoView?.({ block: 'center' })
  show()
  // The parts between here and there had only a guess for their height until now, see `.conversation`.
  requestAnimationFrame(() => {
    show()
    requestAnimationFrame(show)
  })
  const { flash } = styles
  if (!flash) return
  element.classList.remove(flash)
  void element.offsetWidth
  element.classList.add(flash)
  element.addEventListener('animationend', () => element.classList.remove(flash), { once: true })
}

/** How long words of a message show in the colour of a selection, after which they look as before. */
const FLASH_MS = 1_600

/** Shows these words of a message like that. Says whether they are in it: of a file or a chip in them nobody knows. */
function flashWords(element: HTMLElement, words: string): boolean {
  const range = rangeOf(element, words)
  const colours = typeof CSS === 'undefined' ? undefined : CSS.highlights
  if (!range || !colours) return false
  const show = () => range.startContainer.parentElement?.scrollIntoView?.({ block: 'center' })
  show()
  requestAnimationFrame(show)
  const lit = new Highlight(range)
  colours.set('vecdo-quoted', lit)
  setTimeout(() => colours.get('vecdo-quoted') === lit && colours.delete('vecdo-quoted'), FLASH_MS)
  return true
}

/** Whether this is a Mac, for the names of keys. */
const MAC = (bridge?.platform ?? 'darwin') === 'darwin'

/**
 * On the line that ends a turn: Reply to the last thing that the agent said in it, and Copy of all of it. `alone`: under
 * one of several answers, where nothing stands before them.
 */
function AfterSaid({
  said,
  root,
  onReply,
  alone = false,
}: {
  said: Said | undefined
  root: RefObject<HTMLDivElement | null>
  onReply: ((key: string) => void) | undefined
  alone?: boolean
}) {
  const last = said?.findLast(({ text }) => text.trim())
  return (
    <>
      {last && onReply && (
        <>
          {!alone && ' · '}
          <button
            type="button"
            className={styles.copyEnd}
            title="Reply to what it said. Select some of its words to reply to only those."
            onClick={() => onReply(last.key)}
          >
            Reply
          </button>
        </>
      )}
      <CopySaid said={said} root={root} />
    </>
  )
}

/**
 * Copy on the line that ends a turn: what the agent said in it, as words ready for any app and as clean HTML, like a copy
 * of a selection. With ⌥ its Markdown, as the agent wrote it, which the button says while ⌥ is held over it.
 */
function CopySaid({ said, root }: { said: Said | undefined; root: RefObject<HTMLDivElement | null> }) {
  const [copied, setCopied] = useState(false)
  // It says what ⌥ does only while the pointer is on it: ⌥ typed elsewhere, like for – in the composer, changes nothing.
  const [over, setOver] = useState(false)
  const option = useOptionKey()
  if (!said || said.length === 0) return null
  const copy = (markdown: boolean) => {
    const done = () => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }
    if (markdown) {
      // What an answer handed over comes after it, as the last group of its status or the card after it shows it.
      const written = said.flatMap(({ text, handedOver }) => [
        ...(text ? [markdownOf(text)] : []),
        ...(handedOver ? [markdownOfHandedOver(handedOver)] : []),
      ])
      void navigator.clipboard.writeText(written.join('\n\n')).then(done)
      return
    }
    const blocks = said.flatMap(({ key, text, card }) => {
      const element = root.current?.querySelector(`[data-said="${CSS.escape(key)}"]`)
      const drawn = element ? blocksOfElement(element) : []
      if (!card || !decidesApart(card.apart, card.replyId ?? null, keptOf(card.id))) return drawn
      // What the user decides shows in the card under the answer, not in it, and is still what the agent said, like
      // with ⌥: its points come after the answer, where the card is.
      const asks = statusIn(text).flatMap((one) => (one.kind === 'decide' ? (askingPart(one, true) ?? []) : []))
      return [...drawn, ...statusBlocks(asks)]
    })
    const { plain, html } = copiedOfBlocks(blocks, CHIP_PLACES)
    const item = new ClipboardItem({
      'text/plain': new Blob([plain], { type: 'text/plain' }),
      'text/html': new Blob([html], { type: 'text/html' }),
    })
    // Where the window may not write HTML, the words alone.
    void navigator.clipboard
      .write([item])
      .catch(() => navigator.clipboard.writeText(plain))
      .then(done)
  }
  return (
    <>
      {' · '}
      <button
        type="button"
        className={styles.copyEnd}
        title={`What it said, ready to paste into any app. ${keysOf('⌥', MAC)}-click copies the Markdown.`}
        onPointerEnter={() => setOver(true)}
        onPointerLeave={() => setOver(false)}
        onClick={(event) => copy(event.altKey)}
      >
        {copied ? 'Copied' : option && over ? 'Copy as Markdown' : 'Copy'}
      </button>
    </>
  )
}

/** Message / User, Bubble: what the user said, with when and Copy under it. */
/** What became of a message that the user wrote while the agent worked. Nothing once it has read it. */
const ADDED: Record<Added['state'], { words: string; look: string | undefined } | null> = {
  waiting: { words: 'It reads this at its next step', look: styles.addedWaiting },
  read: null,
  unread: { words: 'It stopped before reading this. It gets it with your next message.', look: styles.addedUnread },
  sending: { words: 'Sending…', look: styles.addedSending },
}

/**
 * A message of the user. Drawn again only when it changes, not for every letter typed in the composer: a long chat has
 * many of them.
 */
const UserMessage = memo(function UserMessage({
  text,
  at,
  reference,
  added,
  attachments = [],
  folders = [],
  chips = [],
  readAttachment,
  secrets = null,
  onRef,
  byDecider = false,
  byBot = false,
  byVoice = false,
  byVecdo = false,
  fromTerminal = false,
  fromPhone = null,
  followUp = null,
  byAutomation = false,
  news = [],
  quote,
  passes = [],
  onPassed,
  agent,
  onQuote,
  messageKey = '',
  waits = false,
  onReply,
}: {
  text: string
  at: number
  reference: string | null
  added: Added['state'] | null
  attachments?: Attachment[] | undefined
  /** The folders that came with it, which its agent reads where they are. */
  folders?: SharedFolder[] | undefined
  /** Where its words name its files and folders, drawn as chips there. */
  chips?: TextChip[] | undefined
  readAttachment?: ((id: string) => Promise<{ mediaType: string; data: string }>) | undefined
  /** For a secret of the task in its words, which shows or copies for a moment. */
  secrets?: SecretActions | null
  onRef?: ((ref: Reference) => void) | undefined
  /** Written by the Decider in the place of the user. */
  byDecider?: boolean
  /** Written by Vecdo Bot, which leads this task. */
  byBot?: boolean
  /** The user said it to Talk, and Google wrote it down. */
  byVoice?: boolean
  /** Written by Vecdo, to go on while the user was away. */
  byVecdo?: boolean
  /** An answer given with `vecdo` in a terminal. */
  fromTerminal?: boolean
  /** The phone of the user that they wrote it on, by its name. */
  fromPhone?: string | null
  followUp?: string | null
  /** The words of an automation, which Vecdo sent at one of its times. */
  byAutomation?: boolean
  /** What happened that started this run of an automation. */
  news?: News[] | undefined
  /** The message that it replies to, and what shows that where it was said. */
  quote?: Quote | undefined
  /** What the user wrote to Vecdo Bot, which passed it on with this. */
  passes?: PassedOn[] | undefined
  onPassed?: ((passed: PassedOn) => void) | undefined
  agent?: string | undefined
  onQuote?: ((quote: Quote) => void) | undefined
  messageKey?: string
  /** Nobody has answered it, and the turn that should have is over. */
  waits?: boolean
  onReply?: ((key: string) => void) | undefined
}) {
  const [copied, setCopied] = useState(false)
  const [viewing, setViewing] = useFileViewer(attachments)
  useLaterThanJustNow(at)
  const copy = () => {
    void navigator.clipboard.writeText(shownOf(text, chips)).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  // What the words name in their places shows there, as chips; the rest above them, as before.
  const inWords = named(chips)
  const shownFiles = attachments.filter(({ id }) => !inWords.attachments.has(id))
  return (
    <div className={styles.you}>
      <div className={styles.userMessage}>
        {news.length > 0 && <WhatWasNew news={news} />}
        {folders
          .filter(({ path }) => !inWords.folders.has(path))
          .map((folder) => (
            <FolderCard key={folder.path} folder={folder} />
          ))}
        {shownFiles.length > 0 && (
          <div className={styles.files}>
            {shownFiles.map((file) => (
              <FileOfMessage
                key={file.id}
                file={file}
                read={readAttachment}
                onView={readAttachment ? () => setViewing(attachments.indexOf(file)) : undefined}
              />
            ))}
          </div>
        )}
        {viewing !== null && readAttachment && (
          <Viewer files={attachments} start={viewing} read={readAttachment} onClose={() => setViewing(null)} />
        )}
        <div className={styles.bubble}>
          {quote && <QuoteLine quote={quote} agent={agent} onOpen={onQuote && (() => onQuote(quote))} />}
          {reference && (
            <span className={styles.reference}>
              <Icon src={iconFile} size={14} />
              <span className={styles.referenceText}>{reference}</span>
            </span>
          )}
          <p className={styles.bubbleText} data-words>
            {chips.length > 0 ? (
              <ChipWords
                text={text}
                chips={chips}
                attachments={attachments}
                folders={folders}
                secrets={secrets}
                onRef={onRef}
                read={readAttachment}
                onView={(id) => readAttachment && setViewing(attachments.findIndex((file) => file.id === id))}
              />
            ) : (
              <Linked text={text} />
            )}
          </p>
        </div>
        {passes.length > 0 && <PassedWords passes={passes} onOpen={onPassed} />}
        <div className={styles.metadata} data-copy="skip">
          {byDecider && <span className={styles.byDecider}>The Decider, in your place</span>}
          {byBot && (
            <span className={styles.byDecider} title="Vecdo Bot leads this task and wrote this to it">
              Vecdo Bot
            </span>
          )}
          {byVoice && (
            <span className={styles.byVoice} title="You said this to Talk. It is written as it was heard.">
              <Icon src={iconMic} size={11} />
              by voice
            </span>
          )}
          {byVecdo && <span className={styles.byDecider}>Vecdo, while you were away</span>}
          {fromTerminal && <span className={styles.fromTerminal}>{FROM_TERMINAL}</span>}
          {fromPhone && (
            <span className={styles.fromPhone} title={`You wrote this on ${fromPhone}`}>
              from your phone
            </span>
          )}
          {followUp && <span className={styles.byDecider}>Follow-up · {followUp}</span>}
          {byAutomation && (
            <span
              className={styles.byAutomation}
              title={
                news.length > 0
                  ? 'Vecdo sent the words of the automation because something new happened'
                  : 'Vecdo sent the words of the automation at one of its times'
              }
            >
              <Icon src={news.length > 0 ? iconZap : iconClock} size={12} />
              {news.length > 0 ? 'Automation, when something new happened' : 'Automation'}
            </span>
          )}
          {added && ADDED[added] && <span className={ADDED[added].look}>{ADDED[added].words}</span>}
          {waits && <span className={styles.ring} role="img" aria-label="Not answered yet" title="Not answered yet" />}
          <span className={styles.meta}>{sentAt(at)}</span>
          {onReply && (
            <button type="button" className={styles.copy} onClick={() => onReply(messageKey)}>
              Reply
            </button>
          )}
          <button type="button" className={styles.copy} onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
    </div>
  )
})

/** How many of the things that started a run its message shows. All of them are in its run. */
const NEWS_SHOWN = 5

/**
 * What happened that started a run of an automation, above its words, like in the mock "automations-daily" (tab 5): each
 * with its link, when it has one.
 */
function WhatWasNew({ news }: { news: News[] }) {
  return (
    <div className={styles.news}>
      <span className={styles.newsTop}>
        <Icon src={iconZap} size={12} colour="var(--status-running)" />
        {news.length === 1 ? 'What was new' : `${news.length} things were new`}
      </span>
      {news.slice(0, NEWS_SHOWN).map((item) => (
        <span key={item.key} className={styles.newsLine}>
          {item.url ? <WebLink url={item.url}>{item.title}</WebLink> : item.title}
        </span>
      ))}
      {news.length > NEWS_SHOWN && <span className={styles.newsMore}>and {news.length - NEWS_SHOWN} more</span>}
    </div>
  )
}

/** Draws a message again when it was sent long enough ago that "Just now" becomes its time. */
const useLaterThanJustNow = (at: number): void => useDrawnAt(at + JUST_NOW_MS)

/** Draws once more at this time, for words that are others from then on. Nothing else may draw them meanwhile. */
function useDrawnAt(at: number | null): void {
  const [, redraw] = useState(0)
  useEffect(() => {
    const left = (at ?? 0) - Date.now()
    if (left <= 0) return
    // A timer may be some milliseconds early.
    const timer = setTimeout(() => redraw((count) => count + 1), left + 20)
    return () => clearTimeout(timer)
  }, [at])
}

/** How long something takes so far, which goes on by itself. */
function TimeSince({ at }: { at: number }) {
  const [, redraw] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => redraw((count) => count + 1), 1_000)
    return () => clearInterval(timer)
  }, [])
  return elapsed(Date.now() - at)
}

/** The permission that an answer was given to, once its decision has come. `null` for a question. */
function permissionOf(answered: ReadonlyMap<string, Decision>, decisionId: string): Decision | null {
  const decision = answered.get(decisionId)
  return decision && isPermission(decision) ? decision : null
}

/** Under an answered permission: when, and Copy, like under a message of the user. */
function PermissionFoot({ at, copy, fromTerminal }: { at: number; copy: string; fromTerminal: boolean }) {
  const [copied, setCopied] = useState(false)
  useLaterThanJustNow(at)
  return (
    <div className={styles.metadata} data-copy="skip">
      {fromTerminal && <span className={styles.fromTerminal}>{FROM_TERMINAL}</span>}
      <span className={styles.meta}>{sentAt(at)}</span>
      <button
        type="button"
        className={styles.copy}
        onClick={() =>
          void navigator.clipboard.writeText(copy).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        }
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

/** The answers of the user to questions asked one after another, in one card, numbered like the questions. */
function AnswersCard({
  answers,
  terminal,
  answered,
  folder,
}: {
  answers: AnswerBlock[]
  answered: ReadonlyMap<string, Decision>
  /** The folder of the task, which its commands do not say again. */
  folder: string | null
  /** The decisions that were answered with `vecdo` in a terminal, by their id. */
  terminal: ReadonlyMap<string, Decision>
}) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    const text = answers
      .map(({ decisionId, question, answer }, index) => {
        const permission = permissionOf(answered, decisionId)
        return `${index + 1}. ${permission ? copyOfPermission(permission, folder) : `${question}\n${answer}`}`
      })
      .join('\n\n')
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <section className={styles.answers} aria-label="Your answers">
      <div className={styles.answersHead} data-copy="skip">
        <span>Your answers · {answers.length} questions</span>
        <span className={styles.answersTime}>{timesOf(answers[0]?.at ?? 0, answers.at(-1)?.at ?? 0)}</span>
        <button type="button" className={styles.copy} onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {answers.map(({ key, decisionId, question, answer }, index) => {
        const from = terminal.get(decisionId)
        const { words, recommended } = answerWords((from && countedOnce(from)) ?? answer)
        const permission = permissionOf(answered, decisionId)
        if (permission)
          return (
            <div key={key} className={styles.answerRow}>
              <span className={styles.answerNumber}>{index + 1}</span>
              <PermissionAnswer decision={permission} folder={folder} />
              {(from || inOwnWords(permission)) && (
                <span className={styles.answerWords}>
                  {inOwnWords(permission) && <Linked text={words} />}
                  {from && (
                    <span className={styles.fromTerminal} data-copy="skip">
                      {FROM_TERMINAL}
                    </span>
                  )}
                </span>
              )}
            </div>
          )
        return (
          <div
            key={key}
            className={styles.answerRow}
            data-copy-text={`${index + 1}. ${question ? `${question}\n` : ''}${words}`}
          >
            <span className={styles.answerNumber}>{index + 1}</span>
            {question && <span className={styles.answerQuestion}>{question}</span>}
            <span className={styles.answerWords}>
              <Linked text={words} />
              {recommended && <span className={styles.answerRecommended}> · recommended</span>}
              {from && (
                <span className={styles.fromTerminal} data-copy="skip">
                  {FROM_TERMINAL}
                </span>
              )}
            </span>
          </div>
        )
      })}
    </section>
  )
}

/**
 * An answer whose status leaves things to the user: its points show in the card under it while that card is open, the
 * Decider took them on, or they were answered in it; else, like in older chats, they stay in the report, with Reply.
 */
function Report({
  text,
  lead,
  card,
  apart,
  replyId,
  onRun,
  onReply,
  links,
  handedOver,
  foot,
  over,
}: {
  text: string
  lead: AnswerLead | null | undefined
  card: string
  apart: boolean
  /** The message that closed its card, which is the card's own when its answers went. */
  replyId: string | null
  onRun?: ((command: string) => void) | undefined
  onReply?: ((point: string) => void) | undefined
  links: ChatLinks | null
  /** What the agent handed over with this answer, which stays in the report. */
  handedOver: HandedOver | null
  /** What can be done with what the report leaves, and what of it is over. */
  foot: ReactNode
  over: readonly StatusKind[] | undefined
}) {
  const kept = useKept(card)
  return (
    <Markdown
      text={text}
      lead={lead}
      onRun={onRun}
      onReply={onReply}
      links={links}
      handedOver={handedOver}
      foot={foot}
      over={over}
      decideApart={decidesApart(apart, replyId, kept)}
    />
  )
}

/**
 * Whether what the user decides in an answer shows apart from it, in its card: while the card shows it, and, like the
 * card, once the answers went, also when the app did not hear back but their message came.
 */
function decidesApart(apart: boolean, replyId: string | null, kept: Kept | null): boolean {
  return apart || kept?.sent === true || (replyId !== null && kept?.message === replyId)
}

/**
 * Message / Note: a quiet line from Vecdo with its mark in grey, or about an account with the tile of the account. A note
 * of several lines, like what was remembered or what the Decider left to the user, shows its first line, and the rest
 * when it is opened.
 */
function Note({ account = null, children }: { account?: Account | null; children: string }) {
  const [open, setOpen] = useState(false)
  const [first = '', ...rest] = children.split('\n')
  const more = rest.join('\n').trim()
  const icon = <span className={styles.noteIcon}>{account ? <AccountTile account={account} /> : <StillV />}</span>
  if (!more) {
    return (
      <div className={styles.note}>
        {icon}
        <span className={styles.sentence}>
          <Linked text={children} />
        </span>
        <span className={styles.line} />
      </div>
    )
  }
  return (
    <div className={styles.noteBlock}>
      <button type="button" className={styles.note} aria-expanded={open} onClick={() => setOpen(!open)}>
        {icon}
        <span className={styles.sentence}>{first.replace(/:\s*$/, '')}</span>
        <span className={open ? styles.chevronOpen : styles.chevron}>
          <Icon src={iconChevronRight} size={12} />
        </span>
        <span className={styles.line} />
      </button>
      {open && (
        <div className={styles.noteMore}>
          <Linked text={more} />
        </div>
      )}
    </div>
  )
}

/**
 * The line at the end of a finished turn: how long it worked, and what became of the problems that a review found, as
 * the owner decided on 2026-12-10 (A): fixed, which a review of the fixes found, or how many are left to the user, which
 * a click shows. When nobody looked at the fixes again, only that the review found problems, and when a review gave no
 * answer, that nobody reviewed the change.
 */
function EndOfTurn({ block, copy }: { block: Extract<Block, { type: 'worked' }>; copy?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const left = block.review === 'open' ? (block.left ?? '') : ''
  return (
    <div className={styles.workedBlock} data-copy="skip">
      <div className={styles.ended}>
        <span className={styles.endedLead}>
          <span className={styles.endedIcon}>
            <Icon src={iconDone} size={12} />
          </span>
          <span className={styles.endedText}>
            <span className={styles.endedHow}>Done</span> · {workedFor(block.ms)}
            {block.review === 'fixed' && <span className={styles.fixed}> · review problems fixed</span>}
            {block.review === 'found' && <span className={styles.amber}> · the review found problems</span>}
            {block.review === 'skipped' && <span className={styles.amber}> · not reviewed</span>}
            {block.review === 'open' &&
              (left.trim() ? (
                <>
                  {' · '}
                  <button type="button" className={styles.left} aria-expanded={open} onClick={() => setOpen(!open)}>
                    {problemsIn(left)} left
                    <span className={open ? styles.chevronOpen : styles.chevron}>
                      <Icon src={iconChevronRight} size={12} />
                    </span>
                  </button>
                </>
              ) : (
                <span className={styles.amber}> · problems left</span>
              ))}
            {copy}
          </span>
        </span>
      </div>
      {open && left.trim() && <pre className={styles.leftList}>{left}</pre>}
    </div>
  )
}

/**
 * How a turn ended when it did not finish by itself: stopped by the user, cut off, or stopped by a problem, with how long
 * it worked, and Continue when it can go on.
 */
function Ended({
  ms,
  problem = false,
  paused = false,
  waits = false,
  title,
  action = null,
  copy = null,
  left = 0,
  children,
}: {
  ms: number | undefined
  /** How many messages of the user it left without an answer. */
  left?: number
  problem?: boolean
  /** The user paused it: two bars, not the square of a stop. */
  paused?: boolean
  /** It goes on by itself later: a clock. */
  waits?: boolean
  /** More about it, where the mouse rests on it. */
  title?: string
  action?: (() => void) | null
  /** Copy of what the agent said in the turn. */
  copy?: ReactNode
  children: string
}) {
  return (
    <div className={styles.ended} data-copy="skip">
      <span className={styles.endedLead}>
        <span className={styles.endedIcon}>
          {problem ? (
            <Icon src={iconProblem} size={12} />
          ) : waits ? (
            <Icon src={iconClock} size={12} />
          ) : paused ? (
            <span className={styles.pausedMark} />
          ) : (
            <span className={styles.stopped} />
          )}
        </span>
        <span className={styles.endedText}>
          <span className={styles.endedHow} title={title || undefined}>
            <Linked text={children} />
          </span>
          {ms !== undefined && ` · ${workedFor(ms)}`}
          {left > 0 && (
            <span className={styles.leftOpen}>
              {' · '}
              <span className={styles.ring} />
              {`${left} ${left === 1 ? 'message' : 'messages'} not answered yet`}
            </span>
          )}
          {copy}
        </span>
      </span>
      {action && (
        <Button look="secondary" onClick={action}>
          Continue
        </Button>
      )}
    </div>
  )
}

/**
 * The line of a chat that a limit stopped and that goes on by itself: for which login it waits and until when, and what
 * the user can do. Once it has gone on, only that the limit was reached. `name`: of the account that this is about.
 */
function AtLimit({
  note,
  name,
  onGo,
  copy,
}: {
  note: Extract<Extract<Block, { type: 'note' }>['note'], { kind: 'waits' }>
  name: string
  onGo: (() => void) | null
  copy: ReactNode
}) {
  const { at, said, over, waitsFor, ms } = note
  // "Tomorrow" is another day after midnight, also in a chat that stays open.
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (over) return
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [over])
  // Only what is kept for the user holds it then, which their own Continue takes.
  const action = waitsFor === 'kept' && !over ? onGo : null
  return (
    <Ended ms={ms} waits action={action} copy={copy} title={said}>
      {over ? `${name} reached its limit ${atTime(at)}` : waitsWords(note, name, Math.max(now, Date.now()))}
    </Ended>
  )
}

/** Whether a step runs, worked or failed. */
const markOf = (ok: boolean | null) => (ok === null ? styles.markRunning : ok ? styles.markDone : styles.markFailed)

/** Of a step that did not run, because nobody was asked about it, the mark says why. */
function StepMark({ tool }: { tool: ToolStep }) {
  const note = notRunNote(tool)
  if (note) return <span className={styles.markSkipped} role="img" aria-label={note} title={note} />
  return <span className={markOf(tool.ok)} />
}

/**
 * One step of an activity: whether it worked and what it did. A file it read or edited in the task opens beside the
 * chat with a click; a command opens to show all of it, and the folder it went to with cd shows among the files.
 */
function Step({ tool, folder }: { tool: ToolStep; folder: string | null }) {
  const [whole, setWhole] = useState(false)
  const { places, onOpenFile, onShowFolder } = useContext(StepPlaces)
  const onDisk = useOnDisk()
  const rowMenu = useRowMenu()
  const text = withoutFolder(tool.title, folder)
  const file = onOpenFile ? fileOfStep(tool, places) : null
  /** Show in Finder and Copy path of a file or folder of the task, when the app is around the window. */
  const diskRows = (repository: string | null, path: string): MenuRow[] =>
    onDisk
      ? [
          { key: 'reveal', icon: iconFolderOpen, name: REVEAL_LABEL, onPick: () => onDisk.reveal(repository, path) },
          { key: 'copy', icon: iconCopy, name: 'Copy path', onPick: () => onDisk.copyPath(repository, path) },
        ]
      : []
  const reveal = (repository: string | null, path: string) =>
    onDisk && (
      <button
        type="button"
        className={styles.stepReveal}
        title={REVEAL_LABEL}
        aria-label={`${REVEAL_LABEL}: ${path}`}
        onClick={() => onDisk.reveal(repository, path)}
      >
        <Icon src={iconFolderOpen} size={14} />
      </button>
    )
  if (file) {
    const rows: MenuRow[] = [
      { key: 'open', icon: iconFile, name: 'Preview', onPick: () => onOpenFile?.(file) },
      ...diskRows(file.repository, file.path),
    ]
    return (
      <div className={styles.stepLine}>
        <button
          type="button"
          className={styles.step}
          title={`Preview ${file.path}`}
          onClick={() => onOpenFile?.(file)}
          onContextMenu={(event) => {
            event.preventDefault()
            rowMenu.open(tool.id, rows, event.currentTarget)
          }}
        >
          <StepMark tool={tool} />
          <span className={styles.stepVerb}>{stepVerb(tool)}</span>
          <code className={styles.stepLink}>{text.split('\n')[0]}</code>
        </button>
        {reveal(file.repository, file.path)}
        {rowMenu.menu}
      </div>
    )
  }
  const into = onShowFolder ? folderOfStep(tool, places) : null
  return (
    <div className={styles.stepLine}>
      <button type="button" className={styles.step} aria-expanded={whole} onClick={() => setWhole(!whole)}>
        <StepMark tool={tool} />
        <span className={styles.stepVerb}>{stepVerb(tool)}</span>
        <code className={whole ? styles.stepWhole : styles.stepText} title={whole ? undefined : text}>
          {whole ? text : text.split('\n')[0]}
        </code>
      </button>
      {into && (
        <button
          type="button"
          className={styles.stepFolder}
          title={`Show ${into.path} in Files`}
          onClick={() => onShowFolder?.(into)}
          onContextMenu={(event) => {
            event.preventDefault()
            rowMenu.open(
              tool.id,
              [
                { key: 'files', icon: iconFolder, name: 'Show in Files', onPick: () => onShowFolder?.(into) },
                ...diskRows(into.repository, into.path),
              ],
              event.currentTarget,
            )
          }}
        >
          <Icon src={iconFolder} size={14} />
          <span className={styles.stepFolderName}>{into.path}</span>
        </button>
      )}
      {into && reveal(into.repository, into.path)}
      {rowMenu.menu}
    </div>
  )
}

/** What an activity did, step by step, when its line is opened. */
function Steps({
  block,
  nameOf,
  folder,
}: {
  block: Extract<Block, { type: 'activity' }>
  nameOf: NameOf
  folder: string | null
}) {
  return (
    <div className={styles.steps}>
      {stepsOf(block).map((step) =>
        'tool' in step ? (
          <Step key={step.tool.id} tool={step.tool} folder={folder} />
        ) : (
          <div key={step.thought.key} className={styles.thought}>
            <span
              className={styles.stepVerb}
              title={step.thought.ms === null ? undefined : `For ${workedFor(step.thought.ms)}`}
            >
              {step.thought.ms === null ? 'Thinking' : 'Thought'}
            </span>
            <p className={styles.thoughtText}>{thoughtText(step.thought.text)}</p>
          </div>
        ),
      )}
      {checksIn(block).map((check, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a check can run more than once
        <div key={`${check.name}-${index}`} className={styles.check}>
          <div className={styles.checkRow} title={checkWords(check)}>
            <CheckMark check={check} className={styles.checkMark} />
            <span className={styles.stepVerb}>Check</span>
            <code className={styles.stepText}>
              {check.command ? `${check.name} · ${withoutFolder(check.command, folder)}` : check.name}
            </code>
          </div>
          {check.ok === false && check.output && <pre className={styles.output}>{check.output}</pre>}
        </div>
      ))}
      {block.review && (
        <div className={styles.check}>
          <div className={styles.checkRow}>
            <span className={block.review.unfinished ? styles.markSkipped : markOf(block.review.ok)} />
            <span className={styles.stepVerb}>Review</span>
            <span className={styles.stepText}>
              {block.review.fixes
                ? `${nameOf(block.review.accountId).name} checks the fixes`
                : `${nameOf(block.review.accountId).name}, in a clean session`}
            </span>
            <span
              className={
                block.review.unfinished || block.review.unseen
                  ? styles.statusSkipped
                  : block.review.ok === false
                    ? styles.statusFailed
                    : styles.status
              }
            >
              {block.review.unfinished
                ? 'did not finish'
                : block.review.ok === null
                  ? 'running'
                  : block.review.ok
                    ? block.review.fixes
                      ? 'fixed'
                      : 'no problems'
                    : block.review.fixes
                      ? 'problems left'
                      : 'problems'}
              {block.review.unseen && `, ${problemsIn(block.review.unseen)} not shown`}
            </span>
          </div>
          {block.review.ok === false && block.review.findings && (
            <pre className={styles.output}>{block.review.findings}</pre>
          )}
        </div>
      )}
    </div>
  )
}

/** A file that came with a message: its picture, or its name and size. */
function FileOfMessage({
  file,
  read,
  onView,
}: {
  file: Attachment
  read?: (id: string) => Promise<{ mediaType: string; data: string }>
  /** Opens it in the viewer. */
  onView?: () => void
}) {
  const picture = usePicture(file, read)
  const kind = kindOfFile(file.mediaType, file.name)
  return picture ? (
    <button
      type="button"
      className={styles.pictureButton}
      data-copy-text={file.name}
      title={file.name}
      disabled={!onView}
      aria-label={`Preview ${file.name}`}
      onClick={onView}
    >
      <img className={styles.filePicture} src={picture} alt={file.name} />
      <span className={styles.view}>Preview</span>
    </button>
  ) : kind === 'video' ? (
    // A recording plays in the viewer: its card shows what it is, without loading it with every chat.
    <button
      type="button"
      className={styles.videoCard}
      data-copy-text={file.name}
      title={file.name}
      disabled={!onView}
      aria-label={`Play ${file.name}`}
      onClick={onView}
    >
      <span className={styles.play} aria-hidden>
        ▶
      </span>
      <span className={styles.videoName}>{file.name}</span>
      <span className={styles.videoSize}>{sizeOf(file.size)}</span>
    </button>
  ) : (
    <button
      type="button"
      className={styles.file}
      data-copy-text={file.name}
      title={file.name}
      disabled={!onView}
      onClick={onView}
    >
      <span className={styles.fileBadge}>{BADGES[kind] ?? <Icon src={iconFile} size={14} />}</span>
      <span className={styles.fileName}>{file.name}</span>
      <span className={styles.fileSize}>{sizeOf(file.size)}</span>
      {onView && <span className={styles.fileOpen}>{kind === 'audio' ? 'Play' : 'Preview'}</span>}
    </button>
  )
}

/** What a file is, on its card, in the place of the icon. */
const BADGES: Partial<Record<ReturnType<typeof kindOfFile>, string>> = { audio: '♪', pdf: 'PDF' }

/**
 * A file that the agent showed, like a screenshot of the app it tested, with what it shows. Its viewer shows the original
 * in Finder, when the engine finds it where Vecdo may show it.
 */
function AgentFile({
  file,
  title,
  from,
  read,
}: {
  file: Attachment
  title: string | null
  /** The whole path of the original, `null` in chats from before Vecdo kept it. */
  from: string | null
  read?: (id: string) => Promise<{ mediaType: string; data: string }>
}) {
  const { locator } = useContext(StepPlaces)
  const [viewing, setViewing] = useFileViewer([{ file, title, from }], locator)
  // Only once it is opened, so that a long chat does not look for every file it showed.
  const original = useLocated(viewing !== null ? locator : null, from)
  const whereOf = useWhereOf()
  const origin: Origin | null =
    original?.kind === 'file' && bridge?.reveal
      ? { where: whereOf(original.disk), label: REVEAL_LABEL, reveal: () => void bridge?.reveal(original.disk) }
      : null
  return (
    <div className={styles.agentFile}>
      {title && <p className={styles.agentFileTitle}>{title}</p>}
      <FileOfMessage file={file} read={read} onView={read ? () => setViewing(0) : undefined} />
      {viewing !== null && read && (
        <Viewer files={[file]} start={0} read={read} originOf={() => origin} onClose={() => setViewing(null)} />
      )}
    </div>
  )
}

/** A folder of a message, which its agent read where it is, with what is at its top, or a file that stayed there. */
function FolderCard({ folder }: { folder: SharedFolder }) {
  const [open, setOpen] = useState(false)
  const path = shortPath(folder.path, bridge?.home ?? null)
  return (
    <section className={styles.folderCard} aria-label={folder.name} data-copy-text={path}>
      <div className={styles.folderHead}>
        <span className={styles.folderIcon}>
          <Icon src={folder.file ? iconFileThere : iconFolder} size={16} />
        </span>
        <span className={styles.folderText}>
          <span className={styles.folderName}>{folder.name}</span>
          <span className={styles.folderFacts} title={folder.path}>
            {placeFacts(folder, path)}
          </span>
        </span>
        {folder.entries.length > 0 && (
          // No words of the card: a drag that only reaches it copies no path.
          <button
            type="button"
            className={styles.folderFiles}
            aria-expanded={open}
            data-copy="skip"
            onClick={() => setOpen(!open)}
          >
            {open ? 'Hide' : 'Files'}
          </button>
        )}
      </div>
      {open && (
        <ul className={styles.folderList}>
          {folder.entries.map((entry) => (
            <li key={entry.name} className={styles.folderEntry}>
              <Icon src={entry.folder ? iconFolder : iconFile} size={14} />
              <span className={styles.folderEntryName}>{entry.name}</span>
              <span className={styles.folderEntrySize}>{entry.size === null ? '' : sizeOf(entry.size)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The number of a task of a main chat, in the colour of how it is now. */
function TaskNumber({ member, tone }: { member: number; tone: MarkTone }) {
  return (
    <span className={`${styles.number} ${styles[tone]}`} data-copy="skip">
      {member}
    </span>
  )
}

/** In a main chat: the tasks it split off at one time, each with how it is now. A click opens one. */
function SplitCard({
  members,
  ofBot,
  onOpen,
}: {
  members: Member[]
  ofBot: boolean
  onOpen?: (workspaceId: string) => void
}) {
  return (
    <div className={styles.split}>
      <p className={styles.splitHead}>
        Split into {members.length === 1 ? 'a task' : `${members.length} tasks`}, managed{' '}
        {ofBot ? `by ${BOT_NAME}` : 'from here'}
      </p>
      {members.map((member) => {
        const { chat } = member.task
        const is = markOfTask(chat)
        return (
          <button
            key={member.task.workspace.id}
            type="button"
            className={styles.splitRow}
            title="Open this task by itself"
            data-copy-text={`${chat.title} · ${NAME_OF_MARK[is]}`}
            onClick={() => onOpen?.(member.task.workspace.id)}
          >
            <TaskNumber member={member.number} tone={toneOfMark(is)} />
            <span className={styles.splitTitle}>{chat.title}</span>
            <TaskMark is={is} colour="var(--status-running)" done="var(--status-done)" says={standsWords(chat)} />
          </button>
        )
      })}
    </div>
  )
}

/** In a main chat: what one of its tasks said, was told or asked, or showed, with its number. */
function MemberLine({
  line,
  onArtifact,
  onQuestion,
  read,
  locatorOf,
  messageKey,
  onReply,
  onQuote,
  answered,
}: {
  line: FamilyLine
  answered: ReadonlyMap<string, Decision>
  onArtifact?: (artifact: PageTab) => void
  onQuestion?: (order: number) => void
  read?: ((id: string) => Promise<{ mediaType: string; data: string }>) | undefined
  locatorOf?: ((workspaceId: string) => Locator) | undefined
  messageKey: string
  onReply?: ((key: string) => void) | undefined
  onQuote?: (quote: Quote) => void
}) {
  const replies = onReply && (
    <button type="button" className={styles.copy} data-copy="skip" onClick={() => onReply(messageKey)}>
      Reply
    </button>
  )
  const who = (
    <span className={styles.memberWho}>
      <span className={styles.memberTitle}>{line.title}</span>
      <span className={styles.memberTime} data-copy="skip">
        {timeOfDay(line.at)}
      </span>
      {line.kind === 'said' && replies}
    </span>
  )
  useLaterThanJustNow(line.at)
  // A page of the task is a page of its project, which may be another one than that of the main chat.
  const projectId = line.kind === 'delivered' ? line.projectId : null
  const { chatId } = line
  const pageNow = useRef(onArtifact)
  pageNow.current = onArtifact
  const openPage = useCallback(
    (page: PageTab) => pageNow.current?.(projectId ? { ...page, projectId, chatId } : page),
    [projectId, chatId],
  )
  switch (line.kind) {
    case 'to':
      return (
        <div className={styles.you} data-message={messageKey}>
          <span className={styles.memberTo}>
            To <TaskNumber member={line.member} tone="quiet" /> {line.title}
          </span>
          <div className={styles.userMessage}>
            <div className={styles.bubble}>
              {line.quote && (
                <QuoteLine
                  quote={line.quote}
                  agent={line.title}
                  onOpen={onQuote && (() => line.quote && onQuote(line.quote))}
                />
              )}
              <p className={styles.bubbleText} data-words>
                <Linked text={line.text} />
              </p>
            </div>
            {(replies || line.sending) && (
              <div className={styles.metadata} data-copy="skip">
                {line.sending && <span className={ADDED.sending?.look}>{ADDED.sending?.words}</span>}
                <span className={styles.meta}>{sentAt(line.at)}</span>
                {!line.sending && replies}
              </div>
            )}
          </div>
        </div>
      )
    case 'asked':
      return (
        <div className={styles.memberLine}>
          <TaskNumber member={line.member} tone="waiting" />
          <button type="button" className={styles.memberAsks} onClick={() => onQuestion?.(line.order)}>
            <span className={styles.order} data-copy="skip">
              {line.order + 1}
            </span>
            <span className={styles.memberQuestion}>{line.question}</span>
            <span className={styles.memberHint} data-copy="skip">
              {line.order === 0 ? 'answer it below' : 'waits'}
            </span>
          </button>
        </div>
      )
    case 'letDo':
      return (
        <div className={styles.memberLine}>
          <TaskNumber member={line.member} tone="quiet" />
          <p className={styles.memberEnded}>{line.text}</p>
        </div>
      )
    case 'answered': {
      const decided = answered.get(line.decisionId) ?? null
      const instead = insteadWords(line, decided, answered.get(decided?.aside?.of ?? ''))
      const question = instead && decided && isPermission(decided) ? asideTitle(line.question) : line.question
      const permission = line.byBot || instead ? null : permissionOf(answered, line.decisionId)
      if (permission)
        return (
          <div className={styles.memberLine}>
            <TaskNumber member={line.member} tone="quiet" />
            <div className={styles.memberAnswered}>
              <PermissionAnswer decision={permission} folder={null} />
              <span className={styles.memberTime} data-copy="skip">
                {timeOfDay(line.at)}
              </span>
            </div>
          </div>
        )
      return (
        <div className={styles.memberLine}>
          <TaskNumber member={line.member} tone="quiet" />
          <p className={styles.memberAnswered} data-copy-text={`${question} → ${instead ?? line.answer}`}>
            <span className={styles.memberQuestion}>{question}</span>
            <span className={styles.memberArrow}>→</span>
            <span className={styles.memberAnswer}>
              {instead ?? line.answer}
              {line.byBot && !instead && ` · ${BY_THE_BOT}`}
            </span>
            <span className={styles.memberTime} data-copy="skip">
              {timeOfDay(line.at)}
            </span>
          </p>
        </div>
      )
    }
    case 'artifact':
      return (
        <div className={styles.memberLine}>
          <TaskNumber member={line.member} tone="quiet" />
          <div className={styles.memberBody}>
            {who}
            <button
              type="button"
              className={styles.artifact}
              title="Preview it beside the chat"
              onClick={() =>
                onArtifact?.({
                  ...{ name: line.name, title: line.artifact },
                  ...{ kind: line.artifactKind, projectId: line.projectId, chatId: line.chatId },
                })
              }
            >
              <span className={styles.artifactIcon}>
                <Icon src={iconFile} size={14} />
              </span>
              <span className={styles.artifactText}>
                <span className={styles.artifactTitle}>{line.artifact}</span>
                <span className={styles.artifactKind} data-copy="skip">
                  {line.artifactKind === 'html' ? 'Page' : 'Document'}
                </span>
              </span>
              <span className={styles.artifactOpen} data-copy="skip">
                Preview
              </span>
            </button>
          </div>
        </div>
      )
    case 'delivered':
      // What the task handed over with its answer, so that it opens from here, without opening the task.
      return (
        <div className={styles.memberLine}>
          <TaskNumber member={line.member} tone="quiet" />
          <div className={styles.memberBody}>
            <DeliveredList
              handedOver={line.handedOver}
              read={read}
              locator={locatorOf?.(line.workspaceId) ?? null}
              onArtifact={openPage}
            />
          </div>
        </div>
      )
    case 'files':
      // What the task showed, like screenshots of designs, so that the user sees them here and decides.
      return (
        <div className={styles.memberLine}>
          <TaskNumber member={line.member} tone="quiet" />
          <div className={styles.memberBody}>
            {who}
            <ShownFiles files={line.files} read={read} locator={locatorOf?.(line.workspaceId) ?? null} />
          </div>
        </div>
      )
    case 'ended':
      return (
        <div className={styles.memberLine}>
          <TaskNumber member={line.member} tone={line.how === 'failed' ? 'failed' : 'quiet'} />
          <p className={styles.memberEnded}>
            {line.title}{' '}
            {line.how === 'failed'
              ? `stopped by a problem: ${line.text}`
              : line.how === 'paused'
                ? 'was paused'
                : 'was stopped'}
          </p>
        </div>
      )
    case 'said':
      return (
        <div className={styles.memberLine} data-message={messageKey}>
          <TaskNumber member={line.member} tone="quiet" />
          <div className={styles.memberBody}>
            {who}
            <MemberSaid text={line.text} over={line.over} />
          </div>
        </div>
      )
  }
}

/** Up to this many pixels an answer of a task shows whole; a longer one shows its first lines and Show all. */
const SAID_WHOLE_PX = 210

/** What a task said, in its main chat: whole when it is short, else its first lines, and all of it with Show all. */
function MemberSaid({ text, over }: { text: string; over: readonly StatusKind[] | undefined }) {
  const words = useRef<HTMLDivElement>(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const element = words.current
    if (!element) return
    const measure = () => setLong(element.offsetHeight > SAID_WHOLE_PX)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watching = new ResizeObserver(measure)
    watching.observe(element)
    return () => watching.disconnect()
  }, [])
  return (
    <>
      <div className={long && !open ? styles.memberSaidCut : undefined}>
        <div ref={words} className={styles.memberSaid} data-words>
          <Markdown text={text} over={over} />
        </div>
      </div>
      {long && (
        <button
          type="button"
          className={styles.memberAll}
          aria-expanded={open}
          data-copy="skip"
          onClick={() => {
            flushSync(() => setOpen(!open))
            // One that was many screens long is short again, and may be above what shows: the user goes on where it is.
            if (open) words.current?.parentElement?.scrollIntoView?.({ block: 'nearest' })
          }}
        >
          {open ? 'Show less' : 'Show all'}
          <span className={open ? styles.chevronOpen : styles.chevron}>
            <Icon src={iconChevronRight} size={12} />
          </span>
        </button>
      )}
    </>
  )
}
