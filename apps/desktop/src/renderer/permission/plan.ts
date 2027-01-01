import type { EngineClient } from '@vecdo/client'
import {
  ASK_ME_FIRST,
  doneAnyway,
  FULL_PERMISSION,
  GO_ON_AFTER,
  hasFullPermission,
  type Params,
  type Project,
  type Settings,
  staysList,
  staysWords,
  turningOn,
} from '@vecdo/protocol'
import type { EngineData } from '../state/engine-state.ts'

// Where the app shows full permission, and what each place says of a project, as the owner decided on 2026-12-25. The
// words that the terminal says too are in packages/protocol (permission.ts). No React here, so that tests can check it.

/** Whether the engine knows it. One from before it says nothing of it, and asks as it always did. */
export const knowsFullPermission = (settings: Pick<Settings, 'fullPermission'> | null): boolean =>
  settings?.fullPermission !== undefined

/**
 * Whether nobody has said anything about it yet: they have Vecdo from before it, so this app turns it on and tells them.
 * Also who added their accounts in the terminal, and so never saw the first launch, which asks the same before this
 * window opens.
 */
export const isToldNext = (settings: Pick<Settings, 'fullPermission'> | null): boolean =>
  settings !== null && settings.fullPermission === null

/** How it came that it is on, where nobody pressed anything, for the page of it. */
export const beganWords = (at: number): string =>
  `Vecdo turned it on with an update, on ${new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`

/** How it began, while the user has not closed the notice of it. The engine remembers that, for every app of theirs. */
export function toldNow(settings: Pick<Settings, 'fullPermission' | 'fullPermissionBegan'> | null) {
  const began = settings?.fullPermission === true ? settings.fullPermissionBegan : null
  return began && !began.told ? began : null
}

/**
 * Whether the agent of a chat works with full permission, as the engine has it (`Store.fullPermissionIn`): as its project
 * says, but never where an automation with "Ask first" started its task, or the one that split it off, nor where
 * something waited for the user when an update turned it on. Of an automation that was removed nobody knows it here, so
 * nothing says that it is on.
 */
export function isOnIn(
  chatId: string,
  data: Pick<EngineData, 'settings' | 'projects' | 'workspaces' | 'chats' | 'automations'>,
): boolean {
  const taskOf = (id: string | null) => {
    const chat = data.chats.find((one) => one.id === id)
    return chat && data.workspaces.find((one) => one.id === chat.workspaceId)
  }
  const task = taskOf(chatId)
  const project = data.projects.find(({ id }) => id === task?.projectId)
  if (!project || !hasFullPermission(data.settings, project)) return false
  if (project.fullPermission !== true && data.settings?.fullPermissionBegan?.asks.includes(chatId)) return false
  const seen = new Set<string>()
  for (let at = task; at && !seen.has(at.id); at = taskOf(at.leadChatId)) {
    seen.add(at.id)
    const { automationId } = at
    if (automationId && (data.automations.find(({ id }) => id === automationId)?.mode ?? 'ask') === 'ask') return false
  }
  return true
}

/**
 * How much agents do by themselves in every project, as one choice: `ask`, `full` permission, and Full `access`, which is
 * full permission without the data guard. Two settings of the engine are behind it, which nobody has to tell apart.
 */
export type Level = 'ask' | 'full' | 'access'
export const LEVELS: readonly Level[] = ['ask', 'full', 'access']

/** The one that the settings are. With Full access in every project and without full permission agents still ask. */
export const levelOf = ({ fullPermission, fullAccess }: Pick<Settings, 'fullPermission' | 'fullAccess'>): Level =>
  fullPermission !== true ? 'ask' : fullAccess?.all ? 'access' : 'full'

/** Whether agents get more freedom by it, which is told before it takes effect. */
export const givesMore = (to: Level, now: Level): boolean => LEVELS.indexOf(to) > LEVELS.indexOf(now)

/**
 * What a level asks of the engine, in one request, so that the app of the user signs all of it or nothing. After it the
 * settings are that level and no other: whoever goes down has the data guard again, and whoever asks for it has it. That
 * Full access goes is always said, also where it is off here, because another app may just have given it.
 */
export function toLevel(
  to: Level,
  { fullPermission, fullAccess, answerAfter }: Pick<Settings, 'fullPermission' | 'fullAccess' | 'answerAfter'>,
): Params<'settings.set'> {
  const all = to === 'access'
  return {
    ...(to === 'ask' ? { fullPermission: false } : fullPermission === true ? {} : turningOn({ answerAfter })),
    ...(fullAccess && !(all && fullAccess.all) ? { fullAccess: { all } } : {}),
  }
}

/**
 * The tasks whose agents go on without the data guard although their projects have it again, as the sidebar calls them.
 * The engine says of each how it began, because nobody can tell that from the settings of now. `stopped`: its turn is
 * over, but its agent did not end when it was told to.
 */
export const stillUnguarded = ({
  chats,
  workspaces,
  projects,
}: Pick<EngineData, 'chats' | 'workspaces' | 'projects'>): { name: string; stopped: boolean }[] =>
  chats.flatMap(({ title, unguarded, workspaceId, lastTurn }) => {
    const task = workspaces.find(({ id }) => id === workspaceId)
    const project = projects.find(({ id }) => id === task?.projectId)
    const stopped = lastTurn?.status !== 'running'
    return unguarded && project && project.access !== 'full' ? [{ name: title, stopped }] : []
  })

/**
 * What stays the user's although agents work by themselves, and what goes on without them, at the first launch: who
 * begins knows from the start when they are needed, and takes "by themselves" for no more than it is.
 */
export function stillYours({
  answerAfter,
  askBefore,
}: Pick<Settings, 'answerAfter' | 'askBefore'>): { look: 'yours' | 'later' | 'done'; text: string }[] {
  const { push, publish } = askBefore
  const done = doneAnyway(askBefore)
  // What they do not want to be asked about is done, and not theirs.
  const asked = [...(push ? ['merging into main', 'deploying'] : []), ...(publish ? ['releasing'] : [])]
  const first = `${asked.length > 0 ? `${asked.join(', ')} and ` : ''}deleting for good`
  return [
    { look: 'yours', text: 'Paying, signing in, passwords and keys: you do that yourself.' },
    {
      look: 'yours',
      text: `${first.charAt(0).toUpperCase()}${first.slice(1)}: only when you ask for it, or say yes to the step. Else the agent leaves it out, goes on with the rest, and you see it once.`,
    },
    {
      look: 'later',
      text: `A question about the work that you do not answer in ${answerAfter ?? GO_ON_AFTER} minutes: the agent goes on with what it recommends.`,
    },
    ...(done ? [{ look: 'done' as const, text: done }] : []),
  ]
}

/**
 * Has the agents of one project ask first. With Full access they would ask about little there, so that goes as well, and
 * before the rest: where only half of it can be done, they have less freedom than before and never more.
 */
export async function askFirstIn(
  client: Pick<EngineClient, 'request'>,
  { id, access }: Pick<Project, 'id' | 'access'>,
): Promise<void> {
  if (access === 'full') await client.request('project.access', { id, access: 'guarded' })
  await client.request('project.fullPermission', { project: id, on: false })
}

/** What a project can say for itself. This computer has no "as in Settings": only its own word turns it on there. */
export type OwnWord = 'settings' | 'on' | 'off'

export const ownWordOf = ({ fullPermission, computer }: Pick<Project, 'fullPermission' | 'computer'>): OwnWord =>
  fullPermission === true ? 'on' : fullPermission === false || computer ? 'off' : 'settings'

export const saysOf = (word: OwnWord): boolean | null => (word === 'settings' ? null : word === 'on')

/** The choices of a project, each with its words. */
export function wordsFor(
  settings: Pick<Settings, 'fullPermission'>,
  { computer }: Pick<Project, 'computer'>,
): { word: OwnWord; label: string }[] {
  const both: { word: OwnWord; label: string }[] = [
    { word: 'on', label: FULL_PERMISSION },
    { word: 'off', label: ASK_ME_FIRST },
  ]
  const asSet = settings.fullPermission === true ? FULL_PERMISSION : ASK_ME_FIRST
  return computer ? both : [{ word: 'settings', label: `As in Settings: ${asSet}` }, ...both]
}

/** The projects that are not as in the settings, and This computer, which never is. */
export const withOwnWord = (projects: readonly Project[]): Project[] =>
  projects.filter((project) => project.computer || ownWordOf(project) !== 'settings')

/** Of what agents do with Full access: that some of it stays the user's own. Empty where nothing does. */
const butYours = (settings: Pick<Settings, 'fullAccess'> | null): string =>
  staysList(settings?.fullAccess, null) && ', but for what stays yours in Settings › When to ask'

/**
 * What agents still ask before with Full access while they ask first: nothing of a push, a merge, a deploy or a release,
 * nor of what a tool or a button of a site does, like paying.
 */
export const ASKED_WITH_ACCESS =
  'a command that deletes data, changes a database elsewhere or rewrites git history that Vecdo could not keep first, one that works on the main branch itself or in your own checkout, one that shows a password, a key or a token, a script straight from the web, like curl … | sh, once for each task a script that neither Vecdo nor an AI can read to its end, and an API key that has no monthly budget or that you did not choose for the task'

/** What agents do in a project with Full access that asks first, in one sentence, with what stays theirs. */
export const asksOnly = (settings: Pick<Settings, 'fullAccess'>): string =>
  [
    `No data guard holds agents there. They merge, deploy, publish and use tools and sites without asking, also ones that pay. They still ask you before ${ASKED_WITH_ACCESS}.`,
    staysWords(settings.fullAccess, null),
  ]
    .filter(Boolean)
    .join(' ')

/** What full permission says of a project on its page. */
export function detailOf(settings: Pick<Settings, 'fullPermission' | 'fullAccess'>, project: Project): string {
  // "Before what cannot be undone" would say too much where a merge or a release goes without a question.
  if (!hasFullPermission(settings, project) && project.access === 'full' && !project.computer)
    return `It has Full access. ${asksOnly(settings)}`
  if (!hasFullPermission(settings, project))
    return project.computer
      ? 'Its agents stop and ask you before they change or delete something. What is deleted here is yours and not a task’s, so it is off unless you turn it on here.'
      : 'Its agents stop and ask you before what cannot be undone.'
  return project.access === 'full'
    ? `Its agents never stop for a permission. It has Full access as well, so no data guard holds them, and they also merge, deploy and publish${butYours(settings)}. Nothing holds back what pays. A command that deletes what Vecdo cannot keep first, or shows a password or a key, is left out.`
    : 'Its agents never stop for a permission. What cannot be undone they do only when you asked for it in your own words. They work in the data guard.'
}

/**
 * What Full access means of a project: no data guard, whether its agents stop for a permission or not. Where every project
 * has it, this one says so, and that turning it off here leaves out this one alone.
 */
export function fullAccessIs(
  settings: Pick<Settings, 'fullPermission' | 'fullAccess'> | null,
  project: Project,
): string {
  const { computer } = project
  const all = settings?.fullAccess?.all === true && !computer
  if (project.access === 'full') {
    const work = computer
      ? 'Its agents work without the data guard, as in your own terminal: they change what you ask for without asking first.'
      : 'Its agents and checks work without the data guard and without the usual questions, as in your own terminal.'
    const but = butYours(settings)
    const says = hasFullPermission(settings, project)
      ? `${work} They also merge, deploy and publish${but}. Nothing holds back what pays. With full permission nothing is asked either: Vecdo keeps first what it can, and leaves out a command that deletes the rest or shows a password or a key.`
      : `${work} Deleting ${computer ? 'something' : 'data'} with a command, rewriting git history that Vecdo could not keep first, spending with an API key that has no monthly budget${but ? ', showing passwords, keys or tokens, and what stays yours in Settings › When to ask' : ' and showing passwords, keys or tokens'} are still asked.`
    return all
      ? `Every project has it, as you set it in Settings › When to ask. Off: only this one is left out. ${says}`
      : says
  }
  if (all)
    return 'You left this project out: its agents work in the data guard, while every other project has Full access. On: as in your own terminal, without the guard.'
  if (hasFullPermission(settings, project))
    return computer
      ? 'Off: agents read everything, and the data guard keeps them from changing what is not in their own folder. On: as in your own terminal, without the guard.'
      : 'Off: agents work in the data guard. On: as in your own terminal, without the guard.'
  return computer
    ? 'Off: agents read everything, and ask you before they change something outside their own folder. On: as in your own terminal, but deleting is still asked.'
    : 'Off: agents work in the data guard, and ask you when it blocks something. On: as in your own terminal, without the guard and the usual questions.'
}

/** What a chat of This computer says under its box: that its agents ask, or that they do not. */
export const onComputerWords = (settings: Pick<Settings, 'fullPermission'> | null, project: Project | null): string =>
  project && hasFullPermission(settings, project)
    ? 'No folder, no git · it reads and changes this computer without asking'
    : 'No folder, no git · it reads this computer, and asks before it changes it'

/** What agents do or leave out, in groups that each have a colour. */
export type Does = { look: 'done' | 'words' | 'left' | 'never'; title: string; items: string[] }
const DONE = 'Done without asking, and written down'
const WITH_WORDS = 'Only when you asked for it in your own words, else left out and shown to you once'
const LEFT = 'Always left out: you do it yourself, or not at all'
const NEVER = 'Never, whatever is on'
const SCRIPTS = 'Scripts, builds, tests and installs, also a script that Vecdo cannot read first.'
const KEPT_FIRST =
  'Deleting other files and rewriting git history when Vecdo could keep first what goes. Undo for 7 days.'
const WITH_KEY = 'With an API key, up to the monthly budget that you set for it.'
const FOR_GOOD = 'Deleting what Vecdo cannot keep first, like a database elsewhere or a repository on GitHub.'
const YOUR_PLACES =
  'Working on the main branch itself, changing your own checkout of the project, and changing a database elsewhere.'
const THEMSELVES =
  'Paying, showing a password or a key, and signing in. Agents name what they need of it once, at the start.'
const TYPING = 'Typing a password, a code or the number of a card in the browser of the task.'

/**
 * The same for a project with Full access: no guard, and nothing of a merge, a deploy or a release is left out. Nor is
 * what pays or signs in, or what a tool or a button deletes, so none of it stands there as theirs, but for the sign-in
 * that Vecdo itself opens for them (`sign_in`). What comes straight from the web to run is the one thing that the guard
 * lets go and this does not.
 */
export function withFullAccess(fullAccess?: Settings['fullAccess']): Does[] {
  const kept = staysList(fullAccess, null)
  return [
    {
      look: 'done',
      title: DONE,
      items: [
        'Scripts, builds, tests and installs, also a script that Vecdo cannot read first, but not one straight from the web, like curl … | sh.',
        'Changing every file that you can change yourself, and deleting the files of the task and temporary files.',
        KEPT_FIRST,
        `Pushing, also to the main branch, merging, deploying, publishing and releasing${kept && ', but for what you keep for yourself'}. Pull requests, issues and comments.`,
        'Tools of MCP servers and sites in the browser of the task, also what deletes, publishes or sends there.',
        'Paying and signing in, with a command, a tool or a button: nothing holds that back.',
        WITH_KEY,
      ],
    },
    {
      look: 'words',
      title: WITH_WORDS,
      items: [
        ...(kept ? [`What you keep for yourself: ${kept}.`] : []),
        'Deleting with a command what Vecdo cannot keep first, like a database elsewhere or a repository on GitHub.',
        YOUR_PLACES,
      ],
    },
    {
      look: 'left',
      title: LEFT,
      items: [
        'Showing a password, a key or a token with a command.',
        'Signing in to an MCP server that is added in Vecdo.',
      ],
    },
    {
      look: 'never',
      title: NEVER,
      items: [
        TYPING,
        'In a task that Vecdo Bot leads, reading the files of Vecdo itself and the sign-ins of your other accounts.',
      ],
    },
  ]
}

/**
 * What agents do with it, in the groups of Settings › When to ask. `ask`: what the user does not want to be asked about
 * either way is not left out, but done, so it does not stand there. `fullAccess`: what stays their own all the same.
 */
export const withFullPermission = (
  ask: Pick<Settings['askBefore'], 'push' | 'publish'>,
  fullAccess?: Settings['fullAccess'],
): Does[] => [
  {
    look: 'done',
    title: DONE,
    items: [
      SCRIPTS,
      'Changing and deleting the files of the task and temporary files. In the data guard nothing else can go.',
      KEPT_FIRST,
      'Pushing branches, but not the main one, a release branch or a tag. Pull requests, issues and comments.',
      'Tools of MCP servers, and sites in the browser of the task.',
      WITH_KEY,
    ],
  },
  {
    look: 'words',
    title: WITH_WORDS,
    items: [
      ...(ask.push
        ? [
            'Deploying, but for a preview on Vercel or Netlify, and changing a server.',
            'What reaches the main branch: pushing to it and merging into it.',
          ]
        : []),
      ...(ask.publish ? ['Publishing and releasing.'] : []),
      ...(staysList(fullAccess, null)
        ? [`What you keep for yourself, also with Full access: ${staysList(fullAccess, null)}.`]
        : []),
      FOR_GOOD,
      YOUR_PLACES,
      'Tools that delete, publish or send, as their name or their server says, and buttons on sites that say so, like “Merge pull request”.',
    ],
  },
  {
    look: 'left',
    title: LEFT,
    items: [
      THEMSELVES,
      'What the data guard blocks, like changing your other files, the Simulator and what Docker refuses a task.',
      'Adding a skill for every project.',
    ],
  },
  {
    look: 'never',
    title: NEVER,
    items: [
      'In the data guard, reading the files of Vecdo itself, the sign-ins of your other accounts, and files with passwords, keys and tokens.',
      'In the data guard, changing the settings and hooks of git or what starts programs, like LaunchAgents and the files of your shell.',
      TYPING,
    ],
  },
]
