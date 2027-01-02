import type { Automation, Project } from '@vecdo/protocol'
import iconArchive from '../assets/icon-archive.svg'
import iconBoard from '../assets/icon-board.svg'
import iconClock from '../assets/icon-clock.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconIdea from '../assets/icon-idea.svg'
import iconInbox from '../assets/icon-inbox.svg'
import iconSettings from '../assets/icon-settings.svg'
import iconSquarePen from '../assets/icon-square-pen.svg'
import iconUsers from '../assets/icon-users.svg'
import { BOT_NAME } from '../bot/plan.ts'
import { projectIcon } from '../parts/parts.tsx'
import type { SettingsPage } from '../settings/plan.ts'
import type { Route, Task } from './plan.ts'

const SETTINGS_TITLES: Record<Exclude<SettingsPage, `project:${string}`>, string> = {
  general: 'General',
  appearance: 'Appearance',
  notifications: 'Notifications',
  voice: 'Voice and spelling',
  storage: 'Storage',
  usage: 'Usage',
  shortcuts: 'Keyboard shortcuts',
  agents: 'Accounts',
  instructions: 'Instructions',
  about: 'About you',
  bot: BOT_NAME,
  models: 'Default models',
  decider: 'Decider',
  skills: 'MCP and skills',
  when: 'When to ask',
  devices: 'Devices',
}

/** What the names of pages come from. */
export interface Named {
  projects: readonly Project[]
  automations: readonly Automation[]
  tasks: readonly Task[]
}

export interface PageTitle {
  /** The file of an icon. */
  icon: string
  title: string
  /** The part of the app that it is in. */
  parent?: string
}

/** What a page is called, in the bar above it and on the button that goes back to it. */
export function pageTitle(route: Route, { projects, automations, tasks }: Named): PageTitle {
  switch (route.kind) {
    case 'project': {
      const home = projects.find(({ id }) => id === route.projectId)
      return { icon: home ? projectIcon(home) : iconFolder, title: home?.name ?? 'Project' }
    }
    case 'archive':
      return { icon: iconArchive, title: 'Hidden and archived' }
    case 'ideas':
      return { icon: iconIdea, title: 'Ideas' }
    case 'automations':
      return { icon: iconClock, title: 'Automations' }
    case 'automation': {
      const title = automations.find(({ id }) => id === route.id)?.name ?? 'New automation'
      return { icon: iconClock, parent: 'Automations', title }
    }
    case 'accounts':
      return { icon: iconUsers, title: 'Accounts' }
    case 'decisions':
      return { icon: iconInbox, title: 'Decision Box' }
    case 'settings': {
      const ofProject = projects.find(({ id }) => route.page === `project:${id}`)?.name ?? 'Project'
      const own = SETTINGS_TITLES[route.page as keyof typeof SETTINGS_TITLES]
      return { icon: iconSettings, parent: 'Settings', title: route.page.startsWith('project:') ? ofProject : own }
    }
    case 'board':
      return { icon: iconBoard, title: 'Board' }
    case 'bot':
      return { icon: iconBoard, title: BOT_NAME }
    case 'task': {
      const title = tasks.find(({ workspace }) => workspace.id === route.workspaceId)?.chat.title ?? 'Task'
      return { icon: iconFolder, title }
    }
    case 'new':
    case 'draft':
      return { icon: iconSquarePen, title: 'New conversation' }
  }
}
