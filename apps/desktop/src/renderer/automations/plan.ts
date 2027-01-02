import {
  type Account,
  type Automation,
  type AutomationMode,
  type AutomationRun,
  type AutomationTrigger,
  type Chat,
  GithubEvent,
  isPaused,
  type McpServer,
  type News,
  nextDue,
  type Project,
  type Schedule,
  type ServiceEvent,
} from '@vecdo/protocol'
import type { Picked } from '../composer/choice.ts'
import { dayLabel } from '../decisions/plan.ts'
import { type MarkIs, markOf, NAME_OF_MARK } from '../parts/task-marks.ts'
import { recentProjects } from '../shell/plan.ts'
import { timeOfDay } from '../task/transcript.ts'

// What the pages of Automations show, without React, so that tests can check it.

/** "today", "tomorrow", or like "Mon, Dec 14". */
export function dayWords(at: number, now = Date.now()): string {
  const day = (time: number) => new Date(time).toDateString()
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  if (day(at) === day(now)) return 'today'
  if (day(at) === tomorrow.toDateString()) return 'tomorrow'
  return new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

/** What else decides whether an automation runs: whether everything is paused, and its account, `null` when that is gone. */
export interface RunsWith {
  held: boolean
  account: Pick<Account, 'pause'> | null
}

export const runsWith = (
  { accountId }: Pick<Automation, 'accountId'>,
  { pause, allAccounts }: { pause: { all: number | null }; allAccounts: Account[] },
): RunsWith => ({
  held: pause.all !== null,
  account: allAccounts.find(({ id }) => id === accountId) ?? null,
})

/**
 * When it runs next, like "Next: tomorrow 9:00 am", or that it looks for what is new, for one that waits for something to
 * happen. Never that where nothing would start then, or where Vecdo cannot look: it says why. Off, it says so.
 */
export function nextWords(
  automation: Pick<Automation, 'on' | 'since' | 'schedule' | 'blindSince'> & { trigger?: AutomationTrigger },
  now = Date.now(),
  { held, account }: Partial<RunsWith> = {},
): string {
  if (!automation.on) return 'Off'
  if (held) return 'Held while everything is paused'
  if (account === null) return 'Its account is gone'
  const isWatcher = automation.trigger !== undefined && automation.trigger.kind !== 'schedule'
  const next = isWatcher ? now : nextDue(automation.schedule, Math.max(now, automation.since))
  // A pause may be over by then.
  if (account && next !== null && isPaused(account, next)) return 'Its account is paused'
  if (isWatcher) {
    const { blindSince } = automation
    if (blindSince === undefined) return 'Looks every 15 minutes'
    const day = dayWords(blindSince, now)
    return `Could not look since ${day === 'today' ? '' : `${day} `}${timeOfDay(blindSince)}`
  }
  return next === null ? 'No time' : `Next: ${dayWords(next, now)} ${timeOfDay(next)}`
}

/** How a run is: the mark of its task in the sidebar, and `skipped` for a time that started nothing. */
export type RunState = MarkIs | 'skipped'

/** How a run went: from its task while there is one, else what the engine said about it. */
export function runState(run: AutomationRun, chats: Chat[]): { state: RunState; words: string } {
  if (run.status === 'skipped') return { state: 'skipped', words: `Skipped: ${lower(run.reason ?? 'it was not due')}` }
  // Its agent found nothing to do, and Vecdo put the task away.
  if (run.nothing) return { state: 'done', words: 'Nothing new' }
  if (run.status === 'failed')
    return { state: 'problem', words: `Could not start: ${lower(run.reason ?? 'no reason')}` }
  if (run.status === 'starting') return { state: 'works', words: 'Starting' }
  const chat = chats.find(({ id }) => id === run.chatId)
  if (!chat) return { state: 'stopped', words: 'Its task was deleted' }
  const mark = markOf(chat)
  // The agent of a run begins at once.
  const state = mark === 'new' ? 'works' : mark
  return { state, words: NAME_OF_MARK[state] }
}

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1).replace(/\.$/, '')

/** What started a run, in a few words: the first thing that was new, and how many more. */
export function newsWords(news: readonly Pick<News, 'title'>[]): string {
  const [first] = news
  if (!first) return ''
  return news.length === 1 ? first.title : `${first.title} and ${news.length - 1} more`
}

/** When a run was, like "9:00 am", and when it started later because the computer slept, "9:00 am, ran 10:42 am". */
export function runTime(run: AutomationRun): string {
  if (run.dueAt === null) return `${timeOfDay(run.createdAt)}, run now`
  const late = run.createdAt - run.dueAt > 5 * 60_000
  return late ? `${timeOfDay(run.dueAt)}, ran ${timeOfDay(run.createdAt)}` : timeOfDay(run.dueAt)
}

/** The runs of the automations by day, the newest first, each with its automation. */
export function runsByDay(
  runs: (AutomationRun & { automation: Automation })[],
  now = Date.now(),
): { day: string; runs: (AutomationRun & { automation: Automation })[] }[] {
  const days: { day: string; runs: (AutomationRun & { automation: Automation })[] }[] = []
  for (const run of runs.toSorted((a, b) => b.createdAt - a.createdAt)) {
    const day = dayLabel(run.dueAt ?? run.createdAt, now)
    const last = days.at(-1)
    if (last?.day === day) last.runs.push(run)
    else days.push({ day, runs: [run] })
  }
  return days
}

/** What the runs of an automation may do, as the owner decided on 2026-12-09 (2A), in the words of the editor. */
export const MODES: { mode: AutomationMode; name: string; what: string }[] = [
  {
    mode: 'report',
    name: 'Report',
    what: 'Only reads. Its answer is in its chat. Tools that change something are refused.',
  },
  {
    mode: 'ask',
    name: 'Ask first',
    what: 'Prepares, and asks before what changes something, also with full permission: send, create, post. The Decider answers when you turned it on.',
  },
  {
    mode: 'code',
    name: 'Change code',
    what: 'On one branch of its own with one draft PR, updated until you merge it. The rest is as in Settings › When to ask.',
  },
]

export const modeName = (mode: AutomationMode) => MODES.find((one) => one.mode === mode)?.name ?? mode

/**
 * Work that people hand to automations most, from the research of 2026-12-09 ("automations-daily", tab 2): each fills in
 * a new automation. Those that start when something happens come with the watchers, so they are not there yet.
 */
export interface Recipe {
  name: string
  glyph: string
  /** A colour of the tokens, for its glyph. */
  colour: string
  /** Its times, or `null` for one that starts when something happens. */
  schedule: Schedule | null
  /** What happens that starts it, when it is not its times and Vecdo can look for it already. */
  trigger?: AutomationTrigger
  /** What starts it, in words. */
  when: string
  steps: string[]
  /** What it reads and writes, like "Gmail": an MCP server of Settings › MCP and skills, or GitHub through its CLI. */
  needs: string[]
  mode: AutomationMode
  /** It works on no code, so it lives in This computer. */
  computer: boolean
  prompt: string
}

const WEEKDAYS = [1, 2, 3, 4, 5]

export const RECIPES: Recipe[] = [
  {
    ...{ name: 'Inbox to zero', glyph: '@', colour: 'var(--status-running)', mode: 'ask', computer: true },
    ...{ schedule: { days: WEEKDAYS, times: ['08:00'] }, when: 'Every weekday at 8:00 am', needs: ['Gmail'] },
    steps: [
      'Read the new email',
      'Sort it: bugs, customers, invoices, the rest',
      'Draft replies, which wait for my OK',
    ],
    prompt:
      'Read my new email. Sort it into bugs, customers, invoices and the rest. Draft replies for the customers; they wait for my OK.',
  },
  {
    ...{ name: 'Morning brief', glyph: '☀', colour: 'var(--status-progress)', mode: 'report', computer: true },
    ...{ schedule: { days: WEEKDAYS, times: ['08:30'] }, when: 'Every weekday at 8:30 am' },
    needs: ['GitHub', 'Linear', 'Slack'],
    steps: ['What happened in GitHub, Linear and Slack', 'Email that needs me', 'One page: what to do first today'],
    prompt:
      'Tell me what happened since yesterday in GitHub, Linear and Slack, and which email needs me. One page: what to do first today.',
  },
  {
    ...{ name: 'Dependencies and security', glyph: '↑', colour: 'var(--status-other)', mode: 'code', computer: false },
    ...{ schedule: { days: [1], times: ['09:00'] }, when: 'Every Monday at 9:00 am', needs: ['GitHub'] },
    steps: ['Update minor and patch versions', 'Run the checks', 'One draft PR; ask me about major versions'],
    prompt:
      'Update the minor and patch versions of the dependencies and run the checks. Keep it in one draft pull request, and ask me before a major version.',
  },
  {
    ...{ name: 'Weekly release notes', glyph: '✎', colour: 'var(--status-done)', mode: 'report', computer: false },
    ...{ schedule: { days: [1], times: ['08:00'] }, when: 'Every Monday at 8:00 am', needs: ['GitHub'] },
    steps: ['The pull requests merged last week', 'What changed for the users', 'Release notes for me to post'],
    prompt: 'Write the release notes of last week from the pull requests that were merged.',
  },
  {
    ...{ name: 'Triage new issues', glyph: '#', colour: 'var(--text-soft)', mode: 'report', computer: false },
    ...{ schedule: { days: [0, ...WEEKDAYS, 6], times: ['18:00'] }, when: 'Every day at 6:00 pm', needs: ['GitHub'] },
    steps: ['The issues opened today', 'Bugs, urgent ones and why', 'Who should look at them'],
    prompt:
      'Look at the issues opened today. Say which are bugs, which are urgent and why, and who should look at them.',
  },
  {
    ...{ name: 'Fix new Sentry errors', glyph: 'S', colour: 'var(--status-danger)', mode: 'code', computer: false },
    ...{ schedule: null, when: 'When Sentry has a new error', needs: ['Sentry', 'GitHub'] },
    trigger: { kind: 'service', serverId: '', event: 'sentryNewIssue', where: null },
    steps: [
      'Find the cause in the code',
      'Fix it on the branch of this automation, with a test',
      'Open or update one draft PR',
    ],
    prompt:
      'Find the cause of the error in the code. Fix it with a test, on the branch of this automation, and open or update one draft pull request. Tell me what it was.',
  },
  {
    ...{ name: 'CI failed on main', glyph: '✕', colour: 'var(--status-waiting)', mode: 'code', computer: false },
    ...{ schedule: null, when: 'When CI fails on main in GitHub', needs: ['GitHub'] },
    trigger: { kind: 'github', event: 'checkFailed', branch: null, label: null },
    steps: [
      'Read the log of the failed job',
      'Find the commit and the cause',
      'Fix it in one draft PR, or tell me why not',
    ],
    prompt:
      'Read the log of the failed job and find the commit and the cause. Fix it in one draft pull request, or tell me why not.',
  },
  {
    ...{ name: 'Bug report by email', glyph: '!', colour: 'var(--status-other)', mode: 'ask', computer: true },
    ...{ schedule: null, when: 'When an email says something is broken', needs: ['Gmail', 'Linear'] },
    trigger: { kind: 'service', serverId: '', event: 'gmailNewMail', where: 'broken OR error OR bug' },
    steps: [
      'Check whether it is known',
      'Make an issue in GitHub or Linear, after asking',
      'Draft a reply to the customer',
    ],
    prompt:
      'Check whether the bug is known. Make an issue for it in GitHub or Linear, and draft a reply to the customer.',
  },
  {
    ...{ name: 'Before each meeting', glyph: '▤', colour: 'var(--status-done)', mode: 'report', computer: true },
    ...{ schedule: null, when: '30 minutes before an event in my calendar', needs: ['Calendar', 'Gmail'] },
    trigger: { kind: 'service', serverId: '', event: 'calendarSoon', where: null },
    steps: ['Who comes, and what we last wrote', 'Open issues and PRs about it', 'A short brief, and a notification'],
    prompt:
      'Who comes, and what did we last write to each other? Which open issues and pull requests are about it? Give me a short brief.',
  },
  {
    ...{ name: 'Reviews asked of me', glyph: '◎', colour: 'var(--status-info)', mode: 'report', computer: false },
    ...{ schedule: null, when: 'When someone asks me to review a PR', needs: ['GitHub'] },
    trigger: { kind: 'github', event: 'reviewRequested', branch: null, label: null },
    steps: ['Read the PR and its checks', 'Write review notes for me, not posted', 'Tell me what matters most'],
    prompt:
      'Read the pull request and its checks. Write review notes for me without posting them, and tell me what matters most.',
  },
  {
    ...{ name: 'Look after my PRs', glyph: '↺', colour: 'var(--status-done)', mode: 'ask', computer: false },
    ...{ schedule: null, when: 'When a review comment or a failed check lands on my PR', needs: ['GitHub'] },
    trigger: { kind: 'github', event: 'myPullRequests', branch: null, label: null },
    steps: ['Read the comment or the log', 'Fix it on the branch of that PR', 'Push and answer, after asking'],
    prompt: 'Read the comment or the log. Fix it on the branch of that pull request, then push and answer.',
  },
  {
    ...{ name: 'Issue to PR', glyph: '#', colour: 'var(--text-soft)', mode: 'code', computer: false },
    ...{ schedule: null, when: 'When an issue gets the label "vecdo" in GitHub', needs: ['GitHub'] },
    trigger: { kind: 'github', event: 'issueLabeled', branch: null, label: 'vecdo' },
    steps: ['Read the issue and the code it is about', 'Build it with tests', 'One draft PR, linked in the issue'],
    prompt:
      'Read the issue and the code it is about. Build it with tests, in one draft pull request linked in the issue.',
  },
]

/**
 * Whether what a recipe needs is there: an MCP server of that name in Settings › MCP and skills. GitHub is reached
 * through its CLI, which every task has.
 */
export function hasConnection(need: string, servers: readonly Pick<McpServer, 'name'>[]): boolean {
  const name = need.toLowerCase()
  return name === 'github' || servers.some((server) => server.name.toLowerCase().includes(name))
}

/**
 * The answers of the user in the runs of an automation, from the page Vecdo writes of them, like "Dec 9, 09:12,
 * Inbox to zero dec 9: Which mail is a bug? Only reports", the newest first.
 */
export function decidedLines(page: string): string[] {
  return page
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).replaceAll('**', '').trim())
    .reverse()
}

/** This computer, the place of automations without code, once Vecdo has made it. */
export function computerOf(projects: readonly Project[]): Project | null {
  return projects.find(({ computer }) => computer) ?? null
}

/**
 * A time that the user typed, like "9", "9:30", "9am", "6:30 pm" or "18:00", as a schedule writes it ("09:00"). `null`
 * when it is no time of a day.
 */
export function parseTime(text: string): string | null {
  const found = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a|p)?\s*$/i.exec(text)
  if (!found) return null
  let hours = Number(found[1])
  const minutes = Number(found[2] ?? 0)
  const half = found[3]?.toLowerCase().charAt(0)
  if (minutes > 59) return null
  if (half) {
    if (hours < 1 || hours > 12) return null
    hours = (hours % 12) + (half === 'p' ? 12 : 0)
  }
  if (hours > 23) return null
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

/** The days of the editor, Monday first, with what `Date.getDay` calls them. */
export const WEEK = [
  { day: 1, letter: 'M', name: 'Monday' },
  { day: 2, letter: 'T', name: 'Tuesday' },
  { day: 3, letter: 'W', name: 'Wednesday' },
  { day: 4, letter: 'T', name: 'Thursday' },
  { day: 5, letter: 'F', name: 'Friday' },
  { day: 6, letter: 'S', name: 'Saturday' },
  { day: 0, letter: 'S', name: 'Sunday' },
]

/** A day turned on or off. The last day stays, because a schedule needs one. */
export function toggleDay(days: readonly number[], day: number): number[] {
  if (!days.includes(day)) return [...days, day].toSorted((a, b) => a - b)
  return days.length === 1 ? [...days] : days.filter((other) => other !== day)
}

/**
 * The services that an automation can wait for, by the MCP server that the user added for each in Settings › MCP and
 * skills: its events, what fills in its place, and how its server is found by its name.
 */
export const SERVICES: {
  name: string
  glyph: string
  colour: string
  events: ServiceEvent[]
  /** What the place of each event is, as a hint in its field. `null`: it has none. */
  where: Partial<Record<ServiceEvent, string>>
  server: RegExp
  /** Its server signs in only with an OAuth client of the user's own, which comes with the next update. */
  soon?: true
}[] = [
  {
    ...{ name: 'Sentry', glyph: 'S', colour: 'var(--status-danger)', events: ['sentryNewIssue'] },
    ...{ where: { sentryNewIssue: 'organization/project' }, server: /sentry/i },
  },
  {
    ...{ name: 'Linear', glyph: 'L', colour: 'var(--status-info)', events: ['linearAssigned', 'linearLabeled'] },
    ...{ where: { linearAssigned: 'Team, or every team', linearLabeled: 'The label' }, server: /linear/i },
  },
  {
    ...{ name: 'Gmail', glyph: '@', colour: 'var(--status-running)', events: ['gmailNewMail'] },
    ...{ where: { gmailNewMail: 'A search, like from:@customer.com' }, server: /gmail|mail/i, soon: true },
  },
  {
    ...{ name: 'Google Calendar', glyph: '▤', colour: 'var(--status-done)', events: ['calendarSoon'] },
    ...{ where: {}, server: /calendar/i, soon: true },
  },
]

/** What happens, in the chip after the name of its service: "Sentry · has a new error". */
export const EVENT_CHIPS: Record<ServiceEvent, string> = {
  sentryNewIssue: 'has a new error',
  linearAssigned: 'an issue is assigned to me',
  linearLabeled: 'an issue gets a label',
  gmailNewMail: 'new mail comes',
  calendarSoon: 'an event starts in 30 minutes',
}

/** The service of an event. Each event belongs to one. */
export function serviceOf(event: ServiceEvent): (typeof SERVICES)[number] {
  const found = SERVICES.find(({ events }) => events.includes(event))
  if (!found) throw new Error(`No service has the event ${event}`)
  return found
}

/** The MCP server of a service that the user added, found by its name, like "sentry" or "Sentry MCP". */
export function serverFor(event: ServiceEvent, servers: readonly Pick<McpServer, 'id' | 'name'>[]): string {
  return servers.find(({ name }) => serviceOf(event).server.test(name))?.id ?? ''
}

/** What "When something happens" starts with: a check that fails on the main branch. */
export const GITHUB_FIRST: AutomationTrigger = { kind: 'github', event: 'checkFailed', branch: null, label: null }

/** What can happen in GitHub, in the order of the menu. */
export const GITHUB_EVENTS = GithubEvent.options

/** Whether a recipe can be used already: on its times, or with a watcher that Vecdo has. */
export const canUse = (recipe: Recipe) =>
  recipe.schedule !== null ||
  (recipe.trigger !== undefined && (recipe.trigger.kind !== 'service' || !serviceOf(recipe.trigger.event).soon))

/** What the editor of an automation holds while it is changed. */
export interface AutomationForm {
  name: string
  days: number[]
  times: string[]
  /** What starts its runs: its times, or something that happens. */
  trigger: AutomationTrigger
  prompt: string
  mode: AutomationMode
  projectId: string | null
  /** Its runs work in This computer, which Vecdo makes when it is saved, when it is not there yet. */
  computer: boolean
  /** The branch each run starts from, `null` for the branch of the folder. */
  from: string | null
  /** The account, model and effort, `null` for what a new task starts with. */
  picked: Picked | null
}

/**
 * The form of an automation, or of a new one: filled in with a recipe that has times, in the folder used last, or in
 * This computer for one without code. One that changes code needs a folder with git.
 */
export function formOf(
  automation: Automation | null,
  recipe: number | null,
  projects: Project[],
  servers: readonly Pick<McpServer, 'id' | 'name'>[] = [],
): AutomationForm {
  if (automation) {
    const { name, schedule, trigger, prompt, mode, projectId, from, accountId, model, effort } = automation
    const picked = { accountId, model, effort }
    return { name, ...schedule, trigger, prompt, mode, projectId, computer: false, from, picked }
  }
  const filled = recipe === null ? null : (RECIPES[recipe] ?? null)
  const shown = recentProjects(projects.filter(({ hiddenAt }) => hiddenAt === null))
  const computer = filled?.computer ?? false
  const needsGit = filled?.mode === 'code' || filled?.trigger?.kind === 'github'
  const place = computer ? computerOf(projects) : ((needsGit ? shown.find(({ git }) => git) : shown[0]) ?? null)
  return {
    ...{ name: filled?.name ?? '', days: filled?.schedule?.days ?? [1, 2, 3, 4, 5] },
    ...{ times: filled?.schedule?.times ?? ['09:00'], trigger: withServer(filled?.trigger, servers) },
    ...{ prompt: filled?.prompt ?? '', mode: filled?.mode ?? 'ask' },
    ...{ projectId: place?.id ?? null, computer: computer && place === null, from: null, picked: null },
  }
}

/** The trigger of a recipe, with the MCP server of its service when the user has added one. */
function withServer(
  trigger: AutomationTrigger | undefined,
  servers: readonly Pick<McpServer, 'id' | 'name'>[],
): AutomationTrigger {
  if (!trigger) return { kind: 'schedule' }
  return trigger.kind === 'service' ? { ...trigger, serverId: serverFor(trigger.event, servers) } : trigger
}

/** Whether nothing was changed, so that there is nothing to save. */
export function sameForm(a: AutomationForm, b: AutomationForm): boolean {
  const plain = (form: AutomationForm) =>
    JSON.stringify({
      ...form,
      name: form.name.trim(),
      prompt: form.prompt.trim(),
      days: form.days.toSorted((x, y) => x - y),
      times: form.times.toSorted(),
    })
  return plain(a) === plain(b)
}
