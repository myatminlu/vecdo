import { isAbsolute, relative, resolve } from 'node:path'
import type { Aside, Decision, Turn } from '@vecdo/protocol'
import { waitsElsewhereWords } from './instructions.ts'
import { doesAllOf, endsAsOne, isTryOf, realOf, stepsOf } from './steps.ts'
import type { Store } from './store.ts'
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

/**
 * What a task asked to run outside the guard and stands so, all of which this line would do. `folder`: `null` when the
 * CLI does not say it, and then it counts as the one of each.
 */
function outsideOf(store: Store, chatId: string, command: string, folder: string | null, states: Aside['state'][]) {
  const steps = stepsOf(store.hides(chatId, command), folder)
  const own = folderOf(store, chatId)
  return store
    .asidesOf(chatId, states)
    .filter(({ category, detail }) => category === 'guard' && detail && doesAllOf(steps, stepsOf(detail, own)))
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
 * How a command that is about to run in the guard stands with the user as one that would run outside of it. `open`: it
 * waits for them and did not run in the guard before it was asked, so it would get now, without them, what they have not
 * decided. One that did run there may run there again, like the tests of the task. `dropped`: they do not want it, tried
 * or not. `null`: neither, or they wrote there since.
 */
export function waitsOutside(
  store: Store,
  chatId: string,
  command: string,
  folder?: string | null,
): 'open' | 'dropped' | null {
  const at = folder === null ? null : resolve(folderOf(store, chatId), folder ?? '')
  const same = outsideOf(store, chatId, command, at, ['open', 'dropped']).filter(
    ({ aside }) => !wroteSince(store, chatId, aside),
  )
  if (same.some(({ aside }) => aside?.state === 'dropped')) return 'dropped'
  return same.some(({ tried }) => (tried?.state ?? 'untried') === 'untried') ? 'open' : null
}

/**
 * A command of a task ended well, so what it did waits for the user no more, and they do not let it be done once more.
 * Not where the line hides how one of its programs ended, nor where nobody says in which folder it ran (`null`), and in
 * the guard not where it had ended well there before already and its agent wants it outside all the same. `outside`: it
 * ran without a guard.
 */
export function settleRan(
  store: Store,
  chatId: string,
  command: string,
  folder: string | null,
  outside: boolean,
): void {
  if (!endsAsOne(command)) return
  const ran = stepsOf(store.hides(chatId, command), folder)
  for (const { id, category, detail, tried } of store.asidesOf(chatId, ['open', 'allowed'])) {
    if (category !== 'guard' || !detail || (!outside && tried?.state === 'ran')) continue
    // All of it is done, with each file that it writes, and not only what it has in common with this line.
    if (isTryOf(ran, stepsOf(detail, folderOf(store, chatId)))) store.changeAside(id, { state: 'used', at: Date.now() })
  }
}

/**
 * What an agent hears when it is about to do all of what another task of its project wanted, in the same folder, and
 * what waits for the user there or what they do not want. `null`: nothing of that. Work in its own folders is its own,
 * and so is what the user themselves wrote to it in this turn: words of theirs from before are about something else.
 * `folder`: `null` when its CLI does not say in which of its own folders its shell stands. What does not say where it
 * runs counts as its own, or nobody could work there any more.
 */
export function waitsElsewhere(
  store: Store,
  { chatId, createdAt }: Pick<Turn, 'chatId' | 'createdAt'>,
  command: string,
  folder?: string | null,
): string | null {
  const { path, repositories } = store.getWorkspace(store.getChat(chatId).workspaceId)
  const steps = stepsOf(store.hides(chatId, command), folder === null ? null : resolve(path, folder ?? ''))
  const own = [path, ...repositories.map((repository) => repository.path)].map(realOf)
  const away = steps.filter(({ at }) => at !== null && !own.some((one) => isIn(one, at)))
  if (away.length === 0) return null
  const same = store.asidesOf(chatId, ['open', 'dropped'], true).findLast((decision) => {
    if (!LINES.has(decision.category) || !decision.detail || !stands(store, decision)) return false
    // Its own message is stored in the same moment as its turn.
    if (wroteSince(store, chatId, decision.aside, createdAt - 1)) return false
    const there = resolve(folderOf(store, decision.chatId), store.teachesOf(decision.id)?.folder ?? '')
    return doesAllOf(away, stepsOf(decision.detail, there))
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

function isIn(folder: string, path: string): boolean {
  const way = relative(folder, path)
  return way === '' || (!way.startsWith('..') && !isAbsolute(way))
}
