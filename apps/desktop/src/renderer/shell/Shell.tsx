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
import iconArchive from '../assets/icon-archive.svg'
import iconBoard from '../assets/icon-board.svg'
import iconBranch from '../assets/icon-branch-14.svg'
import iconClock from '../assets/icon-clock.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconIdea from '../assets/icon-idea.svg'
import iconInbox from '../assets/icon-inbox.svg'
import iconPause from '../assets/icon-pause.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconResume from '../assets/icon-resume.svg'
import iconSettings from '../assets/icon-settings.svg'
import iconSquarePen from '../assets/icon-square-pen.svg'
import iconUsers from '../assets/icon-users.svg'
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
import { BotPage } from '../bot/BotPage.tsx'
import { AllHandOvers } from '../bot/Everything.tsx'
import { answersAsked, questionWords, unaskedOf } from '../bot/everything.ts'
import { handables, ledUntil } from '../bot/hand-overs.ts'
import { LearnedRules } from '../bot/learned.ts'
import { Lending } from '../bot/lending.ts'
import { loginName } from '../bot/mentions.ts'
import type { BotPages } from '../bot/panel.ts'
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
import { changePages, NO_PAGES, showPage, type TaskPages } from '../panel/pages.ts'
import { isOfShell } from '../panel/terminal-keys.ts'
import {
  escapeLeavesWhole,
  PANEL_START,
  type PanelState,
  panelDotOf,
  shortcutTool,
  showTool,
  toggleTool,
  watchedBrowserOf,
} from '../panel/tools.ts'
import { Menu } from '../parts/Menu.tsx'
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
import type { SettingsPage } from '../settings/plan.ts'
import { SettingsSidebar } from '../settings/SettingsSidebar.tsx'
import { ShortcutsPage } from '../settings/ShortcutsPage.tsx'
import { SkillsPage } from '../settings/SkillsPage.tsx'
import { StoragePage } from '../settings/StoragePage.tsx'
import { UsagePage } from '../settings/UsagePage.tsx'
import { VecdoBotPage } from '../settings/VecdoBotPage.tsx'
import { VoicePage } from '../settings/VoicePage.tsx'
import { type EngineData, useBrowsed, useEngineData } from '../state/engine-state.ts'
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
import { BranchMenu } from './BranchMenu.tsx'
import { CleanUpTasks } from './CleanUpTasks.tsx'
import { CloneDialog } from './CloneDialog.tsx'
import { OFFERED_FROM } from './clean-up-plan.ts'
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
import styles from './Shell.module.css'
import { ShortcutHints } from './ShortcutHints.tsx'
import { Sidebar } from './Sidebar.tsx'
import { shortcutOf } from './shortcuts.ts'
import { nameOfTabMark, TabBar, type TabItem, TabMarkIcon } from './TabBar.tsx'
import { TitleBar, type TitleBarProps } from './TitleBar.tsx'
import { UpdateCard } from './UpdateCard.tsx'
import { useFinished } from './use-finished.ts'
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

/** How wide the sidebar is, as its style says. */
const SIDEBAR_WIDTH = 272

/** Whether the sidebar is hidden, kept on this computer like the folded projects. */
const SIDEBAR_KEY = 'vecdo.sidebar'

const SETTINGS_TITLES: Record<Exclude<SettingsPage, `project:${string}`>, string> = {
  general: 'General',
  appearance: 'Appearance',
  notifications: 'Notifications',
  voice: 'Voice and spelling',
  storage: 'Storage',
  usage: 'Usage',
  shortcuts: 'Keyboard shortcuts',
  agents: 'Accounts',
  instructions: 'Instructions',
  about: 'About you',
  bot: BOT_NAME,
  models: 'Default models',
  decider: 'Decider',
  skills: 'MCP and skills',
  when: 'When to ask',
  devices: 'Devices',
}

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
  const [route, setRoute] = useState<Route>({ kind: 'new', projectId: null })
  /** Where "Back to tasks" of Settings goes. */
  const [beforeSettings, setBeforeSettings] = useState<Route>({ kind: 'new', projectId: null })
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
  /** Whether the tasks show beside the chat of Vecdo Bot, `null` until the user chooses: then where there is `room`. */
  const [board, setBoard] = useState<boolean | null>(null)
  const [room, setRoom] = useState(true)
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
  const inTask = route.kind === 'task'
  /** The task shown, and the pages of each task, for the keys of the panel. */
  const keysSee = useRef({ task: inTask ? route.workspaceId : null, pages })
  keysSee.current = { task: inTask ? route.workspaceId : null, pages }
  // The shortcuts of the tools of the panel work in a task, also while the terminal has the keys. A page shown in the
  // panel gives its place to the tool, which stays open.
  useEffect(() => {
    if (!inTask) return
    const keys = (event: KeyboardEvent) => {
      const tool = shortcutTool(event, mac)
      if (!tool || isOfShell(event, mac)) return
      event.preventDefault()
      event.stopPropagation()
      // A held key opens or closes the panel once, not on and off while it repeats.
      if (event.repeat) return
      const { task: inFront, pages: all } = keysSee.current
      if (inFront && all.get(inFront)?.shown) {
        setPages((now) => changePages(now, inFront, (own) => showPage(own, null)))
        setPanel((now) => showTool(now, tool))
      } else setPanel((now) => toggleTool(now, tool))
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  }, [inTask, mac])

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

  /** The task on the screen, whose browser the user may see in its panel. */
  const shownTask = route.kind === 'task' ? route.workspaceId : null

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
  const activePending =
    route.kind === 'task' ? pendingTasks.find((p) => p.workspaceId === route.workspaceId) : undefined
  const task =
    route.kind === 'task' && !activePending
      ? realTasks.find(({ workspace }) => workspace.id === route.workspaceId)
      : undefined
  // The browser that the user sees in the panel now. What an agent does in a browser that the user does not see leaves a
  // quiet dot on the tab Browser of its panel, and the panel, the tab shown and the focus stay as the user left them, as
  // the owner decided on 2026-12-10: the agent works in the page while it is hidden.
  const watchedBrowser = watchedBrowserOf(task?.workspace.id ?? null, panel, {
    pageShown: task !== undefined && Boolean(pages.get(task.workspace.id)?.shown),
    hasTasks: task !== undefined && membersOf(task.workspace.id, realTasks, data.chats).length > 0,
  })
  useEffect(() => state.browsed.watch(watchedBrowser), [state, watchedBrowser])
  /** An agent used the browser of the task on the screen while the user did not see it. */
  const browsed = useBrowsed(state, task?.workspace.id ?? '')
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
  const botTabs = route.kind === 'bot' && (board ?? room) && botPages.list.length > 0
  /** Whether ⇧⌘↩ does something here: in a task with a folder, whose panel can open, and with tabs of Vecdo Bot. */
  const canWhole = task ? task.workspace.archivedAt === null : botTabs && room
  const panelOpen = task ? panel.open : botTabs
  /** Only for what is open on the screen; an archived task has no panel. */
  const wholeNow = whole && canWhole && panelOpen
  // Another task, another page or a closed panel ends it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page and the task shown are what end it
  useEffect(() => setWhole(false), [route.kind, shownTask])
  useEffect(() => {
    if (!panelOpen || !canWhole) setWhole(false)
  }, [panelOpen, canWhole])
  /** In a narrow window the tasks beside the chat of Vecdo Bot lie over it, and so does what was opened there. */
  const overChat = route.kind === 'bot' && board === true && !room
  // Esc lets go what is selected, then takes the panel back beside the chat, or away from over it, unless the terminal, a
  // field, a menu or a dialog has the key. Whether a menu or a dialog was open is seen before anything handles the key, so
  // that the Esc that closes a dialog closes only it.
  useEffect(() => {
    if (!wholeNow && !overChat && !selecting) return
    const OVER = '[role="menu"], [role="dialog"], [role="alertdialog"], [data-dim]'
    const isHidden = (element: Element): boolean => {
      const selfVis = getComputedStyle(element).visibility
      if (selfVis === 'hidden' || selfVis === 'collapse') return true
      for (let cur: Element | null = element; cur; cur = cur.parentElement) {
        if (
          cur.hasAttribute('hidden') ||
          cur.getAttribute('aria-hidden') === 'true' ||
          cur.hasAttribute('inert') ||
          getComputedStyle(cur).display === 'none'
        ) {
          return true
        }
      }
      return false
    }
    const isField = (target: Element | null): boolean => {
      for (let cur = target; cur; cur = cur.parentElement) {
        if (cur.tagName === 'INPUT' || cur.tagName === 'TEXTAREA' || cur.tagName === 'SELECT') return true
        if (cur.hasAttribute('contenteditable')) {
          const ce = (cur.getAttribute('contenteditable') ?? '').toLowerCase()
          if (ce === 'false') return false
          if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true
        }
        if (cur instanceof HTMLElement && cur.isContentEditable) return true
      }
      return false
    }
    const hasOver = () => [...document.querySelectorAll(OVER)].some((element) => !isHidden(element))
    let overAtPress = false
    const onPress = (event: KeyboardEvent) => {
      if (event.key === 'Escape') overAtPress = hasOver()
    }
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const target = event.target instanceof Element ? event.target : null
      const at = {
        terminal: target?.closest('.xterm') != null,
        field: isField(target),
        over: overAtPress || hasOver(),
        taken: event.defaultPrevented,
      }
      overAtPress = false
      if (!escapeLeavesWhole(at)) return
      event.preventDefault()
      if (selecting) return selection.clear()
      if (document.activeElement instanceof HTMLIFrameElement) document.activeElement.blur()
      if (wholeNow) return setWhole(false)
      setBoard(null)
      requestAnimationFrame(() => focusComposer(false))
    }
    window.addEventListener('keydown', onPress, true)
    window.addEventListener('keydown', onEscape)
    return () => {
      window.removeEventListener('keydown', onPress, true)
      window.removeEventListener('keydown', onEscape)
    }
  }, [wholeNow, overChat, selecting, selection])
  /** The sidebar, also from the whole window, which it then leaves. */
  const showSidebar = () => {
    if (!wholeNow) return toggleSidebar()
    setWhole(false)
    if (!sidebar) toggleSidebar()
  }
  /** ⇧⌘↩: the panel over the whole window and back, opening that of a task first when it is closed. */
  const toggleWhole = () => {
    if (!canWhole) return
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
  // What comes into the chat shown while the window is in front is seen. The engine keeps that, for every app, and the
  // tab of a chat shows a dot for what the user has not seen yet. When the user manually marks the open chat unread,
  // hold auto-read until they navigate, explicitly re-open it, or new activity arrives.
  const [keptUnread, setKeptUnread] = useState<{ chatId: string; seq: number } | null>(null)
  const currentChatRef = useRef<{ id: string; lastSeq: number } | null>(null)
  currentChatRef.current = task ? { id: task.chat.id, lastSeq: task.chat.lastSeq } : null
  useEffect(() => {
    if (!keptUnread) return
    if (task?.chat.id !== keptUnread.chatId || task.chat.lastSeq !== keptUnread.seq) setKeptUnread(null)
  }, [keptUnread, task?.chat.id, task?.chat.lastSeq])
  const keptOpenUnread =
    keptUnread !== null && task?.chat.id === keptUnread.chatId && task.chat.lastSeq === keptUnread.seq

  const front = useInFront()
  const { bot } = everything
  /** The chat of Vecdo Bot, while its page shows. */
  const botChat = route.kind === 'bot' ? everything.chats.find(({ id }) => id === bot?.chatId) : undefined
  // A message that did not go is in the message box of its chat again, which says why. Where another chat is on the
  // screen by then, the user hears of it here.
  const nowShown = useRef<{ chatId: string | undefined; chats: Chat[] }>({ chatId: undefined, chats: [] })
  nowShown.current = { chatId: task?.chat.id ?? botChat?.id, chats: everything.chats }
  useEffect(
    () =>
      onReturned((key) => {
        const { chatId, chats } = nowShown.current
        if (key === `chat:${chatId}`) return
        const title = chats.find(({ id }) => key === `chat:${id}`)?.title
        const whose = title ? `“${title}”` : 'a task'
        setNote({ words: `Your message to ${whose} was not sent. It is in its message box again.` })
      }),
    [],
  )
  /** The chat on the screen lies under its panel now, so that nothing in it is seen. */
  const covered = wholeNow || (botTabs && !room)
  const seeing = !front || covered ? null : (botChat ?? (task && !keptOpenUnread ? task.chat : null))
  const seeingId = seeing?.id ?? null
  const seeingLast = seeing?.lastSeq ?? 0
  const seeingRead = seeing?.readSeq
  useEffect(() => {
    if (seeingId === null || seeingRead === undefined || seeingLast <= seeingRead) return
    // An engine of an older version does not know it, and the next change tries again.
    client.request('chat.read', { id: seeingId, seq: seeingLast }).catch(() => {})
  }, [client, seeingId, seeingLast, seeingRead])

  const markRead = (target: Chat) => {
    setKeptUnread((now) => (now?.chatId === target.id ? null : now))
    void client
      .request('chat.read', { id: target.id, seq: Number.MAX_SAFE_INTEGER })
      .catch((error: unknown) => setProblem(messageOf(error)))
  }
  const markUnread = (target: Chat) => {
    const live = currentChatRef.current
    const onCurrent = live?.id === target.id
    if (onCurrent) setKeptUnread({ chatId: target.id, seq: live.lastSeq })
    void client
      .request('chat.unread', { id: target.id })
      .then((updated) => {
        if (currentChatRef.current?.id === updated.id) {
          setKeptUnread((now) => (now?.chatId === updated.id ? { chatId: updated.id, seq: updated.lastSeq } : now))
        }
      })
      .catch((error: unknown) => {
        if (onCurrent) setKeptUnread((now) => (now?.chatId === target.id ? null : now))
        setProblem(messageOf(error))
      })
  }
  const markAllRead = (targets: readonly Task[]) => {
    if (targets.length === 0) return
    const ids = new Set(targets.map(({ chat }) => chat.id))
    setKeptUnread((now) => (now && ids.has(now.chatId) ? null : now))
    void Promise.allSettled(
      targets.map(({ chat }) => client.request('chat.read', { id: chat.id, seq: Number.MAX_SAFE_INTEGER })),
    ).then((results) => {
      const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
      if (failed) setProblem(messageOf(failed.reason))
    })
  }
  // Only of what the lists show, so that "Mark all read" never says more than the user sees.
  const activeUnread = unreadTasksOf(
    realTasks.filter((task) => task.workspace.archivedAt === null && !isAway(task)),
    seeingId,
  )
  // Tasks that leave the sidebar leave the tabs, and are not chosen any more. Of the one that is shown, the page of its
  // project shows where it went. The route is read when the engine has answered, which may be a while after the menu was
  // used.
  const taskGone = (...workspaceIds: string[]) => {
    const all = new Set(workspaceIds)
    setTabs((open) => open.filter((id) => !all.has(id)))
    setPages((of) => new Map([...of].filter(([id]) => !all.has(id))))
    setRoute((now) => {
      if (now.kind !== 'task' || !all.has(now.workspaceId)) return now
      const gone = tasks.find(({ workspace }) => workspace.id === now.workspaceId)
      return gone ? { kind: 'project', projectId: gone.workspace.projectId } : { kind: 'new', projectId: null }
    })
    selection.drop(workspaceIds)
  }
  const projectGone = (projectId: string) => {
    const ofProject = new Set(
      tasks.filter(({ workspace }) => workspace.projectId === projectId).map(({ workspace }) => workspace.id),
    )
    const drafted = new Set(drafts.filter((draft) => draft.projectId === projectId).map(({ id }) => id))
    setPendingTasks((all) => all.filter((p) => p.projectId !== projectId))
    setTabs((open) => open.filter((id) => !ofProject.has(id) && !drafted.has(id)))
    setDrafts((open) => open.filter((draft) => draft.projectId !== projectId))
    setRoute((now) =>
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
    seeingChatId: seeingId,
    onMarkRead: markRead,
    onMarkUnread: markUnread,
    onMarkAllRead: markAllRead,
    onProblem: setProblem,
    onNote: setNote,
    onTaskGone: taskGone,
    onDelete: (one) => many.askDelete(one, ownOf([one], choosing)),
    onProjectGone: projectGone,
    onCleanUp: (projectId) => setCleaningUp({ projectId }),
    openId: shownTask,
    onOpen: (workspaceId) => go({ kind: 'task', workspaceId }),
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
  const side = sideOf(
    whileLookedFirst(everything),
    botChat !== undefined && front && !covered,
    waitingLeft(left).length,
  )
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
    openId: shownTask,
    onOpen: (workspaceId) => go({ kind: 'task', workspaceId }),
  })
  const rowsOfTask = (item: Task) => [marking, pausing, bots, manage].flatMap((one) => one.taskRows(item))
  /** The menu of a task where tasks can be chosen: the way to choose it, and for all that are chosen when it is one. */
  const taskRows = (item: Task) => {
    if (pendingIds.has(item.workspace.id)) return []
    const { rows, whole } = chosenRows(item, { selection, many, now: choosing })
    return whole ? rows : [...rows, ...rowsOfTask(item)]
  }

  const projectRows = (item: Project, count: number) => [...bots.projectRows(item), ...manage.projectRows(item, count)]

  /** Why a hidden task that is open is in no list, or is there all the same. */
  const hiddenSays = task ? hiddenWords(task) : null

  const title: TitleBarProps =
    task && project
      ? {
          kind: 'task',
          projectIcon: projectIcon(project),
          project: project.name,
          title: task.chat.title,
          ...(hiddenSays ? { hidden: { words: hiddenSays, onShow: () => manage.hide([task], false) } } : {}),
          branch: task.workspace.copy ? null : task.workspace.branch,
          onBranch: (anchor) => {
            branchAnchor.current = anchor
            setBranchMenu(task.workspace.id)
          },
          onProject: () => go({ kind: 'project', projectId: project.id }),
          onRename: (name) =>
            void client
              .request('chat.rename', { id: task.chat.id, title: name })
              .catch((error: unknown) => setProblem(messageOf(error))),
          more: [
            ...marking.taskRows(task),
            ...(task.workspace.branch && !task.workspace.copy
              ? [
                  {
                    key: 'branch',
                    icon: iconBranch,
                    name: 'Copy the branch name',
                    onPick: () => copy(task.workspace.branch),
                  },
                ]
              : []),
            {
              key: 'path',
              icon: iconFolder,
              name: 'Copy the path of its folder',
              onPick: () => copy(task.workspace.path),
            },
            {
              key: 'project',
              icon: projectIcon(project),
              name: `The tasks of ${project.name}`,
              onPick: () => go({ kind: 'project', projectId: project.id }),
            },
            { key: 'close', icon: iconClose, name: 'Close the tab', onPick: () => close(task.workspace.id) },
            ...pausing.taskRows(task),
            ...bots.taskRows(task),
            ...manage.taskRows(task),
          ],
          // An archived task has no folder to look into.
          panel:
            task.workspace.archivedAt === null
              ? {
                  open: panel.open,
                  onToggle: () => setPanel({ ...panel, open: !panel.open }),
                  dot: panelDotOf(panel, browsed),
                }
              : undefined,
        }
      : activePending && project
        ? {
            kind: 'task',
            projectIcon: projectIcon(project),
            project: project.name,
            title: activePending.title,
            branch: activePending.place.kind === 'on' ? activePending.place.branch : null,
            onProject: () => go({ kind: 'project', projectId: project.id }),
            more: [
              {
                key: 'close',
                icon: iconClose,
                name: 'Close the tab',
                onPick: () => close(activePending.workspaceId),
              },
            ],
          }
        : draft && project
          ? {
              kind: 'task',
              projectIcon: projectIcon(project),
              project: project.name,
              title: 'New conversation',
              branch: null,
              onProject: () => go({ kind: 'project', projectId: project.id }),
              more: [{ key: 'close', icon: iconClose, name: 'Close the tab', onPick: () => close(draft.id) }],
            }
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
                    title={
                      bot.stopped
                        ? 'It goes on, and is told once what happened meanwhile'
                        : 'It is not woken any more, and all that it started pauses at a safe point'
                    }
                    onClick={bot.stopped ? bots.resume : bots.stop}
                  >
                    <span className={styles.withIcon}>
                      <Icon src={bot.stopped ? iconResume : iconPause} size={14} colour="currentColor" />
                      {bot.stopped ? 'Resume' : 'Stop the bot'}
                    </span>
                  </Button>
                ),
                panel: bot?.chatId
                  ? {
                      open: board ?? room,
                      onToggle: () => setBoard(!(board ?? room)),
                      name: 'Tasks',
                      title: 'All tasks, and Vecdo Bot itself',
                    }
                  : undefined,
              }
            : route.kind === 'project'
              ? (() => {
                  const home = data.projects.find(({ id }) => id === route.projectId)
                  return { kind: 'page', icon: home ? projectIcon(home) : iconFolder, title: home?.name ?? 'Project' }
                })()
              : route.kind === 'archive'
                ? { kind: 'page', icon: iconArchive, title: 'Hidden and archived' }
                : route.kind === 'ideas'
                  ? { kind: 'page', icon: iconIdea, title: 'Ideas' }
                  : route.kind === 'automations'
                    ? { kind: 'page', icon: iconClock, title: 'Automations' }
                    : route.kind === 'automation'
                      ? {
                          kind: 'page',
                          icon: iconClock,
                          parent: 'Automations',
                          title: data.automations.find(({ id }) => id === route.id)?.name ?? 'New automation',
                        }
                      : route.kind === 'accounts'
                        ? { kind: 'page', icon: iconUsers, title: 'Accounts' }
                        : route.kind === 'decisions'
                          ? { kind: 'page', icon: iconInbox, title: 'Decision Box' }
                          : route.kind === 'settings'
                            ? {
                                kind: 'page',
                                icon: iconSettings,
                                parent: 'Settings',
                                title: route.page.startsWith('project:')
                                  ? (data.projects.find(({ id }) => route.page === `project:${id}`)?.name ?? 'Project')
                                  : SETTINGS_TITLES[route.page as Exclude<SettingsPage, `project:${string}`>],
                              }
                            : route.kind === 'board'
                              ? {
                                  kind: 'page',
                                  icon: iconBoard,
                                  title: 'Board',
                                  action: <BoardBar data={lists.sidebar} tasks={lists.tasks} goals={goals} />,
                                }
                              : { kind: 'page', icon: iconSquarePen, title: 'New conversation' }

  /** Goes to a place. A task that is opened becomes a tab above the chat. */
  const go = (to: Route) => {
    const next = botRoute(to, bot)
    if (next.kind === 'settings' && route.kind !== 'settings') setBeforeSettings(route)
    setRoute(next)
    if (next.kind === 'task') {
      if (next.workspaceId === task?.workspace.id && keptUnread?.chatId === task.chat.id) setKeptUnread(null)
      setTabs((open) => withTab(open, next.workspaceId))
    }
  }

  /** Shows a tab: a task, or a new conversation. */
  const openTab = (id: string) =>
    isDraft(id) ? setRoute({ kind: 'draft', id }) : go({ kind: 'task', workspaceId: id })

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
    setRoute({ kind: 'draft', id })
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
    setRoute({ kind: 'task', workspaceId: pending.workspaceId })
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
      setRoute({ kind: 'draft', id: restoredDraftId })
    } else {
      setRestoredNew({ projectId: pending.projectId, place: pending.place, also: pending.repositories })
      setTabs((open) => open.filter((id) => id !== pending.workspaceId))
      setRoute({ kind: 'new', projectId: pending.projectId })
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

  useNotifications(state, everything, box.length, go)
  // With what a new task starts, as "New conversation" shows it first.
  const starts = useMemo(() => startChoice(data.accounts, data.settings), [data.accounts, data.settings])
  const voice = useVoice(client, data.settings?.voice, {
    onSettings: () => go({ kind: 'settings', page: 'voice' }),
    onOpenTask: (workspaceId) => go({ kind: 'task', workspaceId }),
    here: {
      workspaceId: route.kind === 'task' ? (task?.workspace.id ?? null) : null,
      projectId: project?.id ?? (route.kind === 'new' || route.kind === 'project' ? route.projectId : null),
      start: starts && pickedOf(starts),
    },
  })

  /** What the composer does itself: "/mcp" shows the MCP servers, which agents tell people to see that way. */
  const command = (_: Command) => go({ kind: 'settings', page: 'skills' })

  // The keys of the app, from anywhere. Writing a message, stopping and going to the latest message belong to the task,
  // and adding files and folders to the composer, which handle them.
  const latest = useRef({ go, openTab, newTab, shown, tabs: shownTabs, showSidebar, toggleWhole, canWhole, voice })
  latest.current = { go, openTab, newTab, shown, tabs: shownTabs, showSidebar, toggleWhole, canWhole, voice }
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const shortcut = shortcutOf(event, mac)
      if (!shortcut || shortcut === 'focus' || shortcut === 'stop' || shortcut === 'latest') return
      if (isOfShell(event, mac)) return
      if (shortcut === 'files' || shortcut === 'folder') return
      // ⇧⌘↩ elsewhere stays with what has the keys, like a new line in the composer of a new conversation.
      if (shortcut === 'whole' && !latest.current.canWhole) return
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
    if (after.next) openTab(after.next)
    else setRoute({ kind: 'new', projectId: project?.id ?? null })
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
    else setRoute({ kind: 'new', projectId: project?.id ?? null })
  }

  const tabItems = shownTabs.flatMap((id): TabItem[] => {
    if (isDraft(id)) return [{ id, title: 'New conversation', account: null, mark: null }]
    const open = tasks.find(({ workspace }) => workspace.id === id)
    if (!open) return []
    const turn = open.chat.lastTurn
    const account = turn ? data.allAccounts.find(({ id: other }) => other === turn.accountId) : undefined
    // Pixel V in the colour of the agent of the last turn, like in the sidebar.
    const colour = account ? accountColour(account) : 'var(--status-running)'
    const mark = tabMark(open.chat, colour, seeing?.id === open.chat.id)
    return [{ id, title: open.chat.title, account: account ?? null, mark }]
  })
  /** What the chat under the panel has that the user has not seen, on Back to the chat, while the panel is over it. */
  const botWorker = data.allAccounts.find(({ id }) => id === botChat?.lastTurn?.accountId)
  const wholeMark = !wholeNow
    ? null
    : botChat
      ? tabMark(botChat, botWorker ? accountColour(botWorker) : 'var(--status-running)', false)
      : tabItems.find(({ id }) => id === shown)?.mark
  const wholeNews = wholeMark?.news ? { icon: <TabMarkIcon mark={wholeMark} />, label: nameOfTabMark(wholeMark) } : null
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
      return chat && workspace ? { chat, name: workspace.name } : null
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
    go,
    isThere: (place: AppPlace) =>
      place.kind === 'task'
        ? allWorkspaces.some(({ id }) => id === place.workspaceId)
        : place.kind === 'project' || (place.kind === 'settings' && place.projectId !== undefined)
          ? data.projects.some(({ id }) => id === place.projectId)
          : place.kind !== 'automation' || data.automations.some(({ id }) => id === place.id),
    mayOpen: () => {
      const wrote = bot?.chatId ? readDraft(`chat:${bot.chatId}`) : ''
      return botChat !== undefined && document.hasFocus() && !covered && wrote.trim() === ''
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
    openTask: (workspaceId: string) => go({ kind: 'task', workspaceId }),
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
  const onOpenTask = useStable((workspaceId: string) => go({ kind: 'task', workspaceId }))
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
                onBack={() => go(beforeSettings)}
              />
            ) : (
              <Slide open={sidebar && !wholeNow} side="left" width={SIDEBAR_WIDTH}>
                <PauseRowContext.Provider value={pausing.row}>
                  <Sidebar
                    data={lists.sidebar}
                    tasks={lists.tasks}
                    route={route}
                    macOS={mac}
                    seeingChatId={seeingId}
                    onMarkAllRead={onMarkAllRead}
                    onRoute={onRoute}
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
                {route.kind === 'bot' && everything.loaded && bot && (
                  <BotPage
                    state={state}
                    data={everything}
                    bot={bot}
                    list={
                      <SideList
                        {...{ data: lists.sidebar, tasks: lists.tasks, aside, left }}
                        {...{ taskActions: sideActions, onOpen: onOpenTask, onOpenStep, onPutAway: putAway }}
                      />
                    }
                    needs={needs}
                    onOpenBoard={openBoard}
                    boardHas={boardHas}
                    board={board ?? room}
                    room={room}
                    onRoom={setRoom}
                    onBoard={setBoard}
                    pages={botPages}
                    onPages={setBotPages}
                    whole={wholeNow}
                    onWhole={setWhole}
                    news={wholeNews}
                    busy={bots.busy}
                    onResume={bots.resume}
                    onOpenTask={(workspaceId) => go({ kind: 'task', workspaceId })}
                    onManage={bots.manage}
                    onOpenSkill={(skill) => go({ kind: 'settings', page: 'skills', skill })}
                    onOpenProject={(projectId) => go({ kind: 'project', projectId })}
                    onSettings={() => go({ kind: 'settings', page: 'bot' })}
                    onSeeLog={(log) => go({ kind: 'decisions', ...(log === 'done' ? { tab: log } : { log }) })}
                    onNote={say}
                  />
                )}
                {route.kind === 'bot' && everything.loaded && !bot && (
                  <p className={styles.gone}>
                    The engine of Vecdo is older than this window and does not know Vecdo Bot yet.
                  </p>
                )}
                {route.kind === 'board' && data.loaded && (
                  <BoardPage
                    data={lists.sidebar}
                    tasks={lists.tasks}
                    goals={goals}
                    aside={aside}
                    left={left}
                    taskActions={taskActions}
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
                    onOpenTask={(workspaceId) => go({ kind: 'task', workspaceId })}
                    onAdded={saysAdded}
                  />
                )}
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
                {route.kind === 'automations' && data.loaded && (
                  <AutomationsPage
                    state={state}
                    data={data}
                    onOpen={(workspaceId) => go({ kind: 'task', workspaceId })}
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
                    onOpen={(workspaceId) => go({ kind: 'task', workspaceId })}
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
                    onOpen={onOpenTask}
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
                    onAdding={(adding) => setRoute({ kind: 'accounts', adding })}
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
                    onOpen={(workspaceId) => go({ kind: 'task', workspaceId })}
                    onPutAway={putAway}
                    onNote={say}
                    handOver={(one) => bots.taskRows(one)[0]}
                  />
                )}
                {route.kind === 'settings' && data.settings && route.page === 'general' && (
                  <GeneralPage state={state} settings={data.settings} accounts={data.accounts} />
                )}
                {route.kind === 'settings' && data.loaded && route.page === 'agents' && (
                  <AgentsPage state={state} data={data} />
                )}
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
                      <ProjectPage
                        state={state}
                        project={shown}
                        projects={data.projects}
                        projectActions={projectRows}
                      />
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
                    onOpen={() => go({ kind: 'bot' })}
                    onStop={bots.stop}
                    onResume={bots.resume}
                    busy={bots.busy}
                  />
                )}
                {route.kind === 'settings' && data.settings && route.page === 'decider' && (
                  <DeciderPage
                    state={state}
                    settings={data.settings}
                    accounts={data.accounts}
                    runs={data.deciderRuns}
                  />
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
                {route.kind === 'task' && task && (
                  <TaskView
                    state={state}
                    data={data}
                    task={task}
                    tabBar={tabBar}
                    onAddAccount={() => go({ kind: 'accounts', adding: true })}
                    onCommand={command}
                    panel={panel}
                    onPanel={setPanel}
                    whole={wholeNow}
                    onWhole={setWhole}
                    wholeNews={wholeNews}
                    pages={pages.get(task.workspace.id) ?? NO_PAGES}
                    onPages={(change) => setPages((all) => changePages(all, task.workspace.id, change))}
                    mac={mac}
                    onOpenTask={openTab}
                    onOpenSkill={(skill) => go({ kind: 'settings', page: 'skills', skill })}
                    onResume={pausing.resumeTask}
                    onOpenBot={led.has(task.workspace.id) ? () => go({ kind: 'bot' }) : undefined}
                    botAnswers={
                      bot && led.has(task.workspace.id)
                        ? questionWords(bot, {
                            unasked: unaskedOf(everything, bot, paused).has(task.workspace.id),
                            answers: answering,
                            goesOn: isOnIn(task.chat.id, data) ? (data.settings?.answerAfter ?? GO_ON_AFTER) : null,
                          })
                        : ''
                    }
                    tasksOfBot={led.has(task.workspace.id) && managesTasksOf(bot, task.workspace)}
                    handOver={(one) => bots.taskRows(one)[0]}
                    onNote={say}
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
                        onOpen={(workspaceId) => go({ kind: 'task', workspaceId })}
                        onNew={() => go({ kind: 'new', projectId: home.id })}
                        onArchive={() => go({ kind: 'archive', project: home.id })}
                        onShow={onShowTask}
                        onRestore={onRestoreTask}
                        onSettings={() => go({ kind: 'settings', page: `project:${home.id}` })}
                      />
                    )
                  })()}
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
                    onOpenTask={(workspaceId) => go({ kind: 'task', workspaceId })}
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
              {voice && <TalkAtEnd voice={voice} covered={covered} />}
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
                                <SelectionContext value={selection}>
                                  <MarksDone value={marking.marks}>{screen}</MarksDone>
                                </SelectionContext>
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
