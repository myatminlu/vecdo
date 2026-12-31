import {
  ASK_ME_FIRST,
  FULL_PERMISSION,
  hasFullPermission,
  type Project,
  type Settings,
  staysList,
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

/** What full permission says of a project on its page. */
export function detailOf(settings: Pick<Settings, 'fullPermission' | 'fullAccess'>, project: Project): string {
  if (!hasFullPermission(settings, project))
    return project.computer
      ? 'Its agents stop and ask you before they change or delete something. What is deleted here is yours and not a task’s, so it is off unless you turn it on here.'
      : 'Its agents stop and ask you before what cannot be undone.'
  return project.access === 'full'
    ? `Its agents never stop for a permission. It has Full access as well, so no data guard holds them, and they also merge, deploy and publish${butYours(settings)}. Deleting what Vecdo cannot keep first, passwords and money are left out.`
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
      ? `${work} They also merge, deploy and publish${but}. With full permission nothing is asked either: Vecdo keeps first what it can, and deleting the rest, passwords and money are left out.`
      : `${work} Deleting ${computer ? 'something' : 'data'}, rewriting git history that Vecdo could not keep first, spending money${but ? ', showing passwords, keys or tokens, and what stays yours in Settings › When to ask' : ' and showing passwords, keys or tokens'} are still asked.`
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

/**
 * What agents do with it, in the groups of Settings › When to ask. `ask`: what the user does not want to be asked about
 * either way is not left out, but done, so it does not stand there. `fullAccess`: what stays their own all the same.
 */
export const withFullPermission = (
  ask: Pick<Settings['askBefore'], 'push' | 'publish'>,
  fullAccess?: Settings['fullAccess'],
): { look: 'done' | 'words' | 'left' | 'never'; title: string; items: string[] }[] => [
  {
    look: 'done',
    title: 'Done without asking, and written down',
    items: [
      'Scripts, builds, tests and installs, also a script that Vecdo cannot read first.',
      'Changing and deleting the files of the task and temporary files. In the data guard nothing else can go.',
      'Deleting other files and rewriting git history when Vecdo could keep first what goes. Undo for 7 days.',
      'Pushing branches, but not the main one, a release branch or a tag. Pull requests, issues and comments.',
      'Tools of MCP servers, and sites in the browser of the task.',
      'With an API key, up to the monthly budget that you set for it.',
    ],
  },
  {
    look: 'words',
    title: 'Only when you asked for it in your own words, else left out and shown to you once',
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
      'Deleting what Vecdo cannot keep first, like a database elsewhere or a repository on GitHub.',
      'Tools that delete, publish or send, as their name or their server says, and buttons on sites that say so, like “Merge pull request”.',
    ],
  },
  {
    look: 'left',
    title: 'Always left out: you do it yourself, or not at all',
    items: [
      'Paying, showing a password or a key, and signing in. Agents name what they need of it once, at the start.',
      'What the data guard blocks, like changing your other files, the Simulator and what Docker refuses a task.',
      'Adding a skill for every project.',
    ],
  },
  {
    look: 'never',
    title: 'Never, whatever is on',
    items: [
      'In the data guard, reading the files of Vecdo itself, the sign-ins of your other accounts, and files with passwords, keys and tokens.',
      'In the data guard, changing the settings and hooks of git or what starts programs, like LaunchAgents and the files of your shell.',
      'Typing a password, a code or the number of a card in the browser of the task.',
    ],
  },
]
