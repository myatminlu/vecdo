import type { PassedBy, Project, Settings } from './index.ts'

// Full permission, as the owner decided on 2026-12-25: agents work until they are done, no permission holds them up, and
// the user is told the risk once, in plain words, instead of being asked at each step. Whether it is on in a project is
// worked out here for the engine and the apps, and here are its words, so that the app and the terminal say the same.
// What it lets through and what it leaves out is the engine's (full-permission.ts there).

/** What the settings say for every project. `null`: the user was not told the risk yet. An older engine says nothing. */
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

/**
 * The systems on which a new Vecdo asks first until the user chooses otherwise, by the names that Node has for them.
 * Windows stays here until what agents run there in its own shells was tried on a real Windows with full permission:
 * then this one line goes, and the first launch has it chosen there too.
 */
const ASKS_AT_FIRST: readonly string[] = ['win32']
/** Whether full permission is chosen on the first launch of a new Vecdo. An app that does not say its system has it. */
export const isOnAtFirst = (platform: string | undefined): boolean => !ASKS_AT_FIRST.includes(platform ?? '')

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
  'In the data guard its commands still cannot change your other files, nor read the files of your passwords and keys, and what the guard blocks is left out. But Vecdo does not see what a script hides: it could also push, merge or publish with the logins of your tools.'

/** Three names at most, and how many more there are. */
export function namesOf(projects: readonly Pick<Project, 'name'>[]): string {
  const names = projects.map(({ name }) => name)
  return names.length <= 4 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
}

/**
 * The projects with Full access, by their names, for the notice of the risk: nothing guards their agents, and the user let
 * them push, merge, deploy and publish there already, which full permission does not take back. Empty when there are none.
 */
export function unguardedWords(projects: readonly Pick<Project, 'name' | 'access' | 'computer'>[]): string {
  const open = projects.filter(({ access, computer }) => access === 'full' && !computer)
  return open.length === 0
    ? ''
    : `Projects with Full access have no data guard, and you let agents merge, deploy and publish there: ${namesOf(open)}.`
}

/**
 * What becomes of what nobody can undo, as the owner asked on 2026-12-26: nothing waits on a list for a press. Their own
 * words let it happen, and else it is left out.
 */
export const LEFT_OUT_THEN =
  'What cannot be undone happens only when you asked for it in your own words: production, releases, the main branch, and deleting what Vecdo cannot keep first. Else the agent leaves it out, goes on with the rest and tells you at the end. There is nothing to press. Passwords, sign-ins and money stay yours.'

/**
 * What of it is done all the same, because the user does not want to be asked about it either way, like before a deploy
 * (`Settings.askBefore`). Empty when they do.
 */
export function doneAnyway({ push, publish }: Pick<Settings['askBefore'], 'push' | 'publish'>): string {
  const off = [push ? '' : 'pushing to main, merging and deploying', publish ? '' : 'publishing'].filter(Boolean)
  return off.length === 0 ? '' : `You turned off being asked before ${off.join(' and before ')}, so agents do that too.`
}

/**
 * How long a question of an agent waits with full permission, when the user never chose how long: a question about the
 * work is no permission, but it holds a task up as long.
 */
export const GO_ON_AFTER = 15

/** What turning it on for every project asks of the engine (`settings.set`). */
export const turningOn = ({ answerAfter }: Pick<Settings, 'answerAfter'>): Partial<Settings> =>
  answerAfter === null ? { fullPermission: true, answerAfter: GO_ON_AFTER } : { fullPermission: true }

/** When it takes effect, for what the user can still answer themselves before (`Decisions.judgeAgain` of the engine). */
export const AT_ONCE =
  'It counts at once: what waits for you now goes on too, or is left out. Nothing of what is set aside for you runs by this.'

/** What becomes of the questions of agents once it is on. */
export const questionsThen = ({ answerAfter }: Pick<Settings, 'answerAfter'>): string =>
  `Agents ask only what they cannot find out themselves. When you do not answer within ${answerAfter ?? GO_ON_AFTER} minutes, they go on with what they recommend, or decide it themselves.`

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
}

/** The same for one step, with the words of the user that asked for it, on one line and not longer than a sentence or two. */
export function passedWhy({ by, words }: { by: PassedBy; words?: string | undefined }): string {
  if (by !== 'words' || !words) return PASSED_WHY[by]
  const said = nameWithHiddenShown(words.replace(/\s+/g, ' ').trim())
  return `${PASSED_WHY.words}: “${said.length > 160 ? `${said.slice(0, 160).trimEnd()}…` : said}”`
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
