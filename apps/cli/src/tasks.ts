import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Chat,
  type DoneAsk,
  type DoneAsking,
  doneParts,
  doneWithAll,
  doneWithLess,
  type Effort,
  type Family,
  GOES_ON_SOON,
  goesOnAt,
  goesOnBy,
  isOutOfSight,
  MARK_DONE,
  type MarkedDone,
  nameOfState,
  needsForPull,
  newTaskModel,
  newTaskStart,
  type Params,
  type Project,
  mostLeft as protocolMostLeft,
  startWith as protocolStartWith,
  STATE_NAMES,
  type Start,
  type StartSettings,
  stateOf,
  taskName,
  usualAccounts,
  type Workspace,
  whatIsLeft,
} from '@vecdo/protocol'

// What the commands and the interactive screen have in common. The rules that every client follows are in
// packages/protocol and packages/client.

export { createTask } from '@vecdo/client'
export { leftIsKnown, leftOf, type Start, taskName, usualAccounts } from '@vecdo/protocol'

/** What the user calls a task: a workspace with its newest chat. */
export interface Task {
  chat: Chat
  workspace: Workspace
}

/**
 * The repository of a folder, or the folder itself when it has no git. Adding it again changes nothing. The home folder,
 * which is no project, is This computer: chats about anything and about the computer itself.
 */
export function projectAt(client: EngineClient, folder: string): Promise<Project> {
  const path = resolve(folder)
  if (isHome(path)) return client.request('project.computer', { id: randomUUID() })
  return client.request('project.add', { id: randomUUID(), path })
}

function isHome(path: string): boolean {
  try {
    return realpathSync(path) === realpathSync(homedir())
  } catch {
    return false
  }
}

/** All tasks that are not archived, oldest first. An archived one is still found by its name. */
export async function listTasks(client: EngineClient): Promise<Task[]> {
  const [workspaces, chats] = await Promise.all([client.request('workspace.list', {}), client.request('chat.list', {})])
  return workspaces.flatMap((workspace) => {
    if (workspace.archivedAt !== null) return []
    const chat = chats.findLast((c) => c.workspaceId === workspace.id)
    return chat ? [{ workspace, chat }] : []
  })
}

/**
 * Those of them that the lists show, as in the app: a task that the user hid is left out until it needs them for something
 * new (`isOutOfSight`). It is there all the same, so what goes on with everything goes on with it too.
 */
export const inSight = (tasks: Task[]): Task[] => tasks.filter(({ workspace, chat }) => !isOutOfSight(workspace, chat))

/** How a task stands in words, as the app shows it by a mark (`stateOf`), and what is left of it in one line. */
export function standsNow(chat: Chat): { is: string; left: string | null } {
  const { text, more } = whatIsLeft(chat) ?? { text: null, more: 0 }
  const left = text && `${text.replace(/\s+/g, ' ').trim()}${more > 0 ? ` +${more}` : ''}`
  return { is: (chat.lined ? GOES_ON_SOON : nameOfState(stateOf(chat))).toLowerCase(), left }
}

/** What a task needs from the user, with what it is about, like how many more things it asks. */
export interface Need {
  task: Task
  text: string
  about: string
}

/**
 * What needs the user besides the decisions for which an agent waits, which are asked by themselves: what the last answer
 * of a task asks, what only they can do, what does not go on without them, whether work goes on that they stopped, and the
 * pull requests that nothing brings on by itself any more. It is what the Decision Box of the app has too, in its order:
 * what holds an agent up is first, and what only waits to be merged is last. What is set aside for them has a list of its
 * own: `vecdo aside`.
 */
export function needsOf(tasks: Task[]): Need[] {
  const needs = tasks.flatMap((task): (Need & { turn: number })[] => {
    const state = stateOf(task.chat)
    const { is, waitsFor, what, detail, asks } = state
    const { goOn } = task.chat
    if (is !== 'needs' || waitsFor === 'step' || (waitsFor === 'answer' && !asks && !goOn)) return []
    const turn = needsForPull(state) ? 2 : goOn || (asks && task.chat.status !== 'running') ? 1 : 0
    if (!asks) return [{ task, text: what ?? STATE_NAMES.needs, about: detail ?? '', turn }]
    const more = asks.count > 1 ? `, and ${asks.count - 1} more` : ''
    const about = `${waitsFor === 'you' ? 'For you to do' : 'Asked at the end of its answer'}${more}`
    return [{ task, text: detail ?? what ?? '', about, turn }]
  })
  return needs.toSorted((a, b) => a.turn - b.turn)
}

export async function findTask(client: EngineClient, name?: string): Promise<Task> {
  if (!name) throw new Error('Which task? See: vecdo tasks')
  const [projects, workspaces] = await Promise.all([
    client.request('project.list', {}),
    client.request('workspace.list', {}),
  ])
  const full = (w: Workspace) => `${projects.find((p) => p.id === w.projectId)?.name}/${taskName(w)}`
  const matches = workspaces.filter((w) => taskName(w) === name || full(w) === name)
  const [workspace] = matches
  if (!workspace) throw new Error(`There is no task "${name}". See: vecdo tasks`)
  if (matches.length > 1) throw new Error(`Which one do you mean: ${matches.map(full).join(', ')}?`)
  const chat = (await client.request('chat.list', { workspaceId: workspace.id })).at(-1)
  if (!chat) throw new Error(`The task "${name}" was not started completely. Start it again: vecdo new "..."`)
  return { chat, workspace }
}

export async function accountWithMostLeft(client: EngineClient, accounts: Account[]): Promise<Account> {
  const same = usualAccounts(accounts)
  if (same.length === 0 && accounts.length > 0) throw new Error(ONLY_KEYS)
  return mostLeft(await Promise.all(same.map((a) => client.request('account.check', { id: a.id }).catch(() => a))))
}

/**
 * The tasks that were cut off and go on only when the user says so. Not those that are done by now, like one whose pull
 * request went in meanwhile: nothing is left there to go on with. `soon`: how many go on by themselves, one after the
 * other. `stopped`: those that the user stopped or ended besides, which go on only by their names.
 */
export function cutOffTasks(tasks: Task[]): { cutOff: Task[]; soon: number; stopped: Task[] } {
  const all = tasks.filter(({ chat }) => chat.lastTurn?.status === 'interrupted' && stateOf(chat).is !== 'done')
  // Also one that they ended but for one more thing: that goes on by itself, like any other.
  const rest = all.filter(({ chat }) => !chat.lined)
  const stopped = rest.filter(({ chat }) => chat.enough)
  return { cutOff: rest.filter(({ chat }) => !chat.enough), soon: all.length - rest.length, stopped }
}

/** How those go on that a general "go on" left, because the user stopped them. `null`: there are none. */
export function leftStopped(stopped: readonly Task[], screen = false): string | null {
  if (stopped.length === 0) return null
  const names = stopped.map(({ workspace }) => taskName(workspace))
  const how = screen
    ? 'open it with /tasks, then /continue'
    : `vecdo continue ${names.length === 1 ? names[0] : '<task>'}`
  return `Left as it is, because you stopped it: ${names.join(', ')}. Go on with it: ${how}`
}

/**
 * Pauses tasks, all that work when none is chosen, and waits until their agents have ended the step that runs. A task
 * whose agent runs a command in the background, which a pause would end, is left out unless `anyway`. Gives what to say.
 * `screen`: for the interactive screen, whose commands begin with a slash.
 */
export async function pauseTasks(
  client: EngineClient,
  chosen: Task[] | null,
  { anyway, screen = false }: { anyway: boolean; screen?: boolean },
): Promise<string[]> {
  const chatIds = chosen ? chosen.map(({ chat }) => chat.id) : null
  const [{ tasks }, workspaces] = await Promise.all([
    client.request('pause.look', { chatIds }),
    client.request('workspace.list', {}),
  ])
  if (tasks.length === 0) return [chosen ? 'It does not work now, so nothing was paused.' : 'No task works now.']
  const name = (workspaceId: string) => {
    const workspace = workspaces.find(({ id }) => id === workspaceId)
    return workspace ? taskName(workspace) : workspaceId
  }
  const leftOut = anyway ? [] : tasks.filter(({ jobs }) => jobs.length > 0)
  const except = leftOut.map(({ chatId }) => chatId)
  const pausing = tasks.filter(({ chatId }) => !except.includes(chatId))
  const lines: string[] = []
  if (pausing.length > 0) {
    await client.request('pause.start', { id: randomUUID(), chatIds, except })
    // Each agent ends the step that runs first, at most two minutes.
    for (let waited = 0; waited < 130_000; waited += 300) {
      const { pausing } = await client.request('pause.get', {})
      if (!tasks.some(({ chatId }) => pausing.includes(chatId))) break
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    const { kept } = await client.request('pause.get', {})
    const questions = kept === 0 ? '' : kept === 1 ? ' One question is kept.' : ` ${kept} questions are kept.`
    const held = chosen ? '' : ' Follow-ups and automations are held too.'
    const names = pausing.map(({ workspaceId }) => name(workspaceId))
    lines.push(`Paused: ${names.join(', ')}.${questions}${held}`)
    // What they paused by itself goes on only by its name.
    const [what, how] = chosen ? ['', ` ${names.join(' ')}`] : [' with everything', '']
    lines.push(`Go on${what}: ${screen ? '/unpause' : `vecdo resume${how}`}`)
  }
  if (leftOut.length > 0) {
    lines.push('Not paused, because a command of the agent runs in the background, which a pause would end:')
    for (const { workspaceId, jobs } of leftOut) lines.push(`  ${name(workspaceId)}: ${jobs.join(', ')}`)
    const names = leftOut.map(({ workspaceId }) => name(workspaceId))
    lines.push(`Pause them all the same: ${screen ? '/pause anyway' : `vecdo pause ${names.join(' ')} --anyway`}`)
  }
  return lines
}

/**
 * Goes on with paused tasks, with all when none is chosen, each on the account, model and effort it had. Of all, those
 * that the user paused by themselves stay so, and it says which. Without the internet nothing goes on unless `anyway`. A
 * task on an API key without a monthly budget goes on only with `keys`, because nobody has said yet what it may spend.
 */
export async function resumeTasks(
  client: EngineClient,
  chosen: Task[] | null,
  { anyway, keys, screen = false }: { anyway: boolean; keys: boolean; screen?: boolean },
): Promise<string[]> {
  const id = randomUUID()
  const chatIds = chosen ? chosen.map(({ chat }) => chat.id) : null
  const all = await listTasks(client)
  const name = (chatId: string, title: string) => {
    const task = all.find(({ chat }) => chat.id === chatId)
    return task ? taskName(task.workspace) : title
  }
  const how = (words: string) => (screen ? `/unpause ${words}` : `vecdo resume --${words}`)
  const wasHeld = (await client.request('pause.get', {})).all !== null
  let answer = await client.request('pause.resume', {
    id,
    chatIds,
    ...(anyway ? { offline: true } : {}),
    ...(keys ? { keys } : {}),
  })
  if (answer.offline)
    return [
      `The internet is not there, so nothing goes on yet: the agents could not work. All the same: ${how('anyway')}`,
    ]
  const withKeys = answer.keys
  // Not without a yes to what costs money: the others go on.
  if (withKeys.length > 0) answer = await client.request('pause.resume', { id, chatIds, keys: false, offline: true })
  const lines: string[] = []
  const { waits = [], workOn = [] } = answer
  // One whose agent still ended a step works on, and one that waits, like for the reset of a limit, does not work yet.
  const going = [...workOn, ...answer.resumed].filter((id) => !waits.some(({ chatId }) => chatId === id))
  if (going.length > 0) lines.push(`Going on: ${going.map((chatId) => name(chatId, chatId)).join(', ')}.`)
  for (const { chatId, title, why, until } of waits)
    lines.push(`${name(chatId, title)} goes on later: ${why}.${until ? ` ${goesOnAt(until)}` : ''}`)
  const own = chosen ? [] : answer.failed.filter(({ reason }) => reason === 'own')
  for (const failed of answer.failed)
    if (!own.includes(failed)) lines.push(`${name(failed.chatId, failed.title)} could not go on: ${failed.why}`)
  if (own.length > 0) {
    const names = own.map(({ chatId, title }) => name(chatId, title))
    const [each, them] = own.length === 1 ? ['it by itself', 'it'] : ['them by themselves', 'them']
    const how = screen ? 'open it with /tasks, then /unpause' : `vecdo resume ${names.join(' ')}`
    lines.push(`Still paused, because you paused ${each}: ${names.join(', ')}. Go on with ${them}: ${how}`)
  }
  if (withKeys.length > 0) {
    const tasks = withKeys.map(({ chatId, title, account }) => `${name(chatId, title)} (${account})`)
    lines.push(
      `Still paused, because an API key costs money and theirs has no monthly budget: ${tasks.join(', ')}. Go on with them too: ${how('key')}`,
    )
  }
  // After "Pause all" only going on with everything ends the hold, not the tasks that go on one by one.
  if (answer.pause.all !== null)
    lines.push(
      `Everything else is still held, like follow-ups and automations. End that: ${screen ? '/unpause' : 'vecdo resume'}`,
    )
  else if (wasHeld && lines.length === 0) lines.push('Nothing was paused. Follow-ups and automations start again.')
  return lines.length > 0 ? lines : ['Nothing is paused.']
}

/** What the user has to know before a task is marked as done, and what they may say to it, besides leaving it as it is. */
export interface DoneQuestion {
  /** Like "Mark login as done?". */
  title: string
  lines: string[]
  answers: { label: string; means: string; requests: Params<'chat.done'>[] }[]
}

/** Asks them. `null`: they leave it as it is. */
export type AskDone = (question: DoneQuestion) => Promise<DoneQuestion['answers'][number] | null>

/** "1 task that it split off", "2 tasks that it split off". */
const splitOff = (count: number): string => `${count === 1 ? '1 task' : `${count} tasks`} that it split off`

/** What they are told of the task of this name, like in the dialog of the app, with the same answers. */
function doneQuestion(asking: DoneAsking, name: string, tasks: Task[]): DoneQuestion {
  const ends = asking.asks.flatMap((ask) => (ask.below === undefined ? ask.ends : []))
  const below = asking.asks.filter((ask) => ask.below !== undefined)
  const [are, those] = below.length === 1 ? ['is', 'That one stays as it is'] : ['are', 'Those stay as they are']
  const howItStands = ({ id, ends }: DoneAsk): string => {
    const task = tasks.find(({ chat }) => chat.id === id)
    if (!task) return '  A new task'
    const { is, left } = standsNow(task.chat)
    return `  ${taskName(task.workspace)}: ${ends.length > 0 ? ends.join(', ') : [is, left].filter(Boolean).join(', ')}`
  }
  const less = doneWithLess(asking)
  return {
    title: `Mark ${name} as done?`,
    lines: [
      ...(ends.length > 0 ? ['This ends with it, and undo does not start it again:'] : []),
      ...ends.map((what) => `  ${what}`),
      ...(below.length > 0 ? [`${splitOff(below.length)} ${are} not done yet:`] : []),
      ...below.map(howItStands),
    ],
    answers: [
      {
        label: below.length > 0 ? `Mark all ${below.length + 1} as done` : MARK_DONE,
        means: below.some((ask) => ask.ends.length > 0) ? 'What runs there ends too' : '',
        requests: doneWithAll(asking),
      },
      ...(less ? [{ label: 'Only this one', means: those, requests: [less] }] : []),
    ],
  }
}

/** How long a command waits until Vecdo has found out what stays as it is, like files that are not committed. */
const LEFT_MS = 10_000

/**
 * Marks a task as done for the user, like the button of the app (`chat.done`). What ends with it and no undo brings back,
 * and which tasks it split off are not done yet, they are told first: `ask` asks them. Where nobody can be asked, like in
 * a script, that is an error, and nothing is done but with `anyway`, by which they said yes beforehand, for this task alone.
 */
async function markDone(
  client: EngineClient,
  { chat, workspace }: Task,
  { ask, anyway, screen, back }: { ask?: AskDone; anyway: boolean; screen: boolean; back: string },
): Promise<string> {
  const name = taskName(workspace)
  const marked: string[] = []
  const ended: string[] = []
  const failed: MarkedDone['left'] = []
  const requests: Params<'chat.done'>[] = [{ chatIds: [chat.id] }]
  for (let request = requests.shift(); request; request = requests.shift()) {
    const { done, left, asks } = await client.request('chat.done', request)
    marked.push(...done.map(({ id }) => id))
    failed.push(...left)
    if (asks.length === 0) continue
    const question = doneQuestion({ request, asks }, name, await listTasks(client))
    const answer = anyway ? question.answers.at(-1) : await ask?.(question)
    if (answer) {
      if (anyway) ended.push(...asks.flatMap((one) => (one.below === undefined ? one.ends : [])))
      requests.unshift(...answer.requests)
    } else if (marked.length === 0) {
      if (ask) return 'Nothing has changed.'
      const [first, ...rest] = question.lines
      const what = question.answers.length > 1 ? 'only this one' : 'it'
      const how = `Mark ${what} as done all the same: vecdo enough ${name} --anyway`
      throw new Error([`Nothing has changed yet. ${first}`, ...rest, how].join('\n'))
    }
  }
  const [stays] = failed
  if (marked.length === 0 && stays) throw new Error(stays.why)
  if (marked.length === 0) return `${name} is marked as done already. ${back}`
  const below = marked.filter((id) => id !== chat.id)
  const who = [...(marked.includes(chat.id) ? [name] : []), ...(below.length > 0 ? [splitOff(below.length)] : [])]
  return [
    `Marked ${who.join(' and ')} as done.`,
    ...failed.map(({ why }) => `One stays as it was: ${why}.`),
    ...(ended.length > 0 ? [`This ended with it, and undo does not start it again: ${ended.join('; ')}.`] : []),
    // In the screen the chat itself has a line with what stays as it is, and how it goes on.
    ...(screen ? [] : await leftIn(client, marked, chat.id)),
    ...(screen ? [] : [`${marked.length > 1 ? 'They go on' : 'It goes on'} only when you write there what you want.`]),
    back,
  ].join(' ')
}

/** What stays as it is in tasks that were just marked as done, in a sentence for each. `own`: the one that was named. */
async function leftIn(client: EngineClient, chatIds: string[], own: string): Promise<string[]> {
  for (const until = Date.now() + LEFT_MS; ; ) {
    const tasks = (await listTasks(client)).filter(({ chat }) => chatIds.includes(chat.id))
    if (Date.now() < until && tasks.some(({ chat }) => chat.enough?.untold)) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      continue
    }
    return tasks.flatMap(({ chat, workspace }) => {
      const left = chat.enough?.left ?? []
      const where = chat.id === own ? '' : ` in ${taskName(workspace)}`
      return left.length > 0 ? [`Left as it is${where}: ${left.join('; ')}.`] : []
    })
  }
}

const CUT_OFF = 'What was cut off does not start by itself.'

/**
 * The user marks a task as done as it is, or takes that back with `on: false`, like with the button of the app: its
 * checks, its review and its fixes end, and nothing goes on there by itself. Gives what to say.
 */
export async function endTask(
  client: EngineClient,
  { chat, workspace }: Task,
  { on, ask, anyway = false, screen = false }: { on: boolean; ask?: AskDone; anyway?: boolean; screen?: boolean },
): Promise<string> {
  const name = taskName(workspace)
  const tasks = await listTasks(client)
  // As it is now: an open one may have changed since it was opened.
  const now = tasks.find((task) => task.chat.id === chat.id)?.chat ?? chat
  const { enough, goOn } = now
  if (on && goOn) {
    // To the question whether it goes on that is the other answer, as "Leave it as it is" in the app.
    await client.request('chat.enough', { id: chat.id, on, asked: goOn.at })
    return `${name} stays as it is. It goes on only when you write there what you want.`
  }
  if (on) {
    const back = `Take it back: ${screen ? '/enough undo' : `vecdo enough ${name} undo`}`
    return markDone(client, { chat, workspace }, { ...(ask ? { ask } : {}), anyway, screen, back })
  }
  if (enough && !enough.now) {
    // Of what it split off, those that were marked with it.
    const below = tasks.filter(({ workspace: { leadChatId }, chat: { enough: its } }) => {
      return leadChatId === chat.id && its !== undefined && !its.now && its.at === enough.at
    })
    const chats = [now, ...below.map((task) => task.chat)].map(({ id }) => ({ id, at: enough.at }))
    for (const some of doneParts(chats)) {
      const why = (await client.request('chat.notDone', { chats: some })).left.find(({ id }) => id === chat.id)?.why
      if (why) throw new Error(why)
    }
    const all = below.length > 0 ? `${name} and ${splitOff(below.length)} are as they were` : `${name} is as it was`
    return `${all} before. ${CUT_OFF}`
  }
  await client.request('chat.enough', { id: chat.id, on })
  // Only the engine knows whether they had stopped it before that too, or at all, so this does not say that it is open.
  const rests = enough !== undefined || goOn !== undefined || now.status === 'stopped' || now.status === 'paused'
  return `${name} is as it was before.${rests && now.status !== 'running' ? ` ${CUT_OFF}` : ''}`
}

/** Under a list with work that they stopped and that would have to go on: how each answer is given. */
export const STOPPED_ASKS =
  'Go on with what you stopped: vecdo continue <task>. Done with it as it is: vecdo enough <task>'

/**
 * "Go on" to the question about work that they stopped (`Chat.goOn`), where that is more than to write `CONTINUE` there,
 * like in the app. Gives what to say, and `null` where there is no such question.
 */
export async function goOnAsAsked(client: EngineClient, { chat, workspace }: Task): Promise<string | null> {
  const { goOn } = chat
  const by = goOn && goesOnBy(goOn, chat.status === 'paused')
  if (by === 'followUp' && goOn?.followUp) {
    await client.request('followup.start', { id: goOn.followUp })
    return `What was planned for ${taskName(workspace)} starts now.`
  }
  if (by !== 'opens') return null
  await client.request('chat.enough', { id: chat.id, on: false })
  return `${taskName(workspace)} rests no longer. Nothing had to start for that.`
}

export const ONLY_KEYS = 'There are only API keys, and they cost money. Say which one to use.'
const NOBODY = 'No account is signed in. See: vecdo accounts'

/** The login with the most left for the default model, by the same rule as going on at a limit. */
export function mostLeft(accounts: Account[]): Account {
  const best = protocolMostLeft(accounts)
  if (!best) throw new Error(NOBODY)
  return best
}

/**
 * The login, model and effort that a new task starts with, or why there is none: what the app shows too, by
 * `newTaskStart` of the protocol. Without a model only while no login has said which ones it has.
 */
export function startWith(accounts: Account[], settings: StartSettings): Start {
  if (usualAccounts(accounts).length === 0 && accounts.length > 0) throw new Error(ONLY_KEYS)
  const start = newTaskStart(accounts, settings) ?? protocolStartWith(accounts, settings)
  if (!start) throw new Error(NOBODY)
  return start
}

/** The agents whose logins a new task may start with, which have to say first what they have left. */
export function startingFamilies(accounts: Account[], { startsOn, lastUsed }: StartSettings): Set<Family> {
  const known = [startsOn, ...Object.values(lastUsed).map((use) => use?.accountId)]
  return new Set(
    [...usualAccounts(accounts), ...accounts.filter(({ id }) => known.includes(id))].map(({ family }) => family),
  )
}

/** `startWith`, after asking the CLIs about the logins it may choose from. */
export async function startingChoice(client: EngineClient, accounts: Account[]): Promise<Start> {
  const settings = await client.request('settings.get', {})
  const families = startingFamilies(accounts, settings)
  const checked = await Promise.all(
    accounts.map((a) =>
      a.kind === 'login' && families.has(a.family) ? client.request('account.check', { id: a.id }).catch(() => a) : a,
    ),
  )
  return startWith(checked, settings)
}

/** The model and effort a new task of the account starts with, by the one rule of `newTaskModel`. */
export async function defaultModel(
  client: EngineClient,
  account: Account,
): Promise<{ model: string; effort: Effort | null }> {
  const [checked, { defaults }] = await Promise.all([
    account.info ? account : client.request('account.check', { id: account.id }),
    client.request('settings.get', {}),
  ])
  const choice = newTaskModel(checked, defaults)
  if (!choice) throw new Error(`${account.label} is not signed in. Use: vecdo accounts login "${account.label}"`)
  return choice
}
