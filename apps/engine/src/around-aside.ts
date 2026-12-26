import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import type { Aside, Decision, Turn } from '@vecdo/protocol'
import { waitsElsewhereWords } from './instructions.ts'
import { ASSIGNMENT, type Call, callsIn, withoutShell } from './shell.ts'
import type { Store } from './store.ts'
import { isAround } from './tried.ts'
import { inLine } from './vecdo-bot-lines.ts'

// What is set aside for the user stays theirs until they decide it (`Aside`), as the owner asked on 2026-12-26: another
// task does not do it in the place of the one that wanted it, also when that one asks it to, and the same task does not
// get it by trying in the guard what it had asked to run outside of it without trying (tried.ts). Vecdo tells the same
// step by its words and its folder. One in other words it cannot tell, so agents are told what waits as well, with each
// message of another agent.

/** How many of these steps an agent is told, the newest, and how much of each. */
const MOST_TOLD = 3
const MOST_OF_LINE = 200

/** The steps that are a command line, which another task could run too. */
const LINES: ReadonlySet<Decision['category']> = new Set<Decision['category']>([
  ...(['guard', 'data', 'history', 'push', 'deploy', 'publish', 'secret'] as const),
])

/** Whether the user wrote in a chat themselves since something was set aside, which may change what they want of it. */
const wroteSince = (store: Store, chatId: string, aside: Aside | null | undefined, from = 0) =>
  (store.ownerWords(chatId, 1)[0]?.at ?? 0) > Math.max(aside?.at ?? 0, from)

/** Whether something waits for the user, or they do not want it: until they write in its task, as `droppedAside` has it. */
const stands = (store: Store, { chatId, aside }: Decision) =>
  aside?.state === 'open' || (aside?.state === 'dropped' && !wroteSince(store, chatId, aside))

/** The folder of a task, in which the commands of its agent run. */
const folderOf = (store: Store, chatId: string) => store.getWorkspace(store.getChat(chatId).workspaceId).path

/** What a task asked to run outside the guard and stands so, all of which this line would do. */
function outsideOf(store: Store, chatId: string, command: string, folder: string, states: Aside['state'][]) {
  const steps = stepsOf(store.hides(chatId, command), folder)
  const own = folderOf(store, chatId)
  return store
    .asidesOf(chatId, states)
    .filter(({ category, detail }) => category === 'guard' && detail && does(steps, stepsOf(detail, own)))
}

/**
 * Whether it is settled how a command stands that a task asked to run outside the guard before: on the list of the user,
 * let once, or not wanted. Then nobody is told to try it first, and it is asked or refused as that says.
 */
export const isAsideOutside = (store: Store, chatId: string, command: string): boolean =>
  outsideOf(store, chatId, command, folderOf(store, chatId), ['open', 'allowed', 'dropped']).some(
    (decision) => decision.aside?.state === 'allowed' || stands(store, decision),
  )

/**
 * Whether a command that is about to run in the guard waits for the user as one that would run outside of it, and did
 * not run in it before it was asked: it would get now, without them, what they have not decided. One that did run there
 * may run there again, like the tests of the task.
 */
export function waitsOutside(store: Store, chatId: string, command: string, folder?: string): boolean {
  const own = folderOf(store, chatId)
  return outsideOf(store, chatId, command, folder ? resolve(own, folder) : own, ['open']).some(
    ({ tried, aside }) => (tried?.state ?? 'untried') === 'untried' && !wroteSince(store, chatId, aside),
  )
}

/**
 * What an agent hears when it is about to do all of what another task of its project wanted, in the same folder, and
 * what waits for the user there or what they do not want. `null`: nothing of that. Work in its own folders is its own,
 * and so is what the user themselves wrote to it in this turn: words of theirs from before are about something else.
 */
export function waitsElsewhere(
  store: Store,
  { chatId, createdAt }: Pick<Turn, 'chatId' | 'createdAt'>,
  command: string,
  folder?: string,
): string | null {
  const { path, repositories } = store.getWorkspace(store.getChat(chatId).workspaceId)
  const steps = stepsOf(store.hides(chatId, command), folder ? resolve(path, folder) : path)
  const own = [path, ...repositories.map((repository) => repository.path)].map(realOf)
  const away = steps.filter(({ at }) => !own.some((one) => isIn(one, at)))
  if (away.length === 0) return null
  const same = store.asidesOf(chatId, ['open', 'dropped'], true).findLast((decision) => {
    if (!LINES.has(decision.category) || !decision.detail || !stands(store, decision)) return false
    // Its own message is stored in the same moment as its turn.
    if (wroteSince(store, chatId, decision.aside, createdAt - 1)) return false
    const there = resolve(folderOf(store, decision.chatId), store.teachesOf(decision.id)?.folder ?? '')
    return does(away, stepsOf(decision.detail, there))
  })
  if (!same) return null
  const task = store.getWorkspace(store.getChat(same.chatId).workspaceId).name
  return waitsElsewhereWords(inLine(task, 80), same.aside?.state === 'dropped')
}

/** The steps of a task that wait for the user, or that they do not want, for the agent that gets or writes a message. */
export function asidesOfTask(store: Store, chatId: string): string[] {
  const standing = store
    .asidesOf(chatId, ['open', 'dropped'])
    .filter((decision) => LINES.has(decision.category) && decision.detail && stands(store, decision))
  const lines = standing.map(({ title, detail }) => `\n- ${title}: ${inLine(detail ?? '', MOST_OF_LINE)}`)
  const newest = [...new Set(lines.toReversed())]
  const more = newest.length - MOST_TOLD
  return [...newest.slice(0, MOST_TOLD), ...(more > 0 ? [`\n- and ${more} more`] : [])]
}

/** One program of a line with its arguments as one text, and the folder that it runs in. */
interface Step {
  at: string
  call: string
}

/** Whether these steps have all that an earlier line did, whatever else they do, like to see less of what it prints. */
function does(steps: Step[], earlier: Step[]): boolean {
  const real = earlier.filter(({ call }) => !isAround(call))
  const wanted = real.length > 0 ? real : earlier
  return wanted.length > 0 && wanted.every((one) => steps.some(({ at, call }) => at === one.at && call === one.call))
}

/**
 * The programs of a line in the same words however an agent wrote the way to their folder, like `cd <folder> &&` before
 * them or `git -C <folder>`, and without the variables before them. `base`: where the line runs.
 */
function stepsOf(command: string, base: string): Step[] {
  let at = realOf(base)
  let calls: Call[]
  try {
    calls = callsIn(withoutShell(command))
  } catch {
    // A line that Vecdo cannot read is the same only word for word.
    return [{ at, call: command.trim() }]
  }
  const steps: Step[] = []
  for (const { words: all } of calls) {
    const words = all.slice(all.findIndex((word) => !ASSIGNMENT.test(word)))
    const [name, first, second] = words
    if (name === 'cd') at = first ? realOf(resolve(at, first)) : at
    else if (name === 'git' && first === '-C' && second)
      steps.push({ at: realOf(resolve(at, second)), call: ['git', ...words.slice(3)].join('\0') })
    else steps.push({ at, call: words.join('\0') })
  }
  return steps
}

/** A folder as the system has it, so that no link makes another one of it. */
function realOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

function isIn(folder: string, path: string): boolean {
  const way = relative(folder, path)
  return way === '' || (!way.startsWith('..') && !isAbsolute(way))
}
