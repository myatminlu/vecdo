import { type Automation, type AutomationRun, type Chat, nextDue, type Project, type Schedule } from '@vecdo/protocol'
import type { Picked } from '../composer/choice.ts'
import { dayLabel } from '../decisions/plan.ts'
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

/** When it runs next, like "Next: tomorrow 9:00 am". Off, it says so. */
export function nextWords(automation: Pick<Automation, 'on' | 'since' | 'schedule'>, now = Date.now()): string {
  if (!automation.on) return 'Off'
  const next = nextDue(automation.schedule, Math.max(now, automation.since))
  return next === null ? 'No time' : `Next: ${dayWords(next, now)} ${timeOfDay(next)}`
}

/** How a run is, like the marks of the tasks in the sidebar, and `skipped` for a time that started nothing. */
export type RunState = 'running' | 'waiting' | 'finished' | 'failed' | 'stopped' | 'skipped'

/** How a run went: from its task while there is one, else what the engine said about it. */
export function runState(run: AutomationRun, chats: Chat[]): { state: RunState; words: string } {
  if (run.status === 'skipped') return { state: 'skipped', words: `Skipped: ${lower(run.reason ?? 'it was not due')}` }
  if (run.status === 'failed') return { state: 'failed', words: `Could not start: ${lower(run.reason ?? 'no reason')}` }
  if (run.status === 'starting') return { state: 'running', words: 'Starting' }
  const chat = chats.find(({ id }) => id === run.chatId)
  if (!chat) return { state: 'stopped', words: 'Its task was deleted' }
  switch (chat.status) {
    case 'new':
    case 'running':
      return { state: 'running', words: 'Working' }
    case 'waiting':
      return { state: 'waiting', words: 'Waits for you' }
    case 'finished':
      return { state: 'finished', words: 'Done' }
    case 'failed':
      return { state: 'failed', words: 'Stopped by a problem' }
    default:
      return { state: 'stopped', words: 'Stopped' }
  }
}

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1).replace(/\.$/, '')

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

/** What fills in a new automation from the page without automations. Plain work any project has. */
export const EXAMPLES: { name: string; schedule: Schedule; prompt: string }[] = [
  {
    name: 'Dependency check',
    schedule: { days: [1, 2, 3, 4, 5], times: ['09:00'] },
    prompt:
      'Check the dependencies for updates. Update the minor and patch versions, run the checks, and open a pull request. Ask me before a major version.',
  },
  {
    name: 'Weekly release notes',
    schedule: { days: [1], times: ['08:00'] },
    prompt: 'Write the release notes of last week from the pull requests that were merged.',
  },
  {
    name: 'Triage new issues',
    schedule: { days: [0, 1, 2, 3, 4, 5, 6], times: ['18:00'] },
    prompt:
      'Look at the issues opened today. Say which are bugs, which are urgent and why, and who should look at them.',
  },
]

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

/** What the editor of an automation holds while it is changed. */
export interface AutomationForm {
  name: string
  days: number[]
  times: string[]
  prompt: string
  projectId: string | null
  /** The branch each run starts from, `null` for the branch of the folder. */
  from: string | null
  /** The account, model and effort, `null` for what a new task starts with. */
  picked: Picked | null
}

/** The form of an automation, or of a new one: filled in with an example, in the folder used last. */
export function formOf(automation: Automation | null, example: number | null, projects: Project[]): AutomationForm {
  if (automation) {
    const { name, schedule, prompt, projectId, from, accountId, model, effort } = automation
    return { name, ...schedule, prompt, projectId, from, picked: { accountId, model, effort } }
  }
  const filled = example === null ? null : (EXAMPLES[example] ?? null)
  return {
    ...{ name: filled?.name ?? '', days: filled?.schedule.days ?? [1, 2, 3, 4, 5] },
    ...{ times: filled?.schedule.times ?? ['09:00'], prompt: filled?.prompt ?? '' },
    projectId: recentProjects(projects.filter(({ hiddenAt }) => hiddenAt === null))[0]?.id ?? null,
    ...{ from: null, picked: null },
  }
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
