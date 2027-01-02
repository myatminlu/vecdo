import { createTask, type EngineClient } from '@vecdo/client'
import {
  type AppPlace,
  BOT_DEFAULTS,
  type Chat,
  EFFORT_NAMES,
  GO_ON_AFTER,
  type LearnedRule,
  type Params,
  PERMISSION,
  type Project,
  staysWords,
} from '@vecdo/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AccountsPage } from '../accounts/AccountsPage.tsx'
import { ArchivePage } from '../archive/ArchivePage.tsx'
import iconBranch from '../assets/icon-branch-14.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconPause from '../assets/icon-pause.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconResume from '../assets/icon-resume.svg'
import { AutomationEditor } from '../automations/AutomationEditor.tsx'
import { AutomationsPage } from '../automations/AutomationsPage.tsx'
import { BoardBar, BoardPage } from '../board/BoardPage.tsx'
import { firstNeed, goalsOf } from '../board/plan.ts'
import { SideList } from '../board/SideList.tsx'
import { setBoardView } from '../board/view.ts'
import { useBotActions } from '../bot/actions.tsx'
import { AppAsked } from '../bot/app-asked.ts'
import { SetAside } from '../bot/aside.ts'
import { BotIcon } from '../bot/BotIcon.tsx'
import { BotMood } from '../bot/BotMood.tsx'
import { BotHead, BotName, RESUMES, STOPS } from '../bot/BotOnBoard.tsx'
import { BotPage, BESIDE_LEAST as LIST_LEAST } from '../bot/BotPage.tsx'
import { AllHandOvers } from '../bot/Everything.tsx'
import { answersAsked, questionWords, unaskedOf } from '../bot/everything.ts'
import { handables, ledUntil } from '../bot/hand-overs.ts'
import { LearnedRules } from '../bot/learned.ts'
import { Lending } from '../bot/lending.ts'
import { loginName } from '../bot/mentions.ts'
import type { BotPages, BotTab } from '../bot/panel.ts'
import {
  asideMeanwhile,
  BOT_NAME,
  botRoute,
  headWords,
  ledByBot,
  listedAside,
  listedLeft,
  managesTasksOf,
  sideOf,
  waitingLeft,
  whileLookedFirst,
  withoutBot,
} from '../bot/plan.ts'
import { PreparedCards, preparedCards } from '../bot/prepared.ts'
import { SetUpBot } from '../bot/SetUp.tsx'
import { Switching } from '../bot/switching.ts'
import { uploadsOf } from '../composer/attachments.ts'
import { Connecting } from '../composer/ConnectAccount.tsx'
import { withoutSigns } from '../composer/chips.ts'
import { pickedOf, startChoice } from '../composer/choice.ts'
import type { Command } from '../composer/commands.ts'
import { readDraft, readPick, saveDraft, savePick } from '../composer/drafts.ts'
import { focusComposer } from '../composer/MessageEditor.tsx'
import { EditModels } from '../composer/ModelMenu.tsx'
import { onReturned } from '../composer/sending.ts'
import { DecisionsPage } from '../decisions/DecisionsPage.tsx'
import { DeviceNotes } from '../devices/DeviceNotes.tsx'
import { MarksDone, useMarkDone } from '../done/useMarkDone.tsx'
import { bridge, pathOfFile } from '../engine.ts'
import { AddedNote } from '../ideas/AddedNote.tsx'
import { IdeaBox } from '../ideas/IdeaBox.tsx'
import { IdeasPage } from '../ideas/IdeasPage.tsx'
import type { AddedTo } from '../ideas/keeping.ts'
import { after, type Dropped, droppedOf, NEW_IDEA, savedIdea, textOfDropped } from '../ideas/plan.ts'
import { NewConversation } from '../new-conversation/NewConversation.tsx'
import { modelName, type Place, placeParams } from '../new-conversation/plan.ts'
import { useNotifications } from '../notify/useNotifications.ts'
import { atWork } from '../panel/at-work.ts'
import { changePages, NO_PAGES, openPage, showPage, type TaskPages } from '../panel/pages.ts'
import { isOfShell } from '../panel/terminal-keys.ts'
import {
  PANEL_START,
  type PanelState,
  panelDotOf,
  shortcutTool,
  showTool,
  type Tool,
  toggleTool,
  watchedBrowserOf,
} from '../panel/tools.ts'
import { Menu, type MenuRow } from '../parts/Menu.tsx'
import { type Pane, paneInFront } from '../parts/pane.ts'
import { accountColour, Button, Icon, projectIcon } from '../parts/parts.tsx'
import { Slide } from '../parts/Slide.tsx'
import { FullPermissionNotice, PermissionHere } from '../permission/FullPermission.tsx'
import { askFirstIn, isOnIn } from '../permission/plan.ts'
import { ProjectHome } from '../project/ProjectHome.tsx'
import { SearchBox } from '../search/SearchBox.tsx'
import { ownOf } from '../selection/plan.ts'
import { createSelection, SelectionContext, useIsSelecting } from '../selection/Selection.tsx'
import { chosenRows, SelectionBar } from '../selection/SelectionBar.tsx'
import { useMany } from '../selection/useMany.tsx'
import { AboutPage } from '../settings/AboutPage.tsx'
import { AgentsPage } from '../settings/AgentsPage.tsx'
import { AppearancePage } from '../settings/AppearancePage.tsx'
import { Preferences } from '../settings/about.ts'
import { DeciderPage } from '../settings/DeciderPage.tsx'
import { DefaultModelsPage } from '../settings/DefaultModelsPage.tsx'
import { DevicesPage } from '../settings/DevicesPage.tsx'
import { GeneralPage, WhenToAskPage } from '../settings/GeneralPages.tsx'
import { InstructionsPage } from '../settings/InstructionsPage.tsx'
import { KeptBackups } from '../settings/kept.ts'
import { NotificationsPage } from '../settings/NotificationsPage.tsx'
import { ProjectPage } from '../settings/ProjectPage.tsx'
import { SettingsSidebar } from '../settings/SettingsSidebar.tsx'
import { ShortcutsPage } from '../settings/ShortcutsPage.tsx'
import { SkillsPage } from '../settings/SkillsPage.tsx'
import { StoragePage } from '../settings/StoragePage.tsx'
import { UsagePage } from '../settings/UsagePage.tsx'
import { VecdoBotPage } from '../settings/VecdoBotPage.tsx'
import { VoicePage } from '../settings/VoicePage.tsx'
import { type EngineData, useBrowsed, useEngineData } from '../state/engine-state.ts'
import { useSaysHere } from '../state/here.ts'
import { LinkedTasks, OpensTask } from '../state/linked-tasks.ts'
import { Pulls } from '../state/pulls.ts'
import { useLists, useSame, useStable } from '../state/same.ts'
import { useSteadyState } from '../state/steady-state.ts'
import { FollowUps } from '../task/follow-ups.ts'
import { answeredSince, skippedHere, useAllKept } from '../task/left-answers.ts'
import { NewTab } from '../task/NewTab.tsx'
import { type PendingTask, StartingTaskView } from '../task/StartingTaskView.tsx'
import { TaskView } from '../task/TaskView.tsx'
import { WhenToAsk } from '../task/UnreadLine.tsx'
import { VoiceContext } from '../voice/context.ts'
import { watchFront } from '../voice/seen.ts'
import { TalkAtEnd } from '../voice/Talk.tsx'
import { useVoice } from '../voice/useVoice.ts'
import { BesideHead } from './BesideHead.tsx'
import { BranchMenu } from './BranchMenu.tsx'
import { isTight } from './beside.ts'
import { CleanUpTasks } from './CleanUpTasks.tsx'
import { CloneDialog } from './CloneDialog.tsx'
import { OFFERED_FROM } from './clean-up-plan.ts'
import { FrameViews } from './FrameViews.tsx'
import { besideOf, type Frame, frameAt } from './frame.ts'
import { hiddenWords, isAway } from './hiding.ts'
import { boxOf, membersOf } from './lead.ts'
import { useManage } from './manage.tsx'
import { PauseRow, PauseRowContext, usePause } from './Pause.tsx'
import {
  type DraftTab,
  draftId,
  isDraft,
  movedTabs,
  projectTabs,
  type Route,
  sentTab,
  type Task,
  tabMark,
  tasksOf,
  unreadTasksOf,
  withoutTab,
  withoutTabs,
  withTab,
} from './plan.ts'
import { Reading } from './reading.ts'
import { useReads } from './reads.ts'
import styles from './Shell.module.css'
import { ShortcutHints } from './ShortcutHints.tsx'
import { Sidebar } from './Sidebar.tsx'
import { shortcutOf } from './shortcuts.ts'
import { nameOfTabMark, TabBar, type TabItem, TabMarkIcon } from './TabBar.tsx'
import { TitleBar, type TitleBarProps } from './TitleBar.tsx'
import { pageTitle } from './titles.ts'
import { TwoChats } from './two-chats.ts'
import { UpdateCard } from './UpdateCard.tsx'
import { useFinished } from './use-finished.ts'
import { useEscape } from './useEscape.ts'
import { useFrame } from './useFrame.ts'
import { useYields } from './useYields.ts'
import { NoteLine, type WindowNote } from './WindowNote.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Said after an idea was kept from somewhere else than its page. It only says that it worked, so it goes by itself. */
const IDEA_KEPT: WindowNote = { words: 'Kept in Ideas.', goesAfter: 4_000 }

/** Synthetic Task record for an optimistic new task while workspace creation / turn start runs in the background. */
function pendingAsTask(pending: PendingTask): Task {
  return {
    workspace: {
      id: pending.workspaceId,
      projectId: pending.projectId,
      name: pending.title,
      branch: pending.place.kind === 'on' ? pending.place.branch : '',
      path: '',
      base: null,
      copy: false,
      repositories: [],
      leadChatId: null,
      automationId: null,
      createdAt: pending.createdAt,
      archivedAt: null,
    },
    chat: {
      id: pending.chatId,
      workspaceId: pending.workspaceId,
      title: pending.title,
      createdAt: pending.createdAt,
      lastTurn: {
        id: pending.turnId,
        chatId: pending.chatId,
        accountId: pending.choice.account.id,
        model: pending.choice.model,
        effort: pending.choice.effort,
        text: pending.outgoing.words,
        about: null,
        status: pending.stage === 'failed' ? 'failed' : 'running',
        createdAt: pending.createdAt,
        endedAt: null,
        head: null,
        result: null,
        failure: null,
        byDecider: false,
      },
      lastSeq: 1,
      status: pending.stage === 'failed' ? 'failed' : 'running',
      waitingFor: null,
      updatedAt: pending.createdAt,
      context: null,
      continues: null,
    },
  }
}

/** Puts a text on the clipboard, like a branch name or a path. */
const copy = (text: string | null) => void (text && navigator.clipboard.writeText(text))

const isTaskPage = (route: Route, workspaceId: string): boolean =>
  route.kind === 'task' && route.workspaceId === workspaceId

/** The pages on which the user writes to an agent. */
const hasBox = ({ kind }: Route): boolean => kind === 'task' || kind === 'bot' || kind === 'new' || kind === 'draft'

/** How wide the sidebar is, as its style says. */
const SIDEBAR_WIDTH = 272

/** Whether the sidebar is hidden, kept on this computer like the folded projects. */
const SIDEBAR_KEY = 'vecdo.sidebar'

/** The head of a chat in the panel has room for its project and the button of its tools from this width on. */
const HEAD_ROOMY = 560

const NO_TOOLS: ReadonlyMap<number, PanelState> = new Map()

/** On the Board nothing stands beside the chat of Vecdo Bot, so nobody asks whether there is room for it. */
const noRoom = () => {}

/**
 * The app after the first launch: the sidebar, and the title bar and the panel of what is open. `onSetUp`: the user looks
 * around before that is over, and this goes back to it.
 */
export function Shell({
  client: newest,
  onShown,
  onSetUp,
}: {
  client: EngineClient
  /** What the window shows is of this connection now. */
  onShown?: (client: EngineClient) => void
  onSetUp?: () => void
}) {
  const state = useSteadyState(newest)
  const { client } = state
  useEffect(() => onShown?.(client), [client, onShown])
  const everything = useEngineData(state)
  // Vecdo Bot has its own place and its own page: its chat is no task, so nothing else shows it as one.
  const data = useWithoutBot(everything)
  /** Whether the tasks show beside the chat of Vecdo Bot, `null` until the user chooses: then where there is `room`. */
  const [board, setBoard] = useState<boolean | null>(null)
  const [room, setRoom] = useState(true)
  /** The page, and the chat of a task that came in beside it from the right (frame.ts). */
  const at = useFrame(
    { kind: 'new', projectId: null },
    (of) => (of.kind === 'bot' && (board ?? room) ? LIST_LEAST : 0),
    everything.loaded && everything.bot?.on === true && everything.bot.chatId !== null,
  )
  const { route } = at.frame.page
  /** The chat of Vecdo Bot is open at the end of the Board, also where the chat of a task lies over it there. */
  const botOnBoard = at.bot !== null && at.bot.is !== 'folded'
  /** Where "Back to tasks" of Settings goes. */
  const [beforeSettings, setBeforeSettings] = useState<Frame>(() => frameAt({ kind: 'new', projectId: null }))
  /** The open tabs of all projects: ids of tasks, and of new conversations in `drafts`. */
  const [tabs, setTabs] = useState<string[]>([])
  const [drafts, setDrafts] = useState<DraftTab[]>([])
  const [pendingTasks, setPendingTasks] = useState<PendingTask[]>([])
  const [restoredNew, setRestoredNew] = useState<{
    projectId: string
    place: Place
    also: readonly string[]
  } | null>(null)
  const inFlightPendingRef = useRef(new Set<string>())
  const dataRef = useRef(data)
  dataRef.current = data
  const [panel, setPanel] = useState<PanelState>(PANEL_START)
  /** The tools of each chat in the panel at the right, by its view: they begin closed, so that its words are what shows. */
  const [sideTools, setSideTools] = useState(NO_TOOLS)
  /** How the tools were on a page that waits under a chat which got all of it, by its view, for Back. */
  const keptTools = useRef(new Map<number, PanelState>())
  /** The pages of each task opened beside its chat, as tabs of the panel, by its workspace. */
  const [pages, setPages] = useState<ReadonlyMap<string, TaskPages>>(new Map())
  const [capturing, setCapturing] = useState(false)
  /** What went to the end of an older idea last, which its note and the box take back. `said`: the note is there. */
  const [added, setAdded] = useState<{ last: AddedTo; said: boolean } | null>(null)
  const [searching, setSearching] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** Something to know after an action that is no problem, like a branch that stays after a delete, or how to undo it. */
  const [note, setNote] = useState<WindowNote | null>(null)
  const say = (words: string) => setNote({ words })
  /** The tasks that the user chose, to do something with all of them. Which they are only the bar and the boxes hear. */
  const selection = useMemo(createSelection, [])
  const selecting = useIsSelecting(selection)
  const [sidebar, setSidebar] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'hidden')
  /** The panel lies over the whole window, the chat and the sidebar under it, as the owner chose on 2026-12-10 (1A). */
  const [whole, setWhole] = useState(false)
  /** What is opened beside the chat of Vecdo Bot, as tabs after the tasks, like the page of a question. */
  const [botPages, setBotPages] = useState<BotPages>(NO_PAGES)
  /** The branch of the title bar while its menu is open. */
  const branchAnchor = useRef<HTMLElement | null>(null)
  const [branchMenu, setBranchMenu] = useState<string | null>(null)
  const toggleSidebar = () =>
    setSidebar((open) => {
      localStorage.setItem(SIDEBAR_KEY, open ? 'hidden' : 'shown')
      return !open
    })

  useEffect(() => {
    state.start().catch((error: unknown) => setProblem(messageOf(error)))
    return () => state.stop()
  }, [state])

  const mac = (bridge?.platform ?? 'darwin') === 'darwin'
  /** The task on the page, and the one whose chat is in the panel at the right. */
  const shownTask = route.kind === 'task' ? route.workspaceId : null
  const besideId = besideOf(at.frame)
  const hasTools = shownTask !== null || besideId !== null
  /** Shows a tool of the chat in front, or puts it away. */
  const pressTool = useRef((_: Tool) => {})
  // The shortcuts of the tools of the panel work in a task, also while the terminal has the keys. A page shown in the
  // panel gives its place to the tool, which stays open.
  useEffect(() => {
    if (!hasTools) return
    const keys = (event: KeyboardEvent) => {
      const tool = shortcutTool(event, mac)
      if (!tool || isOfShell(event, mac)) return
      event.preventDefault()
      event.stopPropagation()
      // A held key opens or closes the panel once, not on and off while it repeats.
      if (!event.repeat) pressTool.current(tool)
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  }, [hasTools, mac])

  // A key of the app pressed while a page had the keys, of the browser or of an agent in the chat or the panel, comes
  // here, as if it was pressed in the window. Unused Escape only focuses the window if something here consumed it.
  useEffect(() => {
    if (!bridge) return
    const stopKeys = bridge.browser.onKey((press) => {
      const keys = { key: press.key, code: press.code, metaKey: press.meta, ctrlKey: press.control }
      const init = { ...keys, shiftKey: press.shift, altKey: press.alt, bubbles: true, cancelable: true }
      const handled = !document.body.dispatchEvent(new KeyboardEvent('keydown', init))
      if (handled && press.key === 'Escape') bridge?.browser.focusWindow()
    })
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; token?: unknown } | null
      if (data && typeof data === 'object' && data.type === 'vecdo:page-escape' && typeof data.token === 'string') {
        bridge?.browser.pageEscape(data.token)
      }
    }
    window.addEventListener('message', onMessage)
    return () => {
      stopKeys()
      window.removeEventListener('message', onMessage)
    }
  }, [])

  const openTasks = useSame([shownTask, besideId].filter((id) => id !== null))

  // The app hears whose pages of the browser stay as they are (panel/at-work.ts).
  const working = atWork(data.chats, data.followUps).join(' ')
  useEffect(() => {
    if (!data.loaded) return
    const tell = () => bridge?.browser.atWork(state.browsed.tabsOf(working === '' ? [] : working.split(' ')))
    tell()
    return state.browsed.subscribe(tell)
  }, [data.loaded, working, state])

  // The page of the browser of a task ends when the task is gone or archived, and so does its dot.
  const browsing = data.workspaces
    .filter((workspace) => workspace.archivedAt === null)
    .map((workspace) => workspace.id)
    .join(' ')
  useEffect(() => {
    if (!data.loaded) return
    const kept = browsing === '' ? [] : browsing.split(' ')
    const pages = state.browsed.keep(kept)
    bridge?.browser.keep(pages)
  }, [state, data.loaded, browsing])
  // What a page opens itself, like the window of a sign-in, is a tab of the same browser, until it closes itself.
  useEffect(() => {
    const opened = bridge?.browser.onOpened((opener, tab, front) => state.browsed.opened(opener, tab, front))
    const closed = bridge?.browser.onClosed((tab) => state.browsed.closed(tab))
    return () => {
      opened?.()
      closed?.()
    }
  }, [state])

  const realTasks = tasksOf(data.workspaces, data.chats)
  const pendingIds = new Set(pendingTasks.map((p) => p.workspaceId))
  const tasks = [
    ...realTasks.filter(({ workspace }) => !pendingIds.has(workspace.id)),
    ...pendingTasks.map(pendingAsTask),
  ]
  const activePending = pendingTasks.find((p) => p.workspaceId === shownTask)
  const taskOf = (id: string | null) =>
    id === null || pendingIds.has(id) ? undefined : realTasks.find(({ workspace }) => workspace.id === id)
  const task = taskOf(shownTask)
  const besideTask = taskOf(besideId)
  const isMain = (one: Task) => membersOf(one.workspace.id, realTasks, data.chats).length > 0

  // Where the chat of a task came in beside the page, the page has less room. What stands beside its own chat gives way
  // then, as the tools of the task do too where both would show the browser, of which the window has one.
  const isBeside = besideId !== null
  const { lies } = at
  const sideView = at.frame.trail.at(-1)?.view ?? -1
  const sidePanel = sideTools.get(sideView) ?? PANEL_START
  const setSidePanel = (next: PanelState) => setSideTools((all) => new Map(all).set(sideView, next))
  const browses = (one: PanelState) => one.open && one.shown === 'browser'
  const crowded =
    task !== undefined &&
    isBeside &&
    !lies.covers &&
    (isTight(at.width - lies.width) || (browses(panel) && browses(sidePanel)))
  const tools = useYields(panel.open, (open) => setPanel((now) => ({ ...now, open })), crowded)
  const pagePanel = useSame({ ...panel, open: tools.shows })
  const setPagePanel = (next: PanelState) => {
    setPanel(crowded ? { ...next, open: panel.open } : next)
    if (crowded) tools.set(next.open)
  }
  pressTool.current = (tool) => {
    const inPanel = isBeside && (shownTask === null || lies.covers || paneInFront() === 'beside')
    const id = inPanel ? besideId : shownTask
    const now = inPanel ? sidePanel : pagePanel
    const change = inPanel ? setSidePanel : setPagePanel
    if (!id || !pages.get(id)?.shown) return change(toggleTool(now, tool))
    setPages((all) => changePages(all, id, (own) => showPage(own, null)))
    change(showTool(now, tool))
  }
  /** The tasks beside the chat of Vecdo Bot, in the same way. */
  const listCrowded = isBeside && !lies.covers && route.kind === 'bot' && !room
  const list = useYields(board ?? room, () => setBoard(null), listCrowded)
  const showList = (shows: boolean | null) => (listCrowded ? list.set(shows === true) : setBoard(shows))
  // The browser that the user sees in the panel now. What an agent does in a browser that the user does not see leaves a
  // quiet dot on the tab Browser of its panel, and the panel, the tab shown and the focus stay as the user left them, as
  // the owner decided on 2026-12-10: the agent works in the page while it is hidden.
  const watchedOf = (one: Task | undefined, now: PanelState) =>
    watchedBrowserOf(one?.workspace.id ?? null, now, {
      pageShown: one !== undefined && Boolean(pages.get(one.workspace.id)?.shown),
      hasTasks: one !== undefined && isMain(one),
    })
  const watchedBrowser = watchedOf(besideTask, sidePanel) ?? (lies.covers ? null : watchedOf(task, pagePanel))
  useEffect(() => state.browsed.watch(watchedBrowser), [state, watchedBrowser])
  /** An agent used the browser of the task on the screen while the user did not see it. */
  const browsed = useBrowsed(state, task?.workspace.id ?? '')
  const browsedBeside = useBrowsed(state, besideTask?.workspace.id ?? '')
  // Seamless handoff from optimistic StartingTaskView to real TaskView once workspace, chat, turn.start, and events are ready.
  useEffect(() => {
    const readyIds = new Set(
      pendingTasks
        .filter((p) => p.stage === 'ready' && realTasks.some(({ workspace }) => workspace.id === p.workspaceId))
        .map((p) => p.workspaceId),
    )
    if (readyIds.size > 0) setPendingTasks((all) => all.filter((p) => !readyIds.has(p.workspaceId)))
  }, [pendingTasks, realTasks])
  /** The tabs beside the chat of Vecdo Bot show now. In a narrow window they lie over it. */
  const botTabs = route.kind === 'bot' && list.shows && botPages.list.length > 0
  /**
   * Whether the tools can lie over the whole window: in a task with a folder, whose panel can open, and with tabs of Vecdo
   * Bot. Not while the chat of another task is beside them.
   */
  const canWhole = !isBeside && (task ? task.workspace.archivedAt === null : botTabs && room)
  const panelOpen = task ? pagePanel.open : botTabs
  /** Only for what is open on the screen; an archived task has no panel. */
  const wholeNow = whole && canWhole && panelOpen
  // Another task, another page or a closed panel ends it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page and the task shown are what end it
  useEffect(() => setWhole(false), [route.kind, shownTask])
  useEffect(() => {
    if (!panelOpen || !canWhole) setWhole(false)
  }, [panelOpen, canWhole])
  /** In a narrow window the tasks beside the chat of Vecdo Bot lie over it, and so does what was opened there. */
  const overChat = route.kind === 'bot' && list.shows && !room
  /** The tools of the chat in the panel have no room beside it, so they lie over it. */
  const sideTight = isTight(lies.width)
  const sideOver = sideTight && sidePanel.open && besideTask?.workspace.archivedAt === null
  const closeBeside = () => {
    setSideTools(NO_TOOLS)
    at.close()
  }
  // What lies over a chat goes before the chat, and the chat in the panel before what the page has open.
  const onEscape = () => {
    if (selecting) return selection.clear()
    if (document.activeElement instanceof HTMLIFrameElement) document.activeElement.blur()
    const inPanel = isBeside && (lies.covers || paneInFront() === 'beside')
    if (inPanel && sideOver) return setSidePanel({ ...sidePanel, open: false })
    if (isBeside && !inPanel && tools.over) return tools.set(false)
    if (isBeside && !(list.over && !inPanel)) return closeBeside()
    if (wholeNow) return setWhole(false)
    if (botOver) return at.foldBot()
    showList(null)
    requestAnimationFrame(() => focusComposer(false))
  }
  /** In a narrow window it lies over the Board until the user folds it. */
  const botOver = at.bot?.is === 'over'
  useEscape(
    wholeNow || overChat || selecting || isBeside || botOver ? onEscape : null,
    isBeside ? closeBeside : botOver ? at.foldBot : null,
  )
  /** The sidebar, also from the whole window, which it then leaves. */
  const showSidebar = () => {
    if (!wholeNow) return toggleSidebar()
    setWhole(false)
    if (!sidebar) toggleSidebar()
  }
  /** The chat in the panel is the one that the keys are for. */
  const besideInFront = () => besideTask !== undefined && (lies.covers || paneInFront() === 'beside')
  /** Whether ⇧⌘↩ does something where the user is. */
  const wholeDoes = () => canWhole || besideInFront() || (botOnBoard && at.bot?.under === false)
  /**
   * ⇧⌘↩: the chat in the panel gets the whole page, or Vecdo Bot on the Board. Else the tools lie over the whole window and go
   * back, and those of a task open first when they are closed.
   */
  const toggleWhole = () => {
    if (botOnBoard && !besideInFront()) return openBotPage()
    if (isBeside) return openWhole()
    if (task && !panel.open) setPanel((now) => ({ ...now, open: true }))
    setWhole(!wholeNow)
  }
  const draft = route.kind === 'draft' ? drafts.find(({ id }) => id === route.id) : undefined
  const projectId = task?.workspace.projectId ?? activePending?.projectId ?? draft?.projectId
  const project = projectId ? data.projects.find(({ id }) => id === projectId) : undefined
  /** The tab shown: a task, or a new conversation of a project that is still there. */
  const shown = project ? (task?.workspace.id ?? activePending?.workspaceId ?? draft?.id ?? null) : null
  /** The tabs above the chat: the open tasks of the project of the one shown. Those of other projects are in the sidebar. */
  const shownTabs = shown && project ? projectTabs(tabs, project.id, tasks, drafts) : []
  const front = useInFront()
  const { bot } = everything
  /** The chat of Vecdo Bot, while its page shows, or it is open on the Board. */
  const botChat = route.kind === 'bot' || botOnBoard ? everything.chats.find(({ id }) => id === bot?.chatId) : undefined
  // A message that did not go is in the message box of its chat again, which says why. Where another chat is on the
  // screen by then, the user hears of it here.
  const nowShown = useRef<{ on: (string | undefined)[]; chats: Chat[] }>({ on: [], chats: [] })
  nowShown.current = { on: [task?.chat.id ?? botChat?.id, besideTask?.chat.id], chats: everything.chats }
  useEffect(
    () =>
      onReturned((key) => {
        const { on, chats } = nowShown.current
        if (on.some((id) => key === `chat:${id}`)) return
        const title = chats.find(({ id }) => key === `chat:${id}`)?.title
        const whose = title ? `“${title}”` : 'a task'
        setNote({ words: `Your message to ${whose} was not sent. It is in its message box again.` })
      }),
    [],
  )
  /** The chat on the page lies under its tools now, or under the chat of another task, so that nothing in it is seen. */
  const covered = lies.covers || wholeNow || tools.over || (botTabs && !room) || (botOnBoard && at.bot?.under === true)
  const onPage = task?.chat ?? botChat
  // One that just begins is on the screen before its chat is there, and what it says first is nothing new after that.
  const begins = activePending && everything.chats.find(({ id }) => id === activePending.createdChatId)
  const seesPage = front && !covered
  const seesBeside = front && !sideOver
  const reads = useReads({
    client,
    shown: [onPage ?? begins]
      .flatMap((chat) => (chat ? [{ chat, seen: seesPage }] : []))
      .concat(besideTask ? [{ chat: besideTask.chat, seen: seesBeside }] : []),
    onProblem: setProblem,
  })
  const { onSaw, onRead, sawTasks } = reads
  const heard = useMemo(() => ({ onSaw, onRead, sawTasks }), [onSaw, onRead, sawTasks])
  const pageReading = useMemo(() => ({ seen: seesPage, ...heard }), [seesPage, heard])
  const besideReading = useMemo(() => ({ seen: seesBeside, ...heard }), [seesBeside, heard])
  const { seeing, markRead, markUnread, markAllRead } = reads
  // Only of what the lists show, so that "Mark all read" never says more than the user sees.
  const activeUnread = unreadTasksOf(
    realTasks.filter((task) => task.workspace.archivedAt === null && !isAway(task)),
    seeing,
  )
  /** The task that had the page when it went, like an archived one: Undo shows it there again, any other in the panel. */
  const hadPage = useRef<string | null>(null)
  // Tasks that leave the sidebar leave the tabs and the panel, and are not chosen any more. Of the one that is shown, the
  // page of its project shows where it went. The page is read when the engine has answered, which may be a while after the
  // menu was used.
  const taskGone = (...workspaceIds: string[]) => {
    const all = new Set(workspaceIds)
    setTabs((open) => open.filter((id) => !all.has(id)))
    setPages((of) => new Map([...of].filter(([id]) => !all.has(id))))
    const { route: shows } = at.now().page
    if (shows.kind === 'task' && all.has(shows.workspaceId)) hadPage.current = shows.workspaceId
    at.without(all, (now) => {
      if (now.kind !== 'task' || !all.has(now.workspaceId)) return now
      const gone = tasks.find(({ workspace }) => workspace.id === now.workspaceId)
      return gone ? { kind: 'project', projectId: gone.workspace.projectId } : { kind: 'new', projectId: null }
    })
    selection.drop(workspaceIds)
  }
  // One that went in another window, or that an agent deleted, leaves the panel too.
  const besideGone = besideId !== null && data.loaded && !besideTask
  useEffect(() => {
    if (besideGone) at.without(new Set([besideId]), (now) => now)
  })
  const projectGone = (projectId: string) => {
    const ofProject = new Set(
      tasks.filter(({ workspace }) => workspace.projectId === projectId).map(({ workspace }) => workspace.id),
    )
    const drafted = new Set(drafts.filter((draft) => draft.projectId === projectId).map(({ id }) => id))
    setPendingTasks((all) => all.filter((p) => p.projectId !== projectId))
    setTabs((open) => open.filter((id) => !ofProject.has(id) && !drafted.has(id)))
    setDrafts((open) => open.filter((draft) => draft.projectId !== projectId))
    at.without(ofProject, (now) =>
      (now.kind === 'task' && ofProject.has(now.workspaceId)) ||
      (now.kind === 'draft' && drafted.has(now.id)) ||
      (now.kind === 'project' && now.projectId === projectId) ||
      (now.kind === 'new' && now.projectId === projectId) ||
      (now.kind === 'settings' && now.page === `project:${projectId}`)
        ? { kind: 'new', projectId: null }
        : now,
    )
  }
  /** The finished tasks are shown to clean them up: of a project, or `null`: of all. */
  const [cleaningUp, setCleaningUp] = useState<{ projectId: string | null } | null>(null)
  const finishedTasks = useFinished(client, data.workspaces, data.chats)
  const manage = useManage({
    client,
    projects: data.projects,
    tasks,
    unreadTasks: activeUnread,
    seeing,
    onMarkRead: markRead,
    onMarkUnread: markUnread,
    onMarkAllRead: markAllRead,
    onProblem: setProblem,
    onNote: setNote,
    onTaskGone: taskGone,
    onDelete: (one) => many.askDelete(one, ownOf([one], choosing)),
    onProjectGone: projectGone,
    onCleanUp: (projectId) => setCleaningUp({ projectId }),
    openIds: openTasks,
    onOpen: (workspaceId, again) => (again ? openAgain(workspaceId) : openTask(workspaceId)),
  })
  /** The tasks that Vecdo Bot leads. */
  const led = useMemo(
    () => ledByBot({ bot, projects: everything.projects, workspaces: everything.workspaces, chats: everything.chats }),
    [bot, everything.projects, everything.workspaces, everything.chats],
  )
  /** How it is, for the sidebar and for its character. */
  const keptAnswers = useAllKept()
  // The same objects until one of them says something else: the tasks beside the chat of the bot are drawn only for that.
  const left = useSame(listedLeft(bot, (chatId, at) => answeredSince(keptAnswers, chatId, at)))
  const aside = useSame(listedAside(bot) ?? undefined)
  const goals = useSame(bot?.board?.goals)
  /**
   * Takes what the last answer of a chat asked until a time out of the Decision Box and off the Board, by the engine, for
   * every device.
   */
  const putAway = useStable((chatId: string, at: number) => {
    void client.request('bot.dropLeft', { chatId, at }).catch((error: unknown) => setProblem(messageOf(error)))
  })
  // What the user skipped in the card of a chat, the engine hears of once.
  const toldSkipped = useRef(new Set<string>())
  useEffect(() => {
    for (const { chatId, turnId, at } of skippedHere(keptAnswers, data.chats)) {
      if (toldSkipped.current.has(turnId)) continue
      toldSkipped.current.add(turnId)
      client.request('bot.dropLeft', { chatId, at }).catch(() => {})
    }
  }, [client, keptAnswers, data.chats])
  const seesBot = botChat !== undefined && seeing.includes(botChat.id)
  const side = sideOf(whileLookedFirst(everything), seesBot, waitingLeft(left).length)
  // The sidebar, the Board and "New conversation" are drawn again only for what they show (state/same.ts): their lists stay
  // the same objects until a list would show them differently, and what they call stays the same functions. Before, every
  // change that the engine said, several a second while agents work, drew all of them again under the keys.
  // What Vecdo Bot looks at first waits for nobody yet, so it is not in what needs the user.
  const calm = useMemo(() => whileLookedFirst(data), [data])
  const lists = useLists(calm, tasks, side)
  /** The Decision Box, as the sidebar has it. */
  const box = useMemo(() => boxOf(lists.sidebar, lists.tasks), [lists.sidebar, lists.tasks])
  /** What needs the user, as many as in the Decision Box, for the line above the message box of the bot. */
  const needs = useMemo(() => {
    const first = firstNeed(box)
    return first && { count: box.length, first: first.chat.title }
  }, [box])
  /** The tasks that the user hid and that do not need them anew: nothing counts what is set aside in them. */
  const away = useMemo(
    () => new Set(lists.tasks.flatMap((task) => (isAway(task) ? [task.workspace.id] : []))),
    [lists.tasks],
  )
  /** The goals of the bot that have tasks on the Board. */
  const boardHas = useMemo(() => {
    const inSight = lists.tasks.filter((task) => !isAway(task))
    return goalsOf(goals ?? [], inSight, lists.sidebar.chats).map(({ id }) => id)
  }, [goals, lists.tasks, lists.sidebar.chats])
  const { projects: allProjects, workspaces: allWorkspaces } = everything
  const paused = data.pause.all !== null
  const answering = answersAsked(bot, data.settings?.vecdoBot?.answers === true, paused)
  const bots = useBotActions({
    ...{ client, bot, led, projects: allProjects, workspaces: allWorkspaces, paused, answering },
    deciderMerges: data.settings?.decider.mode === 'on' && data.settings.decider.merge,
    stays: staysWords(data.settings?.fullAccess, null),
    onProblem: setProblem,
  })
  // Pause all, Pause selected and Resume all: the row of the sidebar, the banner and what they ask first.
  const withBot = bot?.on && bot.stopped?.by === 'user' ? led : undefined
  const pausing = usePause({
    ...{ client, tasks, pause: data.pause, withBot },
    onSelect: selecting ? undefined : () => selection.ask('sidebar'),
    onProblem: setProblem,
  })
  /** "Done", which the user says of tasks: for the buttons and menus of one, and for all that are chosen. */
  const marking = useMarkDone({ client, tasks: realTasks, onNote: setNote, onProblem: setProblem })
  /** The tasks that can be chosen, as the lists show them: not those that are only being made. */
  const choosing = useMemo(() => {
    const made = new Set(pendingTasks.map(({ workspaceId }) => workspaceId))
    const there = made.size === 0 ? lists.tasks : lists.tasks.filter(({ workspace }) => !made.has(workspace.id))
    return { tasks: there, chats: lists.sidebar.chats, pausing: data.pause.pausing }
  }, [lists.tasks, lists.sidebar.chats, pendingTasks, data.pause.pausing])
  /** What is done to all the tasks that the user chose. */
  const many = useMany({
    ...{ client, selection, manage, pausing, marking },
    tasks: realTasks,
    onTaskGone: taskGone,
    onNote: setNote,
    onProblem: setProblem,
    openIds: openTasks,
    onOpen: (workspaceId) => openAgain(workspaceId),
  })
  /** What the menu of a task has after "Done", which is first in each. */
  const rowsAfter = (item: Task) => [pausing, bots, manage].flatMap((one) => one.taskRows(item))
  const rowsOfTask = (item: Task) => [...marking.taskRows(item), ...rowsAfter(item)]
  /** The menu of a task where tasks can be chosen: the way to choose it, and for all that are chosen when it is one. */
  const taskRows = (item: Task) => {
    if (pendingIds.has(item.workspace.id)) return []
    const { rows, whole } = chosenRows(item, { selection, many, now: choosing })
    return whole ? rows : [...rows, ...rowsOfTask(item)]
  }

  const projectRows = (item: Project, count: number) => [...bots.projectRows(item), ...manage.projectRows(item, count)]

  /** Why a hidden task that is open is in no list, or is there all the same, and what shows it again. */
  const hiddenOf = (one: Task) => {
    const words = hiddenWords(one)
    return words === null ? undefined : { words, onShow: () => manage.hide([one], false) }
  }
  const rename = ({ chat }: Task, name: string) =>
    void client
      .request('chat.rename', { id: chat.id, title: name })
      .catch((error: unknown) => setProblem(messageOf(error)))
  /** What the menu of an open task does, after Rename. `ofTab`: what only the one on the page has. */
  const openRows = (one: Task, home: Project, ofTab: MenuRow[] = []): MenuRow[] => {
    const { branch, copy: isCopy, path } = one.workspace
    const copyBranch = { key: 'branch', icon: iconBranch, name: 'Copy the branch name', onPick: () => copy(branch) }
    return [
      ...marking.taskRows(one),
      ...(branch && !isCopy ? [copyBranch] : []),
      { key: 'path', icon: iconFolder, name: 'Copy the path of its folder', onPick: () => copy(path) },
      {
        key: 'project',
        icon: projectIcon(home),
        name: `The tasks of ${home.name}`,
        onPick: () => go({ kind: 'project', projectId: home.id }),
      },
      ...ofTab,
      ...rowsAfter(one),
    ]
  }
  const closeRow = (id: string): MenuRow => ({
    ...{ key: 'close', icon: iconClose, name: 'Close the tab', onPick: () => close(id) },
  })
  /** What the tools of the panel can do in the head of a chat. An archived task has no folder to look into. */
  const toolsOf = (one: Task, now: PanelState, change: (next: PanelState) => void, used: boolean) =>
    one.workspace.archivedAt === null
      ? { open: now.open, onToggle: () => change({ ...now, open: !now.open }), dot: panelDotOf(now, used) }
      : undefined

  /** Under a chat that has all of the page its bar only says what is there, so that none of it is changed unseen. */
  const bare = lies.covers
  const ofProject = project && {
    ...{ kind: 'task' as const, projectIcon: projectIcon(project), project: project.name },
    onProject: () => go({ kind: 'project', projectId: project.id }),
  }
  const named = { projects: data.projects, automations: data.automations, tasks }
  const title: TitleBarProps =
    task && ofProject && project
      ? {
          ...ofProject,
          title: task.chat.title,
          branch: task.workspace.copy ? null : task.workspace.branch,
          ...(bare
            ? {}
            : {
                hidden: hiddenOf(task),
                onBranch: (anchor: HTMLElement) => {
                  branchAnchor.current = anchor
                  setBranchMenu(task.workspace.id)
                },
                onRename: (name: string) => rename(task, name),
                more: openRows(task, project, [closeRow(task.workspace.id)]),
                panel: toolsOf(task, pagePanel, setPagePanel, browsed),
              }),
        }
      : activePending && ofProject
        ? {
            ...ofProject,
            title: activePending.title,
            branch: activePending.place.kind === 'on' ? activePending.place.branch : null,
            more: [closeRow(activePending.workspaceId)],
          }
        : draft && ofProject
          ? { ...ofProject, title: 'New conversation', branch: null, more: [closeRow(draft.id)] }
          : route.kind === 'bot'
            ? {
                kind: 'page',
                icon: { mark: <BotIcon words={side?.words} /> },
                title: BOT_NAME,
                detail: bot ? headWords(bot, everything.allAccounts) : '',
                // The one button: it is not woken any more, and all that it started pauses at a safe point.
                action: bot?.on && (
                  <Button
                    look={bot.stopped ? 'primary' : 'secondary'}
                    disabled={bots.busy}
                    title={bot.stopped ? RESUMES : STOPS}
                    onClick={bot.stopped ? bots.resume : bots.stop}
                  >
                    <span className={styles.withIcon}>
                      <Icon src={bot.stopped ? iconResume : iconPause} size={14} colour="currentColor" />
                      {bot.stopped ? 'Resume' : 'Stop the bot'}
                    </span>
                  </Button>
                ),
                panel:
                  bot?.chatId && !bare
                    ? {
                        open: list.shows,
                        onToggle: () => showList(!list.shows),
                        name: 'Tasks',
                        title: 'All tasks, and Vecdo Bot itself',
                      }
                    : undefined,
              }
            : {
                kind: 'page',
                ...pageTitle(route, named),
                action: route.kind === 'board' && !bare && (
                  <BoardBar data={lists.sidebar} tasks={lists.tasks} goals={goals} />
                ),
              }

  /**
   * Gives a place the whole page. A task becomes a tab above its chat there. Only the list of tasks in the sidebar and the
   * tabs do this with one, and "Open task" in the panel: whatever else names a task shows it beside the page (`openTask`).
   */
  const go = (to: Route) => {
    const next = botRoute(to, bot)
    const now = at.now()
    if (next.kind === 'settings' && route.kind !== 'settings') setBeforeSettings(now)
    if (next.kind === 'task' && next.workspaceId === besideOf(now)) return openWhole()
    setSideTools(NO_TOOLS)
    at.go(next)
    if (next.kind === 'task') {
      if (task && next.workspaceId === task.workspace.id) reads.openedAgain(task.chat.id)
      setTabs((open) => withTab(open, next.workspaceId))
    }
  }

  /** The chat in the panel gets the whole page, with its tools as they are. What was the page waits for Back. */
  const openWhole = () => {
    const now = at.now()
    const workspaceId = besideOf(now)
    if (workspaceId === null) return
    keptTools.current.set(now.page.view, panel)
    if (sidePanel.open) setPanel(sidePanel)
    setSideTools(NO_TOOLS)
    at.toPage()
    setTabs((open) => withTab(open, workspaceId))
  }
  const backToPage = () => {
    const before = at.now().behind.at(-1)
    if (!before) return
    const { view, route: to } = before
    setPanel((now) => keptTools.current.get(view) ?? now)
    at.backToPage()
    if (to.kind === 'task') setTabs((open) => withTab(open, to.workspaceId))
  }

  /** Vecdo Bot on the Board gets its page, with this tab beside its chat. The Board waits for Back. */
  const openBotPage = (tab?: BotTab) => {
    setSideTools(NO_TOOLS)
    if (tab) {
      setBotPages((now) => openPage(now, tab))
      setBoard(true)
    }
    at.withBack({ kind: 'bot' })
  }
  /** Shows the chat of Vecdo Bot: on the Board at its end, where the user stays, and else its page. */
  const openBot = () => (at.now().page.route.kind === 'board' && at.bot ? at.openBot() : go({ kind: 'bot' }))

  /**
   * Shows the chat of a task beside the page, where the user stays, as the owner asked on 2027-01-01. One that is on the
   * screen already is not opened twice: it shows where it asks something, or with `quoted` the message that another chat
   * quotes. `inside`: pressed in the chat of the panel itself, which Back shows again.
   */
  const openTask = (workspaceId: string, { inside = false, quoted = false } = {}) => {
    const whose = botRoute({ kind: 'task', workspaceId }, bot)
    const { page } = at.now()
    const known = realTasks.find(({ workspace }) => workspace.id === workspaceId)
    // One that is only being made has no chat yet, and shows how far it is on its page.
    if (pendingIds.has(workspaceId)) return go(whose)
    const isPage = whose.kind === 'bot' ? page.route.kind === 'bot' : isTaskPage(page.route, workspaceId)
    if (isPage) {
      if (lies.covers) closeBeside()
      setWhole(false)
      if (tools.over) tools.set(false)
      if (known) reads.openedAgain(known.chat.id)
      return at.again('page', workspaceId, quoted ? 'message' : 'question')
    }
    if (whose.kind === 'bot') return openBot()
    if (!known) return setNote({ words: 'This task is gone.' })
    setWhole(false)
    if (besideOf(at.now()) === workspaceId) {
      if (sideOver) setSidePanel({ ...sidePanel, open: false })
      reads.openedAgain(known.chat.id)
      return at.again('beside', workspaceId, quoted ? 'message' : 'question')
    }
    if (inside) return at.follow(workspaceId)
    setSideTools(NO_TOOLS)
    at.open(workspaceId)
  }
  /** After Undo: where it was. */
  const openAgain = (workspaceId: string) =>
    hadPage.current === workspaceId ? go({ kind: 'task', workspaceId }) : openTask(workspaceId)
  /**
   * Shows a place that something names: a task beside the page, and everything else as the page. `whole`: also Vecdo Bot
   * where its chat shows on the Board, for what stands beside that on its page alone.
   */
  const show = (to: Route, whole = false) =>
    to.kind === 'task' ? openTask(to.workspaceId) : to.kind === 'bot' && !whole ? openBot() : go(to)

  /** Shows a tab: a task, or a new conversation. */
  const openTab = (id: string) => go(isDraft(id) ? { kind: 'draft', id } : { kind: 'task', workspaceId: id })

  /**
   * A new conversation in a tab right after the one shown, in its project, like a new tab of a browser. Without a task
   * shown, the screen New conversation.
   */
  const newTab = () => {
    if (!shown || !project) return go({ kind: 'new', projectId: project?.id ?? null })
    const id = draftId()
    const next = withTab(tabs, id, shown)
    setTabs(next)
    // One draft restores the project's previous words. Other open tabs have independent drafts.
    const primary = `new:${project.id}`
    const storageKey = drafts.some((draft) => draft.storageKey === primary) ? id : primary
    setDrafts([...drafts.filter((other) => next.includes(other.id)), { id, projectId: project.id, storageKey }])
    go({ kind: 'draft', id })
  }

  /** Creates workspace, chat, and starts the first turn in the background for an optimistic task. */
  const runPending = async (pending: PendingTask) => {
    if (inFlightPendingRef.current.has(pending.workspaceId)) return
    inFlightPendingRef.current.add(pending.workspaceId)
    setPendingTasks((all) =>
      all.map((p) => (p.workspaceId === pending.workspaceId ? { ...p, stage: 'creating', error: null } : p)),
    )
    try {
      const target = dataRef.current.projects.find(({ id }) => id === pending.projectId)
      if (!target) throw new Error('This folder is gone.')
      const { chat } = await createTask(client, target, pending.title, {
        ...placeParams(pending.place),
        repositories: [...pending.repositories],
        ids: { workspaceId: pending.workspaceId, chatId: pending.chatId },
      })
      setPendingTasks((all) =>
        all.map((p) => (p.workspaceId === pending.workspaceId ? { ...p, createdChatId: chat.id } : p)),
      )
      await client.write({
        id: pending.turnId,
        chatId: chat.id,
        accountId: pending.choice.account.id,
        model: pending.choice.model,
        effort: pending.choice.effort,
        text: pending.outgoing.words,
        attachments: uploadsOf(pending.outgoing.files),
        ...(pending.outgoing.folders.length > 0 ? { folders: pending.outgoing.folders } : {}),
        ...(pending.outgoing.chips.length > 0 ? { chips: pending.outgoing.chips } : {}),
      })
      await state.preload(chat.id)
      setPendingTasks((all) =>
        all.map((p) => (p.workspaceId === pending.workspaceId ? { ...p, stage: 'ready', createdChatId: chat.id } : p)),
      )
    } catch (error) {
      setPendingTasks((all) =>
        all.map((p) =>
          p.workspaceId === pending.workspaceId ? { ...p, stage: 'failed', error: messageOf(error) } : p,
        ),
      )
    } finally {
      inFlightPendingRef.current.delete(pending.workspaceId)
    }
  }

  useEffect(() => {
    if (restoredNew && (route.kind !== 'new' || route.projectId !== restoredNew.projectId)) {
      setRestoredNew(null)
    }
  }, [route, restoredNew])

  const startTask = (pending: PendingTask) => {
    setRestoredNew(null)
    setPendingTasks((all) => [...all, pending])
    if (pending.fromDraftId) {
      const fromDraft = pending.fromDraftId
      setTabs((open) => sentTab(open, fromDraft, pending.workspaceId))
      setDrafts((open) => open.filter((other) => other.id !== fromDraft))
    } else {
      setTabs((open) => withTab(open, pending.workspaceId))
    }
    go({ kind: 'task', workspaceId: pending.workspaceId })
    void runPending(pending)
  }

  const retryPending = (workspaceId: string) => {
    const found = pendingTasks.find((p) => p.workspaceId === workspaceId)
    if (!found || inFlightPendingRef.current.has(workspaceId)) return
    void runPending(found)
  }

  const keepCreatedPendingDraft = (pending: PendingTask) => {
    if (!pending.createdChatId) return
    saveDraft(`chat:${pending.createdChatId}`, pending.rawText)
    savePick(`chat:${pending.createdChatId}`, pickedOf(pending.choice))
  }

  /**
   * Whether the composer of `key` is taken by something else than the words of `pending`: another open tab of a new
   * conversation reads it, or other words were written there since it was sent. Its words never go over them.
   */
  const keyTaken = (key: string, pending: PendingTask) => {
    if (drafts.some((draft) => draft.id !== pending.fromDraftId && (draft.storageKey ?? draft.id) === key)) return true
    const words = readDraft(key).trim()
    return words !== '' && words !== pending.rawText.trim()
  }

  /**
   * Puts the words of a task closed before it was created where a composer shows them again, so that closing its tab
   * loses nothing: the composer they were written in, else the project's next new tab, else New conversation, the
   * first that holds no other words. When all hold some, they go after the words of New conversation. A composer that
   * shows the key now shows them at once (`saveDraft`), so its next letter does not write over them.
   * A task whose chat exists keeps them in that chat.
   */
  const keepPendingWords = (pending: PendingTask) => {
    if (pending.createdChatId) return keepCreatedPendingDraft(pending)
    const free = [pending.storageKey, `new:${pending.projectId}`, 'new'].find(
      (key) =>
        // A draft tab's own key is read by nothing once its tab is gone.
        (key === 'new' || key === `new:${pending.projectId}`) && !keyTaken(key, pending),
    )
    const key = free ?? 'new'
    const before = readDraft(key).trim()
    saveDraft(key, before && before !== pending.rawText.trim() ? `${before}\n\n${pending.rawText}` : pending.rawText)
    if (!readPick(key)) savePick(key, pickedOf(pending.choice))
  }

  const editPending = (pending: PendingTask) => {
    // Restored where they were written, unless another tab or other words took that place since: then in a tab of its own.
    const taken = keyTaken(pending.storageKey, pending)
    const restoredDraftId = pending.fromDraftId ?? (taken ? draftId() : null)
    const storageKey = taken && restoredDraftId ? restoredDraftId : pending.storageKey
    saveDraft(storageKey, pending.rawText)
    savePick(storageKey, pickedOf(pending.choice))
    setPendingTasks((all) => all.filter((p) => p.workspaceId !== pending.workspaceId))
    if (restoredDraftId) {
      setTabs((open) => sentTab(open, pending.workspaceId, restoredDraftId))
      setDrafts((open) => [
        ...open.filter((other) => other.id !== restoredDraftId),
        {
          id: restoredDraftId,
          projectId: pending.projectId,
          storageKey,
          initialPlace: pending.place,
          initialAlso: pending.repositories,
        },
      ])
      go({ kind: 'draft', id: restoredDraftId })
    } else {
      setRestoredNew({ projectId: pending.projectId, place: pending.place, also: pending.repositories })
      setTabs((open) => open.filter((id) => id !== pending.workspaceId))
      go({ kind: 'new', projectId: pending.projectId })
    }
  }

  const openCreatedPending = (pending: PendingTask) => {
    if (!pending.createdChatId) return
    keepCreatedPendingDraft(pending)
    setPendingTasks((all) => all.filter((p) => p.workspaceId !== pending.workspaceId))
  }

  const dismissPending = (workspaceId: string) => {
    const found = pendingTasks.find((p) => p.workspaceId === workspaceId)
    if (found) keepPendingWords(found)
    setPendingTasks((all) => all.filter((p) => p.workspaceId !== workspaceId))
    close(workspaceId, false)
  }

  useNotifications(state, everything, box.length, show)
  // An engine from before it knew this says nothing of when they came back.
  useSaysHere(client, bot?.away?.back !== undefined)
  // With what a new task starts, as "New conversation" shows it first.
  const starts = useMemo(() => startChoice(data.accounts, data.settings), [data.accounts, data.settings])
  const voice = useVoice(client, data.settings?.voice, {
    onSettings: () => go({ kind: 'settings', page: 'voice' }),
    onOpenTask: (workspaceId) => openTask(workspaceId),
    here: {
      workspaceId: (besideTask ?? task)?.workspace.id ?? null,
      projectId:
        besideTask?.workspace.projectId ??
        project?.id ??
        (route.kind === 'new' || route.kind === 'project' ? route.projectId : null),
      start: starts && pickedOf(starts),
    },
  })

  /** What the composer does itself: "/mcp" shows the MCP servers, which agents tell people to see that way. */
  const command = (_: Command) => go({ kind: 'settings', page: 'skills' })

  // The keys of the app, from anywhere. Writing a message, stopping and going to the latest message belong to the task,
  // and adding files and folders to the composer, which handle them.
  const latest = useRef({ go, openTab, newTab, shown, tabs: shownTabs, showSidebar, toggleWhole, wholeDoes, voice })
  latest.current = { go, openTab, newTab, shown, tabs: shownTabs, showSidebar, toggleWhole, wholeDoes, voice }
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const shortcut = shortcutOf(event, mac)
      if (!shortcut || shortcut === 'focus' || shortcut === 'stop' || shortcut === 'latest') return
      if (isOfShell(event, mac)) return
      if (shortcut === 'files' || shortcut === 'folder') return
      // ⇧⌘↩ elsewhere stays with what has the keys, like a new line in the composer of a new conversation.
      if (shortcut === 'whole' && !latest.current.wholeDoes()) return
      // Nor do the keys of the voice, where that is off.
      const speaks = latest.current.voice
      if (shortcut === 'dictate' && !speaks?.settings.dictate) return
      if (shortcut === 'talk' && !speaks?.settings.talk) return
      event.preventDefault()
      event.stopPropagation()
      const {
        go: open,
        openTab: show,
        newTab: added,
        shown: now,
        tabs: opened,
        showSidebar,
        toggleWhole,
      } = latest.current
      const at = now ? opened.indexOf(now) : -1
      const tab = (index: number) => {
        const id = opened[(index + opened.length) % opened.length]
        if (id) show(id)
      }
      if (shortcut === 'search') setSearching((open) => !open)
      else if (shortcut === 'new') added()
      else if (shortcut === 'newScreen') open({ kind: 'new', projectId: null })
      else if (shortcut === 'settings') open({ kind: 'settings', page: 'general' })
      else if (shortcut === 'shortcuts') open({ kind: 'settings', page: 'shortcuts' })
      else if (shortcut === 'decisions') open({ kind: 'decisions' })
      else if (shortcut === 'idea') {
        // What is selected, like feedback on an answer in the chat, is in it already.
        const selected = window.getSelection()?.toString().trim() ?? ''
        const inField = document.activeElement?.closest('[data-composer], input, textarea')
        if (selected && !inField) saveDraft(NEW_IDEA, after(readDraft(NEW_IDEA), withoutSigns(selected)))
        setCapturing(true)
      } else if (shortcut === 'sidebar') showSidebar()
      // Held down, it does it once, instead of flipping the panel back and forth.
      else if (shortcut === 'whole') {
        if (!event.repeat) toggleWhole()
      } else if (shortcut === 'dictate') {
        if (!event.repeat) speaks?.control.toggleHere()
      } else if (shortcut === 'talk') {
        if (!event.repeat) speaks?.control.talk.toggle()
      } else if (shortcut === 'previousTab') tab(at - 1)
      else if (shortcut === 'nextTab') tab(at + 1)
      else if (opened[shortcut.tab - 1]) tab(shortcut.tab - 1)
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  }, [mac])

  const close = (id: string, keepWords = true) => {
    const after = withoutTab(shownTabs, id)
    const closingPending = pendingTasks.find((p) => p.workspaceId === id)
    if (keepWords && closingPending && !inFlightPendingRef.current.has(id)) keepPendingWords(closingPending)
    setPendingTasks((all) => all.filter((p) => p.workspaceId !== id || inFlightPendingRef.current.has(id)))
    setTabs((open) => open.filter((other) => other !== id))
    setDrafts((open) => open.filter((other) => other.id !== id))
    if (shown !== id) return
    // One that came out of the panel leaves the page to what was there before.
    if (at.now().behind.length > 0) backToPage()
    else if (after.next) openTab(after.next)
    else go({ kind: 'new', projectId: project?.id ?? null })
  }

  /** Closes tabs above the chat together, from the menu of a tab or the list of all tabs. Only the tabs go. */
  const closeTabs = (ids: string[], at: string | null) => {
    const gone = new Set(ids)
    const { next } = withoutTabs(shownTabs, ids, shown, at)
    for (const pending of pendingTasks) {
      if (gone.has(pending.workspaceId) && !inFlightPendingRef.current.has(pending.workspaceId)) {
        keepPendingWords(pending)
      }
    }
    setPendingTasks((all) =>
      all.filter((p) => !gone.has(p.workspaceId) || inFlightPendingRef.current.has(p.workspaceId)),
    )
    setTabs((open) => open.filter((id) => !gone.has(id)))
    setDrafts((open) => open.filter((draft) => !gone.has(draft.id)))
    if (shown === null || !gone.has(shown)) return
    if (next) openTab(next)
    else go({ kind: 'new', projectId: project?.id ?? null })
  }

  const workerOf = ({ lastTurn }: Chat) => data.allAccounts.find(({ id }) => id === lastTurn?.accountId) ?? null
  // Pixel V in the colour of the agent of the last turn, like in the sidebar.
  const colourOf = (chat: Chat) => {
    const account = workerOf(chat)
    return account ? accountColour(account) : 'var(--status-running)'
  }
  const tabItems = shownTabs.flatMap((id): TabItem[] => {
    if (isDraft(id)) return [{ id, title: 'New conversation', account: null, mark: null }]
    const open = tasks.find(({ workspace }) => workspace.id === id)
    if (!open) return []
    const mark = tabMark(open.chat, colourOf(open.chat), seeing.includes(open.chat.id))
    return [{ id, title: open.chat.title, account: workerOf(open.chat), mark }]
  })
  /** What a chat has that the user has not seen while its tools lie over it, for Back to the chat. */
  const newsOf = (chat: Chat | undefined) => {
    const mark = chat && tabMark(chat, colourOf(chat), false)
    return mark?.news ? { icon: <TabMarkIcon mark={mark} />, label: nameOfTabMark(mark) } : null
  }
  const pageNews = wholeNow || tools.over ? newsOf(onPage) : null
  const tabBar = shown && (
    <TabBar
      tabs={tabItems}
      selected={shown}
      onOpen={openTab}
      onClose={(id) => close(id)}
      onCloseTabs={closeTabs}
      onMove={(order) => setTabs((open) => movedTabs(open, order))}
      onNew={newTab}
    />
  )

  /** Adds a folder as a project and opens a new conversation in it, like a clone does: it is what the user works on next. */
  const openFolder = async () => {
    const path = await bridge?.pickFolder()
    if (!path) return
    try {
      const added = await client.request('project.add', { id: crypto.randomUUID(), path })
      go({ kind: 'new', projectId: added.id })
    } catch (error) {
      setProblem(messageOf(error))
    }
  }
  const addAnchor = useRef<HTMLElement | null>(null)
  const [adding, setAdding] = useState<'menu' | 'clone' | null>(null)
  const addProject = (anchor: HTMLElement) => {
    addAnchor.current = anchor
    setAdding('menu')
  }

  const followUps = {
    list: data.followUps,
    change: (params: Params<'followup.change'>) => client.request('followup.change', params),
    start: (id: string) => client.request('followup.start', { id }),
  }
  /** Keeps what was dropped on Ideas in the sidebar at once, and says so. */
  const keepDropped = (transfer: DataTransfer) => {
    const reads = {
      describe: (path: string) => client.request('folder.describe', { path }),
      readSent: (id: string) => client.request('attachment.read', { id }),
      pathOf: pathOfFile,
    }
    const keep = async (dropped: Dropped) => {
      const { text, problem: wrong } = await textOfDropped(dropped, reads)
      const idea = savedIdea(crypto.randomUUID(), text, project?.id ?? null)
      if (idea) await client.request('idea.save', idea)
      setNote(idea && { ...IDEA_KEPT })
      if (wrong) setProblem(wrong)
    }
    void keep(droppedOf(transfer, pathOfFile)).catch((error: unknown) => setProblem(messageOf(error)))
  }
  const saysAdded = (last: AddedTo) => {
    setNote(null)
    setAdded({ last, said: true })
  }
  const preferences = {
    list: data.preferences,
    save: (id: string, text: string) => client.request('preference.save', { id, text }),
    remove: (id: string) => client.request('preference.remove', { id }),
    open: () => go({ kind: 'settings', page: 'about' }),
  }
  const kept = {
    list: data.backups,
    inTheWay: (id: string) => client.request('backup.inTheWay', { id }).then(({ lines }) => lines),
    undo: (id: string) => client.request('backup.undo', { id }),
    open: () => go({ kind: 'settings', page: 'storage' }),
  }
  // From what ran without a question in a chat to where the user can want to be asked.
  const whenToAsk = () => go({ kind: 'settings', page: 'when' })
  // Whether agents stop for a permission at all, for the box of a message, Settings and the page of a project.
  const permission = {
    settings: data.settings,
    isOn: (chatId: string) => isOnIn(chatId, data),
    change: (project: string, on: boolean | null) => client.request('project.fullPermission', { project, on }),
    askFirst: (project: Project) => askFirstIn(client, project),
    openSettings: whenToAsk,
    openLog: (chatId: string | null) => go({ kind: 'decisions', tab: 'done', chatId }),
    openDecider: () => go({ kind: 'settings', page: 'decider' }),
  }
  // What Vecdo Bot learned from the user's own answers, for its chat, the log and its settings.
  const learned = {
    rules: data.bot?.learned?.rules ?? null,
    projectName: (id: string) => data.projects.find((project) => project.id === id)?.name ?? null,
    handOver: ({ id, projectId, category, title, rule, covers }: LearnedRule) =>
      client.request('bot.handOver', { id, projectId, category, title, rule, covers }),
    takeBack: (id: string) => client.request('bot.takeBack', { id }),
  }
  // What is on a card of its chat, as it is now, whatever it was when the card was shown.
  const handOvers = {
    ...handables({
      ...{ projects: allProjects, workspaces: allWorkspaces, led, botId: bot?.chatId ?? null },
      everything: bots.everything?.handed ?? null,
      placeOf: (chatId) => data.chats.find(({ id }) => id === chatId)?.workspaceId,
      titleOf: (workspaceId) => realTasks.find(({ workspace }) => workspace.id === workspaceId)?.chat.title,
    }),
    on: bot?.on === true,
    answering,
    hand: (workspaceId: string, to: boolean, until?: number | null) =>
      client.request('bot.hand', { workspaceId, to, ...(until === undefined ? {} : { until }) }),
    handProject: (projectId: string, to: boolean, until?: number | null) =>
      client.request('bot.handProject', { projectId, to, ...(until === undefined ? {} : { until }) }),
  }
  // The login on a card of its chat, as the engine knows it now.
  const lending = {
    find: (accountId: string) => bot?.board.logins.find((one) => one.accountId === accountId) ?? null,
    on: bot?.on === true,
    keep: data.settings?.vecdoBot?.keep ?? BOT_DEFAULTS.keep,
    lend: (accountId: string, until: number | null) => client.request('bot.lend', { accountId, until }),
  }
  const prepared = preparedCards(data.cards, client)
  // The tasks that the user switched with their words to the bot, as they are now.
  const switching = {
    find: (chatId: string) => {
      const chat = everything.chats.find(({ id }) => id === chatId)
      const workspace = chat && allWorkspaces.find(({ id }) => id === chat.workspaceId)
      return chat && workspace ? { chat, name: chat.title } : null
    },
    nameOf: ({ accountId, model, effort }: NonNullable<Chat['next']>) => {
      const account = data.allAccounts.find(({ id }) => id === accountId)
      const parts = [account && loginName(account), account ? modelName(account, model) : model]
      return [...parts, effort && EFFORT_NAMES[effort]].filter(Boolean).join(' · ')
    },
    back: (switchId: string) => client.request('bot.switchBack', { id: crypto.randomUUID(), switchId }),
    rename: (chats: Params<'chat.renameMany'>['chats']) => client.request('chat.renameMany', { chats }),
  }
  // What Vecdo Bot asks of this window, because the user wrote so.
  const appAsked = {
    go: show,
    isThere: (place: AppPlace) =>
      place.kind === 'task'
        ? allWorkspaces.some(({ id }) => id === place.workspaceId)
        : place.kind === 'project' || (place.kind === 'settings' && place.projectId !== undefined)
          ? data.projects.some(({ id }) => id === place.projectId)
          : place.kind !== 'automation' || data.automations.some(({ id }) => id === place.id),
    mayOpen: () => {
      const wrote = bot?.chatId ? readDraft(`chat:${bot.chatId}`) : ''
      // Nor while they are at the chat in the panel, which would be another one then.
      const elsewhere = isBeside && paneInFront() === 'beside'
      return botChat !== undefined && document.hasFocus() && !covered && !elsewhere && wrote.trim() === ''
    },
    works: botChat?.status === 'running',
  }
  // What is set aside for the user, for the Decision Box and the chats of its tasks, where they decide it.
  const setAside = {
    list: aside ?? null,
    decisionOf: (decisionId: string) =>
      [everything.byBot, everything.setAside].flatMap((all) => all.find(({ id }) => id === decisionId) ?? [])[0] ??
      null,
    folderOf: (workspaceId: string) => allWorkspaces.find(({ id }) => id === workspaceId)?.path ?? null,
    letDo: (id: string) => client.request('decision.answer', { id, answer: PERMISSION.once }),
    drop: (id: string) => client.request('decision.answer', { id, answer: PERMISSION.no }),
    openTask: (workspaceId: string) => openTask(workspaceId),
  }
  const editModels = () => go({ kind: 'settings', page: 'models' })

  const onRoute = useStable(go)
  const onMarkAllRead = useStable(markAllRead)
  const onAddProject = useStable(addProject)
  const onSearch = useStable(() => setSearching(true))
  const onKeepIdea = useStable(keepDropped)
  const onHideSidebar = useStable(toggleSidebar)
  const taskActions = useStable(taskRows)
  /** Beside the chat of Vecdo Bot no task can be chosen. */
  const sideActions = useStable((item: Task) => (pendingIds.has(item.workspace.id) ? [] : rowsOfTask(item)))
  const projectActions = useStable(projectRows)
  const onShowProject = useStable((id: string) => {
    void client.request('project.hide', { id, hidden: false }).catch((error: unknown) => setProblem(messageOf(error)))
  })
  const onCleanUp = useStable(() => setCleaningUp({ projectId: null }))
  const onSelect = useStable(() => selection.ask('sidebar'))
  const onShowTask = useStable((one: Task) => manage.hide([one], false))
  const onRestoreTask = useStable(manage.restore)
  // The same element always: the row draws itself again.
  const pauseRow = useMemo(() => <PauseRow />, [])
  const goOnAfterRestart = data.settings?.goOnAfterRestart ?? true
  const notice = useMemo(
    () => <UpdateCard goOnAfterRestart={goOnAfterRestart} client={client} />,
    [goOnAfterRestart, client],
  )
  const onStartTask = useStable(startTask)
  const onOpenTask = useStable((workspaceId: string) => openTask(workspaceId))
  /** The same in the chat of the panel, whose own Back leads to that chat again. */
  const onFollowTask = useStable((workspaceId: string) => openTask(workspaceId, { inside: true }))
  /** A conversation that has just begun gets the page. */
  const onStarted = useStable((workspaceId: string) => go({ kind: 'task', workspaceId }))
  /** One that is set aside, open in the list where the user lets it or drops it. */
  const onOpenStep = useStable((step: string) => go({ kind: 'decisions', tab: 'aside', step }))
  /** The Board, as they left it or with only the tasks of a goal. */
  const openBoard = (goal: string | null) => {
    if (goal !== null) setBoardView({ goals: [goal], projects: [], visibility: [] })
    go({ kind: 'board' })
  }
  const onAddAccount = useStable(() => go({ kind: 'accounts', adding: true }))
  const onOpenAccounts = useStable(() => go({ kind: 'accounts', adding: false }))
  const onCommand = useStable(command)
  const goSetUp = useStable(() => onSetUp?.())
  // Every message box connects an account itself while there is none. The same object while the accounts are the same.
  const { accounts } = lists.start
  const connecting = useMemo(
    () => ({ client, accounts, openAccounts: (adding: boolean) => (adding ? onAddAccount() : onOpenAccounts()) }),
    [client, accounts, onAddAccount, onOpenAccounts],
  )

  /** The chat of a task with its tools: the whole page, or in the panel beside another one. */
  const chatOf = (one: Task, pane: Pane) => {
    const { id } = one.workspace
    const leads = led.has(id)
    const ofPage = {
      ...{ tabBar, panel: pagePanel, onPanel: setPagePanel, wholeNews: pageNews },
      // Without its room the tools lie over this chat alone, and the other one stays in sight.
      whole: tools.over ? ('chat' as const) : wholeNow,
      onWhole: crowded ? () => tools.set(false) : isBeside ? undefined : setWhole,
      tucked: tools.waits,
    }
    const ofPanel = {
      ...{ tabBar: null, panel: sidePanel, onPanel: setSidePanel, wholeNews: sideOver ? newsOf(one.chat) : null },
      whole: sideOver && ('chat' as const),
      onWhole: sideTight ? () => setSidePanel({ ...sidePanel, open: false }) : undefined,
    }
    const view = (
      <TaskView
        {...{ state, data, mac, pane, task: one }}
        {...(pane === 'page' ? ofPage : ofPanel)}
        nudge={at.nudgeOf(id)}
        onAddAccount={() => go({ kind: 'accounts', adding: true })}
        onCommand={command}
        pages={pages.get(id) ?? NO_PAGES}
        onPages={(change) => setPages((all) => changePages(all, id, change))}
        onOpenTask={(workspaceId, quoted) => openTask(workspaceId, { inside: pane === 'beside', quoted })}
        onOpenSkill={(skill) => go({ kind: 'settings', page: 'skills', skill })}
        onResume={pausing.resumeTask}
        onOpenBot={leads ? () => show({ kind: 'bot' }) : undefined}
        botAnswers={
          bot && leads
            ? questionWords(bot, {
                unasked: unaskedOf(everything, bot, paused).has(id),
                answers: answering,
                goesOn: isOnIn(one.chat.id, data) ? (data.settings?.answerAfter ?? GO_ON_AFTER) : null,
              })
            : ''
        }
        tasksOfBot={leads && managesTasksOf(bot, one.workspace)}
        handOver={(other) => bots.taskRows(other)[0]}
        onNote={say}
      />
    )
    return (
      <OpensTask value={pane === 'beside' ? onFollowTask : onOpenTask}>
        <Reading value={pane === 'beside' ? besideReading : pageReading}>{view}</Reading>
      </OpensTask>
    )
  }
  const besideHome = besideTask && data.projects.find(({ id }) => id === besideTask.workspace.projectId)
  /** What the chat in the panel was opened from there. */
  const besideBefore = taskOf(at.frame.trail.at(-2)?.workspaceId ?? null)
  const besideView = besideTask
    ? {
        label: `The chat of “${besideTask.chat.title}”`,
        head: (
          <BesideHead
            key={besideTask.workspace.id}
            task={besideTask}
            colour={colourOf(besideTask.chat)}
            project={besideHome?.name ?? ''}
            narrow={lies.width < HEAD_ROOMY}
            name={besideHome?.computer || isMain(besideTask) ? 'chat' : 'task'}
            onWhole={openWhole}
            onClose={closeBeside}
            back={besideBefore ? { title: besideBefore.chat.title, onBack: at.back } : null}
            hidden={hiddenOf(besideTask) ?? null}
            more={besideHome ? openRows(besideTask, besideHome) : []}
            onRename={(name) => rename(besideTask, name)}
            tools={toolsOf(besideTask, sidePanel, setSidePanel, browsedBeside) ?? null}
          />
        ),
        chat: chatOf(besideTask, 'beside'),
      }
    : null
  /** Each message box says to whom it writes where there are two. */
  const twoChats = isBeside && !lies.covers && (hasBox(route) || (botOnBoard && !covered))
  const before = at.frame.behind.at(-1)

  /** The chat of Vecdo Bot is the same on its page and on the Board, where nothing stands beside it. */
  const ofBot = {
    ...{ state, data: everything, busy: bots.busy, onResume: bots.resume, onManage: bots.manage, onOpenTask },
    onOpenSkill: (skill: string) => go({ kind: 'settings', page: 'skills', skill }),
    onOpenProject: (projectId: string) => go({ kind: 'project', projectId }),
    onSettings: () => go({ kind: 'settings', page: 'bot' }),
    onNote: say,
  }
  const boardBot =
    at.bot && bot
      ? {
          at: at.bot,
          open: botOnBoard && (
            <>
              <BotHead
                side={side}
                detail={headWords(bot, everything.allAccounts)}
                stopped={bot.stopped !== null}
                busy={bots.busy}
                onStop={bots.stop}
                onResume={bots.resume}
                onWhole={() => openBotPage()}
                onFold={at.foldBot}
              />
              <Reading value={pageReading}>
                <BotPage {...{ ...ofBot, bot }} board={false} room={false} onRoom={noRoom} onTab={openBotPage} />
              </Reading>
            </>
          ),
          name: <BotName side={side} onOpen={at.openBot} />,
        }
      : null

  const pagesShown = (
    <>
      {route.kind === 'bot' && everything.loaded && bot && (
        <BotPage
          {...{ ...ofBot, bot }}
          list={
            <SideList
              {...{ data: lists.sidebar, tasks: lists.tasks, aside, left }}
              {...{ taskActions: sideActions, onOpen: onOpenTask, onOpenStep, onPutAway: putAway }}
            />
          }
          needs={needs}
          onOpenBoard={openBoard}
          boardHas={boardHas}
          board={list.shows}
          room={room}
          {...(isBeside ? { roomFrom: LIST_LEAST } : {})}
          onRoom={setRoom}
          onBoard={showList}
          pages={botPages}
          onPages={setBotPages}
          whole={wholeNow}
          onWhole={setWhole}
          news={pageNews}
          onSeeLog={(log) => go({ kind: 'decisions', ...(log === 'done' ? { tab: log } : { log }) })}
        />
      )}
      {route.kind === 'bot' && everything.loaded && !bot && (
        <p className={styles.gone}>The engine of Vecdo is older than this window and does not know Vecdo Bot yet.</p>
      )}
      {route.kind === 'board' && data.loaded && (
        <BoardPage
          data={lists.sidebar}
          tasks={lists.tasks}
          goals={goals}
          aside={aside}
          left={left}
          taskActions={taskActions}
          covered={at.covered}
          onOpen={onOpenTask}
          onOpenStep={onOpenStep}
          onPutAway={putAway}
          onNew={() => go({ kind: 'new', projectId: null })}
        />
      )}
      {route.kind === 'archive' && data.loaded && (
        <ArchivePage
          key={route.project ?? ''}
          projects={data.projects}
          tasks={lists.tasks}
          accounts={data.allAccounts}
          project={route.project}
          taskActions={taskActions}
          onOpen={onOpenTask}
          onShow={onShowTask}
          onRestore={onRestoreTask}
          onShowProject={onShowProject}
        />
      )}
      {route.kind === 'ideas' && data.loaded && (
        <IdeasPage
          state={state}
          data={data}
          tasks={tasks}
          onStart={(projectId) => go({ kind: 'new', projectId })}
          onOpenTask={onOpenTask}
          onAdded={saysAdded}
        />
      )}
      {route.kind === 'automations' && data.loaded && (
        <AutomationsPage
          state={state}
          data={data}
          onOpen={onOpenTask}
          onEdit={(id) => go({ kind: 'automation', id })}
          onNew={(example) => go({ kind: 'automation', id: null, example })}
        />
      )}
      {route.kind === 'automation' && data.loaded && (
        <AutomationEditor
          key={route.id ?? `new:${route.example ?? ''}`}
          state={state}
          data={data}
          id={route.id}
          example={route.example ?? null}
          onSaved={(id) => go({ kind: 'automation', id })}
          onOpen={onOpenTask}
          onDeleted={() => go({ kind: 'automations' })}
          onAddAccount={() => go({ kind: 'accounts', adding: true })}
        />
      )}
      {(route.kind === 'new' || (route.kind === 'draft' && !shown)) && data.loaded && (
        <NewConversation
          state={state}
          data={lists.start}
          projectId={route.kind === 'new' ? route.projectId : null}
          initialPlace={
            route.kind === 'new' && restoredNew?.projectId === route.projectId ? restoredNew.place : undefined
          }
          initialAlso={
            route.kind === 'new' && restoredNew?.projectId === route.projectId ? restoredNew.also : undefined
          }
          onStart={onStartTask}
          onOpen={onStarted}
          onAddAccount={onAddAccount}
          onOpenAccounts={onOpenAccounts}
          onCommand={onCommand}
          onSetUp={onSetUp && goSetUp}
        />
      )}
      {route.kind === 'accounts' && data.loaded && (
        <AccountsPage
          state={state}
          data={everything}
          adding={route.adding}
          onAdding={(adding) => at.turn({ kind: 'accounts', adding })}
        />
      )}
      {route.kind === 'decisions' && data.loaded && (
        <DecisionsPage
          key={`${route.tab ?? ''}:${route.step ?? route.chatId ?? ''}:${route.log ? `${route.log.what} ${route.log.from}` : ''}`}
          state={state}
          data={data}
          box={box}
          first={route.tab}
          step={route.step}
          chatId={route.chatId}
          part={route.log}
          onOpen={onOpenTask}
          onPutAway={putAway}
          onNote={say}
          handOver={(one) => bots.taskRows(one)[0]}
        />
      )}
      {route.kind === 'settings' && data.settings && route.page === 'general' && (
        <GeneralPage state={state} settings={data.settings} accounts={data.accounts} />
      )}
      {route.kind === 'settings' && data.loaded && route.page === 'agents' && <AgentsPage state={state} data={data} />}
      {route.kind === 'settings' && data.loaded && data.settings && route.page === 'models' && (
        <DefaultModelsPage state={state} data={data} />
      )}
      {route.kind === 'settings' && data.loaded && route.page === 'skills' && (
        <SkillsPage
          state={state}
          data={data}
          openSkill={route.skill ?? null}
          onAskAgent={(text) => {
            saveDraft('new', text)
            go({ kind: 'new', projectId: null })
          }}
        />
      )}
      {route.kind === 'settings' && route.page === 'instructions' && <InstructionsPage state={state} />}
      {route.kind === 'settings' && data.settings && route.page === 'about' && (
        <AboutPage state={state} data={data} settings={data.settings} />
      )}
      {route.kind === 'settings' && route.page === 'appearance' && <AppearancePage />}
      {route.kind === 'settings' && route.page === 'notifications' && <NotificationsPage />}
      {route.kind === 'settings' && data.settings?.voice && route.page === 'voice' && (
        <VoicePage state={state} voice={data.settings.voice} />
      )}
      {route.kind === 'settings' && route.page === 'shortcuts' && <ShortcutsPage />}
      {route.kind === 'settings' &&
        route.page.startsWith('project:') &&
        (() => {
          const shown = data.projects.find(({ id }) => route.page === `project:${id}`)
          return shown ? (
            <ProjectPage state={state} project={shown} projects={data.projects} projectActions={projectRows} />
          ) : null
        })()}
      {route.kind === 'settings' && route.page === 'storage' && (
        <StoragePage state={state} onHide={(picked) => manage.hide(picked, true)} onTaskGone={taskGone} />
      )}
      {route.kind === 'settings' && route.page === 'usage' && <UsagePage state={state} />}
      {route.kind === 'settings' && data.settings && route.page === 'when' && (
        <WhenToAskPage state={state} settings={data.settings} projects={data.projects} />
      )}
      {route.kind === 'settings' && data.loaded && route.page === 'devices' && (
        <DevicesPage
          client={client}
          devices={data.devices}
          onChanged={() => void state.refreshDevices().catch(() => {})}
        />
      )}
      {route.kind === 'settings' && data.loaded && data.settings && route.page === 'bot' && (
        <VecdoBotPage
          state={state}
          data={everything}
          settings={data.settings}
          atMemory={route.memory === true}
          onMemory={(opens) => go({ kind: 'settings', page: 'bot', ...(opens ? { memory: true } : {}) })}
          onOpen={() => go({ kind: 'bot' })}
          onStop={bots.stop}
          onResume={bots.resume}
          busy={bots.busy}
        />
      )}
      {route.kind === 'settings' && data.settings && route.page === 'decider' && (
        <DeciderPage state={state} settings={data.settings} accounts={data.accounts} runs={data.deciderRuns} />
      )}
      {route.kind === 'draft' && draft && project && data.loaded && (
        <NewTab
          key={draft.id}
          draftId={draft.id}
          storageKey={draft.storageKey ?? draft.id}
          initialPlace={draft.initialPlace}
          initialAlso={draft.initialAlso}
          state={state}
          data={lists.start}
          projectId={project.id}
          tabBar={tabBar}
          onStart={onStartTask}
          onAddAccount={onAddAccount}
          onOpenAccounts={onOpenAccounts}
          onCommand={onCommand}
        />
      )}
      {route.kind === 'task' && activePending && project && (
        <StartingTaskView
          client={client}
          pending={activePending}
          project={project}
          allAccounts={data.allAccounts}
          tabBar={tabBar}
          onRetry={() => retryPending(activePending.workspaceId)}
          onEdit={() => editPending(activePending)}
          onOpenCreated={() => openCreatedPending(activePending)}
          onDismiss={() => dismissPending(activePending.workspaceId)}
        />
      )}
      {route.kind === 'task' && !task && !activePending && data.loaded && (
        <p className={styles.gone}>This task is gone.</p>
      )}
      {route.kind === 'project' &&
        data.loaded &&
        (() => {
          const home = data.projects.find(({ id }) => id === route.projectId)
          if (!home) return <p className={styles.gone}>This project is gone.</p>
          return (
            <ProjectHome
              key={home.id}
              client={state.client}
              project={home}
              tasks={tasks.filter(({ workspace }) => workspace.projectId === home.id)}
              accounts={data.allAccounts}
              taskActions={taskRows}
              projectActions={projectRows}
              led={bot?.on ? ledUntil(home, bots.everything?.handed ?? null) : undefined}
              onOpen={onOpenTask}
              onNew={() => go({ kind: 'new', projectId: home.id })}
              onArchive={() => go({ kind: 'archive', project: home.id })}
              onShow={onShowTask}
              onRestore={onRestoreTask}
              onSettings={() => go({ kind: 'settings', page: `project:${home.id}` })}
            />
          )
        })()}
    </>
  )

  const screen = (
    <EditModels value={editModels}>
      <FollowUps value={followUps}>
        <Preferences value={preferences}>
          <div className={styles.shell}>
            <ShortcutHints mac={mac} />
            {route.kind === 'settings' ? (
              <SettingsSidebar
                page={route.page}
                projects={data.projects}
                macOS={mac}
                onPage={(page) => go({ kind: 'settings', page })}
                onBack={() => at.comeBack(beforeSettings)}
              />
            ) : (
              <Slide open={sidebar && !wholeNow} side="left" width={SIDEBAR_WIDTH}>
                <PauseRowContext.Provider value={pausing.row}>
                  <Sidebar
                    data={lists.sidebar}
                    tasks={lists.tasks}
                    route={route}
                    macOS={mac}
                    seeing={seeing}
                    onMarkAllRead={onMarkAllRead}
                    onRoute={onRoute}
                    onOpenBeside={onOpenTask}
                    onAddProject={onAddProject}
                    onSearch={onSearch}
                    onKeepIdea={onKeepIdea}
                    onHide={onHideSidebar}
                    taskActions={taskActions}
                    projectActions={projectActions}
                    onShowProject={onShowProject}
                    finished={finishedTasks.length >= OFFERED_FROM ? finishedTasks.length : 0}
                    aside={asideMeanwhile(bot, box, away)}
                    onPutAway={putAway}
                    onCleanUp={onCleanUp}
                    onSelect={onSelect}
                    notice={notice}
                    pause={pauseRow}
                  />
                </PauseRowContext.Provider>
              </Slide>
            )}
            <div className={styles.main}>
              <TitleBar
                {...title}
                pane={bare ? undefined : 'page'}
                back={before && !bare ? { title: pageTitle(before.route, named).title, onBack: backToPage } : null}
                sidebar={
                  (sidebar && !wholeNow) || route.kind === 'settings' ? undefined : { macOS: mac, onShow: showSidebar }
                }
              />
              <main className={styles.panel}>
                <DeviceNotes state={state} data={data} device={bridge?.device ?? null} />
                {/* Only where the user can say it: another window, like a browser, only reads. The setup asks it itself. */}
                {state.level === 'app' && data.loaded && data.settings && !onSetUp && (
                  <FullPermissionNotice client={client} settings={data.settings} projects={data.projects} />
                )}
                {pausing.banner}
                {problem && <p className={styles.problem}>{problem}</p>}
                {note && (
                  // Only this one: what is said next has its own time.
                  <NoteLine note={note} onClose={() => setNote((now) => (now === note ? null : now))} />
                )}
                {added?.said && (
                  <AddedNote
                    key={added.last.at}
                    client={client}
                    added={added.last}
                    draftKey={NEW_IDEA}
                    onUndone={() => {
                      setAdded(null)
                      setCapturing(true)
                    }}
                    onDone={() => setAdded({ ...added, said: false })}
                  />
                )}
                {manage.dialog}
                {many.dialog}
                {marking.dialog}
                {pausing.dialog}
                {bots.dialog}
                {cleaningUp && (
                  <CleanUpTasks
                    client={client}
                    data={data}
                    projectId={cleaningUp.projectId}
                    onHide={(picked) => manage.hide(picked, true)}
                    onTaskGone={taskGone}
                    onClose={() => setCleaningUp(null)}
                  />
                )}
                <TwoChats value={twoChats}>
                  <FrameViews
                    {...{ box: at.box, frame: at.frame, lies, onWidth: at.chooseWidth }}
                    page={task ? chatOf(task, 'page') : <Reading value={pageReading}>{pagesShown}</Reading>}
                    beside={besideView}
                    bot={boardBot}
                  />
                </TwoChats>
                {adding === 'menu' && (
                  <Menu
                    anchor={addAnchor}
                    search="Add a project"
                    sections={[
                      {
                        key: 'add',
                        searched: true,
                        rows: [
                          { key: 'open', icon: iconFolderOpen, name: 'Open a folder', onPick: () => void openFolder() },
                          {
                            key: 'clone',
                            icon: iconRepository,
                            name: 'Clone a repository',
                            onPick: () => setAdding('clone'),
                          },
                        ],
                      },
                    ]}
                    onClose={() => setAdding((now) => (now === 'menu' ? null : now))}
                  />
                )}
                {adding === 'clone' && (
                  <CloneDialog
                    client={client}
                    projects={data.projects}
                    onDone={(made) => {
                      setAdding(null)
                      go({ kind: 'new', projectId: made.id })
                    }}
                    onClose={() => setAdding(null)}
                  />
                )}
                {branchMenu && task && branchMenu === task.workspace.id && (
                  <BranchMenu
                    client={client}
                    projectId={task.workspace.projectId}
                    target={{ workspaceId: task.workspace.id }}
                    anchor={branchAnchor}
                    onClose={() => setBranchMenu(null)}
                  />
                )}
                {capturing && (
                  <IdeaBox
                    client={client}
                    projects={data.projects}
                    ideas={data.loaded ? data.ideas : null}
                    idea={null}
                    project={project?.id ?? null}
                    last={added?.last ?? null}
                    onKept={({ added }) => {
                      if (added) return saysAdded(added)
                      setNote({ ...IDEA_KEPT })
                      setAdded(null)
                    }}
                    onUndone={() => setAdded(null)}
                    onClose={() => setCapturing(false)}
                  />
                )}
                {searching && (
                  <SearchBox
                    state={state}
                    data={data}
                    tasks={tasks}
                    onOpenTask={onOpenTask}
                    onNewTask={(projectId) => go({ kind: 'new', projectId })}
                    onOpenPutAway={() => go({ kind: 'archive' })}
                    onClose={() => setSearching(false)}
                  />
                )}
                <SetUpBot
                  {...{ state, data: everything, isConnected: client === newest }}
                  onDone={() => go({ kind: 'bot' })}
                />
              </main>
              {route.kind !== 'settings' && (
                <SelectionBar
                  {...{ selection, many, now: choosing, accounts: data.accounts, settings: data.settings }}
                />
              )}
              {voice && <TalkAtEnd voice={voice} covered={`${covered} ${isBeside} ${sideOver} ${botOnBoard}`} />}
            </div>
          </div>
        </Preferences>
      </FollowUps>
    </EditModels>
  )
  // What Vecdo kept before commands took it away, for the lines of the chats and for Storage.
  return (
    <KeptBackups value={kept}>
      <LearnedRules value={learned}>
        <WhenToAsk value={whenToAsk}>
          <PermissionHere value={permission}>
            <AllHandOvers each={handOvers} everything={bots.everything}>
              <Lending value={lending}>
                <PreparedCards value={prepared}>
                  <SetAside value={setAside}>
                    <Switching value={switching}>
                      <AppAsked value={appAsked}>
                        <BotMood look={side?.look ?? 'off'} data={everything} led={led}>
                          <VoiceContext value={voice}>
                            <Connecting value={connecting}>
                              <Pulls value={state.pulls}>
                                <LinkedTasks value={state.tasks}>
                                  <OpensTask value={onOpenTask}>
                                    <SelectionContext value={selection}>
                                      <MarksDone value={marking.marks}>{screen}</MarksDone>
                                    </SelectionContext>
                                  </OpensTask>
                                </LinkedTasks>
                              </Pulls>
                            </Connecting>
                          </VoiceContext>
                        </BotMood>
                      </AppAsked>
                    </Switching>
                  </SetAside>
                </PreparedCards>
              </Lending>
            </AllHandOvers>
          </PermissionHere>
        </WhenToAsk>
      </LearnedRules>
    </KeptBackups>
  )
}

/** The data without the chat of Vecdo Bot, with lists that stay the same objects while nothing in them changes. */
function useWithoutBot(all: EngineData): EngineData {
  const last = useRef<{ all: EngineData; data: EngineData } | null>(null)
  const before = last.current
  if (before?.all === all) return before.data
  const same = before && before.all.bot?.workspaceId === all.bot?.workspaceId ? before : null
  const left = withoutBot(all)
  const data =
    left === all
      ? all
      : {
          ...left,
          workspaces: same?.all.workspaces === all.workspaces ? same.data.workspaces : left.workspaces,
          chats: same?.all.chats === all.chats ? same.data.chats : left.chats,
        }
  last.current = { all, data }
  return data
}

/** Whether the window is in front, now and whenever that changes. */
function useInFront(): boolean {
  const [front, setFront] = useState(() => document.hasFocus())
  useEffect(() => watchFront(setFront), [])
  return front
}
