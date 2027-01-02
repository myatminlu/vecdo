import { type FullAccess, named, staysWords } from './full-access.ts'
import type { PassedBy, Project, Settings } from './index.ts'

// Full permission, as the owner decided on 2026-12-25: agents work until they are done, no permission holds them up, and
// the user is told the risk once, in plain words, instead of being asked at each step. Whether it is on in a project is
// worked out here for the engine and the apps, and here are its words, so that the app and the terminal say the same.
// What it lets through and what it leaves out is the engine's (full-permission.ts there).

/**
 * What the settings say for every project. `null`: nobody has said anything about it yet, so agents ask until an app of the
 * user opens, which turns it on and tells them (`permission.begin`). An older engine says nothing.
 */
export interface PermissionOfAll {
  fullPermission?: boolean | null | undefined
}

/** What one project says for itself. `null`: as in the settings. */
export interface PermissionOfOne {
  computer: boolean
  fullPermission?: boolean | null | undefined
}

/**
 * What a project says itself counts first. One that says nothing is as in the settings, but for This computer: what is
 * deleted there belongs to the user and to no task, so only its own word turns it on there.
 */
export const hasFullPermission = (settings: PermissionOfAll | null, project: PermissionOfOne): boolean =>
  project.fullPermission ?? (!project.computer && settings?.fullPermission === true)

/** The name of it, everywhere the same, and of what it is without it. */
export const FULL_PERMISSION = 'Full permission'
export const ASK_ME_FIRST = 'Ask me first'

/** What each of the two is, under its name. */
export const FULL_PERMISSION_IS = 'Agents never stop for a permission. They work until they are done.'
export const ASK_ME_FIRST_IS = 'Agents stop and wait for you before what cannot be undone.'

/** The risk, told before it takes effect and as long as it is on. */
export const FULL_PERMISSION_RISK = {
  lead: 'Nobody looks at a step before it runs.',
  text: 'An agent can make a mistake, or a page, an issue or a file that it reads can talk it into something. It could spoil the work of its task, send out your code or another file that it can read, or use the tools and the sites where you are signed in.',
}

/** What still holds an agent back, whatever it is talked into, and where that ends. */
export const STILL_GUARDED =
  'In the data guard its commands still cannot change your other files, nor read the files of your passwords and keys, and what the guard blocks is left out. But Vecdo does not see what a script hides: it could also push, merge or publish with the tools that are signed in as you.'

/** Four names at most, or three and how many more there are. */
export const namesOf = (projects: readonly Pick<Project, 'name'>[]): string =>
  named(
    projects.map(({ name }) => name),
    4,
  )

/**
 * The projects with Full access, by their names, for the notice of the risk: nothing guards their agents, and the user let
 * them push, merge, deploy and publish there already, which full permission does not take back, but for what they keep for
 * themselves (`fullAccess`). Nor does it hold back there what pays, as it does elsewhere. Empty when there are none.
 */
export function unguardedWords(
  projects: readonly Pick<Project, 'name' | 'access' | 'computer'>[],
  fullAccess?: FullAccess,
): string {
  const open = projects.filter(({ access, computer }) => access === 'full' && !computer)
  if (open.length === 0) return ''
  const says = `Projects with Full access have no data guard, and you let agents merge, deploy and publish there: ${namesOf(open)}. Nothing holds back what pays there either.`
  return [says, staysWords(fullAccess, null)].filter(Boolean).join(' ')
}

/**
 * What becomes of what nobody can undo, as the owner asked on 2026-12-26: nothing waits on a list for a press. Their own
 * words let it happen, and else it is left out.
 */
export const LEFT_OUT_THEN =
  'What cannot be undone happens only when you asked for it in your own words: production, releases, the main branch, and deleting what Vecdo cannot keep first. Else it is left out, the agent goes on with the rest, and Vecdo shows you the step once, with why. Mostly a “yes” is enough then. There is nothing to press. Passwords, sign-ins and money stay yours.'

/**
 * What of it is done all the same, because the user does not want to be asked about it either way, like before a deploy
 * (`Settings.askBefore`), but for what they keep for themselves (`fullAccess`). Empty when they do.
 */
export function doneAnyway(
  { push, publish }: Pick<Settings['askBefore'], 'push' | 'publish'>,
  fullAccess?: FullAccess,
): string {
  const off = [push ? '' : 'pushing to main, merging and deploying', publish ? '' : 'publishing'].filter(Boolean)
  const but = staysWords(fullAccess, null) ? ', but for what stays yours in Settings › When to ask' : ''
  return off.length === 0
    ? ''
    : `You turned off being asked before ${off.join(' and before ')}, so agents do that too${but}.`
}

/**
 * How long a question of an agent waits with full permission, when the user never chose how long: a question about the
 * work is no permission, but it holds a task up as long.
 */
export const GO_ON_AFTER = 15

/** What turning it on for every project asks of the engine (`settings.set`). */
export const turningOn = ({ answerAfter }: Pick<Settings, 'answerAfter'>): Partial<Settings> =>
  answerAfter === null ? { fullPermission: true, answerAfter: GO_ON_AFTER } : { fullPermission: true }

/**
 * What an app asks when it turns full permission on by itself, once, in a Vecdo that has it from an update
 * (`permission.begin`). A time for questions that the user chose stays.
 */
export const beginning = ({ answerAfter }: Pick<Settings, 'answerAfter'>): { answerAfter?: number } =>
  answerAfter === null ? { answerAfter: GO_ON_AFTER } : {}

/** What the user reads then, once, in the app and in a terminal that stands in for it. */
export const ON_NOW = {
  title: 'Full permission is on now',
  lead: 'With this update agents work without asking you. They run scripts, delete temporary files and push their own branch by themselves, until they are done.',
  notAsked: {
    lead: 'Not asked any more:',
    text: 'commands, scripts and installs, changing and deleting files, pushing a branch, pull requests, tools and sites. Vecdo keeps files and git history first where it can, with Undo for 7 days.',
  },
  words: {
    lead: 'Only when you write it yourself:',
    text: 'production, releases, the main branch, and deleting what nothing brings back. Else it is left out, the agent goes on, and Vecdo shows you the step once, with why. Mostly a “yes” is enough then.',
  },
  yours: {
    lead: 'Still yours:',
    text: 'passwords, sign-ins and money. This computer still asks you, and so does each project and automation that you set to ask first.',
  },
  nothingRan: 'Nothing that waited for you has run by this.',
} as const

/** The tasks that still ask, because a permission waited there for the user when it was turned on. Empty when none does. */
export function stillAsking(tasks: number): string {
  if (tasks === 0) return ''
  const [which, them] = tasks === 1 ? ['One task still asks', 'it goes'] : [`${tasks} tasks still ask`, 'they go']
  return `${which} you first, because something waited there for your answer. Once you answer or write there, ${them} on like the others.`
}

/** When it takes effect, for what the user can still answer themselves before (`Decisions.judgeAgain` of the engine). */
export const AT_ONCE =
  'It counts at once: what waits for you now goes on too, or is left out. Nothing of what is set aside for you runs by this.'

/**
 * What a question at the end of an answer is about that waits for the user however long that takes, at every level: also
 * where agents need nobody for that step itself, like for a merge with Full access (`late-asks.ts` of the engine).
 */
export const WAITS_FOR_YOU = 'money, a merge, a release, or what is deleted for good or sent to people'

/** What becomes of the questions of agents once it is on, in the middle of their work and at the end of an answer. */
export const questionsThen = ({ answerAfter }: Pick<Settings, 'answerAfter'>): string =>
  `Agents ask only what they cannot find out themselves. When you do not answer within ${answerAfter ?? GO_ON_AFTER} minutes, they go on with what they recommend, or decide it themselves in the middle of their work. That is no permission. At the end of an answer a question about ${WAITS_FOR_YOU} waits for you.`

/** The answer to Vecdo's own question about checks that still fail, which it gives itself when nobody does in time. */
export const LEAVE_IT = 'Stop and leave it as it is'

/** Why nobody was asked, in the log of what was done (`Passed`). */
export const PASSED_WHY: Record<PassedBy, string> = {
  fullPermission: 'Full permission is on',
  words: 'You asked for it',
  fullAccess: 'The project has Full access',
  always: 'You always allow it in this project',
  task: 'You allowed it for this task',
  bypass: 'You allowed everything in this task',
  guard: 'The data guard held it',
  settings: 'You do not want to be asked about it',
  kept: 'Vecdo kept first what went',
  here: 'It is data of this computer',
  green: 'Vecdo merged it itself, as all of it was green',
  budget: 'It is within the budget that you set for the API key',
  read: 'An AI read all that it runs, and found nothing that only you decide',
  looks: 'It only looks',
  own: 'It takes away only what the same task made there a moment ago',
  left: 'The task had left it running, and nobody used it',
}

/**
 * What the user had written that asked for a step. `wordsTo`: what of an agent that answers, like its question, which is
 * always told apart, because nobody shall read as words of the user what they did not write.
 */
export interface SaidSo {
  words?: string | undefined
  wordsTo?: string | undefined
}

/** The same for one step, with the words of the user that asked for it. */
export const passedWhy = ({ by, ...said }: { by: PassedBy } & SaidSo): string =>
  by === 'words' && said.words ? `${PASSED_WHY.words}: ${saidInQuotes(said)}` : PASSED_WHY[by]

/** What the user wrote in quotes, with what it answers, each on one line and not longer than a sentence or two. */
export function saidInQuotes({ words = '', wordsTo }: SaidSo): string {
  return `“${inOneLine(words)}”${wordsTo ? `, to “${inOneLine(wordsTo)}”` : ''}`
}

function inOneLine(text: string): string {
  const said = nameWithHiddenShown(text.replace(/\s+/g, ' ').trim())
  return said.length > 160 ? `${said.slice(0, 160).trimEnd()}…` : said
}

/** What the user reads at the end of a turn, where all of it is listed or named. */
export const doneWords = (count: number): string => `Done without asking · ${count}`

/**
 * A command as it really is, for whoever reads what was done or decides about it: what a screen does not show, what moves
 * its cursor and what turns the words around is written out, like `\u{202e}`, so that no command looks like another one.
 * But what joins or parts the letters of a language like Burmese, or makes a picture of an emoji, after such a letter.
 */
export const withHiddenShown = (text: string): string =>
  text
    .replaceAll('\r\n', '\n')
    .replace(/[\p{Cc}\p{Cf}\p{Bidi_Control}\p{Default_Ignorable_Code_Point}]/gu, (one, at: number, whole: string) => {
      if (one === '\n' || one === '\t') return one
      if (/\u200b|\u200c|\u200d|\ufe0f/.test(one) && whole.charCodeAt(at - 1) > 0xff) return one
      return `\\u{${(one.codePointAt(0) ?? 0).toString(16)}}`
    })

/** The same of a name or a title, which is one line. */
export const nameWithHiddenShown = (text: string): string => withHiddenShown(text).replace(/\s+/g, ' ')
