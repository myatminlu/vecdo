import type { About, BotSettings, Manages, Quote, Reference, ReplyTo, StandsOpens, VecdoBot } from '@vecdo/protocol'
import { BOT_DEFAULTS, CONTINUE, EFFORT_NAMES, notAnswered, workOf } from '@vecdo/protocol'
import {
  type CSSProperties,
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
import { isLow } from '../accounts/plan.ts'
import { lessMotion } from '../appearance/prefs.ts'
import { showPart } from '../board/SideHead.tsx'
import { openPart, useSideView } from '../board/side-view.ts'
import { uploadsOf } from '../composer/attachments.ts'
import { Composer, type Picker } from '../composer/Composer.tsx'
import { Connecting } from '../composer/ConnectAccount.tsx'
import { keptFile, outgoing, wordsOnly } from '../composer/chips.ts'
import { useDraft, useDraftReply } from '../composer/drafts.ts'
import { focusComposer, hasWords } from '../composer/MessageEditor.tsx'
import { hasMessage, send as sendAway, usePressOnce, useSending } from '../composer/sending.ts'
import { adviceForDecision } from '../decider/plan.ts'
import type { LogPart } from '../decisions/plan.ts'
import { bridge } from '../engine.ts'
import { usageAge, usageLeft } from '../new-conversation/plan.ts'
import { PanelEdge } from '../panel/PanelEdge.tsx'
import { attachmentTab, closePage, NO_PAGES, openPage, showPage } from '../panel/pages.ts'
import { keepPanelWidth, keptPanelWidth, LIST_WIDTH_KEY, panelMost, panelWidth } from '../panel/tools.ts'
import { useWindowWidth } from '../panel/width.ts'
import { isInFront } from '../parts/pane.ts'
import { accountColour, Button } from '../parts/parts.tsx'
import { type StopsLeft, stopsLeft } from '../parts/StopLeft.tsx'
import { useSteady } from '../parts/steady.ts'
import { tasksOf } from '../shell/plan.ts'
import { shortcutOf, taskKeyOf } from '../shell/shortcuts.ts'
import { Under } from '../shell/under.ts'
import { type EngineData, type EngineState, useChat } from '../state/engine-state.ts'
import { useProblemOf } from '../task/answering.ts'
import { useAtEnd, wayBackShows } from '../task/at-end.ts'
import { DecisionCard } from '../task/DecisionCard.tsx'
import { Earlier, KeepsPlace, nearsStart } from '../task/Earlier.tsx'
import { type ChatPreview, OpenPreview } from '../task/file-preview.ts'
import { foldsNow, isFolded, setFolds, settled, useFolds, withFold } from '../task/fold.ts'
import { useNames } from '../task/names.ts'
import { sendingBlocks } from '../task/on-its-way.ts'
import { Locator } from '../task/paths.ts'
import { onShowLater, replyToOf, showLater, shownLater } from '../task/replies.ts'
import { pageOfQuestion, type ShownFor, type ShownPage, shownFor } from '../task/shown.ts'
import type { SendsYes } from '../task/steps-card.ts'
import { blocksAfter, knownOf, transcript } from '../task/transcript.ts'
import { useNewPart } from '../task/useNewPart.ts'
import { type Way, WayButton } from '../task/WayButton.tsx'
import { freshSince, withWakesFolded } from '../task/wakes.ts'
import { AwayPart } from './AwayPart.tsx'
import { Board } from './Board.tsx'
import { BotConversation } from './BotConversation.tsx'
import { BotCharacter } from './BotMood.tsx'
import styles from './BotPage.module.css'
import { BotPanel, type ChatNews } from './BotPanel.tsx'
import { ComputerRow } from './ComputerRow.tsx'
import { ComputerView } from './ComputerView.tsx'
import { botChoice, botPicker, choiceNotes } from './choice.ts'
import { useHanded } from './Everything.tsx'
import { Everything } from './everything.ts'
import { FirstMessages, firstMessages } from './FirstMessages.tsx'
import { GoalCards } from './GoalCards.tsx'
import { cursorPoint, type Point } from './gaze.ts'
import { handedRows } from './hand-overs.ts'
import { MemoryPane } from './memory/MemoryPane.tsx'
import { MemoryRow } from './memory/MemoryRow.tsx'
import { beginsAnew } from './memory/steps.ts'
import { goneIn } from './mentions.ts'
import { type Needs, NeedsLine } from './NeedsLine.tsx'
import { Perch } from './Perch.tsx'
import { type BotPages, type BotTab, COMPUTER, listWidth, MEMORY, tabOfPage } from './panel.ts'
import { agentsAt, askerName, botQuestions, haltedWords, ledByBot, stoppedWords } from './plan.ts'
import { openSetUp } from './setting-up.ts'
import { SET_UP } from './setup.ts'
import { useBotMentions } from './useBotMentions.ts'
import { useComputer } from './useComputer.ts'
import { isSoon, useAskedAway } from './useWhileAway.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const openLink = (url: string) => (bridge ? void bridge.open(url) : void window.open(url, '_blank', 'noopener'))

/** How wide the page must be for the tasks beside the chat, and beside it where the chat of a task came in as well. */
const BESIDE_FROM = 760
export const BESIDE_LEAST = 684

/** How large its character is in the empty chat, and then on the message box. */
const CHARACTER_PX = 112
const PERCH_PX = 52
/** How long it looks at the last letter after it was written. */
const LISTENS_MS = 1_500

interface PageProps {
  state: EngineState
  /** All of the engine's data, with the chat of the bot itself. */
  data: EngineData
  bot: VecdoBot
  /** Every task by whose turn it is (SideList.tsx), and how many need the user. */
  list?: ReactNode
  needs?: Needs | null
  /** Whether the tasks show, and whether there is room for them beside the chat. Else they lie over the chat. */
  board: boolean
  room: boolean
  /** From which width of the page there is. */
  roomFrom?: number
  onRoom: (room: boolean) => void
  /** Shows the tasks or puts them away, `null` for as there is room. */
  onBoard?: (board: boolean | null) => void
  /** Opens the Board, a page of its own: with all tasks, or only those of a goal by its title. */
  onOpenBoard?: (goal: string | null) => void
  /** The goals that have tasks there. */
  boardHas?: readonly string[]
  /** What is opened beside the chat, as tabs after the tasks, like the page of a question. */
  pages?: BotPages
  onPages?: (change: (pages: BotPages) => BotPages) => void
  /** Where only the chat shows, like on the Board: what else opens beside it, like the page of a question. */
  onTab?: (tab: BotTab) => void
  /** The tabs lie over the whole window, the chat under them, and what that has that the user has not seen. */
  whole?: boolean
  onWhole?: (whole: boolean) => void
  news?: ChatNews
  busy: boolean
  onResume: () => void
  onOpenTask: (workspaceId: string) => void
  /** Who manages the tasks of a main chat that the bot leads. */
  onManage: (workspaceId: string, who: Manages) => void
  onOpenSkill: (name: string) => void
  onOpenProject: (projectId: string) => void
  onSettings: () => void
  /** Shows a part of what the bot did, one by one. */
  onSeeLog?: (part: LogPart | 'done') => void
  /** Says something over all pages, like what became of an answer here once the user is elsewhere. */
  onNote?: (note: string) => void
}

/**
 * Vecdo Bot: one chat for all projects, as the owner chose on 2026-12-19 (design 1), and since 2026-12-30 only what they and
 * the bot say to each other in it: every task, the goals and what is about the bot itself stand beside it. The questions of
 * its tasks that are the user's come together here, each with what the bot prepared or would answer, and what a task showed
 * for its question opens beside the chat, as in the chat of the task.
 */
export function BotPage(props: PageProps) {
  const { state, bot, board, room, roomFrom = BESIDE_FROM, onRoom, data, onOpenTask, onOpenProject, onSettings } = props
  const { pages = NO_PAGES, onPages, onBoard, whole = false, onWhole = () => {}, news = null } = props
  const { list = null, onOpenBoard, boardHas } = props
  const { client } = state
  const { settings } = data
  /** With what the bot itself works: one setting, for its composer, beside its chat and in its settings. */
  const [choiceProblem, setChoiceProblem] = useState<string | null>(null)
  /** The last choice on its way to the settings. */
  const choosing = useRef<Promise<void> | null>(null)
  const choose = (worksOn: BotSettings['worksOn']) => {
    setChoiceProblem(null)
    choosing.current = client.request('settings.set', { vecdoBot: { worksOn: worksOn ?? null } }).then(
      () => {},
      (error: unknown) => setChoiceProblem(messageOf(error)),
    )
  }
  const connecting = useContext(Connecting)
  const picker =
    settings &&
    botPicker({ bot, accounts: data.accounts, chats: data.chats, settings }, choose, {
      // One order for every menu of models, whichever of them it was changed in.
      onOrder: (order, chosen) =>
        void client
          .request('settings.set', chosen ? { menuModels: order } : { modelOrder: order })
          .catch((error: unknown) => setChoiceProblem(messageOf(error))),
      ...(connecting ? { onAddAccount: () => connecting.openAccounts(true) } : {}),
      onTick: onSettings,
    })
  const notes = choiceNotes(bot, data.chats, data.allAccounts)
  const { projects, workspaces, chats } = data
  const handed = useMemo(() => {
    const titles = new Map(tasksOf(workspaces, chats).map(({ workspace, chat }) => [workspace.id, chat.title]))
    return handedRows(projects, workspaces, (id) => titles.get(id))
  }, [projects, workspaces, chats])
  const { chatId } = bot
  const page = useRef<HTMLDivElement>(null)
  const view = useRef<HTMLDivElement>(null)
  const told = useRef(onRoom)
  told.current = onRoom
  /** How wide the page is, for the widest that the tabs can be beside the chat. */
  const [wide, setWide] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: with its chat it is another page
  useLayoutEffect(() => {
    const box = page.current
    if (!box) return
    const look = () => {
      setWide(box.clientWidth)
      told.current(box.clientWidth >= roomFrom)
    }
    look()
    const watch = new ResizeObserver(look)
    watch.observe(box)
    return () => watch.disconnect()
  }, [chatId, roomFrom])
  // The tabs are as wide as the panel of a task, and the user drags the same edge.
  const [chosenWidth, setChosenWidth] = useState(keptPanelWidth)
  // The computer was too wide so, as the owner said on 2027-01-02. It is as wide as the tasks, whose edge the user drags too,
  // also without tabs, and what they choose for these two is kept apart.
  const isPage = pages.list.some(({ name, kind }) => name === pages.shown && kind !== 'computer')
  const [listChosen, setListChosen] = useState(() => keptPanelWidth(LIST_WIDTH_KEY))
  const [resizing, setResizing] = useState(false)
  const width = panelWidth(isPage ? chosenWidth : (listChosen ?? listWidth(wide)), true, wide, useWindowWidth())
  const chooseWidth = (chosen: number | null) => {
    if (isPage) setChosenWidth(chosen)
    else setListChosen(chosen)
    keepPanelWidth(chosen, isPage ? undefined : LIST_WIDTH_KEY)
  }
  const tabs = pages.list.length > 0
  const open = (tab: BotTab) => {
    if (props.onTab) return props.onTab(tab)
    onPages?.((now) => openPage(now, tab))
    if (!board) onBoard?.(true)
  }
  // The files and pictures of a question open beside the chat too, like in a task.
  const latest = useRef(open)
  latest.current = open
  const preview = useCallback((shown: ChatPreview) => {
    const tab = attachmentTab(shown)
    if (tab) latest.current(tab)
  }, [])
  // How this computer is, measured only while the user sees it: over all tasks, or in its tab.
  const tabShown = pages.list.find(({ name }) => name === pages.shown) ?? null
  // Under another chat nobody sees them.
  const under = useContext(Under)
  const seesTasks = chatId !== null && board && !tabShown && !under
  const seesOwn = useSideView().open.includes('bot') && seesTasks
  const seesComputer = board && tabShown?.kind === 'computer' && !under
  // In its tab too, because a look at all programs comes too seldom for the charts while the computer is busy.
  const computerNow = useComputer(state.client, 'computer.now', onPages !== undefined && (seesTasks || seesComputer))
  const computerLook = useComputer(state.client, 'computer.look', seesComputer)
  const stopLeft: StopsLeft = useSteady((ids, data) => stopsLeft(client)(ids, data))
  /** The tabs lie over the chat: over the whole window, or in a narrow one, where nothing of it is left to see. */
  const covered = board && tabs && (whole || !room)
  /** Puts away what stands beside the chat, or over it in a narrow window. The message box has the keys then. */
  const close = () => {
    onBoard?.(room ? false : null)
    requestAnimationFrame(() => focusComposer(false, page.current))
  }
  /** The list of all parts shows beside the chat, in a narrow window over it. */
  const showParts = () => {
    if (tabShown) onPages?.((now) => showPage(now, null))
    if (!board) onBoard?.(true)
  }
  /** Shows what needs the user there, with the keys on the first of it. */
  const see = () => {
    openPart('needs', true)
    showParts()
    requestAnimationFrame(() => showPart(page.current?.querySelector<HTMLElement>('[data-part="needs"]') ?? null))
  }
  const askedAway = useAskedAway()
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each time that they asked for it
  useEffect(() => {
    if (isSoon(askedAway)) showParts()
  }, [askedAway, room])
  /** What happens in the chat: when that is under the tabs it comes back first, because nothing there takes the keys. */
  const inChat = (then: () => void) => {
    if (!covered) return then()
    if (whole) onWhole(false)
    else onBoard?.(null)
    requestAnimationFrame(then)
  }
  const openMemory = () => {
    beginsAnew('panel')
    open(MEMORY)
  }
  /** Esc in the first view of what it remembers: its tab goes, and the keys are on the line that opened it. */
  const closeMemory = () => {
    onPages?.((now) => closePage(now, MEMORY.name))
    requestAnimationFrame(() => page.current?.querySelector<HTMLElement>('[data-part="memory"] button')?.focus())
  }
  /** Opens where the user does what a goal needs of them. Nothing is done by that. */
  const onOpens = (opens: StandsOpens) => {
    if (opens.kind === 'task') onOpenTask(opens.workspaceId)
    else if (opens.kind === 'pull') openLink(opens.url)
    else if (opens.kind === 'accounts') connecting?.openAccounts(false)
    // While the bot is off there is nobody to write to, and its settings turn it on.
    else if (opens.kind === 'settings' || !bot.on) onSettings()
    // In a narrow window the goals lie over the message box.
    else if (room) inChat(() => focusComposer(false, page.current))
    else close()
  }
  // The keys stay in reach: from the chat, which goes under the tabs, they go to the button that brings it back.
  useLayoutEffect(() => {
    if (covered && view.current?.contains(document.activeElement))
      page.current?.querySelector<HTMLElement>('[data-whole-toggle]')?.focus()
  }, [covered])
  // In a narrow window nothing is left over the chat once the last tab closed, as before it was opened.
  const hadTabs = useRef(tabs)
  useEffect(() => {
    if (hadTabs.current && !tabs && !room) onBoard?.(null)
    hadTabs.current = tabs
  }, [tabs, room, onBoard])
  // Never turned on: what it is, and what turns it on.
  if (!chatId)
    return (
      <div className={styles.page}>
        <div className={styles.empty}>
          <div className={styles.character}>
            <BotCharacter size={CHARACTER_PX} playful />
          </div>
          <h1 className={styles.emptyTitle}>One chat for all your projects</h1>
          <p className={styles.emptyText}>
            Tell Vecdo Bot a goal. It splits it into tasks, starts them in the right projects, watches them and comes
            back to you when something needs you.
          </p>
          <ul className={styles.emptyList}>
            <li>It changes no code itself, and answers for you only what can be undone.</li>
            <li>Money, passwords, releases and the main branch stay yours.</li>
            <li>It and its tasks use only the accounts you tick, and a task an API key only when you tick that too.</li>
            <li>One button stops it and everything it started.</li>
          </ul>
          <Button look="ember" onClick={openSetUp}>
            {SET_UP}
          </Button>
        </div>
      </div>
    )
  return (
    <OpenPreview.Provider value={onPages ? preview : null}>
      <div
        ref={page}
        className={styles.page}
        data-covered={covered || undefined}
        style={{ '--panel-width': `${width}px` } as CSSProperties}
      >
        <div ref={view} className={styles.view} aria-hidden={covered || undefined}>
          <BotChat
            key={chatId}
            {...props}
            chatId={chatId}
            notes={seesOwn ? NO_NOTES : notes}
            onSee={see}
            picker={picker}
            choose={choose}
            choosing={choosing}
            choiceProblem={choiceProblem}
            inChat={inChat}
            onPreview={(shown, projectId, from) => open(tabOfPage(shown, projectId, from))}
          />
        </div>
        {board && room && !(tabs && whole) && (
          <PanelEdge
            row={page}
            width={width}
            most={panelMost(wide)}
            onResizing={setResizing}
            onWidth={chooseWidth}
            onReset={() => chooseWidth(null)}
          />
        )}
        {board && (
          <div
            className={room ? styles.side : styles.over}
            data-tabs={tabs || undefined}
            data-still={resizing || undefined}
            data-whole={(tabs && whole) || undefined}
          >
            <div className={styles.inside}>
              <BotPanel
                state={state}
                pages={pages}
                onPages={(change) => onPages?.(change)}
                beside={room}
                onClose={close}
                onOpenBoard={() => onOpenBoard?.(null)}
                whole={tabs && whole}
                onWhole={onWhole}
                news={news}
                over={onPages && <ComputerRow seen={computerNow} onOpen={() => open(COMPUTER)} />}
                list={
                  <>
                    {list}
                    <GoalCards
                      goals={bot.board.goals}
                      onOpenTask={onOpenTask}
                      onOpens={onOpens}
                      onBoard={onOpenBoard}
                      boardHas={boardHas}
                    />
                    <AwayPart
                      client={client}
                      bot={bot}
                      workspaces={workspaces}
                      onOpenTask={onOpenTask}
                      onSee={props.onSeeLog}
                    />
                    {bot.notes && onPages && <MemoryRow count={bot.notes.count} onOpen={openMemory} />}
                    <Board
                      bot={bot}
                      places={agentsAt(bot.board.brakes.agents, data.chats)}
                      handed={handed}
                      own={settings?.vecdoBot ?? BOT_DEFAULTS}
                      picker={picker}
                      notes={notes}
                      onOpenTask={onOpenTask}
                      onManage={props.onManage}
                      onOpenProject={onOpenProject}
                    />
                  </>
                }
                computer={
                  <ComputerView
                    now={computerNow.look}
                    seen={computerLook}
                    ends={settings?.leftRunning?.ends}
                    onOpenTask={onOpenTask}
                    onStop={stopLeft}
                  />
                }
                memory={
                  <MemoryPane
                    client={client}
                    bot={bot}
                    where="panel"
                    // Over the chat Esc brings that back, as from every other tab.
                    onClose={room && !whole ? closeMemory : undefined}
                    onShow={({ chatId, seq, at }) => inChat(() => showLater({ chatId, seq, at }))}
                  />
                }
              />
            </div>
          </div>
        )}
      </div>
    </OpenPreview.Provider>
  )
}

const NO_NOTES: string[] = []

function BotChat({
  state,
  data,
  bot,
  needs = null,
  chatId,
  busy,
  onResume,
  onOpenTask,
  onOpenSkill,
  onOpenProject,
  onSettings,
  onNote,
  notes,
  onSee,
  picker,
  choose,
  choosing,
  choiceProblem,
  inChat,
  onPreview,
}: PageProps & {
  chatId: string
  /** What there is to know about with what it works, where that does not stand beside the chat already. */
  notes: string[]
  /** Shows what needs the user. */
  onSee: () => void
  picker: Picker | null
  choose: (worksOn: BotSettings['worksOn']) => void
  choosing: RefObject<Promise<void> | null>
  choiceProblem: string | null
  /** Does something in the chat, which comes back first when it is under the tabs. */
  inChat: (then: () => void) => void
  /** Opens the page that a task of a project showed for its question. */
  onPreview: (page: ShownPage, projectId: string, chatId: string) => void
}) {
  const { client } = state
  const chat = data.chats.find(({ id }) => id === chatId)
  // It is woken for months: its newest part, and what is before that once the user scrolls up, like the chat of a task.
  const read = useChat(state, chatId)
  const { start, before, events, earlier, problem: readProblem } = read
  const known = useMemo(() => knownOf({ before, events }), [before, events])
  const blocks = useMemo(() => blocksAfter(transcript(known), start), [known, start])
  const worked = useMemo(() => workOf(known), [known])

  const draftKey = `chat:${chatId}`
  const [text, setText] = useDraft(draftKey)
  /** The message that the next one replies to. */
  const [reply, setReply] = useDraftReply(draftKey)
  // What the user sent and the engine does not have yet stands at the end already.
  const { sending, problem: notSent } = useSending(draftKey, ({ id }) => (read.opened ? hasMessage(events, id) : null))
  const withSending = useMemo(
    () => (sending.length > 0 ? [...blocks, ...sendingBlocks(sending)] : blocks),
    [blocks, sending],
  )
  const pressOnce = usePressOnce()
  const [problem, setProblem] = useState<string | null>(null)
  const refused = useProblemOf({ id: chatId, title: chat?.title ?? 'Vecdo Bot' }, setProblem, onNote)
  const root = useRef<HTMLDivElement>(null)
  const { end, up } = useAtEnd(blocks.at(-1)?.key)

  const nameOf = useNames(data.allAccounts)
  const last = chat?.lastTurn ?? null
  const running = last?.status === 'running'
  const readNow = useMemo(() => {
    // What stands behind the line of its quiet wake-ups is no news.
    const standing = new Set(withWakesFolded(blocks).shown.map(({ key }) => key))
    return { blocks: withSending, events, start, running, stands: (key: string) => standing.has(key) }
  }, [blocks, withSending, events, start, running])
  /** What is new to the user here, with the line above it. */
  const news = useNewPart({
    ...{ chat: chat ?? null, shown: readNow, sends: sending.length > 0, up, end },
    readBack: ({ seq }) => state.earlier(chatId, 'all', { seq: seq + 1 }),
  })
  const way: Way | null = news.way
    ? { to: 'new', ...news.way }
    : wayBackShows(up, up ? freshSince(blocks, up.since) : 0, running)
      ? { to: 'end', count: news.fresh }
      : null
  const worker = data.allAccounts.find(({ id }) => id === last?.accountId)
  const colour = worker ? accountColour(worker) : 'var(--status-running)'
  const since = running ? last.createdAt : null
  /** The turn that runs now, for the line at the end of the chat. */
  const turn = useMemo(
    () => (since === null ? null : { worked: worked ?? { ms: 0, since }, waiting: false, colour }),
    [since, worked, colour],
  )

  // The questions of its tasks, also of those that these split off, the one asked first first.
  const { projects, workspaces, chats } = data
  const led = useMemo(() => ledByBot({ bot, projects, workspaces, chats }), [bot, projects, workspaces, chats])
  const decisions = botQuestions(led, data.waiting, data.chats)
  const [shown, setShown] = useState(0)
  const at = Math.min(shown, Math.max(0, decisions.length - 1))
  const decision = decisions[at] ?? null
  const folds = useFolds()
  const waitingIds = decisions.map(({ id }) => id)
  const waitingKey = waitingIds.join()
  const folded = decision !== null && isFolded(folds, chatId, waitingIds)
  const fold = (next: boolean) => setFolds(withFold(foldsNow(), chatId, waitingIds, next))
  // biome-ignore lint/correctness/useExhaustiveDependencies: the decisions that wait are in their key
  useEffect(() => setFolds(settled(foldsNow(), chatId, waitingIds)), [chatId, waitingKey])
  const askedBy = (asked: string) => {
    const { workspaceId, title } = data.chats.find(({ id }) => id === asked) ?? { workspaceId: '', title: 'A task' }
    const workspace = data.workspaces.find(({ id }) => id === workspaceId)
    const project = data.projects.find(({ id }) => id === workspace?.projectId)
    return { workspace, name: askerName(project?.name, title) }
  }
  const asker = decision ? askedBy(decision.chatId) : null
  // What the task showed for its question, from its own chat, and what the Decider thinks of it, like in the task.
  const askedRead = useChat(state, decision?.chatId ?? null)
  const askedIn = useMemo(() => knownOf(askedRead), [askedRead])
  const showedFor = useMemo<ShownFor>(
    () => (decision ? shownFor(askedIn, decision) : { files: [], page: null }),
    [decision, askedIn],
  )
  const askedPage = useMemo(() => (decision ? pageOfQuestion(askedIn, decision) : null), [decision, askedIn])
  const said = useMemo(() => transcript(askedIn), [askedIn])
  const askedWhere = asker?.workspace?.id ?? null
  const locator = useMemo(
    () =>
      askedWhere === null
        ? null
        : new Locator((paths) => client.request('workspace.locate', { id: askedWhere, paths })),
    [client, askedWhere],
  )

  /** Reads what is before, once the user comes near to it, or where the chat does not fill its box. */
  const readAhead = () => {
    const box = end.scroller.current
    if (box && start > 0 && !earlier.reading && earlier.problem === null && nearsStart(box)) void state.earlier(chatId)
  }
  // A chat shows its end and follows what comes in.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new block, a new decision or its card growing or folding moves it
  useLayoutEffect(() => {
    const showsEnd = end.look()
    readAhead()
    if (showsEnd) state.cut(chatId)
  }, [withSending, decision?.id, showedFor, folded])
  // What the user wrote here stands under the message that passed it on to a task, which opened this chat to show it, and
  // it is before what is read of it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the chat is there
  useEffect(() => {
    const look = () => {
      const later = shownLater()
      if (read.opened && later?.chatId === chatId && later.seq <= start)
        void state.earlier(chatId, 'all', { seq: later.seq })
    }
    look()
    return onShowLater(look)
  }, [chatId, read.opened])
  /** What the last turn left without an answer, where it was cut off: the chat marks it, and Continue goes on with it. */
  const cutIn = last && last.status !== 'running' && last.status !== 'finished' ? last.id : null
  const waiting = useMemo(() => {
    const own = cutIn === null ? [] : known.filter(({ turnId }) => turnId === cutIn)
    return new Set(notAnswered(own).map(({ seq }) => String(seq)))
  }, [cutIn, known])
  const empty = withSending.length === 0 && events.length === 0 && chat?.lastSeq === 0

  const toLatest = () => end.toEnd(lessMotion() ? 'auto' : 'smooth')
  const stop = useSteady(() => {
    if (last) client.request('turn.stop', { id: last.id }).catch((error: unknown) => setProblem(messageOf(error)))
  })

  /**
   * Words of the user to the bot, from the box or what they answered in a card, so that what they ask for with it counts
   * as their yes (`EngineClient.write`). The engine takes the account and the model from its settings, where the choice of
   * the composer is kept, so what is named here only says which ones the window showed.
   */
  const say = async (
    id: string,
    message: ReturnType<typeof outgoing>,
    about: About | null = null,
    replyTo: ReplyTo | null = null,
  ) => {
    const { accountId, model } = bot.next ??
      bot.worksOn ?? { accountId: last?.accountId ?? '', model: last?.model ?? '' }
    if (!accountId || !model) throw new Error(bot.problem ?? 'Vecdo Bot has no account to work on now.')
    const params = {
      ...{ id, chatId, accountId, model, effort: null, text: message.words, about },
      attachments: uploadsOf(message.files),
      ...(message.folders.length > 0 ? { folders: message.folders } : {}),
      ...(message.chips.length > 0 ? { chips: message.chips } : {}),
      ...(replyTo ? { replyTo } : {}),
    }
    const sent = end.sending()
    await client.write(params)
    sent()
  }
  const send = () => {
    const message = outgoing(text)
    if (!message.words) return
    const [gone] = goneIn(text, mentions.find)
    if (gone) return setProblem(`“${gone}” is not in Vecdo any more. Take it out of the message, or pick another one.`)
    setProblem(null)
    if (!pressOnce()) return
    end.follow()
    void sendAway(draftKey, { text, reply, about: null, to: null }, async (id) => {
      // A choice that was just made counts for this message already.
      await choosing.current
      await say(id, message, null, reply && replyToOf(reply, chatId))
    })
  }
  const goOn = useSteady(() => {
    if (!pressOnce()) return
    setProblem(null)
    say(crypto.randomUUID(), outgoing(CONTINUE)).catch((error: unknown) => setProblem(messageOf(error)))
  })
  const answer = async (words: string): Promise<boolean> => {
    if (!decision) return false
    setProblem(null)
    try {
      await client.request('decision.answer', { id: decision.id, answer: words })
      return true
    } catch (error) {
      refused(messageOf(error))
      return false
    }
  }

  // ⌘L writes to the bot, ⌘. stops what it does now, ⌘↓ goes to the latest message, like in a task.
  const keys = useRef({ running, stop, latest: toLatest, inChat })
  keys.current = { running, stop, latest: toLatest, inChat }
  useEffect(() => {
    const mac = (bridge?.platform ?? 'darwin') === 'darwin'
    const press = (event: KeyboardEvent) => {
      const { running, stop, latest, inChat } = keys.current
      const inWords = hasWords(document.activeElement)
      const key = taskKeyOf(shortcutOf(event, mac), { running, folded: false, inWords })
      if (!key || !isInFront(root.current)) return
      event.preventDefault()
      if (key === 'stop') stop()
      else if (key === 'latest') inChat(latest)
      else inChat(() => focusComposer(false, root.current))
    }
    window.addEventListener('keydown', press, true)
    return () => window.removeEventListener('keydown', press, true)
  }, [])

  const mentions = useBotMentions(client, data, text)
  // The button says with what it answers the next message, which is not the default while that cannot be used.
  const offered = picker?.own?.offered ?? []
  const next = botChoice(bot, offered)
  const nextModel = next?.account.info?.models.find(({ id }) => id === next.model)
  const opens = useRef((_: Reference) => {})
  opens.current = ({ kind, id }) => {
    if (kind === 'project') return onOpenProject(id)
    if (kind === 'skill') return onOpenSkill(id)
    if (kind === 'login') return onSettings()
    const chat = data.chats.find((one) => one.id === id)
    if (chat) onOpenTask(chat.workspaceId)
  }
  const openRef = useCallback((ref: Reference) => opens.current(ref), [])
  const readAttachment = useCallback(
    // Of a message on its way the engine does not have the files yet.
    async (id: string) => keptFile(id) ?? (await client.request('attachment.read', { id })),
    [client],
  )
  // What the chat is given stays the same, so that a letter in the composer draws nothing of it.
  /** Begins a reply to a message of the chat. The words that are typed already stay. */
  const beginReply = useSteady((quote: Quote) => {
    setReply(quote)
    requestAnimationFrame(() => focusComposer(false, root.current))
  })
  /** Reads the chat back to a quoted message that is not read yet, which then shows. */
  const readQuote = useSteady((quote: Quote) => {
    if (quote.chatId === chatId && quote.seq <= start) showLater(quote)
  })
  /** Sends the answers given in a card of what was left to the user, as one message with the id of the card. */
  const answerLeft = useSteady((words: string, id: string) => say(id, wordsOnly(words)))
  /** Sends the yes of the user to what Vecdo showed as left out, as a reply to exactly that. */
  const sayYes: SendsYes = useSteady(({ words, to }, id) => say(id, wordsOnly(words), null, to))
  const openTask = useSteady(onOpenTask)
  const openSkill = useSteady(onOpenSkill)
  const followNoMore = useCallback(() => end.leave(), [end])
  const chips = useMemo(
    () => ({
      describe: (path: string) => client.request('folder.describe', { path }),
      readSent: (id: string) => client.request('attachment.read', { id }),
      onProblem: setProblem,
    }),
    [client],
  )
  const stopped = bot.on ? bot.stopped : null
  const words = stopped ? stoppedWords(stopped) : null
  /** What to begin with, while it could begin with it. */
  const firsts = empty && bot.on && !stopped && !bot.problem ? firstMessages(data, led) : []
  const everything = useContext(Everything)
  const { handed } = useHanded(everything)
  const unasked = handed !== null && !everything?.asks
  const halted = bot.on && !stopped && bot.halted ? haltedWords(bot.halted, unasked) : null
  const letAnswer = () => {
    setProblem(null)
    client
      .request('settings.set', { vecdoBot: { answers: true } })
      .catch((error: unknown) => setProblem(messageOf(error)))
  }

  return (
    <div ref={root} className={styles.chat}>
      {words && (
        <div className={styles.banner} role="status" data-bot="stopped">
          <span className={styles.bannerStrong}>{words.strong}</span>
          <span className={styles.bannerRest}>{words.rest}</span>
          <Button look="primary" disabled={busy} onClick={onResume}>
            {words.action}
          </Button>
        </div>
      )}
      {halted && (
        <div className={styles.banner} role="status" data-bot="halted">
          {/* One text, because why takes more than one line. */}
          <span className={styles.bannerRest}>
            <span className={styles.bannerStrong}>{halted.strong}</span> {halted.rest}
          </span>
          <Button look="primary" onClick={letAnswer}>
            Let it answer again
          </Button>
        </div>
      )}
      {empty ? (
        <div className={styles.empty} data-firsts={firsts.length > 0 || undefined}>
          <div className={styles.character}>
            <Listener size={CHARACTER_PX} words={text} on={bot.on} />
          </div>
          <h1 className={styles.emptyTitle}>What should get done?</h1>
          <p className={styles.emptyText}>
            Tell it a goal for any project, and it starts tasks and watches them until it is done.{' '}
            {firsts.length > 0
              ? 'Or begin with one of these:'
              : 'All else in Vecdo it does for you too, like “rename these tasks”, “lead Shop until tomorrow” or “turn the light theme on”.'}
          </p>
          {firsts.length > 0 && <FirstMessages messages={firsts} text={text} onText={setText} />}
        </div>
      ) : (
        <div
          ref={end.box}
          className={styles.scroll}
          onScroll={(event) => {
            if (end.scrolled(event)) readAhead()
          }}
        >
          <Earlier more={start > 0} {...earlier} onRead={() => void state.earlier(chatId)} />
          <KeepsPlace box={end.scroller} of={chatId} first={blocks[0]?.key}>
            <BotConversation
              data={data}
              blocks={withSending}
              nameOf={nameOf}
              turn={turn}
              onStop={stop}
              folder={null}
              computer
              onContinue={bot.on && waiting.size > 0 ? goOn : null}
              waiting={waiting}
              readAttachment={readAttachment}
              onOpenTask={openTask}
              onAnswers={answerLeft}
              skills={data.skills}
              onOpenSkill={openSkill}
              onRef={openRef}
              chatId={chatId}
              agent="Vecdo Bot"
              onReplyTo={bot.on ? beginReply : undefined}
              onQuote={readQuote}
              onYes={bot.on ? sayYes : undefined}
              onJump={followNoMore}
              newLine={news.inChat}
            />
          </KeepsPlace>
          {readProblem && <p className={styles.problem}>{readProblem}</p>}
        </div>
      )}

      <div className={styles.dock}>
        {!empty && (
          // Over the end it sits over no words, and further up it would.
          <Perch hides={up !== null && up.end !== 'shows'} middle={way !== null}>
            <Listener size={PERCH_PX} words={text} on={bot.on} />
          </Perch>
        )}
        {way && !empty && <WayButton {...{ way, working: running, colour, onNew: news.go, onEnd: news.toEnd }} />}
        {decision && asker && (
          <DecisionCard
            key={decision.id}
            decision={decision}
            account={nameOf(decision.accountId).name}
            task={asker.name}
            position={at + 1}
            count={decisions.length}
            onMove={(step) => setShown((at + step + decisions.length) % decisions.length)}
            onAnswer={answer}
            folder={asker.workspace?.path ?? null}
            decider={adviceForDecision(data.deciderRuns, said, decision.id)}
            folded={folded}
            onFold={fold}
            onOpenTask={asker.workspace ? () => onOpenTask(asker.workspace?.id ?? '') : null}
            shown={showedFor.files}
            page={askedPage}
            onPage={
              asker.workspace ? (page) => onPreview(page, asker.workspace?.projectId ?? '', decision.chatId) : null
            }
            read={readAttachment}
            locator={locator}
          />
        )}
        {/* An open question says what to do next already. */}
        <NeedsLine needs={decision && !folded ? null : needs} onSee={onSee} />
        {bot.on ? (
          <>
            <Composer
              text={text}
              onText={setText}
              draftKey={draftKey}
              whose="Vecdo Bot"
              placeholder={
                running
                  ? 'Tell it more while it works'
                  : 'Tell Vecdo Bot anything. @ names a project, an account or a task, / a skill'
              }
              account={next?.account ?? null}
              model={next ? (nextModel?.name ?? next.model) : null}
              effort={next?.effort ? EFFORT_NAMES[next.effort] : null}
              left={next ? usageLeft(next.account, next.model) : null}
              age={next ? usageAge(next.account, next.model) : null}
              low={next ? isLow(next.account, next.model) : false}
              running={running}
              onSend={send}
              onStop={stop}
              chips={chips}
              mentions={mentions}
              reply={reply ? { quote: reply, agent: 'Vecdo Bot', onRemove: () => setReply(null) } : undefined}
              {...(picker ? { picker } : { instead: <span /> })}
              limits={
                next && picker
                  ? {
                      ...{ model: next.model, context: null, accounts: offered, settings: picker.settings },
                      onSendWith: (account) => {
                        choose({ accountId: account.id, model: next.model, effort: next.effort })
                        send()
                      },
                    }
                  : undefined
              }
            />
            {notes.map((note) => (
              <p key={note} className={styles.hindered} role="status">
                {note}
              </p>
            ))}
            {bot.problem && !stopped && (
              <p className={styles.hindered}>
                {bot.problem}
                <button type="button" className={styles.link} onClick={onSettings}>
                  Settings › Vecdo Bot
                </button>
              </p>
            )}
          </>
        ) : (
          <div className={styles.off}>
            <span className={styles.offText}>
              Vecdo Bot is off. Nothing wakes it, and its tasks work on as your own. Its chat and its notes stay.
            </span>
            <Button look="ember" onClick={openSetUp}>
              {SET_UP}
            </Button>
          </div>
        )}
        {(problem ?? choiceProblem ?? notSent) && (
          <p className={styles.problem} role="alert">
            {problem ?? choiceProblem ?? notSent}
          </p>
        )}
      </div>
    </div>
  )
}

/**
 * Its character in its chat. While the user writes it looks at the last letter, and while they write or move the pointer
 * it does not sleep, unless it is off.
 */
function Listener({ size, words, on }: { size: number; words: string; on: boolean }) {
  const [letter, setLetter] = useState<Point | null>(null)
  const last = useRef(words)
  useEffect(() => {
    if (last.current === words) return
    last.current = words
    // Without a cursor it looks down, where the box is.
    setLetter(cursorPoint() ?? { x: window.innerWidth / 2, y: window.innerHeight })
    const timer = setTimeout(() => setLetter(null), LISTENS_MS)
    return () => clearTimeout(timer)
  }, [words])
  return <BotCharacter size={size} playful wakes={on} awake={on && words !== ''} looksAt={on ? letter : null} />
}
