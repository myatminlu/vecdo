import {
  type Account,
  ago,
  answeredItself,
  type Backup,
  type BotAside,
  type BotCheck,
  type BotFamily,
  type BotKey,
  type BotLeft,
  type BotLogin,
  type BotPull,
  type BotTask,
  budgetWords,
  type Chat,
  type Decision,
  doneAnyway,
  isLookedFirst,
  isPaused,
  lasted,
  ledTasks,
  leftNow,
  type Manages,
  PERMISSION,
  type Project,
  type Settings,
  taskIs,
  unaskedTasks,
  unguardedWords,
  type VecdoBot,
  type Woke,
  type Workspace,
  whoLooksFirst,
  wokeLine,
} from '@vecdo/protocol'
import { LOW_BUDGET } from '../composer/limits.ts'
import { asideWords } from '../decisions/plan.ts'
import { modelName } from '../new-conversation/plan.ts'
import { countMarks, type MarkCount, type MarkIs, markOf, markOfState, NAME_OF_MARK } from '../parts/task-marks.ts'
import { canUndo, dayOf } from '../settings/kept.ts'
import type { BoxEntry } from '../shell/lead.ts'
import { canPause } from '../shell/pause-plan.ts'
import type { Route } from '../shell/plan.ts'
import type { EngineData } from '../state/engine-state.ts'
import { timeOfDay, timeWithDay } from '../task/transcript.ts'
import { LEARNED_FROM_YOU } from './learned.ts'

// What the app shows of Vecdo Bot, from the data of the engine. The app decides nothing here: whether the bot may do
// something, what it leads and what it is told are the engine's. No React here, so that tests can check it.

export { lasted }

export const BOT_NAME = 'Vecdo Bot'

/**
 * The data as everything but the page of Vecdo Bot shows it: without its own chat, which is no task. It has its own
 * place in the sidebar and its own page. The lists stay the same objects when there is nothing to leave out.
 */
export function withoutBot<T extends Pick<EngineData, 'bot' | 'workspaces' | 'chats'>>(data: T): T {
  const own = data.bot?.workspaceId
  if (!own || !data.workspaces.some(({ id }) => id === own)) return data
  return {
    ...data,
    workspaces: data.workspaces.filter(({ id }) => id !== own),
    chats: data.chats.filter(({ workspaceId }) => workspaceId !== own),
  }
}

/**
 * What stands where a question says for whom it waits, while Vecdo Bot or the Decider looks at it first. `null`: for the
 * user. They may answer it before that too, at any time, but nothing calls them to it until it is theirs: then the engine
 * says so, and the app tells them as of every question.
 */
export const looksFirst = (decision: Pick<Decision, 'status' | 'deciding' | 'bot'>): string | null => {
  const who = whoLooksFirst(decision)
  return who && `${who} looks first`
}

/**
 * The data as lists show it: a task whose questions are all looked at first works on, and waits for nobody yet. The same
 * object when there is nothing of that.
 */
export function whileLookedFirst<T extends Pick<EngineData, 'chats' | 'waiting'>>(data: T): T {
  if (!data.waiting.some(isLookedFirst)) return data
  const waiting = data.waiting.filter((decision) => !isLookedFirst(decision))
  const looked = new Set(data.waiting.filter(isLookedFirst).map(({ chatId }) => chatId))
  const chats = data.chats.map((chat) => {
    if (chat.status !== 'waiting' || !looked.has(chat.id)) return chat
    const own = waiting.find(({ chatId }) => chatId === chat.id)
    if (!own) return { ...chat, status: 'running' as const, waitingFor: null }
    const { id: decisionId, title, category } = own
    return { ...chat, waitingFor: { decisionId, title, category } }
  })
  return { ...data, waiting, chats }
}

/** Where a route leads: the chat of Vecdo Bot has its own page, also from a notification or a search. */
export const botRoute = (route: Route, bot: VecdoBot | null): Route =>
  route.kind === 'task' && bot?.workspaceId === route.workspaceId ? { kind: 'bot' } : route

/**
 * The workspaces of the tasks that Vecdo Bot leads (`ledTasks`): those that it started, and those that were handed over,
 * one by one, with their whole project or with everything. None while it is off: then they are tasks of the user.
 */
export function ledByBot({
  bot,
  projects,
  workspaces,
  chats,
}: Pick<EngineData, 'bot' | 'projects' | 'workspaces' | 'chats'>): ReadonlySet<string> {
  if (!bot?.on || !bot.chatId) return new Set()
  const placeOf = new Map(chats.map(({ id, workspaceId }) => [id, workspaceId]))
  const { chatId: botId, everything } = bot
  return ledTasks(workspaces, { botId, projects, placeOf: (chatId) => placeOf.get(chatId), everything })
}

/**
 * The chats whose end is no news, because Vecdo Bot looks after them: the tasks that it leads, and its own chat while
 * it worked for what woke it. What the user asked it for themselves they hear of, like in any chat.
 */
export function lookedAfter(data: Pick<EngineData, 'bot' | 'projects' | 'workspaces' | 'chats'>): Set<string> {
  const { bot, chats } = data
  const led = ledByBot(data)
  const looked = chats.filter(({ id, workspaceId, byUser }) => (id === bot?.chatId ? !byUser : led.has(workspaceId)))
  return new Set(looked.map(({ id }) => id))
}

/** The chats and projects of what the user handed over with everything, where nothing asks or tells them anything. */
export interface Unasked {
  chats: ReadonlySet<string>
  projects: ReadonlySet<string>
}

/**
 * What stays quiet while everything is handed over, as the engine asks nobody there (`Store.withoutAsking`), with the
 * chat of the bot itself while it worked for what woke it: the summary of the day has it. `null`: they are asked and told
 * as always, also while the bot is off or stopped.
 */
export function unaskedNow({
  bot,
  projects,
  workspaces,
  chats,
}: Pick<EngineData, 'bot' | 'projects' | 'workspaces' | 'chats'>): Unasked | null {
  if (!bot?.on || bot.stopped || !bot.chatId || !bot.everything) return null
  const { chatId: botId, everything } = bot
  const placeOf = new Map(chats.map(({ id, workspaceId }) => [id, workspaceId]))
  const tasks = unaskedTasks(workspaces, { botId, projects, placeOf: (chatId) => placeOf.get(chatId), everything })
  const quiet = chats.filter(({ id, workspaceId, byUser }) => (id === botId ? !byUser : tasks.has(workspaceId)))
  const handed = projects.filter(({ id, computer }) => !computer && !everything.kept.includes(id))
  return { chats: new Set(quiet.map(({ id }) => id)), projects: new Set(handed.map(({ id }) => id)) }
}

/** The questions and permissions of its tasks that are the user's to answer, the one asked first first. */
export function botQuestions(
  led: ReadonlySet<string>,
  waiting: readonly Decision[],
  chats: readonly Pick<Chat, 'id' | 'workspaceId'>[],
): Decision[] {
  const placeOf = new Map(chats.map(({ id, workspaceId }) => [id, workspaceId]))
  return waiting
    .filter((decision) => led.has(placeOf.get(decision.chatId) ?? '') && !isLookedFirst(decision))
    .toSorted((a, b) => a.createdAt - b.createdAt)
}

/**
 * How Vecdo Bot is, for its row in the sidebar. What the user has to do comes first: a question of one of its tasks,
 * then that it cannot work.
 */
export type BotLook = 'off' | 'stopped' | 'asking' | 'problem' | 'working' | 'quiet'

export function lookOf(bot: VecdoBot, questions: number, works: boolean): BotLook {
  if (!bot.on) return 'off'
  if (bot.stopped) return 'stopped'
  if (questions > 0) return 'asking'
  if (bot.problem || bot.halted) return 'problem'
  return works ? 'working' : 'quiet'
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** What the sidebar shows of it. Only what it shows, so that the sidebar is not drawn again for every step of the bot. */
export interface BotSide {
  look: BotLook
  /** How many questions of its tasks wait. */
  asks: number
  /** How much is set aside for the user, who is not asked now: it waits on their list in its chat, and holds nothing up. */
  aside: number
  /** In words, for the pointer and for screen readers. */
  words: string
  /** It wrote something that the user has not seen yet. */
  unread: boolean
  /** The workspaces of the tasks that it leads, for the mark on their rows. */
  led: string[]
  /** Everything as it is handed over at once, for the mark on the projects that came with it. */
  everything: VecdoBot['everything']
  /** This computer while only the bot has its chat there: an empty project that the user never asked for. */
  hides: string | null
}

/** `left`: how many tasks asked something that Vecdo Bot left to them (`listedLeft`), which stands on the same list. */
export function sideOf(
  data: Pick<EngineData, 'bot' | 'projects' | 'workspaces' | 'chats' | 'waiting'>,
  seeing: boolean,
  left = 0,
): BotSide | null {
  const { bot } = data
  // An engine from before Vecdo Bot: nothing of it shows.
  if (!bot) return null
  const led = ledByBot(data)
  const chat = data.chats.find(({ id }) => id === bot.chatId)
  const asks = botQuestions(led, data.waiting, data.chats).length
  const own = chat?.status === 'running'
  // Not one whose agent only has a command left, like a server, or that the bot itself looks at.
  const agents = data.chats.filter((chat) => led.has(chat.workspaceId) && markOf(chat) === 'works').length
  const soon = data.chats.filter(({ lined, workspaceId }) => lined && led.has(workspaceId)).length
  const look = lookOf(bot, asks, own || agents > 0)
  const aside = (listedAside(bot)?.length ?? 0) + left
  const words: Record<BotLook, string> = {
    off: 'Off. Set it up to turn it on.',
    stopped: bot.stopped ? stoppedWords(bot.stopped).strong : '',
    asking: `${count(asks, 'question')} of its tasks ${asks === 1 ? 'waits' : 'wait'} for you`,
    problem: bot.problem ?? 'It answers nothing for you any more',
    working: [
      own ? 'It works' : '',
      agents > 0 ? `${count(agents, 'agent')} of its tasks ${agents === 1 ? 'works' : 'work'}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    quiet:
      soon > 0 ? `${count(soon, 'task')} ${soon === 1 ? 'goes' : 'go'} on soon` : aside > 0 ? '' : 'Nothing to do now',
  }
  const said = [words[look], aside > 0 && look !== 'off' ? `${aside} set aside for you` : '']
    .filter(Boolean)
    .join(' · ')
  const unread = !seeing && !!chat && chat.readSeq !== undefined && chat.lastSeq > chat.readSeq && !own
  const computer = data.projects.find((project) => project.computer)?.id ?? null
  const used = data.workspaces.some(({ id, projectId }) => projectId === computer && id !== bot.workspaceId)
  const hides = bot.workspaceId && !used ? computer : null
  const all = bot.on ? (bot.everything ?? null) : null
  return { look, asks, aside, words: said, unread, led: [...led].toSorted(), everything: all, hides }
}

/** The quiet words beside its name, like "Saya · Opus 5.5 · 31 wake-ups today". */
export function headWords(bot: VecdoBot, accounts: readonly Account[]): string {
  if (!bot.on) return 'Off'
  const account = accounts.find(({ id }) => id === bot.worksOn?.accountId)
  return [
    account?.label ?? '',
    account && bot.worksOn ? modelName(account, bot.worksOn.model) : '',
    `${count(bot.board.brakes.wakes.used, 'wake-up')} today`,
  ]
    .filter(Boolean)
    .join(' · ')
}

type AgentsUsed = VecdoBot['board']['brakes']['agents']

/**
 * The agents that have a place, by how the task of each stands, as its mark says it everywhere. Before, one that only waits
 * was told as one that works, as the owner saw on 2027-01-01: "15 / 8 agents" beside "Working 7". It has no place any more,
 * but while its tests or its build run. Those that are just about to begin have no chat yet. `null`: an older engine does
 * not say which they are.
 */
export function agentsAt({ used, chatIds }: AgentsUsed, chats: readonly Chat[]): MarkCount[] | null {
  if (!chatIds) return null
  const places = new Set(chatIds)
  const counts = countMarks(chats.filter((chat) => places.has(chat.id) && canPause(chat)))
  const begin = used - chatIds.length
  if (begin <= 0) return counts
  const next = counts.find(({ is }) => is === 'next')
  return next
    ? counts.map((one) => (one === next ? { ...one, of: one.of + begin } : one))
    : [
        ...counts.filter(({ is }) => is === 'works'),
        { is: 'next', of: begin },
        ...counts.filter(({ is }) => is !== 'works'),
      ]
}

/** The same in words, like "7 work and 8 only wait". */
export function agentsWords(counts: readonly MarkCount[] | null, { used }: Pick<AgentsUsed, 'used'>): string {
  if (!counts) return String(used)
  const works = counts.find(({ is }) => is === 'works')?.of ?? 0
  const waits = counts.reduce((sum, { of }) => sum + of, 0) - works
  const words = [
    works > 0 && `${works} ${works === 1 ? 'works' : 'work'}`,
    waits > 0 && `${waits} only ${waits === 1 ? 'waits' : 'wait'}`,
  ]
  return words.filter(Boolean).join(' and ') || 'none'
}

/** Why no more agents begin, or that nothing holds them, for the pointer that rests on how many they are. */
export function agentsHint(counts: readonly MarkCount[] | null, agents: AgentsUsed): string {
  const { used, of } = agents
  const now = `Now ${agentsWords(counts, agents)}. One that only waits, like for you, does not count, unless its tests or its build run.`
  if (of === null) return `${now} Nothing limits how many they are.`
  return used >= of ? `${now} You allow ${of} at once, so nothing new begins before one ends or only waits.` : now
}

/** The banner over its chat while it is stopped: who stopped it and when, and what follows from it. */
export function stoppedWords(
  stopped: NonNullable<VecdoBot['stopped']>,
  on = true,
  now = Date.now(),
): { strong: string; rest: string; action: string } {
  const { at, by, tasks, kept, events } = stopped
  const rest = [
    tasks > 0 ? `${count(tasks, 'task')} paused at a safe point` : 'No task of it worked',
    kept > 0 ? `${count(kept, 'question')} kept` : '',
    events > 0 ? `${count(events, 'event')} kept for it` : 'what happens is still kept for it',
  ]
  return {
    strong: `${BOT_NAME} ${by === 'user' ? 'stopped by you' : 'is stopped'} · ${timeWithDay(at, now)}`,
    rest: rest.filter(Boolean).join(' · '),
    action: !on ? '' : tasks > 0 ? 'Resume the bot and its tasks' : 'Resume the bot',
  }
}

/**
 * The banner over its chat after a trip wire was touched: it answers nothing any more, and leads its tasks on. `unasked`:
 * everything is handed over, so what they ask does not come to the user either.
 */
export function haltedWords(
  { at, why }: NonNullable<VecdoBot['halted']>,
  unasked = false,
  now = Date.now(),
): { strong: string; rest: string } {
  const asks = unasked
    ? 'Vecdo itself answers what its tasks ask, or leaves it undone'
    : 'what its tasks ask comes to you'
  return {
    strong: `${BOT_NAME} answers nothing for you any more · ${timeWithDay(at, now)}`,
    rest: `${why.charAt(0).toUpperCase()}${why.slice(1)} That may mean that something is wrong, so ${asks}.`,
  }
}

/**
 * What is on the list, the newest first. `null` while the engine says nothing of it, like an older one: the sidebar and
 * every screen read this, and the window never fails for it.
 */
export const listedAside = (bot: VecdoBot | null): readonly BotAside[] | null => bot?.board?.aside ?? null

/**
 * How much is set aside for the user in tasks that go on meanwhile, as many as on the Board (board/plan.ts). A task that has
 * ended and only waits for their yes stands in the Decision Box itself. One that waits for an answer under its main chat does
 * not: only that main chat does, and it says nothing of the step. `away`: the tasks that they hid, which the Board does not
 * show either until something new in them needs the user.
 */
export function asideMeanwhile(
  bot: VecdoBot | null,
  box: readonly BoxEntry[],
  away: ReadonlySet<string> = new Set(),
): number {
  const there = new Set(box.map(({ task }) => task.workspace.id))
  return (listedAside(bot) ?? []).filter(({ workspaceId }) => !there.has(workspaceId) && !away.has(workspaceId)).length
}

/**
 * What tasks ask at the end of an answer and Vecdo Bot left to the user, on the same list, without what they took off it
 * in this app (`dealtWith`, by `answeredSince` of left-answers.ts).
 */
export const listedLeft = (bot: VecdoBot | null, dealtWith: DealtWith = () => false): BotLeft[] =>
  (bot?.board?.left ?? []).filter(({ chatId, at }) => !dealtWith(chatId, at))

/** Those that wait for the user. With full permission they are only told (`BotLeft.told`), and nothing counts them. */
export const waitingLeft = (left: readonly BotLeft[]): BotLeft[] => left.filter(({ told }) => !told)

/** Whether the user dealt with what a chat asked them at a time. */
export type DealtWith = (chatId: string, at: number) => boolean

/** What marks an answer that Vecdo Bot gave, in the chat and in the Decision Box. */
export const BY_THE_BOT = 'by the bot'

/**
 * Who answered in the user's place, in the Decision Box. While they are not asked it is Vecdo itself that tells a task to
 * do something another way, answers its question or leaves a step out, and what is set aside for them nobody answered.
 */
export const whoAnswered = (decision: Decision): string =>
  decision.aside && decision.aside.state !== 'left'
    ? 'set aside'
    : decision.aside || decision.bot?.way || answeredItself(decision)
      ? 'by Vecdo'
      : BY_THE_BOT

/** An answer of it as the chat says it: a permission in words, a question as it was answered. */
export const answeredWords = (answer: string): string =>
  answer === PERMISSION.once ? 'Allowed once' : answer === PERMISSION.no ? 'Not allowed' : answer

/** What the independent check said, for the user. `null`: there was none. */
export function checkWords(check: BotCheck | null): string | null {
  if (!check) return null
  const said = { yes: 'agreed', no: 'said no', unsure: 'was not sure' }[check.says]
  return `Independent check: ${said}${check.why ? `. ${check.why}` : ''}`
}

/** What the card of a waiting question says of those who look at it before the user. */
interface Said {
  title: string
  /** It is what Vecdo Bot does or did, which has its mark. */
  byBot: boolean
  rows: { name: string; text: string }[]
}

/**
 * What the card of a waiting question says of Vecdo Bot and the Decider: that one of them looks at it first, or what the
 * bot prepared, and why it is the user's. What the bot only suggests stands in the card already (`BotSuggestion`).
 */
export function botSaid(decision: Pick<Decision, 'status' | 'deciding' | 'bot' | 'suggestion'>): Said | null {
  const { status, bot, suggestion } = decision
  const who = whoLooksFirst(decision)
  if (who) return { title: `${who} looks at this first. You can answer it too.`, byBot: who === BOT_NAME, rows: [] }
  if (status !== 'waiting' || !bot || bot.did === 'answered' || suggestion) return null
  const rows = [
    { name: 'What', text: bot.changes },
    { name: 'Undo', text: bot.back },
    { name: 'It would', text: bot.answer && [answeredBy(bot.answer), bot.why].filter(Boolean).join(' · ') },
    // A check that did not agree is why it is the user's, which says so.
    { name: 'Checked', text: bot.check?.says === 'yes' ? checkWords(bot.check) : null },
    { name: 'Why you', text: bot.left },
  ]
  return {
    title: bot.did === 'prepared' ? `Prepared by ${BOT_NAME} · needs you` : `${BOT_NAME} leaves this to you`,
    byBot: true,
    rows: rows.flatMap(({ name, text }) => (text ? [{ name, text }] : [])),
  }
}

/** What it would answer, as something to do. */
const answeredBy = (answer: string) =>
  answer === PERMISSION.once ? 'allow it once' : answer === PERMISSION.no ? 'not allow it' : `answer “${answer}”`

interface MayDo {
  name: string
  detail: string
  how: string
}

/** What of the settings and the projects changes what the bot and its tasks may do. */
export interface Allowed {
  /** Full permission is on. */
  full: boolean
  askBefore: Pick<Settings['askBefore'], 'push' | 'publish'>
  projects: readonly Pick<Project, 'name' | 'access' | 'computer'>[]
  /** What stays the user's own all the same. */
  fullAccess?: Settings['fullAccess']
}

/** The parts of a line that are there, one after the other, which begin with a capital letter. */
const partsOf = (...parts: (string | false)[]) =>
  parts
    .filter(Boolean)
    .join(' · ')
    .replace(/^./, (first) => first.toUpperCase())
/** What is done all the same, because the user let it go without a question, as every place that tells the risk says. */
export const letGo = ({ askBefore, projects, fullAccess }: Omit<Allowed, 'full'>) =>
  [
    doneAnyway(askBefore, fullAccess),
    unguardedWords(projects, fullAccess),
    'What you let go without a question before, like with “Always allow”, still goes.',
  ]
    .filter(Boolean)
    .join(' ')

/** What it may do, for its settings, as the engine has it (authority.ts). Only words: nothing here changes it. */
const whenAsked = (allowed: Allowed): readonly MayDo[] => [
  {
    name: 'Without asking',
    detail:
      'Start, stop and go on with tasks · answer their questions · push a task’s own branch to the project’s own server, with its pull request · with tools of servers you trust, make or change one issue, task, page or note · on a Mac, a command outside the data guard, once, after an independent check · in the data guard, a command that Vecdo cannot read first, once, after an independent check, when all that it runs was shown and its task read no text from outside',
    how: 'by the bot',
  },
  {
    name: 'After a backup that Vecdo proved',
    detail:
      'Delete files, or empty or change a database on this computer, after an independent check · the git history of a task’s own branch',
    how: 'Undo for 7 days',
  },
  {
    name: 'Prepared, then you',
    detail: `${partsOf(
      allowed.askBefore.push && 'production and staging · the main branch · a push to another server',
      allowed.askBefore.publish && 'releases and packages',
      'messages to people · data of a database elsewhere · whatever Vecdo cannot tell',
    )}. What you allow again and again you may hand over, but never what names production or the main branch. ${letGo(allowed)}`,
    how: 'one click',
  },
  {
    name: 'Never, and never learned',
    detail: 'Money · passwords, keys and tokens · sign-ins · Full access · this page and its brakes',
    how: 'only you',
  },
]

/** The same with full permission, where nothing waits for a press (full-permission.ts and in-their-place.ts there). */
const inFull = (allowed: Allowed): readonly MayDo[] => [
  {
    name: 'Without asking',
    detail:
      'Start, stop, name and go on with tasks · answer their questions · and in its tasks: commands, scripts and installs in the data guard · push a task’s own branch, with its pull request · tools and sites',
    how: 'at once',
  },
  {
    name: 'Once Vecdo has kept it',
    detail: 'Delete files, or empty or change a database on this computer · the git history of a task’s own branch',
    how: 'Undo for 7 days',
  },
  {
    name: 'Only when you write it yourself',
    detail: `${partsOf(
      allowed.askBefore.push && 'production · the main branch',
      allowed.askBefore.publish && 'releases and packages',
      'messages to people · data of a database elsewhere · Full access · this page and its brakes',
    )}. Else it is left out, and nothing waits for a press. ${letGo(allowed)}`,
    how: 'by your words',
  },
  {
    name: 'Never, and never learned',
    detail: 'Money · passwords, keys and tokens · sign-ins · your devices',
    how: 'only you',
  },
]

/** What the bot may do, as the settings of the user and their projects have it now. */
export const mayDo = (allowed: Allowed): readonly MayDo[] => (allowed.full ? inFull(allowed) : whenAsked(allowed))

/** The mark of a task of a main chat, the one that it has in every other list, and what that says in words. */
export function taskWord(task: Pick<BotTask, 'status' | 'state' | 'asksBot' | 'lined'>): { is: MarkIs; text: string } {
  // What only the bot is asked waits for nobody else yet.
  if (task.asksBot) return { is: 'looks', text: `${BOT_NAME} looks at what it asks` }
  // Also one that a turn runs in already, whose agent waits until this computer has room for it.
  if (task.lined) return { is: 'next', text: NAME_OF_MARK.next }
  // An older engine says only how its turn is.
  const is = task.state ? markOfState(task.state, { status: task.status }) : taskIs(task)
  if (is === 'looks') return { is, text: task.state?.what ?? NAME_OF_MARK[is] }
  return { is, text: is === 'problem' && task.status === 'interrupted' ? 'Cut off' : NAME_OF_MARK[is] }
}

/** Which mark of a main chat and its tasks shows for all of them: what needs someone first. */
const FIRST: readonly MarkIs[] = [
  ...(['needs', 'asks', 'later', 'problem', 'works', 'looks', 'next', 'watches'] as const),
  ...(['rests', 'paused', 'stopped', 'new'] as const),
]

/**
 * How a main chat stands with all of its tasks: like "1 / 3 done", with the mark of what needs someone first. `says`: whose
 * mark that is, because every list shows the main chat itself by its own.
 */
export function familyWord({ main, tasks, done, of }: BotFamily): { is: MarkIs; says: string; text: string } {
  const own = taskWord(main).is
  const marks = new Set([own, ...tasks.map((task) => taskWord(task).is)])
  const is = FIRST.find((one) => marks.has(one)) ?? 'done'
  const name = NAME_OF_MARK[is]
  const says = own === is ? name : `One of its tasks: ${name.charAt(0).toLowerCase()}${name.slice(1)}`
  return { is, says, text: `${done} / ${of} done` }
}

/** A main chat with all of its tasks, as the board of the bot has it. One that is quiet for long is not on it. */
export const familyOf = (bot: Pick<VecdoBot, 'board'> | null, workspaceId: string): BotFamily | undefined =>
  bot?.board.families?.find(({ main }) => main.workspaceId === workspaceId)

/**
 * Whether Vecdo Bot manages the tasks of a main chat that it leads: as the engine says it on the board, because it also
 * does where Vecdo cannot wake that chat, else as someone chose.
 */
export const managesTasksOf = (
  bot: Pick<VecdoBot, 'board'> | null,
  { id, manager }: { id: string; manager?: Workspace['manager'] | undefined },
): boolean => (familyOf(bot, id)?.manages ?? manager?.who) === 'bot'

/** The two who can manage the tasks of a main chat, and what each means (managing.ts of the engine). */
export const MANAGERS: { who: Manages; name: string; title: string }[] = [
  {
    who: 'main',
    name: 'Main chat',
    title:
      'The main chat hears of each of its tasks first and tells them what to do. Vecdo Bot steps in when something stays unsolved for 5 minutes, and hears once when all of it is done.',
  },
  {
    who: 'bot',
    name: BOT_NAME,
    title: `${BOT_NAME} hears of each task at once and tells it what to do. The main chat is not woken for them.`,
  },
]

/**
 * When a pull request of one of its tasks goes into its branch by the advice of the engine (`bot-pull-line.ts`): "next", or
 * after which other one. `null` for one that cannot go in yet, or that nothing is known of: how it stands says its mark.
 */
export function pullPlace({
  state,
  conflicts,
  draft,
  line,
}: Pick<BotPull, 'state' | 'conflicts' | 'draft' | 'line'>): string | null {
  if (state !== 'green' || conflicts || draft) return null
  return line?.after ? `after #${line.after}` : line?.place === 1 ? 'next' : null
}

/** All that is known of where it stands among the others, under what it is called, for a pointer that rests on it. */
export function pullHint({
  project,
  title,
  conflicts,
  base,
  line,
}: Pick<BotPull, 'project' | 'title' | 'conflicts' | 'base' | 'line'>): string {
  const into = base ?? 'its branch'
  const { place = null, after = null, shares = [] } = line ?? {}
  const others = shares.map(({ number, files }) => `#${number} (${files})`).join(', ')
  return [
    `${project} · ${title}`,
    conflicts && `It conflicts with ${into}, which its task has to take in first.`,
    after !== null && `It is built on #${after}, which goes in first.`,
    place === 1 && `The best one to go into ${into} next. This is advice: Vecdo merges nothing because of it.`,
    place !== null && place > 1 && `Number ${place} of those that can go into ${into} now, the small ones first.`,
    others && `Changes some of the same files as ${others}.`,
  ]
    .filter(Boolean)
    .join('\n')
}

/** When something ends, like "8:00 am" today, else with its day, like "Dec 30, 8:00 am". */
export function untilWord(at: number, now = Date.now()): string {
  const time = new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  const day = new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return new Date(at).toDateString() === new Date(now).toDateString() ? time : `${day}, ${time}`
}

/**
 * A ticked login: how much is left, and why nothing new starts on it now. The engine says why to the bot, which hears of
 * the user as of someone else, so the one reason that is about the user is said to them here.
 */
export function loginWord(
  { left, leftAt = null, closed, lentUntil = null }: Pick<BotLogin, 'left' | 'leftAt' | 'closed' | 'lentUntil'>,
  keep: number,
): { text: string; closed: boolean; why: string | null } {
  const text =
    left === null ? 'not known yet' : `${Math.round(left)}% left${leftAt === null ? '' : ` ${ago(leftAt)} ago`}`
  const kept = closed !== null && left !== null && left < keep
  return {
    text,
    closed: closed !== null,
    why: kept
      ? 'What is left is kept for you, so nothing new starts on it'
      : (closed ?? (lentUntil === null ? null : `You lent it all of it until ${untilWord(lentUntil)}`)),
  }
}

/**
 * An API key that its tasks may use: what is left of its budget in dollars, always with the whole of it, how much of it
 * that is in percent, whether that is little, and why nothing new starts on it now.
 */
export function keyWord({ left, budget, closed }: Pick<BotKey, 'left' | 'budget' | 'closed'>): {
  text: string
  percent: number | null
  low: boolean
  why: string | null
} {
  const why = closed && `It ${closed}`
  if (left === null || !budget) return { text: 'No budget', percent: null, low: true, why }
  const percent = Math.min(100, Math.max(0, (left / budget) * 100))
  return { text: `${budgetWords(left, budget)} left`, percent, low: closed !== null || percent <= LOW_BUDGET, why }
}

/**
 * The logins to tick for it, with those of Claude first, on which it works itself. Never an API key: those have a list of
 * their own. One that was ticked and is signed out now stays in the list, so that it can be taken off.
 */
export function botLogins(accounts: readonly Account[], ticked: readonly string[]): Account[] {
  const first = (account: Account) => (account.family === 'claude' ? 0 : 1)
  return accounts
    .filter(({ id, kind, info }) => kind === 'login' && (info?.signedIn || ticked.includes(id)))
    .toSorted((a, b) => first(a) - first(b))
}

/** What stands under a login to tick: how much is left, and why nothing new starts on it now. */
export function loginDetail(account: Account, bot: VecdoBot, keep: number): string {
  if (!account.info?.signedIn) return 'signed out'
  const known = bot.board.logins.find(({ accountId }) => accountId === account.id)
  const own = leftNow(account, account.info.models.find(({ isDefault }) => isDefault)?.id ?? null)
  const left = known ? known.left : account.info.limits.length > 0 ? own.left : null
  const leftAt = known ? known.leftAt : own.sure ? null : own.at
  const lentUntil = known?.lentUntil ?? null
  const { text, why } = loginWord(
    { left, leftAt, lentUntil, closed: known?.closed ?? (isPaused(account) ? 'Paused' : null) },
    keep,
  )
  return [text, why].filter(Boolean).join(' · ')
}

/**
 * What keeps it from working, for its own settings page, where its logins stand below: there it says what to tick, not
 * on which page. `null`: nothing does.
 */
export function problemHere(bot: VecdoBot, accounts: readonly Account[], ticked: readonly string[]): string | null {
  if (!bot.on || bot.stopped || !bot.problem) return null
  const own = accounts.filter(({ family, kind }) => family === 'claude' && kind === 'login')
  if (own.length === 0)
    return 'It works itself only on an account of Claude, and there is none. Connect one in Settings › Accounts, then tick it below.'
  if (!own.some(({ id }) => ticked.includes(id)))
    return 'It works itself only on an account of Claude, and none is ticked. Tick one below.'
  return bot.problem.replace(' in Settings › Vecdo Bot', '')
}

/** How a note of it is called for the user: "Memory", "Todo list", or "Plan: name". */
export function noteName(name: string): string {
  if (name === 'memory') return 'Memory'
  if (name === 'todo') return 'Todo list'
  return name.startsWith('plans/') ? `Plan: ${name.slice('plans/'.length).replace(/\.md$/, '')}` : name
}

/** How a question of one of its tasks is called in its chat: the project, then the task. */
export function askerName(project: string | undefined, task: string): string {
  return project ? `${project} · ${task}` : task
}

/** The card for the time when nothing ran, as the design has it: how long, what reset, and what waits since. */
export function awayLines(woke: Woke & { away: NonNullable<Woke['away']> }): { title: string; lines: string[] } {
  const { from, to, why, limits, wentOn } = woke.away
  const who = why === 'slept' ? 'While the computer slept' : 'While Vecdo did not run'
  const went = wentOn > 0 ? ` ${count(wentOn, 'task')} went on since.` : ''
  // The same words as of a wake-up, without who woke whom.
  const news = woke.tasks.length > 0 ? wokeLine({ tasks: woke.tasks }).replace(/^[^:]*: /, '') : ''
  return {
    title: `${who} · ${timeOfDay(from)} – ${timeOfDay(to)}`,
    lines: [
      `Nothing ran for ${lasted(to - from)}.${went}`,
      ...(limits.length > 0 ? [`${count(limits.length, 'limit')} reset in that time: ${limits.join(', ')}`] : []),
      ...(news ? [`Meanwhile: ${news}`] : []),
    ],
  }
}

/** The kinds of what it did, for the log "By the bot". A kind that this app does not know yet has a name too. */
const ACTIONS: Record<string, string> = {
  wake: 'Woken',
  start: 'Started',
  tell: 'Wrote',
  again: 'Went on',
  stop: 'Stopped a task',
  round: 'Many messages',
  suggest: 'Suggested',
  switch: 'Switched tasks',
  manage: 'Who manages',
  day: 'Summary',
  stopped: 'Stopped',
  resumed: 'Resumed',
  on: 'On',
  off: 'Off',
  putAway: 'Nothing left there',
  handed: 'Handed over',
  taken: 'Taken back',
  ended: 'Time is over',
  soon: 'Ends soon',
  reminded: 'Still handed over',
  answer: 'Answered',
  allow: 'Allowed once',
  script: 'Allowed once',
  deny: 'Not allowed',
  prepared: 'Prepared',
  left: 'Left to you',
  refused: 'Refused',
  halted: 'Answers ended',
  answers: 'Answering',
  learned: 'Learned',
  offered: 'Hand over?',
  card: 'Card',
  handedOver: 'Handed over',
  kept: 'You keep it',
  takenBack: 'Asks again',
  week: 'This week',
  lent: 'Lent',
  unlent: 'Lent no more',
  // While the user handed over everything and is not asked: what Vecdo did instead, and what they decided on their list.
  chose: 'Vecdo chose',
  way: 'Another way',
  aside: 'Not done',
  unseen: 'Not done',
  unwanted: 'Not wanted',
  flood: 'Paused a task',
  letDo: 'You let it',
  done: 'Done once',
  notDone: 'Not done',
  dropped: 'You dropped',
  closed: 'Closed',
  // Their list ended, because full permission holds there now.
  leftOut: 'Left out',
  // What a task asked at the end of its answer: what the bot answered, what it left to the user, what they dropped of it,
  // and that it left nothing any more.
  replied: 'Answered for you',
  stays: 'Left to you',
  passed: 'You dropped',
  settled: 'Answered',
}
export const actionName = (kind: string): string => ACTIONS[kind] ?? 'Did'

/** What the log says of a day: what it answered, left to the user and did not do, its wake-ups, and what it started. */
export function daySummary(actions: readonly { kind: string }[]): string {
  const of = (...kinds: string[]) => actions.filter(({ kind }) => kinds.includes(kind)).length
  const answers = of('answer', 'allow', 'script', 'deny')
  const left = of('prepared', 'left')
  const aside = of('aside', 'unseen')
  return [
    answers > 0 ? count(answers, 'answer') : '',
    left > 0 ? `${left} left to you` : '',
    aside > 0 ? `${aside} not done` : '',
    of('wake') > 0 ? count(of('wake'), 'wake-up') : '',
    of('start') > 0 ? `${count(of('start'), 'task')} started` : '',
    of('suggest') > 0 ? `${count(of('suggest'), 'answer')} suggested` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * The quiet line under a question in the log: why the bot answered so, the backup, what the check said, or how it ended
 * when it was the user's, or how it stands on their list. `null`: there is nothing to say.
 */
export function logDetail(decision: Decision | null, backup: Backup | null, now = Date.now()): string | null {
  if (!decision?.bot) return null
  const { bot, byBot, status } = decision
  const own = byBot
    ? asideWords(decision)
    : status === 'waiting'
      ? 'waits for you'
      : status === 'answered'
        ? 'you answered it'
        : ''
  const kept = bot.backup
    ? backup && canUndo(backup, now)
      ? `backup proven, until ${dayOf(backup.expiresAt)}`
      : backup?.status === 'undone'
        ? 'put back'
        : 'no longer kept'
    : ''
  // The backup before the check, so that a line that is cut still says that it can be undone.
  // What Vecdo answered itself, or set aside, has no reason of the bot, but why it is the user's.
  const why = byBot ? (bot.why ?? bot.left) : bot.left
  const parts = [bot.learned && LEARNED_FROM_YOU, why, kept, byBot && checkWords(bot.check), own]
  return parts.filter(Boolean).join(' · ') || null
}

/** A number that the user typed, as a whole one within its bounds. `null` while it is none. */
export function typedNumber(text: string, least: number, most: number): number | null {
  if (!/^\s*\d+\s*$/.test(text)) return null
  return Math.min(most, Math.max(least, Number(text)))
}
