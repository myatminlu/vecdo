import {
  nameWithHiddenShown,
  type Passed,
  type Project,
  passedWhy,
  taskName,
  type Workspace,
  withHiddenShown,
} from '@vecdo/protocol'
import { doneTitle } from './done.ts'
import { bold, dim } from './print.ts'

// What agents did without asking, for the terminal, as the owner asked on 2026-12-25: what matters to them is that they
// can follow afterwards what was done. The engine writes it (`Passed`), also without full permission.

/** What `vecdo log` shows at first, the newest of them. `--all` shows everything. */
export const LOG_ROWS = 50
/** So many lines of a long command are shown. `--json` has all of it. */
const COMMAND_LINES = 8

/** Whose steps they are: the names of the projects and the tasks. */
export interface Names {
  projects: readonly Pick<Project, 'id' | 'name'>[]
  workspaces: readonly Workspace[]
}

const nameOf = ({ projectId, workspaceId }: Passed, { projects, workspaces }: Names) => {
  const workspace = workspaces.find(({ id }) => id === workspaceId)
  return {
    project: projects.find(({ id }) => id === projectId)?.name ?? null,
    task: workspace ? taskName(workspace) : null,
  }
}

/** The log for a person, the newest last, so that it stands right above the prompt. */
export function describeLog(passed: readonly Passed[], names: Names, now = Date.now()): string[] {
  let day = ''
  return passed
    .toSorted((a, b) => a.at - b.at)
    .flatMap((step) => {
      const { project, task } = nameOf(step, names)
      const facts = [
        passedWhy(step),
        step.folder ? `ran in ${nameWithHiddenShown(step.folder)}` : '',
        step.unread ? 'Vecdo could not read all of it first' : '',
        step.backupId ? 'kept first, Undo is in the app' : '',
      ]
      const lines = withHiddenShown(step.detail ?? '')
        .trim()
        .split('\n')
      const more = lines.length - COMMAND_LINES
      const shown = more > 1 ? [...lines.slice(0, COMMAND_LINES), `… ${more} more lines, all with --json`] : lines
      const today = new Date(step.at).toDateString()
      const heading = today === day ? [] : [`${day ? '\n' : ''}${bold(dayWords(step.at, now))}`]
      day = today
      return [
        ...heading,
        `  ${dim(timeOf(step.at))}  ${bold(doneTitle(step.title))}  ${dim(nameWithHiddenShown([project, task].filter(Boolean).join(' · ')))}`,
        ...shown.filter((line) => line.trim() !== '').map((line) => `         ${line}`),
        `         ${dim(facts.filter(Boolean).join(' · '))}`,
      ]
    })
}

/**
 * The log for a program, like `jq` or `grep`: one line of JSON for each step, the newest last, with nothing left out. What
 * a terminal would take for an order, or not show, is there as JSON writes it, like \u009b.
 */
export const logAsJson = (passed: readonly Passed[], names: Names): string[] =>
  passed
    .toSorted((a, b) => a.at - b.at)
    .map((step) => {
      const { id, at, chatId, turnId, category, title, detail, folder, by, words, unread, backupId } = step
      const what = {
        title: doneTitle(title),
        category,
        command: detail,
        folder,
        why: by,
        words,
        unread: unread === true,
      }
      const ids = { backupId, id, chatId, turnId }
      return JSON.stringify({ at: new Date(at).toISOString(), ...nameOf(step, names), ...what, ...ids }).replace(
        /[\p{Cc}\p{Cf}]/gu,
        (one) =>
          one
            .split('')
            .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
            .join(''),
      )
    })

const timeOf = (at: number): string => new Date(at).toTimeString().slice(0, 5)

/** Like "Today" or "Thu 24 Dec 2026". */
function dayWords(at: number, now: number): string {
  const date = new Date(at)
  if (date.toDateString() === new Date(now).toDateString()) return 'Today'
  const [day, month, dayOfMonth, year] = date.toDateString().split(' ')
  return `${day} ${Number(dayOfMonth)} ${month} ${year}`
}
