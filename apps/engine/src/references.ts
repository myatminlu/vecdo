import {
  type Account,
  type Chat,
  type ChatStatus,
  FAMILY_NAMES,
  leftNow,
  leftOfBudget,
  leftWithAge,
  type Project,
  type Reference,
  type Skill,
  type TextChip,
  type Turn,
  type Workspace,
} from '@vecdo/protocol'
import { textChips } from './attachments.ts'
import { GOES_ON_ITSELF } from './managing.ts'
import type { Skills } from './skills.ts'
import type { Store } from './store.ts'
import { clock } from './vecdo-bot-board.ts'
import { inLine, shortId } from './vecdo-bot-lines.ts'
import { botRules, closedFor, taskModelOf } from './vecdo-bot-rules.ts'

// What the user chose from the lists of "@" and "/" in a message to Vecdo Bot, as the owner asked on 2026-12-23. A
// reference comes only with a message of the user themselves (`Runner.start`), beside its words and never from them: the
// same signs in the words, in a file, or in what a task or a page says name nothing. The engine looks each one up by
// its id when the message comes, so what the bot reads of it is a fact of the database. It is no permission: what the
// bot may do with it is asked where it does it, like the brakes of a login (`closedFor`).

/** What a reference is now. `gone`: nothing has this id any more, or it was put away for good. */
export type Referred =
  | { kind: 'project'; project: Project; led: boolean }
  | { kind: 'login'; account: Account; left: string | null; closed: string | null }
  | { kind: 'task'; workspace: Workspace; chat: Chat; project: string; led: boolean }
  | { kind: 'skill'; skill: Skill; project: Project | null; off: boolean }
  | { kind: Reference['kind']; gone: true }

/** One that the user chose: the words that stand for it in their message, and what it is. */
export type Named = { words: string; ref: Reference } & Referred

/** A login as it is told apart from others of the same name. */
export const loginName = ({ label, family }: Pick<Account, 'label' | 'family'>): string =>
  `${inLine(label, 80)} (${FAMILY_NAMES[family]})`

/** With what a turn works, told apart from a login where it costs money. */
export const worksOn = (account: Pick<Account, 'label' | 'family' | 'kind'>): string =>
  `${account.kind === 'key' ? 'the API key ' : ''}${loginName(account)}`

/**
 * By what the user means some tasks and names none, like "all that I started today", "only mine" or "what runs on YEC": who
 * leads it, since when it is there and with which login it works. Whoever reads such words has to know that of a task, or
 * they would take in one that is not meant, or keep out one that is (in-their-place.ts, their-words.ts, standing-order.ts).
 */
export const goesBy = (
  store: Pick<Store, 'getAccount'>,
  { createdAt, led, turn }: Pick<Chat, 'createdAt'> & { led: boolean; turn: Pick<Turn, 'accountId' | 'model'> | null },
): string[] => [
  `led by ${led ? 'Vecdo Bot' : 'the owner'}`,
  `begun ${clock(createdAt)}`,
  ...(turn ? [`with ${worksOn(store.getAccount(turn.accountId))}, ${turn.model}`] : []),
]

/** The same of the one task in which something is to be done, for a check that reads the words of the user about it. */
export function taskGoesBy(store: Pick<Store, 'getAccount' | 'getChat' | 'ledByBot'>, chatId: string): string {
  const { createdAt, lastTurn: turn } = store.getChat(chatId)
  const is = goesBy(store, { createdAt, led: store.ledByBot(chatId), turn }).join(', ')
  return `This task is ${is}. Words of the owner that mean only some of their tasks, like "all that I started today", go by that.`
}

/** What the user chose in the words of a message, each once, in order. */
export function namedIn(
  { text, chips = [] }: { text: string; chips?: TextChip[] | undefined },
  { store, skills }: { store: Store; skills: Pick<Skills, 'list'> },
): Named[] {
  const seen = new Set<string>()
  return textChips(text, chips, [], [], [], true).flatMap(({ at, length, ref }): Named[] => {
    if (!ref) return []
    const key = JSON.stringify([ref.kind, ref.id, ref.projectId])
    if (seen.has(key)) return []
    seen.add(key)
    return [{ words: text.slice(at, at + length), ref, ...refer(ref, store, skills) }]
  })
}

function refer(ref: Reference, store: Store, skills: Pick<Skills, 'list'>): Referred {
  const { kind, id, projectId } = ref
  const projects = store.listProjects()
  if (kind === 'project') {
    const project = projects.find((one) => one.id === id)
    return project ? { kind, project, led: store.leadsProject(project) } : { kind, gone: true }
  }
  if (kind === 'login') {
    const account = store.listAccounts().find((one) => one.id === id)
    if (!account || account.removedAt !== null) return { kind, gone: true }
    const model = taskModelOf(store, account)
    const closed = closedFor(account, model, botRules(store))
    const left =
      account.kind === 'key'
        ? leftOfBudget(account)
        : (leftWithAge(leftNow(account, model))?.replace(' left', '') ?? null)
    return { kind, account, left, closed }
  }
  if (kind === 'task') {
    const chat = store.findChat(id)
    const workspace = chat && store.findWorkspace(chat.workspaceId)
    if (!chat || !workspace || store.getBot().chatId === id) return { kind, gone: true }
    const project = projects.find((one) => one.id === workspace.projectId)?.name ?? ''
    return { kind, chat, workspace, project, led: store.ledByBot(id) }
  }
  const project = projects.find((one) => one.id === projectId) ?? null
  const skill = skills.list(project?.path ?? null).find(({ name }) => name === id)
  if (!skill || (projectId && !project)) return { kind, gone: true }
  return { kind, skill, project, off: store.getSettings().skillsOff.includes(id) }
}

const STATUS: Record<ChatStatus, string> = {
  new: 'it never worked',
  running: 'it works now',
  waiting: 'it waits for an answer',
  finished: 'it has finished',
  failed: 'it failed',
  interrupted: 'it was cut off',
  paused: 'it is paused',
  stopped: 'it was stopped',
}

const WHAT: Record<Reference['kind'], string> = {
  project: 'a project',
  login: 'an account or API key',
  task: 'a task',
  skill: 'a skill',
}

/** One of them in a line. Every name goes through `inLine`, so that none can look like a line of Vecdo. */
function lineOf(named: Named, short: boolean): string {
  const words = `"${inLine(named.words, 120)}"`
  if ('gone' in named)
    return `${words} was ${WHAT[named.kind]} that is not in Vecdo any more. Take nothing else for it: ask the owner.`
  if (named.kind === 'project') {
    const { id, name } = named.project
    const is = `${words} is the project "${inLine(name, 80)}", id ${id}.`
    return named.led && !short ? `${is} The owner handed all of it to you.` : is
  }
  if (named.kind === 'login') {
    const { account, left, closed } = named
    const isKey = account.kind === 'key'
    const is = `${words} is the ${isKey ? 'API key' : 'account'} ${loginName(account)}, id ${account.id}`
    if (short) return `${is}.`
    const has = left === null ? '' : `, ${left} left${isKey ? ' of its budget for this month' : ''}`
    if (closed !== null)
      return `${is}. Nothing of yours may start on it now: it ${closed}. That the owner named it changes nothing about that.`
    return isKey
      ? `${is}${has}. It costs money, so your tasks may work with it when the words of the owner in this turn ask for that.`
      : `${is}${has}. Your tasks may start on it now.`
  }
  if (named.kind === 'task') {
    const { chat, workspace, project, led } = named
    const is = `${words} is the task ${shortId(chat.id)} "${inLine(workspace.name, 70)}" in "${inLine(project, 80)}"`
    if (short) return `${is}.`
    const state =
      workspace.archivedAt !== null ? 'it is archived' : chat.lined ? `it ${GOES_ON_ITSELF}` : STATUS[chat.status]
    const hidden = workspace.archivedAt === null && workspace.hiddenAt ? ', and hidden from their lists' : ''
    return `${is}: ${state}${hidden}. ${led ? 'You lead it.' : "It is the owner's own: you only see it."}`
  }
  const { skill, project, off } = named
  const is = `${words} is the skill "${inLine(skill.name, 80)}"${project ? ` of the project "${inLine(project.name, 80)}"` : ''}`
  if (short) return `${is}.`
  return off
    ? `${is}, which the owner has turned off in Settings › MCP and skills: no task has it.`
    : `${is}, in ${inLine(skill.path, 300)}. A task gets it with \`skills\`.`
}

/** What the bot reads before the words of the owner, as facts of Vecdo. Nothing when they chose nothing. */
export function namedText(named: Named[]): string {
  if (named.length === 0) return ''
  return `# ENGINE: what the owner chose from Vecdo's lists in this message
${named.map((one) => `- ${lineOf(one, false)}`).join('\n')}

`
}

/** The same for the last words of the owner, which a later turn reads again: only which ones they were. */
export const namedShort = (named: Named[]): string[] => named.map((one) => `ENGINE: ${lineOf(one, true)}`)
