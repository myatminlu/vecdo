import type { BotGoal, BotLeft, Chat, Project, PullIs, TaskPull, TaskState } from '@vecdo/protocol'
import type { BotSide } from '../src/renderer/bot/plan.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { NO_DATA } from '../src/renderer/state/engine-state.ts'
import type { SidebarData } from '../src/renderer/state/same.ts'
import { asking, stands } from './states.ts'

// Tasks as the engine gives them, for what shows the Board on the screen: its page and the list beside the chat of Vecdo Bot.

export const NOW = Date.now()
export const HOUR = 60 * 60_000
export const DAY = 24 * HOUR

const project = (id: string, name: string): Project => ({
  ...{ id, name, path: `/${id}`, git: true, branch: 'main', createdAt: 0, usedAt: 1, hiddenAt: null },
  ...{ repositories: [], access: 'guarded', computer: false },
})
const PROJECTS = [project('shop', 'ဆိုင်'), project('app', 'mobile-app'), project('web', 'website')]

interface About extends Partial<Chat> {
  in?: string
}
/** One of the project "ဆိုင်", or of the one with the id `in`. The ids are `w-` and `c-` with its title. */
export function task(
  title: string,
  state: TaskState | undefined,
  { in: projectId = 'shop', ...fields }: About = {},
): Task {
  return {
    workspace: {
      ...{ id: `w-${title}`, projectId, name: title, branch: 'b', path: '/t', base: null, copy: false },
      ...{ repositories: [], leadChatId: null, automationId: null, createdAt: 0, archivedAt: null },
    },
    chat: {
      ...{ id: `c-${title}`, workspaceId: `w-${title}`, title, createdAt: 0, lastTurn: null, lastSeq: 8, readSeq: 8 },
      ...{ status: 'finished', waitingFor: null, updatedAt: state?.at ?? 0, context: null, continues: null },
      ...(state ? { state } : {}),
      ...fields,
    },
  }
}

/** One whose agent waits for an answer. */
export const waits = (title: string, asks: string, more: About = {}) =>
  task(title, stands('needs', { waitsFor: 'answer', what: 'Waits for your answer', detail: asks, at: NOW - HOUR }), {
    ...{ status: 'waiting', updatedAt: NOW - HOUR },
    ...{ waitingFor: { decisionId: `d-${title}`, title: asks, category: 'question' } },
    ...more,
  })
/** One that asks this at the end of its answer, `since` then, and goes on at `until` with what its agent recommends. */
export const goesOn = (title: string, asks: string, until: number, more: About = {}, since = NOW - HOUR) =>
  task(title, { ...asking(asks, since), goesOn: { at: until, turnId: `t-${title}`, asks: [1] } }, more)
export const works = (title: string, more: About = {}) =>
  task(title, stands('works', { at: NOW }), { status: 'running', ...more })
export const over = (title: string, at = NOW, more: About = {}) => task(title, stands('done', { at }), more)

export const pull = (number: number, is: PullIs): TaskPull => ({
  ...{ number, is, at: NOW - HOUR, title: `Pull ${number}`, url: `https://github.com/acme/shop/pull/${number}` },
})

/** What a task asked at the end of an answer, before it went on. */
export const leftOf = ({ workspace, chat }: Task, asks: BotLeft['asks'], at = NOW - HOUR): BotLeft => ({
  ...{ workspaceId: workspace.id, chatId: chat.id, name: chat.title, project: 'ဆိုင်', asks, at },
})

export const goal = (title: string, ...tasks: Task[]): BotGoal => ({
  title,
  steps: tasks.map(({ workspace, chat }) => ({
    ...{ text: chat.title, done: false },
    task: {
      ...{ workspaceId: workspace.id, chatId: chat.id, name: chat.title, project: 'ဆိုင်', status: chat.status },
      ...{ led: true, detail: null, at: 0 },
    },
  })),
})

/** What the window shows of the engine with these tasks. `led`: the titles of those that Vecdo Bot leads. */
export function dataOf(tasks: Task[], led: readonly string[] = []): SidebarData {
  const bot: BotSide = {
    ...{ look: 'quiet', asks: 0, aside: 0, words: '', unread: false, everything: null, hides: null },
    led: led.map((title) => `w-${title}`),
  }
  return { ...NO_DATA, projects: PROJECTS, chats: tasks.map(({ chat }) => chat), bot }
}
