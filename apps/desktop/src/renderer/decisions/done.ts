import { type Passed, passedWhy, withHiddenShown } from '@vecdo/protocol'
import { asideTitle } from '../bot/aside.ts'
import { withoutFolder } from '../task/transcript.ts'
import { dayLabel } from './plan.ts'

// The log of what agents did without asking the user, in words, as the owner asked on 2026-12-25: what matters to them is
// that they can follow afterwards what was done. The engine writes it (`Passed`), also without full permission. No React
// here, so that tests can check it.

/** What the chat and the log both know of one step. */
export type DoneStep = Pick<Passed, 'id' | 'category' | 'title' | 'detail' | 'by' | 'unread' | 'words' | 'wordsTo'> & {
  folder?: string | null | undefined
  backupId?: string | null | undefined
}

/** What was done, in the words of the question that it would have been, like "Delete files". */
export const doneTitle = asideTitle

/** Why nobody was asked, where it ran when that is not the folder of its task, and what Vecdo could not see. */
export const doneFacts = ({
  unread,
  folder,
  ...why
}: Pick<DoneStep, 'by' | 'words' | 'wordsTo' | 'unread' | 'folder'>): string =>
  [passedWhy(why), folder ? `ran in ${folder}` : '', unread ? 'Vecdo could not read all of it first' : '']
    .filter(Boolean)
    .join(' · ')

/** The command without the folder of its task, and its first line, which a row shows. */
export function doneCommand(detail: string | null, folder: string | null): { whole: string; first: string } | null {
  if (!detail?.trim()) return null
  const whole = withHiddenShown(withoutFolder(detail, folder))
  return { whole, first: whole.trimStart().split('\n')[0] ?? '' }
}

/** The rows of the log by day, the newest first. */
export function doneByDay(passed: readonly Passed[], now = Date.now()): { day: string; steps: Passed[] }[] {
  const days: { day: string; steps: Passed[] }[] = []
  for (const step of passed) {
    const day = dayLabel(step.at, now)
    const last = days.at(-1)
    if (last?.day === day) last.steps.push(step)
    else days.push({ day, steps: [step] })
  }
  return days
}

/** The log with rows that came since, or with older ones: each once, the newest first. */
export const withMore = (have: readonly Passed[], more: readonly Passed[]): Passed[] =>
  [...new Map([...have, ...more].map((step) => [step.id, step])).values()].toSorted((a, b) => b.at - a.at)

/**
 * What the log says while it has no rows: where nothing was done, so that a filter is never taken for an empty log.
 * `projects`: the names of those that it is filtered to.
 */
export function nothingDone({
  search,
  chat,
  projects,
}: {
  search: boolean
  chat: boolean
  projects: readonly string[]
}): string {
  const where = chat
    ? ' in this task'
    : projects.length > 1
      ? ` in these ${projects.length} projects`
      : projects.length === 1
        ? ` in ${projects[0]}`
        : ''
  if (search) return `Nothing that was done without asking${where} has these words.`
  if (where) return `Nothing was done without asking${where} yet.`
  return 'Nothing was done without asking yet. Each step that nobody is asked about comes here, with its command.'
}
