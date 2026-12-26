import { type BotAside, type BotLeftOut, type Decision, nameWithHiddenShown, withHiddenShown } from '@vecdo/protocol'
import { doneTitle } from './done.ts'
import { bold, dim } from './print.ts'

// What is set aside for the user, for the terminal: the steps that only they decide, while their agents go on with the
// rest. The engine says what is on the list and what an answer allows (let-do.ts there). In the app it is in the Decision
// Box, and only the app lets a task do one: a terminal only drops, but where no app is known, like on a server.

/** So many lines of a command are shown on the list. One alone shows all of it. */
const COMMAND_LINES = 8
const LEAST_LETTERS = 4

/**
 * The first letters of the id of each, as many as tell them all apart. No numbers: what comes on the list while the user
 * reads it would move them, and they would let another step pass than the one that they read.
 */
export function shortIds(list: readonly Pick<BotAside, 'decisionId'>[]): Map<string, string> {
  const ids = [...new Set(list.map(({ decisionId }) => decisionId))]
  let letters = LEAST_LETTERS
  while (new Set(ids.map((id) => id.slice(0, letters))).size < ids.length) letters++
  return new Map(ids.map((id) => [id, id.slice(0, letters)]))
}

/** The one that the user names by the first letters of its id. */
export function findAside(list: readonly BotAside[], name: string): BotAside {
  const found = name.length < LEAST_LETTERS ? [] : list.filter(({ decisionId }) => decisionId.startsWith(name))
  const [one] = found
  if (one && found.length === 1) return one
  throw new Error(
    found.length > 1
      ? `More than one begins with "${name}". Say more of its letters.`
      : `Nothing on the list begins with "${name}". See them: vecdo aside`,
  )
}

/** The list, the newest last, so that it stands right above the prompt. `lets`: whether the terminal can let one pass. */
export function describeAsides(list: readonly BotAside[], lets: boolean): string[] {
  if (list.length === 0) return ['Nothing is set aside for you.']
  const ids = shortIds(list)
  return [
    bold(`Set aside for you · ${list.length}`),
    dim('Nobody does this without you. The agents go on with the rest.'),
    ...list.toSorted((a, b) => a.at - b.at).flatMap((aside) => ['', ...one(aside, ids.get(aside.decisionId) ?? '')]),
    '',
    lets
      ? dim('Let its task do one, once, within a day: vecdo aside do <id>. Your no: vecdo aside drop <id>')
      : dim('Let its task do one in the app: Decision Box › Set aside. Your no: vecdo aside drop <id>'),
  ]
}

function one({ project, name, title, detail, cut, folder, why, times }: BotAside, id: string): string[] {
  const lines = linesOf(detail)
  const more = lines.length - COMMAND_LINES
  const shown = more > 1 ? lines.slice(0, COMMAND_LINES) : lines
  return [
    `${id}  ${bold(doneTitle(title))}  ${dim(plain([project, name].filter(Boolean).join(' · ')))}`,
    ...shown.map((line) => `      ${line}`),
    ...(more > 1 || cut ? [dim(`      … all of it: vecdo aside ${id}`)] : []),
    ...(folder ? [dim(`      It runs in ${plain(folder)}.`)] : []),
    dim(`      ${[times > 1 ? `wanted ${times} times` : '', plain(why ?? '')].filter(Boolean).join(' · ')}`),
  ].filter((line) => line.trim() !== '')
}

/** One with its whole command, and all that the engine says of it, as the user reads it before they let it pass. */
export function describeAside(aside: BotAside, decision: Decision | null): string[] {
  const { project, name, title, folder, also = [], consequence, backup, about, asks, why } = aside
  return [
    `${bold(doneTitle(title))}  ${dim(plain([project, name].filter(Boolean).join(' · ')))}`,
    ...linesOf(decision?.detail ?? aside.detail),
    ...[
      why ?? '',
      folder ? `It runs in ${folder}.` : '',
      also.length > 0 ? `Also in this command: ${also.map((each) => doneTitle(each.title)).join(' · ')}` : '',
      consequence ?? '',
      backup ? `${backup.kept ? 'Vecdo keeps it first.' : 'No backup.'} ${backup.text}`.trim() : '',
      about ? `Its agent says: ${about}` : '',
      asks ? 'Nothing is done by this alone: you are asked when its task comes to it.' : '',
    ]
      .filter(Boolean)
      // The words of others among them, like of an agent, never move the cursor or look like another line.
      .map((line) => dim(withHiddenShown(line))),
  ]
}

/**
 * What was left out with full permission, the newest last. Nothing of it can be pressed: it is done when they ask for it
 * in their own words, in the chat of its task. `lets`: whether what they write in a terminal counts for that.
 */
export function describeLeftOut(list: readonly BotLeftOut[], lets: boolean): string[] {
  if (list.length === 0) return []
  return [
    bold(`Left out this week · ${list.length}`),
    dim(
      `Nobody waits for it. It is done when you ask its task for it ${lets ? 'with: vecdo say <task>' : 'in the app'}.`,
    ),
    ...list
      .toSorted((a, b) => a.at - b.at)
      .map(({ project, name, title, why, times }) => {
        const more = [times > 1 ? `wanted ${times} times` : '', plain(why ?? '')].filter(Boolean).join(' · ')
        return `\n${bold(doneTitle(title))}  ${dim(plain([project, name].filter(Boolean).join(' · ')))}\n      ${dim(more)}`
      }),
  ]
}

/** One line for `vecdo decisions`, where nothing of it waits. */
export const asideNote = (count: number): string => `Set aside for you: ${count}. No agent waits for it. vecdo aside`

/** The same of what was left out. */
export const leftOutNote = (count: number): string => `Left out this week: ${count}. Nobody waits for it. vecdo aside`

const plain = nameWithHiddenShown
const linesOf = (detail: string | null): string[] => (detail ? withHiddenShown(detail).trim().split('\n') : [])
