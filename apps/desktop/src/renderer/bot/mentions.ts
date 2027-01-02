import {
  type Account,
  type BotSettings,
  type Chat,
  FAMILY_NAMES,
  isPaused,
  type Project,
  type Reference,
  type Skill,
  type VecdoBot,
} from '@vecdo/protocol'
import { shortPath } from '../../shared/paths.ts'
import { keyState } from '../accounts/plan.ts'
import { type Chip, partsOf } from '../composer/chips.ts'
import { commandRows, fitting, MOST_ROWS, type Suggestion, type Typed } from '../composer/mentions.ts'
import { markOf, NAME_OF_MARK } from '../parts/task-marks.ts'
import { isAway, isHidden } from '../shell/hiding.ts'
import { type Task, tasksOf } from '../shell/plan.ts'
import type { EngineData } from '../state/engine-state.ts'
import { loginDetail } from './plan.ts'

// What "@" and "/" offer in a message to Vecdo Bot, as the owner asked on 2026-12-23: projects, accounts, tasks and
// skills. What is picked goes along as its id (`Reference`), so two of the same name are never confused, and only what
// was picked counts: the engine looks it up by the id, and the same letters typed or pasted stay words. A login that
// nothing new may start on stays in the list with why, because naming it goes around no brake. No React here.

type RefChip = Extract<Chip, { k: 'ref' }>

/** How many of a group show before anything is typed after "@", and with words. */
const FIRST = { project: 6, login: 8, task: 6 }
const MOST_FOUND = 20

/** A login as it is told apart from others of the same name, like in the engine (`loginName`). */
export const loginName = ({ label, family }: Pick<Account, 'label' | 'family'>) => `${label} (${FAMILY_NAMES[family]})`

/** `home`: the home folder of the user, which paths show as ~. */
type Rows = Pick<EngineData, 'accounts' | 'projects' | 'workspaces' | 'chats' | 'bot'> & { home?: string | null }

/** What the user ticked for it, and what stays for them of every login. */
type Rules = Pick<BotSettings, 'logins' | 'keys' | 'keep'>

/** Why nothing of the bot starts on an account now, and what is left of it. */
function loginState(account: Account, bot: VecdoBot, { logins, keys, keep }: Rules) {
  if (account.kind === 'key') {
    // An engine from before the owner let its tasks use them.
    if (keys === undefined) return { detail: 'An API key, which Vecdo Bot never uses', closed: true }
    const { text, closed, why } = keyState(account)
    return keys.includes(account.id)
      ? { detail: ['API key', text, why].filter(Boolean).join(' · '), closed }
      : { detail: 'An API key that is not ticked in Settings › Vecdo Bot, so no task starts on it', closed: true }
  }
  if (!logins.includes(account.id))
    return { detail: 'Not ticked in Settings › Vecdo Bot, so no task starts on it', closed: true }
  const closed = bot.board.logins.find(({ accountId }) => accountId === account.id)?.closed ?? null
  return {
    detail: loginDetail(account, bot, keep),
    closed: closed !== null || !account.info?.signedIn || isPaused(account),
  }
}

/** How a task stands, by the name of its mark, and nothing of one in which nothing is open. */
function stands(chat: Chat): string | null {
  const mark = markOf(chat)
  return mark === 'done' || mark === 'new' ? null : NAME_OF_MARK[mark]
}

/** The projects to choose from, the one that was used last first. */
export const projectsOf = ({ projects }: Pick<Rows, 'projects'>): Project[] =>
  projects
    .filter(({ hiddenAt, computer }) => hiddenAt === null && !computer)
    .toSorted((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))

/** The tasks that are not put away, the one in which something happened last first. */
export const openTasks = ({ workspaces, chats, bot }: Pick<Rows, 'workspaces' | 'chats' | 'bot'>): Task[] =>
  tasksOf(workspaces, chats)
    .filter(({ workspace }) => workspace.archivedAt === null && workspace.id !== bot?.workspaceId)
    .toSorted((a, b) => b.chat.updatedAt - a.chat.updatedAt)

/** The rows of "@", by group. */
export function atBotRows(data: Rows, rules: Rules, words: string): Suggestion[] {
  const { bot } = data
  if (!bot) return []
  const projects = projectsOf(data).map(
    (project): Suggestion => ({
      ...{ kind: 'project', group: 'Projects', name: project.name, detail: shortPath(project.path, data.home ?? null) },
      ref: { kind: 'project', id: project.id },
    }),
  )
  const logins = data.accounts
    .filter(({ removedAt }) => removedAt === null)
    .map((account): Suggestion => {
      const { detail, closed } = loginState(account, bot, rules)
      const email = account.info?.email
      return {
        ...{ kind: 'login', group: 'Accounts for its tasks', name: account.label, family: account.family, closed },
        detail: `${FAMILY_NAMES[account.family]} · ${detail}`,
        title: [loginName(account), email, detail].filter(Boolean).join('\n'),
        chip: loginName(account),
        ref: { kind: 'login', id: account.id },
      }
    })
    .toSorted((a, b) => Number(a.closed) - Number(b.closed))
  // One that the user hid is there once they type something, like in Search.
  const offered = openTasks(data).filter((task) => words.trim() !== '' || !isAway(task))
  const tasks = offered.map((task): Suggestion => {
    const { workspace, chat } = task
    return {
      ...{ kind: 'task', group: 'Tasks', name: workspace.name },
      detail: [
        data.projects.find(({ id }) => id === workspace.projectId)?.name,
        isHidden(task) && 'hidden',
        stands(chat),
      ]
        .filter(Boolean)
        .join(' · '),
      ref: { kind: 'task', id: chat.id },
    }
  })
  const most = (group: keyof typeof FIRST) => (words.trim() ? MOST_FOUND : FIRST[group])
  return [
    ...fitting(projects, words).slice(0, most('project')),
    ...fitting(logins, words).slice(0, most('login')),
    ...fitting(tasks, words).slice(0, most('task')),
  ]
}

/** The rows of "/": the menu of models, then the skills that are on. `project`: whose own skills are among them. */
export function slashBotRows(skills: readonly Skill[], off: readonly string[], project: string | null, words: string) {
  const rows = skills
    .filter(({ name }) => !off.includes(name))
    .map(
      ({ name, description, scope }): Suggestion => ({
        ...{ kind: 'skill', name, detail: description },
        ref: { kind: 'skill', id: name, ...(scope === 'project' && project ? { projectId: project } : {}) },
      }),
    )
  return [...commandRows(words, ['model']), ...fitting(rows, words)].slice(0, MOST_ROWS)
}

export const botRows = (
  data: Rows,
  rules: Rules,
  skills: { all: readonly Skill[]; off: readonly string[]; project: string | null },
  { sign, words }: Typed,
): Suggestion[] =>
  sign === '@' ? atBotRows(data, rules, words) : slashBotRows(skills.all, skills.off, skills.project, words)

/** The chip of something that was picked, as it is called now. `null`: it is not in Vecdo any more. */
export function chipOfRef(ref: Reference, data: Rows, skills: readonly Skill[]): RefChip | null {
  const named = (name: string | undefined): RefChip | null => (name ? { k: 'ref', ref, name } : null)
  if (ref.kind === 'project') return named(data.projects.find(({ id }) => id === ref.id)?.name)
  if (ref.kind === 'login') {
    const account = data.accounts.find(({ id, removedAt }) => id === ref.id && removedAt === null)
    return named(account && loginName(account))
  }
  if (ref.kind === 'task') {
    const chat = data.chats.find(({ id }) => id === ref.id)
    if (!chat || chat.id === data.bot?.chatId) return null
    return named(data.workspaces.find(({ id }) => id === chat.workspaceId)?.name)
  }
  // The skills of a repository are known only once they were read, so the engine says when one is gone.
  return ref.projectId || skills.some(({ name }) => name === ref.id) ? named(ref.id) : null
}

/** The project that a message names first, whose skills "/" offers too. */
export function firstProject(text: string): string | null {
  for (const part of partsOf(text)) {
    if (typeof part !== 'string' && part.k === 'ref' && part.ref.kind === 'project') return part.ref.id
  }
  return null
}

/** The names of what a message picked and is not in Vecdo any more. */
export const goneIn = (text: string, find: (ref: Reference) => RefChip | null): string[] =>
  partsOf(text).flatMap((part) => (typeof part !== 'string' && part.k === 'ref' && !find(part.ref) ? [part.name] : []))
