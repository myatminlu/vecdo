import { createHash, randomUUID } from 'node:crypto'
import { closeSync, constants, existsSync, fstatSync, openSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { CallToolResult, Tool } from '@modelcontextprotocol/server'
import {
  type Account,
  ATTACHMENT_BYTES,
  type Attachment,
  type Chat,
  Effort,
  FAMILY_NAMES,
  isPaused,
  isUsedUp,
  leftNow,
  leftOfBudget,
  leftWithAge,
  methods,
  type Params,
  type Project,
  RequestError,
  type Turn,
  type Workspace,
  wokeLine,
} from '@vecdo/protocol'
import { asidesOfTask } from './around-aside.ts'
import { isElsewhere } from './as-agent.ts'
import { asksForDocker } from './asks-for-docker.ts'
import type { Attachments } from './attachments.ts'
import { type Authority, BEYOND, type Judged, WITHIN } from './authority.ts'
import type { Context } from './context.ts'
import { type Decisions, TurnEnded } from './decisions.ts'
import type { EnoughTools } from './enough.ts'
import { NOTHING_TO_STOP, notEndedThere, ONLY_THEY, stoppedThere } from './enough-words.ts'
import type { FollowUps } from './follow-ups.ts'
import { type Fate, OF_VECDO } from './full-permission.ts'
import { cloneFate, handsOnFate, switchFate } from './full-permission-own.ts'
import { giveWay, givingWay } from './give-way.ts'
import { goesOnFrom } from './going-on.ts'
import { fullAccessGuard, type Guard, hostGuard, withoutHooks } from './guard.ts'
import {
  HELD_THERE,
  handedArtifacts,
  handedAsides,
  looksInARow,
  repositoryComing,
  repositoryOpened,
  savedSecret,
  TASK_TOOLS,
} from './instructions.ts'
import type { LocalSetup } from './local-setup.ts'
import { namedByAgent } from './locate.ts'
import { GOES_ON_ITSELF, notByMain } from './managing.ts'
import { withoutSecrets } from './masking.ts'
import type { Network } from './network.ts'
import { inItsWords, openDocker } from './open-docker.ts'
import type { OpenHere } from './open-here.ts'
import { outsideTold } from './outside-mark.ts'
import { gitAsksNobody, inPowerShell, inShell, isWindows, killTree, sameIn, samePath } from './platform.ts'
import type { Preferences } from './preferences.ts'
import { spawn } from './processes.ts'
import type { ProjectServices } from './project-services.ts'
import { conversation } from './reports.ts'
import type { Runner } from './runner.ts'
import type { OnPhone } from './schema.ts'
import { FOR_BOT, type StatesOf, standsFor, stoodOf } from './stands-words.ts'
import { endOf } from './steps.ts'
import type { Store } from './store.ts'
import { SecretRefused, secretName, type TaskSecrets } from './task-secrets.ts'
import {
  bytesInWords,
  hostTrash,
  MOST_IN_TRASH,
  measure,
  TRASH,
  type Trash,
  totalOf,
  trashLines,
  trashPath,
  trashRefusal,
} from './trash.ts'
import { asTheUserLet } from './turn-git.ts'
import type { VecdoBot } from './vecdo-bot.ts'
import { clock } from './vecdo-bot-board.ts'
import { asName, newName, shortId } from './vecdo-bot-lines.ts'
import { isOwners, ownersWords } from './vecdo-bot-owner.ts'
import { accessOf, agentsMore, botRules, closedFor, goesOnWith, keySplitOff } from './vecdo-bot-rules.ts'
import type { Wakes } from './wakes.ts'
import { ownWords } from './whose-words.ts'
import { jobbed } from './windows-helper.ts'
import { gitCommonDir, slug, type Workspaces } from './workspaces.ts'

/** What an agent may choose for a task it starts. Ultracode starts many agents, so only the user turns it on. */
const AGENT_EFFORTS = Effort.options.filter((effort) => effort !== 'ultracode')

/** After several tasks were started at once (`Runner.useLine`). */
const INLINE = 'Their agents start one after the other, as fast as this computer has room for them. '
/** The longest page an agent can show, in letters: a page, not a whole site. */
const MOST_ARTIFACT = 2_000_000
/** The most of an artifact that read_artifact gives at once. */
const MOST_READ = 200_000
/** The choices of one question of ask_user, like those of the question tools of the CLIs. */
const MOST_CHOICES = 10
/** How a tool takes the effort of a new task. */
const EFFORT = { type: 'string', enum: AGENT_EFFORTS, description: 'Without it, the one of this task' }

/** How a tool takes the artifacts that another task should read. */
const ARTIFACT_NAMES = {
  type: 'array',
  maxItems: 10,
  items: { type: 'string' },
  description: 'The names of artifacts of this project that it should read first',
}

/** What a phone of the user is told of a question in place of the login and the model. */
const WHICH_LOGIN = 'Your computer says with which account.'
/** And in place of `handedArtifacts`, which says in which folder they are: the names that the agent gave. */
const reads = (artifacts: readonly string[]) =>
  artifacts.length > 0 ? `\n\nIt reads these artifacts first: ${artifacts.join(', ')}` : ''

/** Why an agent cannot start anything on an account that the user paused: only the user can, by hand. */
const notByAgents = ({ label }: Account) =>
  `"${label}" is paused by the user, so only they can start something on it, by hand. Choose another account with list_accounts, or ask them.`

/** What tells an agent that it has no say in the chat of Vecdo Bot. */
const NOT_THE_BOT =
  'This is Vecdo Bot, to which only the user writes. Say in your answer what it should know: it hears when your task ends.'

type Brakes = Pick<VecdoBot, 'is' | 'leads' | 'mayAct' | 'mayStart' | 'failsNote' | 'reserve' | 'noteAction' | 'wrote'>

/** The turn that uses a tool, and its project. */
export interface Caller {
  turn: Turn
  projectId: string
  /** A run that only reads and reports. */
  onlyReads?: boolean
  /** What stood on the list of the user and one call of a tool does now, of which its end is written down. */
  used?: string[]
}

/** What an agent reads of another task. The newest part counts. */
const READ_LENGTH = 20_000
const LINE = 200

const READS = { readOnlyHint: true, openWorldHint: false }
const CHANGES = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
const words = (description: string) => ({ type: 'string', description })

const DEFINED: (Omit<Tool, 'description'> & { name: keyof typeof TASK_TOOLS })[] = [
  { name: 'list_projects', inputSchema: { type: 'object', properties: {} }, annotations: READS },
  {
    name: 'list_tasks',
    inputSchema: { type: 'object', properties: { project: words('The name or id of a project') } },
    annotations: READS,
  },
  {
    name: 'read_task',
    inputSchema: {
      type: 'object',
      properties: { task: words('The id, name or branch of the task') },
      required: ['task'],
    },
    annotations: READS,
  },
  { name: 'list_accounts', inputSchema: { type: 'object', properties: {} }, annotations: READS },
  {
    name: 'new_task',
    inputSchema: {
      type: 'object',
      properties: {
        task: words('What the new task should do: its first message, complete in itself'),
        name: words('A short name, also for its branch. Without it, the first line of the task'),
        project: words('The name or id of the project. Without it, the one of this task'),
        account: words(
          'The name or id of the account that works on it. Without it, the one of this task. Not a paused one',
        ),
        model: words('The id of the model. Without it, the one of this task, or the default of another agent'),
        effort: EFFORT,
        from: words('The branch its own branch starts from. Without it, the branch the project is on'),
        artifacts: ARTIFACT_NAMES,
      },
      required: ['task'],
    },
    annotations: CHANGES,
  },
  {
    name: 'new_tasks',
    inputSchema: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              task: words('What this task should do: its first message, complete in itself'),
              name: words('A short name, also for its branch. Without it, the first line of the task'),
              account: words(
                'The name or id of the account that works on it. Without it, the one of this task. Not a paused one',
              ),
              model: words('The id of the model. Without it, the one of this task, or the default of another agent'),
              effort: EFFORT,
              artifacts: ARTIFACT_NAMES,
            },
            required: ['task'],
          },
        },
        project: words('The name or id of the project. Without it, the one of this task'),
        from: words('The branch their own branches start from. Without it, the branch the project is on'),
      },
      required: ['tasks'],
    },
    annotations: CHANGES,
  },
  {
    name: 'show_artifact',
    inputSchema: {
      type: 'object',
      properties: {
        title: words('What the page is, like "Plan of the checkout"'),
        html: words('A whole HTML page, with its CSS and JavaScript inside it'),
        markdown: words('Or Markdown, when no HTML is given'),
        name: words(
          'Lowercase letters, digits and dashes. The same name again replaces the page. Without it, from the title',
        ),
      },
      required: ['title'],
    },
    annotations: READS,
  },
  {
    name: 'show_file',
    inputSchema: {
      type: 'object',
      properties: {
        path: words('The file, with its whole path or its path in the folder of this task'),
        title: words('What it shows, like "The new login page, after the fix"'),
      },
      required: ['path'],
    },
    annotations: READS,
  },
  {
    name: 'ask_user',
    inputSchema: {
      type: 'object',
      properties: {
        question: words('The question, like "Which form should take the payments?"'),
        options: {
          type: 'array',
          minItems: 2,
          maxItems: MOST_CHOICES,
          description: 'The choices, with "(Recommended)" after the label of the one you recommend',
          items: {
            type: 'object',
            properties: {
              label: words('The choice in a few words, like "1 Sheet (Recommended)"'),
              description: words('What it means, in a sentence, when the label does not say it'),
              picture: words(
                'A picture of it that you made, like a screenshot of the design, at most 10 MB: its whole path or its path in the folder of this task',
              ),
            },
            required: ['label'],
          },
        },
        multiple: { type: 'boolean', description: 'The user may pick more than one' },
      },
      required: ['question', 'options'],
    },
    annotations: READS,
  },
  {
    name: 'list_artifacts',
    inputSchema: {
      type: 'object',
      properties: { project: words('The name or id of the project. Without it, the one of this task') },
    },
    annotations: READS,
  },
  {
    name: 'read_artifact',
    inputSchema: {
      type: 'object',
      properties: {
        name: words('The name of the artifact'),
        project: words('The name or id of the project. Without it, the one of this task'),
      },
      required: ['name'],
    },
    annotations: READS,
  },
  {
    name: 'message_task',
    inputSchema: {
      type: 'object',
      properties: {
        task: words('The id, name or branch of the task'),
        message: words('What to tell it'),
        artifacts: ARTIFACT_NAMES,
        has_to_go_on: words(
          'Only after message_task said that the user stopped this task, and only when it really has to go on, like when something that people use is broken by it: why, in one sentence in their language. Nothing is sent, and Vecdo asks them once',
        ),
      },
      required: ['task', 'message'],
    },
    annotations: CHANGES,
  },
  {
    name: 'follow_up',
    inputSchema: {
      type: 'object',
      properties: {
        when: words(
          'The time, of this computer, like 2026-12-23 or 2026-12-23T09:00. Without an hour, 9 in the morning',
        ),
        title: words('A short name of what it looks at, in the language of the user'),
        task: words('What to do then, complete in itself: what to look at, where, and what to tell the user'),
        changes: { type: 'boolean', description: 'true when it has to change something then. The user is asked first' },
      },
      required: ['when', 'title', 'task'],
    },
    annotations: CHANGES,
  },
  {
    name: 'remember_preference',
    inputSchema: {
      type: 'object',
      properties: {
        text: words('What they like, in one short sentence in their language, as a rule for any agent in any project'),
        quote: words('The words of the user in this chat that show it, word for word'),
        same: words('The id of the one noticed before that this is, when it is one of them'),
      },
      required: ['text', 'quote'],
    },
    annotations: CHANGES,
  },
  {
    name: 'cancel_follow_up',
    inputSchema: { type: 'object', properties: { title: words('Its title or id') }, required: ['title'] },
    annotations: CHANGES,
  },
  {
    name: 'local_setup',
    inputSchema: {
      type: 'object',
      properties: {
        making: words('The name of a database that you are about to make, because none of those that are there does'),
        reason: words('Why none of those does, in one sentence, in the language of the user'),
      },
    },
    annotations: CHANGES,
  },
  {
    name: 'copy_database',
    inputSchema: {
      type: 'object',
      properties: {
        name: words('The name of the database to copy, as local_setup lists it'),
        reason: words('Why this task needs a copy, in one sentence, in the language of the user'),
      },
      required: ['name', 'reason'],
    },
    annotations: CHANGES,
  },
  {
    name: 'open_docker',
    inputSchema: {
      type: 'object',
      properties: { why: words('What needs it, in one sentence, in the language of the user') },
      required: ['why'],
    },
    annotations: CHANGES,
  },
  {
    name: 'add_project',
    inputSchema: {
      type: 'object',
      properties: {
        path: words('A folder on this computer to add'),
        url: words('The address of a repository to clone, like https://github.com/me/shop.git'),
        into: words('The folder that the clone goes into, in a new folder named after the repository'),
      },
    },
    annotations: CHANGES,
  },
  {
    name: 'save_secret',
    inputSchema: {
      type: 'object',
      properties: {
        name: words('A short name of small letters, digits and dashes, like test-admin'),
        value: words('The password, key or token itself'),
        note: words('What it is for, like "the admin of the local test server", without the value'),
      },
      required: ['name', 'value'],
    },
    annotations: CHANGES,
  },
  {
    name: 'move_to_trash',
    inputSchema: {
      type: 'object',
      properties: {
        paths: {
          type: 'array',
          minItems: 1,
          maxItems: MOST_IN_TRASH,
          items: { type: 'string' },
          description: 'The whole paths of the files and folders, like ~/Library/Developer/Xcode/DerivedData',
        },
        why: words(
          'Why they can go, in a sentence for the user in the language and the way they want to be talked to, like what they are and whether they come back by themselves',
        ),
      },
      required: ['paths', 'why'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
  {
    name: 'run_outside_guard',
    inputSchema: {
      type: 'object',
      properties: {
        command: words(
          isWindows
            ? 'The PowerShell command, like "pnpm check"'
            : 'The shell command, like "xcrun simctl boot \'iPhone 17\'" or "pnpm check"',
        ),
        why: words(
          'Why it has to run outside the data guard, in a sentence for the user in the language and the way they want to be talked to',
        ),
        no_guard: {
          type: 'boolean',
          description:
            'Only when the minimum guard stopped this command as well, or for what it always keeps closed, like Docker, the Simulator or Shortcuts',
        },
      },
      required: ['command', 'why'],
    },
    annotations: CHANGES,
  },
  {
    name: 'forward',
    inputSchema: {
      type: 'object',
      properties: {
        host: words('The host of the server, like db.example.com'),
        port: { type: 'integer', description: 'Its port, like 5432', minimum: 1, maximum: 65535 },
      },
      required: ['host', 'port'],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'change_repository',
    inputSchema: {
      type: 'object',
      properties: {
        repository: words(
          'The name or id of another project of Vecdo, the name of a repository of this product, or the whole path of a repository',
        ),
      },
      required: ['repository'],
    },
    annotations: CHANGES,
  },
  {
    name: 'switch_branch',
    inputSchema: {
      type: 'object',
      properties: {
        branch: words('The branch to switch to'),
        task: words('The id, name or branch of the task whose folder switches. Without it, the folder of the project'),
        project: words('The name or id of the project. Without it, the one of this task'),
      },
      required: ['branch'],
    },
    annotations: CHANGES,
  },
  {
    name: 'stop_task',
    inputSchema: {
      type: 'object',
      properties: { task: words('The id, name or branch of the task') },
      required: ['task'],
    },
    annotations: CHANGES,
  },
  {
    name: 'user_stops_work',
    inputSchema: {
      type: 'object',
      properties: {
        task: words('The id, name or branch of another task that they mean. Without it, this task itself'),
      },
    },
    annotations: CHANGES,
  },
]
export const TOOLS: Tool[] = DEFINED.map((tool) => ({ ...tool, description: TASK_TOOLS[tool.name] }))

/** What an agent asks of a new task, as the tool gave it. */
interface Asked {
  task: string
  name: string
  project: string
  account: string
  model: string
  effort: string
  from: string
  /** The names of artifacts of the caller's project that the new task reads first. */
  artifacts: string[]
}

/** The names of artifacts as a tool got them. */
const names = (given: unknown): string[] =>
  Array.isArray(given) ? given.filter((name): name is string => typeof name === 'string' && name.trim() !== '') : []

/** A new task as it will be made, once the user allows it. */
interface Plan {
  project: Project
  account: Account
  model: string
  effort: Effort | null
  name: string
  /** Who splits it off gave it this name and tells the user of it by that, so its own agent gives it no other one. */
  named: boolean
  create: Params<'workspace.create'>
  modelName: string
}

/** A task as agents see it: the workspace with its chat. */
type Task = { workspace: Workspace; chat: Chat }

/** A problem that the agent can do something about, said to it as the result of the tool. */
class Refused extends Error {}

const parseEffort = (text: string): Effort | null => {
  if (!text) return null
  const effort = Effort.safeParse(text.toLowerCase())
  if (!effort.success || effort.data === 'ultracode')
    throw new Refused(`The effort is one of: ${AGENT_EFFORTS.join(', ')}`)
  return effort.data
}

/**
 * The tools with which an agent works with the tasks of Vecdo, when the user asks for it in the chat. Reading needs no
 * permission. Starting, messaging and stopping a task ask the user first, with the account and model it would use.
 */
export class TaskTools {
  /** `forward` only where the guard reaches the network through the proxy of the engine, on Windows. */
  readonly tools: Tool[]
  readonly #network: Network | null
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #runner: Runner
  readonly #decisions: Decisions
  readonly #context: Context
  readonly #attachments: Attachments
  /** Vecdo's own data, which never goes to the Trash. */
  readonly #dataDir: string
  readonly #taskSecrets: TaskSecrets
  readonly #local: LocalSetup
  readonly #followUps: FollowUps
  readonly #preferences: Preferences
  readonly #wakes: Pick<Wakes, 'tells'>
  /** What opens Docker and starts the containers of a project. `null`: nothing does. */
  readonly #services: Pick<ProjectServices, 'bringUp'> | null
  /** Whose brakes also hold for the agents of the tasks that it leads, so that a task never starts what it may not. */
  readonly #bot: Brakes
  /** What reads whether the user ended the work in a task, and wants work there again. */
  readonly #enough: EnoughTools
  /** How a task stands now (task-states.ts). */
  readonly #stateOf: StatesOf
  #gate: Pick<Authority, 'spreads'> | null = null
  readonly #trashCan: Trash
  /** The data guard, in which a copy to the user's own folders runs with only what it writes open besides. */
  readonly #guard: Guard
  #openHere: OpenHere | null = null

  constructor(parts: {
    store: Store
    workspaces: Workspaces
    runner: Runner
    decisions: Decisions
    context: Context
    attachments: Attachments
    dataDir: string
    taskSecrets: TaskSecrets
    trash?: Trash | undefined
    local: LocalSetup
    followUps: FollowUps
    wakes: Pick<Wakes, 'tells'>
    bot: Brakes
    preferences: Preferences
    network?: Network | undefined
    guard?: Guard | undefined
    services?: Pick<ProjectServices, 'bringUp'> | null
    enough: EnoughTools
    stateOf: StatesOf
  }) {
    this.#stateOf = parts.stateOf
    this.#network = parts.network ?? null
    this.tools = this.#network ? TOOLS : TOOLS.filter(({ name }) => name !== 'forward')
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#runner = parts.runner
    this.#decisions = parts.decisions
    this.#context = parts.context
    this.#attachments = parts.attachments
    this.#dataDir = parts.dataDir
    this.#taskSecrets = parts.taskSecrets
    this.#local = parts.local
    this.#followUps = parts.followUps
    this.#preferences = parts.preferences
    this.#wakes = parts.wakes
    this.#services = parts.services ?? null
    this.#bot = parts.bot
    this.#enough = parts.enough
    this.#trashCan = parts.trash ?? hostTrash()
    this.#guard = parts.guard ?? hostGuard()
  }

  /** What a task reads of another one, or is told by it, carries what that one read from outside (authority.ts). */
  useGate(gate: Pick<Authority, 'spreads'>): void {
    this.#gate = gate
  }

  /** What shows in Vecdo what a command of an agent would open in another app. */
  useOpenHere(openHere: OpenHere): void {
    this.#openHere = openHere
  }

  has(name: string): boolean {
    return this.tools.some((tool) => tool.name === name)
  }

  /** What the agent can do something about fails as a whole, and the hub gives it the reason. */
  async call(caller: Caller, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    // Each call has its own, because an agent may use several at once.
    const own = { ...caller, used: [] as string[] }
    try {
      const text = await this.#call(own, name, args)
      this.#store.endAside(own.used, 'well')
      return { content: [{ type: 'text', text }] }
    } catch (error) {
      this.#store.endAside(own.used, 'failed')
      throw error
    }
  }

  async #call(caller: Caller, name: string, args: Record<string, unknown>): Promise<string> {
    const text = (key: string) => (typeof args[key] === 'string' ? (args[key] as string).trim() : '')
    const told = (key: string) => this.#toldOthers(caller, text(key))
    switch (name) {
      case 'list_projects':
        return this.#listProjects()
      case 'list_tasks':
        return this.#listTasks(caller, text('project'))
      case 'read_task':
        return this.#readTask(caller, this.#task(caller, text('task')))
      case 'list_accounts':
        return this.#listAccounts()
      case 'new_task':
        return this.#newTask(caller, {
          ...{ task: told('task'), name: told('name'), project: text('project'), account: text('account') },
          ...{ model: text('model'), effort: text('effort'), from: text('from'), artifacts: names(args.artifacts) },
        })
      case 'new_tasks':
        return this.#newTasks(caller, args.tasks, text('project'), text('from'))
      case 'show_artifact':
        return this.#showArtifact(caller, told('title'), told('name'), args.html, args.markdown)
      case 'show_file':
        return this.#showFile(caller, text('path'), text('title'))
      case 'ask_user':
        return this.#askUser(caller, text('question'), args.options, args.multiple === true)
      case 'list_artifacts':
        return this.#listArtifacts(caller, text('project'))
      case 'read_artifact':
        return this.#readArtifact(caller, text('name'), text('project'))
      case 'message_task': {
        const { chat } = this.#other(caller, text('task'))
        const stays = await this.#enough.mayGoOn(caller.turn, chat.id, told('message'))
        const why = told('has_to_go_on')
        if (stays && why) return this.#enough.asksUser(chat.id, 'The agent of another task', why)
        if (stays) throw new Refused(stays)
        // Looking at the words of the user took a while, so the task is looked at anew.
        return this.#message(caller, this.#other(caller, chat.id), told('message'), names(args.artifacts))
      }
      case 'follow_up':
        return this.#followUp(caller, text('when'), text('title'), text('task'), args.changes === true)
      case 'remember_preference':
        return this.#preferences.learn(caller.turn, {
          ...{ text: text('text'), quote: text('quote'), same: text('same') || null },
        })
      case 'cancel_follow_up':
        return this.#cancelFollowUp(caller, text('title'))
      case 'local_setup': {
        const [name, reason] = [text('making'), told('reason')]
        if (name && !reason) throw new Refused('Say in reason why none of the databases that are there does.')
        return this.#local.forAgent(caller.turn, name ? { name, reason } : null)
      }
      case 'copy_database': {
        if (!text('name') || !text('reason')) throw new Refused('Say which database, and why this task needs a copy.')
        return this.#local.copy(caller.turn, text('name'), told('reason')).catch((error) => {
          throw error instanceof RequestError ? new Refused(`${error.message}.`) : error
        })
      }
      case 'open_docker':
        return this.#openDocker(caller, told('why'))
      case 'stop_task':
        return this.#stop(caller, this.#other(caller, text('task')))
      case 'user_stops_work':
        return this.#stopsWork(caller, text('task'))
      case 'add_project':
        return this.#addProject(caller, text('path'), text('url'), text('into'))
      case 'change_repository':
        return this.#changeRepository(caller, text('repository'))
      case 'run_outside_guard':
        return this.#outsideGuard(caller, text('command'), text('why'), args.no_guard === true)
      case 'forward':
        return this.#forward(caller, text('host'), args.port)
      case 'move_to_trash':
        return this.#trash(caller, args.paths, text('why'))
      case 'save_secret':
        return this.#saveSecret(caller, text('name'), typeof args.value === 'string' ? args.value : '', text('note'))
      case 'switch_branch':
        return this.#switchBranch(caller, text('branch'), text('task'), text('project'))
    }
    throw new Refused(`There is no tool ${name}`)
  }

  /**
   * What an agent tells another task, or calls it: without the values that its own task keeps as secrets, which only its
   * own agent reads. The words would be in the chat and the database of the other task as they are, like those of the
   * user, and its agent could not read the file anyway. It gets the name, like the chat.
   */
  #toldOthers(caller: Caller, words: string): string {
    return this.#taskSecrets.known(caller.turn.chatId).hide(words)
  }

  /** A password or a key of the task, kept outside the chat and the database, as the owner decided on 2026-12-10. */
  #saveSecret(caller: Caller, name: string, value: string, note: string): string {
    if (!secretName(name)) throw new Refused('Give the secret a name, like test-admin')
    const { chatId } = caller.turn
    try {
      // The note is for the chat and the database: hidden like the notes of a task, should it have a password in it.
      // The value itself, and those of the other secrets, are taken out of it when it is kept.
      const kept = this.#taskSecrets.keep(
        chatId,
        { name, value, note: withoutSecrets(note), by: 'agent' },
        { replace: true },
      )
      if (kept.added)
        this.#store.append(caller.turn, { type: 'secret.saved', name: kept.name, note: kept.note, by: 'agent' })
      // A secret that the user gave under this name stays theirs: the agent's has a name of its own, and hears so.
      return savedSecret(kept.name, this.#taskSecrets.pathOf(chatId, kept.name), kept.added, secretName(name))
    } catch (error) {
      if (error instanceof SecretRefused) throw new Refused(error.message)
      throw error
    }
  }

  /**
   * Docker and the stopped services of the project of this task, for which nobody is asked (project-services.ts). A chat
   * of This computer has none, so there it is only Docker itself, and only by a word of the user.
   */
  async #openDocker({ turn, projectId }: Caller, why: string): Promise<string> {
    if (!why) throw new Refused('Say why the work needs it.')
    const { computer } = this.#store.getProject(projectId)
    const byUser = asksForDocker(ownWords(ownersWords(this.#store.readTurn(turn.id)).words))
    if (computer && !byUser)
      throw new Refused(
        'In a chat of This computer Vecdo opens Docker only when the user asks for it in this turn, in words like "open Docker". A question about Docker is none. Where the work needs it, tell them so with these words.',
      )
    return openDocker(this.#services, this.#store, {
      ...{ turn, project: computer ? null : projectId, byUser },
      task: this.#store.getChat(turn.chatId).workspaceId,
      why: `the agent of this task needs it: ${inItsWords(why)}`,
    })
  }

  #listProjects(): string {
    const projects = this.#store.listProjects()
    if (projects.length === 0) return 'There are no projects.'
    return projects
      .map((project) => {
        const all = this.#store.listWorkspaces(project.id)
        const tasks = all.filter(({ archivedAt }) => archivedAt === null).length
        const away =
          all.length > tasks
            ? `, and ${all.length - tasks} that ${all.length - tasks === 1 ? 'was' : 'were'} put away`
            : ''
        const place = project.git ? `branch ${project.branch ?? 'none'}` : 'a folder without git'
        return `- ${project.name} (id ${project.id}): ${project.path}, ${place}, ${tasks} ${tasks === 1 ? 'task' : 'tasks'}${away}`
      })
      .join('\n')
  }

  #listTasks(caller: Caller, which: string): string {
    const project = which ? this.#project(which) : this.#store.getProject(caller.projectId)
    const tasks = this.#tasks(project.id).sort((a, b) => b.chat.updatedAt - a.chat.updatedAt)
    if (tasks.length === 0) return `${project.name} has no tasks yet.`
    // Of a task that read text from outside such a list has only what the user wrote there.
    const { chatId: asks } = caller.turn
    const careful = this.#careful(caller)
    const lines = tasks.map(({ workspace, chat }) => {
      const turn = this.#store.quoted(chat.id, chat.lastTurn)
      const quiet = careful && chat.id !== asks && this.#store.outsideOf(chat.id, 'said') !== null
      const start = turn && this.#store.startOf(turn.id)
      const { woke, letDo } = start ?? {}
      const who = turn ? `, ${this.#accountName(turn.accountId)} ${turn.model}` : ''
      const own = chat.id === caller.turn.chatId ? ' (this task)' : ''
      const away = workspace.archivedAt !== null ? ', archived' : workspace.hiddenAt ? ', hidden by the user' : ''
      // While somebody looks at what it asks first, nobody waits for the user yet.
      const isTheirs = stoodOf(chat, this.#stateOf).is === 'needs'
      const parts = [
        `- ${this.#store.quoted(chat.id, workspace.name)}${own} (id ${chat.id}): ${this.#standsOf(chat, caller)}${away}, branch ${workspace.branch}${who}, ${clock(chat.updatedAt)}`,
        // What Vecdo wrote to begin a turn is not what was asked there.
        turn &&
          (woke
            ? `  ${wokeLine(woke)}`
            : letDo
              ? `  The user let it ${letDo.docs ? 'bring documents up to date' : 'do a step of their list'}${quiet ? '' : `: ${short(letDo.what)}`}`
              : (!quiet || (start && isOwners(start))) && `  Asked: ${short(turn.text)}`),
        turn?.result && !quiet && `  Result: ${short(turn.result)}`,
        chat.waitingFor &&
          (isTheirs || !quiet) &&
          `  ${isTheirs ? 'Waits for the user' : 'Asks'}${quiet ? '' : `: ${short(chat.waitingFor.title)}`}`,
        quiet && '  It read text from outside, so its own words are not here: read_task shows them.',
      ]
      return parts.filter(Boolean).join('\n')
    })
    return `Tasks of ${project.name}, the newest first:\n${lines.join('\n')}`
  }

  /** How a task stands, for the agent that looks at it, as the user sees it too. */
  #standsOf(chat: Chat, { turn }: Caller): string {
    if (chat.lined) return GOES_ON_ITSELF
    return standsFor(stoodOf(chat, this.#stateOf), this.#bot.is(turn.chatId) ? FOR_BOT : {})
  }

  /**
   * Whether who looks at a list gets no words of a task that read text from outside: Vecdo Bot and what it leads look often,
   * and looking alone should not mark them (`Authority.spreads`). One that has such text for good is marked already.
   */
  #careful({ turn: { chatId } }: Caller): boolean {
    return (this.#bot.is(chatId) || this.#bot.leads(chatId)) && this.#store.outsideOf(chatId, 'own') === null
  }

  #readTask(caller: Caller, { workspace, chat }: Task): string {
    this.#gate?.spreads(chat.id, caller.turn.chatId)
    const turns = this.#store.listTurns(workspace.id).filter((turn) => turn.chatId === chat.id)
    const done = turns.map((turn) => {
      return { turn, who: `${this.#accountName(turn.accountId)} ${turn.model}`, events: [], commits: [] }
    })
    // Another task reads it: without the values that this one keeps as secrets, also where the user typed one.
    const said = conversation(this.#store.quoted(chat.id, done), ({ turn }) =>
      this.#store.quoted(chat.id, this.#store.readTurn(turn.id)),
    )
    const others = workspace.repositories.map(
      ({ repository, branch, path }) => `, ${repository} on ${branch} in ${path}`,
    )
    const head = `${this.#store.quoted(chat.id, workspace.name)} (id ${chat.id}): ${this.#standsOf(chat, caller)}, branch ${workspace.branch}, in ${workspace.path}${others.join('')}`
    return `${head}\n\n${said.length > READ_LENGTH ? `…${said.slice(-READ_LENGTH)}` : said}`
  }

  #listAccounts(): string {
    const accounts = this.#store.listAccounts()
    if (accounts.length === 0) return 'There are no accounts.'
    return accounts
      .map((account) => {
        const models = account.info?.models ?? []
        const standard = models.find((model) => model.isDefault) ?? models[0]
        const kind = account.kind === 'key' ? 'API key, costs money' : 'account'
        const known = leftWithAge(leftNow(account, standard?.id ?? null))
        const budget = leftOfBudget(account)
        const left = budget ? `, ${budget} left of its budget for this month` : known === null ? '' : `, ${known}`
        const paused = isPaused(account)
          ? ', paused by the user: nothing starts on it by itself, and you cannot start anything on it'
          : ''
        const names = models.map((model) => `${model.id}${model.isDefault ? ' (default)' : ''}`).join(', ')
        return `- ${account.label} (id ${account.id}): ${FAMILY_NAMES[account.family]} ${kind}${left}${paused}. Models: ${names || 'not known yet'}`
      })
      .join('\n')
  }

  async #newTask(caller: Caller, asked: Asked): Promise<string> {
    const plan = this.#plan(caller, asked)
    if (this.#isLed(caller)) this.#bot.mayStart(1, 1, caller.turn.chatId)
    const text = asked.task + this.#handed(caller, asked.artifacts) + this.#asides(caller)
    const what = `"${plan.name}" in ${plan.project.name}${plan.create.from ? `, from ${plan.create.from}` : ''}`
    await this.#allow(
      caller,
      `Start a new task with ${plan.account.label} · ${plan.modelName}${plan.effort ? ` · ${plan.effort}` : ''}`,
      `${what}:\n\n${text}`,
      {
        onPhone: {
          ...{ title: 'Start a new task', detail: `${what}:\n\n${asked.task}${reads(asked.artifacts)}` },
          rest: WHICH_LOGIN,
        },
        ...{ reach: WITHIN, spends: this.#keysOf(caller, [plan]).length > 0, fate: this.#startFate(caller, [plan]) },
      },
    )
    return `${await this.#begin(caller, plan, text)} ${this.#tells(caller)}`
  }

  /** Several tasks at once, asked once for all of them, which then work beside each other. */
  async #newTasks(caller: Caller, given: unknown, project: string, from: string): Promise<string> {
    if (!Array.isArray(given) || given.length === 0) throw new Refused('Say the tasks, each with what it should do.')
    const asked = given.map((one): Asked => {
      const text = (key: string) => {
        const value = (one as Record<string, unknown> | null)?.[key]
        return typeof value === 'string' ? value.trim() : ''
      }
      const told = (key: string) => this.#toldOthers(caller, text(key))
      return {
        ...{ task: told('task'), name: told('name'), project, account: text('account') },
        ...{ model: text('model'), effort: text('effort'), from },
        artifacts: names((one as Record<string, unknown> | null)?.artifacts),
      }
    })
    const plans = asked.map((one, n) => {
      try {
        return this.#plan(caller, one)
      } catch (error) {
        throw error instanceof Refused ? new Refused(`Task ${n + 1}: ${error.message}`) : error
      }
    })
    if (this.#isLed(caller)) this.#bot.mayStart(plans.length, plans.length, caller.turn.chatId)
    const texts = asked.map((one) => one.task + this.#handed(caller, one.artifacts) + this.#asides(caller))
    /** Each in a line, with `by`: who works on it. */
    const lines = (by: (plan: Plan) => string) => {
      const each = plans.map((plan, n) => `${n + 1}. "${plan.name}"${by(plan)}: ${asked[n]?.task.split('\n')[0]}`)
      return `${each.join('\n')}${from ? `\n\nEach on a branch from ${from}.` : ''}`
    }
    const [first] = plans
    // Named in the question itself, so that a yes to tasks with logins never counts for a key.
    const keys = this.#keysOf(caller, plans)
    const withKeys = keys.length > 0 ? ` with ${keys.join(' and ')}` : ''
    const title = `Start ${plans.length} tasks${first ? ` in ${first.project.name}` : ''}`
    await this.#allow(
      caller,
      title + withKeys,
      lines(({ account, modelName }) => `, ${account.label} · ${modelName}`),
      {
        onPhone: { title, detail: lines(() => ''), rest: WHICH_LOGIN },
        ...{ reach: WITHIN, spends: keys.length > 0, fate: this.#startFate(caller, plans) },
      },
    )
    const started: string[] = []
    for (const [n, plan] of plans.entries()) started.push(await this.#begin(caller, plan, texts[n] ?? ''))
    return `${started.join('\n')}\n\n${INLINE}${this.#tells(caller)}`
  }

  /** What a new task would be, before the user is asked: its project, account, model, effort and name. */
  #plan(caller: Caller, asked: Asked): Plan {
    if (!asked.task) throw new Refused('Say what the new task should do.')
    const project = asked.project ? this.#project(asked.project) : this.#store.getProject(caller.projectId)
    // The account, the model and the effort of this chat as they are now, also after the user switched them meanwhile.
    const own = this.#store.findTurn(caller.turn.id) ?? caller.turn
    const parent = this.#store.getAccount(own.accountId)
    // What the user set for tasks that are split off counts before the model of this one, while the account offers it.
    const splitOf = (account: Account) => {
      const preset = asked.model ? undefined : this.#store.getSettings().splitDefaults[account.family]
      return preset && account.info?.models.some(({ id }) => id === preset.model) ? preset : undefined
    }
    const account = asked.account
      ? this.#account(asked.account)
      : this.#splitsTo(caller, parent, asked.model || splitOf(parent)?.model || own.model)
    if (isPaused(account)) throw new Refused(notByAgents(account))
    const split = splitOf(account)
    const models = account.info?.models ?? []
    const ofFamily = account.family === parent.family
    const model =
      asked.model || split?.model || (ofFamily ? own.model : (models.find((m) => m.isDefault) ?? models[0])?.id)
    if (!model) throw new Refused(`The models of ${account.label} are not known yet. Name one with "model".`)
    if (asked.account) this.#ledMayUse(caller, account, model)
    const known = models.find((m) => m.id === model)
    // The effort of this chat, as far as the model has it.
    const kept = ofFamily && own.effort && (!known || known.efforts.includes(own.effort)) ? own.effort : null
    const effort = asked.effort ? parseEffort(asked.effort) : split ? split.effort : kept
    this.#store.startableAccount(account.id)
    if (effort && known && !known.efforts.includes(effort)) throw new Refused(`${known.name} has no effort "${effort}"`)
    const name = newName(asked.name || asked.task)
    // "this": where this task is, to go on with its work in a fresh chat.
    const here = this.#store.getWorkspace(this.#store.getChat(caller.turn.chatId).workspaceId)
    const from = asked.from === 'this' ? here.branch : asked.from || null
    // The new task belongs to the chat that split it off, which manages it.
    const create = methods['workspace.create'].params.safeParse({
      ...{ id: randomUUID(), projectId: project.id, name },
      ...{ from, leadChatId: caller.turn.chatId },
    })
    if (!create.success) throw new Refused(`This does not work as a task: ${create.error.issues[0]?.message}`)
    const named = asked.name.trim() !== ''
    return { project, account, model, effort, name, named, create: create.data, modelName: known?.name ?? model }
  }

  /**
   * The account of a task that is split off when the agent names none: that of its chat. When that is paused or has
   * nothing left, the login of the same family with the most left for the model, only while the user has going on with
   * another account on.
   */
  #splitsTo(caller: Caller, parent: Account, model: string): Account {
    if (!this.#cannotWork(caller, parent, model)) return parent
    const other = this.#instead(caller, parent, model)
    if (other) return other
    this.#ledMayUse(caller, parent, model)
    const why = isPaused(parent) ? 'is paused by the user' : 'has nothing left now'
    const others = this.#store.getSettings().autoSwitch
      ? `no other account of ${FAMILY_NAMES[parent.family]} has something left for ${model}`
      : 'the user has not turned on that Vecdo goes on with another account'
    throw new Refused(
      `${parent.label}, the account of this task, ${why}, and ${others}. Ask the user which account should work on it: list_accounts shows them.`,
    )
  }

  /** The login that takes over from an account by itself, by the rule of going on at a limit, while that is on. */
  #instead({ turn }: Caller, account: Account, model: string): Account | undefined {
    return goesOnWith(this.#store, turn.chatId, account, model)[0]
  }

  /** Whether Vecdo Bot leads the task that asks: then its brakes and its logins count here too. */
  #isLed({ turn }: Caller): boolean {
    return this.#bot.leads(turn.chatId)
  }

  /**
   * Throws when a task of Vecdo Bot names a login that the user did not tick for the bot, or one that is kept, or an API
   * key that it does not work with itself: which key is spent, its agent never chooses, whatever is ticked.
   */
  #ledMayUse(caller: Caller, account: Account, model: string): void {
    if (!this.#isLed(caller)) return
    const closed = this.#choosesKey(caller, account)
      ? 'is an API key, which costs money, so only the user chooses it'
      : closedFor(account, model, botRules(this.#store))
    if (closed)
      throw new Refused(`${account.label} ${closed}, and Vecdo Bot leads this task. Name another account, or none.`)
  }

  /** Whether an account is an API key that the user did not choose for the task that asks. */
  #choosesKey(caller: Caller, { id, kind }: Account): boolean {
    const { accountId } = this.#store.findTurn(caller.turn.id) ?? caller.turn
    return kind === 'key' && id !== accountId
  }

  /** The API keys that new tasks would work with and that the task which asks for them does not, by their names. */
  #keysOf(caller: Caller, plans: readonly Plan[]): string[] {
    const keys = plans.flatMap(({ account }) => (this.#choosesKey(caller, account) ? [account.label] : []))
    return [...new Set(keys)]
  }

  /** Whether this chat hears when a task that it started finishes, asks or fails, as it is now. */
  #tells(caller: Caller): string {
    const own = this.#store.findTurn(caller.turn.id) ?? caller.turn
    return this.#wakes.tells(own.chatId, own.accountId)
  }

  /** Makes a task that the user has allowed, or the brakes of Vecdo Bot in a task of it, and starts its agent. */
  /** The user may stop or pause all of it while several tasks are made: then none that has not begun begins any more. */
  #stillWorks(caller: Caller): void {
    if (this.#runner.works(caller.turn.id) && !this.#store.held()) {
      if (this.#isLed(caller)) this.#bot.mayAct()
      return
    }
    throw new Refused('This turn was stopped or paused meanwhile, so nothing more is started.')
  }

  async #begin(caller: Caller, plan: Plan, text: string): Promise<string> {
    const { account, model, effort, name, named, create, modelName, project } = plan
    this.#stillWorks(caller)
    const free = this.#isLed(caller) ? this.#bot.reserve(1, 1, caller.turn.chatId) : null
    let branch: string
    const chatId = randomUUID()
    try {
      const workspace = await this.#workspaces.create(create)
      branch = workspace.branch
      try {
        this.#stillWorks(caller)
        this.#store.createChat({ id: chatId, workspaceId: workspace.id, title: name }, null, named)
        this.#gate?.spreads(caller.turn.chatId, chatId)
        if (free) this.#bot.noteAction('start', `A task of it started "${name}" in ${project.name}.`, chatId)
        if (account.kind === 'key')
          this.#store.setKeyCame(chatId, account.id, keySplitOff(this.#store, caller.turn.chatId, account.id))
        this.#runner.start({ id: randomUUID(), chatId, accountId: account.id, model, effort, text }, 'task')
      } catch (error) {
        // Nothing has worked in it, so nothing is lost with it.
        await this.#workspaces.delete(workspace.id).catch(() => {})
        throw error
      }
    } finally {
      free?.()
    }
    return `Started the task "${name}" (id ${chatId}) on the branch ${branch}, with ${account.label} and ${modelName}. It works on its own beside this one.`
  }

  async #message(caller: Caller, { workspace, chat }: Task, said: string, artifacts: string[] = []): Promise<string> {
    if (!said) throw new Refused('Say what to tell the task.')
    this.#mayDirect(caller, workspace)
    // Nothing wakes a task that the user paused, but the user, also with their words of this turn.
    if (chat.status === 'paused' && !this.#enough.isLet(caller.turn, chat.id))
      throw new Refused(
        `The task "${workspace.name}" is paused, by the user or with its account. It goes on when they resume it, so tell them.`,
      )
    const message = said + this.#handed(caller, artifacts) + this.#asides(caller)
    const turn = chat.lastTurn && this.#store.goesOnAs(chat.lastTurn)
    const own = this.#store.findTurn(caller.turn.id) ?? caller.turn
    const last = turn ?? own
    // A task whose account is used up or paused goes on with who works here now, which the question says.
    const from = this.#store.getAccount(last.accountId)
    const here = this.#store.getAccount(own.accountId)
    const works = turn?.status === 'running' || !this.#cannotWork(caller, from, last.model)
    const moves = !works && here.id !== from.id && here.kind === 'login' && !this.#cannotWork(caller, here, own.model)
    const other = works || moves ? undefined : this.#instead(caller, from, last.model)
    // Neither an agent nor Vecdo starts on an account that the user paused: that is said before the user is asked.
    if (!works && !moves && !other && isPaused(from)) throw new Refused(notByAgents(from))
    if (!works && !moves && !other) this.#ledMayUse(caller, from, last.model)
    const by = moves ? own : { ...last, accountId: other?.id ?? last.accountId }
    const instead = moves ? here : other
    const why = instead ? ` with ${instead.label}, because ${from.label} has nothing left or is paused` : ''
    const led = this.#isLed(caller)
    const again = turn?.status !== 'running'
    if (led) {
      if (again) this.#bot.mayStart(agentsMore(this.#store, chat.id), 0, caller.turn.chatId)
      // Like Vecdo Bot itself: an agent that the user lets work without a guard takes nothing from it.
      if (turn && this.#runner.isUnguarded(turn.id))
        throw new Refused(
          `"${workspace.name}" works with the user's Full access now. Write to it when its turn has ended.`,
        )
    }
    const reach = this.#bot.leads(chat.id) ? WITHIN : BEYOND
    const alsoFull = led && reach === BEYOND
    const { unguarded } = accessOf(this.#store, workspace.projectId, chat.id)
    // The key, if any, is the one that the user chose for that task.
    const fate = this.#handsOn(caller, { key: false, unguarded })
    const title = `Send a message to the task "${workspace.name}"`
    await this.#allow(caller, `${title}${why}`, message, {
      onPhone: { title, detail: `${said}${reads(artifacts)}`, ...(instead ? { rest: WHICH_LOGIN } : {}) },
      ...{ alsoFull, reach, fate },
    })
    this.#gate?.spreads(caller.turn.chatId, chat.id)
    // The user may have chosen another login for that task while they were asked.
    const { accountId, model, effort } = chat.lastTurn && !instead ? this.#store.goesOnAs(chat.lastTurn) : by
    const params = { id: randomUUID(), chatId: chat.id, accountId, model, text: message }
    const free = led && again ? this.#bot.reserve(agentsMore(this.#store, chat.id), 0, caller.turn.chatId) : null
    const fails = led && again ? this.#bot.failsNote(chat.id) : ''
    let started: Turn
    try {
      if (led) this.#bot.noteAction(again ? 'again' : 'tell', `A task of it wrote to "${workspace.name}".`, chat.id)
      started = this.#runner.start({ ...params, effort }, 'task')
      this.#bot.wrote(caller.turn.chatId, chat.id)
    } finally {
      free?.()
    }
    return started.id === turn?.id
      ? `Sent. "${workspace.name}" works now and takes it in at its next step.`
      : `Sent. "${workspace.name}" works on it now.${fails}`
  }

  /**
   * Plans a look at something later, in this chat. Only one that may change something asks the user, but not with full
   * permission.
   */
  async #followUp(caller: Caller, when: string, title: string, prompt: string, changes: boolean): Promise<string> {
    const asked = this.#followUps.check(caller.turn.chatId, { when, title, prompt })
    const next = caller.onlyReads ? this.#followUps.nextLook(caller.turn) : null
    const at = Math.max(asked, next?.earliest ?? 0)
    const day = new Date(at).toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })
    if (changes)
      await this.#allow(caller, `Plan a follow-up for ${day} that may change something`, `${title}\n${prompt}`, {
        onPhone: 'same',
        reach: WITHIN,
      })
    this.#followUps.add(caller.turn, { dueAt: at, title, prompt, onlyReads: !changes })
    const waiting = this.#followUps.waiting(caller.turn.chatId).map((one) => `- ${one.title}`)
    const often = next && next.inARow > 1 ? ` ${looksInARow(next.inARow)}` : ''
    return `Planned for ${day}. Vecdo starts it here by itself then, and the user sees it in the chat.${often}\nThis chat waits for:\n${waiting.join('\n')}`
  }

  #cancelFollowUp(caller: Caller, which: string): string {
    const waiting = this.#followUps.waiting(caller.turn.chatId)
    const found = waiting.find(({ id, title }) => id === which || same(title, which))
    if (!found) {
      const titles = waiting.map(({ title }) => `"${title}"`).join(', ')
      throw new Refused(
        `This chat has no follow-up "${which}" that waits. ${titles ? `There is ${titles}.` : ''}`.trim(),
      )
    }
    this.#followUps.change({ id: found.id, cancelled: true })
    return `Cancelled "${found.title}".`
  }

  /** Whether an account starts nothing now: it was removed or paused, or its limits are known to be used up. */
  #cannotWork(caller: Caller, account: Account, model: string): boolean {
    if (this.#isLed(caller)) return closedFor(account, model, botRules(this.#store)) !== null
    if (account.removedAt !== null || isPaused(account) || isUsedUp(account)) return true
    const { left, sure } = leftNow(account, model)
    return account.kind === 'login' && sure && left === 0
  }

  /** Throws when Vecdo Bot manages the tasks of this chat, so that a task does not get two orders against each other. */
  #mayDirect(caller: Caller, workspace: Workspace): void {
    const why = notByMain(this.#store, caller.turn, workspace)
    if (why) throw new Refused(why)
  }

  async #stop(caller: Caller, { workspace, chat }: Task): Promise<string> {
    this.#mayDirect(caller, workspace)
    const turn = chat.lastTurn
    // Where they said in this turn that it is to stop, nobody is asked, and only they let it go on (enough.ts).
    const found = turn && (await this.#enough.ofOther(caller.turn, chat.id, true))
    if (found?.how) return stoppedThere(workspace.name, { ...found, how: found.how })
    if (!turn || (turn.status !== 'running' && !chat.lined))
      return `"${workspace.name}" does not work now (${chat.status}).${found ? NOTHING_TO_STOP : ''}`
    const reach = this.#bot.leads(chat.id) ? WITHIN : BEYOND
    const alsoFull = this.#isLed(caller) && reach === BEYOND
    const title = `Stop the task "${workspace.name}"`
    // What it works on may be words of the engine, like that it goes on with another login.
    const onPhone = { title, rest: 'Your computer says what it works on.' }
    await this.#allow(caller, title, short(turn.text), { onPhone, alsoFull, reach })
    // Meanwhile it may have ended, or gone on by itself at its turn, which is the same work in a new turn. Nothing else
    // that began there since is stopped: the yes was for what stood on the card.
    const now = this.#store.findChat(chat.id)
    const last = now?.lastTurn
    // Neither done nor failed: there was nothing to stop.
    const nothing = (why: string) => {
      caller.used = []
      return why
    }
    if (!last || (last.status !== 'running' && !now?.lined))
      return nothing(
        `"${workspace.name}" does not work any more (${now?.status ?? 'it is gone'}), so nothing was stopped.`,
      )
    if (last.id !== turn.id && !goesOnFrom(this.#store, last, turn.id))
      return nothing(
        `"${workspace.name}" works on something new since you asked, so it was not stopped: ${short(last.text)}`,
      )
    await this.#runner.stop(last.id, 'user', 'task')
    return `Stopped "${workspace.name}".`
  }

  /**
   * The user stopped the work in this task, or in another one (enough.ts). The agent only says so: Vecdo reads their words
   * itself, and only these stop anything.
   */
  async #stopsWork(caller: Caller, which: string): Promise<string> {
    const { turn } = caller
    const task = which ? this.#task(caller, which) : null
    if (!task || task.chat.id === turn.chatId) return this.#enough.itself(turn)
    const { workspace, chat } = task
    if (this.#bot.is(chat.id)) throw new Refused(NOT_THE_BOT)
    if (!chat.lastTurn) throw new Refused(`Nothing was done in "${workspace.name}" yet.`)
    const found = await this.#enough.ofOther(turn, chat.id)
    if (!found) throw new Refused(ONLY_THEY)
    if (!found.how) throw new Refused(notEndedThere(workspace.name, found.why))
    return stoppedThere(workspace.name, { ...found, how: found.how })
  }

  /** A folder of the user as a project, or a repository cloned next to the folder of this project, after asking. */
  async #addProject(caller: Caller, path: string, url: string, into: string): Promise<string> {
    if (url) {
      const name = basename(url.replace(/\/+$/, '')).replace(/\.git$/, '') || 'repository'
      const beside = dirname(this.#store.getProject(caller.projectId).path)
      const target = join(into || beside, name)
      const isBeside = dirname(target) === beside && beside !== homedir()
      await this.#allow(caller, `Clone a repository into ${target}`, url, {
        onPhone: { title: 'Clone a repository', detail: url, rest: 'Your computer says into which folder.' },
        alsoFull: this.#isLed(caller),
        fate: cloneFate({ beside: isBeside, name, outside: this.#readOutside(caller) }),
      })
      const project = await this.#workspaces.cloneProject({ id: randomUUID(), url, path: target })
      return `Cloned ${url} into ${project.path}. It is the project ${project.name} now.`
    }
    if (!path) throw new Refused('Say the folder to add, or the address of a repository to clone with url.')
    await this.#allow(caller, `Add the folder ${path} as a project`, path, {
      onPhone: 'same',
      alsoFull: this.#isLed(caller),
    })
    const project = await this.#workspaces.addProject({ id: randomUUID(), path })
    return `Added ${project.path} as the project ${project.name}.`
  }

  /**
   * Another repository that this task changes too, like the frontend while it works on the backend: it becomes one of
   * the product, and the task gets a folder of it on a branch of its own. The guard opens a folder only when a turn
   * starts, so the task goes on by itself in a new turn when this one ends.
   */
  async #changeRepository(caller: Caller, which: string): Promise<string> {
    if (!which.trim()) throw new Refused('Say which repository: another project, or its whole path.')
    const project = this.#store.getProject(caller.projectId)
    const { workspaceId } = this.#store.getChat(caller.turn.chatId)
    const wanted = which.trim()
    const named = (name: string) => name.toLowerCase() === wanted.toLowerCase()
    const other = this.#store.listProjects().find((p) => p.id !== project.id && (p.id === wanted || named(p.name)))
    // Never a path of another computer: looking at it would sign the user in to that server.
    const whole = isAbsolute(wanted) ? namedByAgent(wanted, project.path) : null
    const path = other
      ? other.path
      : (project.repositories.find((repository) => named(basename(repository))) ??
        (whole && existsSync(whole) ? whole : null))
    if (!path) {
      const names = this.#store
        .listProjects()
        .filter((p) => p.id !== project.id)
        .map(({ name }) => name)
      throw new Refused(
        `There is no project or repository called ${which}. The other projects: ${names.join(', ') || 'none'}.`,
      )
    }
    if (samePath(resolve(path), resolve(project.path)))
      throw new Refused('That is the repository of this task already.')
    const name = other?.name ?? basename(path)
    const already = this.#store
      .getWorkspace(workspaceId)
      .repositories.find((r) => samePath(r.repository, resolve(path)))
    if (already) return `This task changes ${name} already, in ${already.path} on the branch ${already.branch}.`
    const title = `Change ${name} too`
    const gets =
      'This task gets a folder of it on a branch of its own, where it can commit, push and open pull requests.'
    await this.#allow(caller, title, `${path}\n${gets}`, {
      onPhone: { title, detail: gets, rest: 'Your computer says where it is.' },
      alsoFull: this.#isLed(caller),
    })
    if (!sameIn(project.repositories, path)) {
      this.#workspaces.setRepositories(project.id, [...project.repositories, path])
    }
    const workspace = await this.#workspaces.addRepository(workspaceId, path)
    const folder = workspace.repositories.find((r) => samePath(r.repository, resolve(path)))
    if (!folder) throw new Refused(`${name} could not get a folder for this task.`)
    this.#runner.goOnAfter(caller.turn.id, repositoryOpened(name, folder.path, folder.branch))
    return repositoryComing(name, folder.path, folder.branch)
  }

  /**
   * A port on 127.0.0.1 that leads to a host, for a program of the task in the guard of Windows that takes no proxy,
   * like the client of a database: it reaches the same hosts as through the proxy, so nobody is asked.
   */
  async #forward(caller: Caller, host: string, port: unknown): Promise<string> {
    if (!this.#network) throw new Refused('Programs here reach the network themselves: connect to the host directly.')
    if (!host) throw new Refused('Say which host to forward to.')
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65_535) {
      throw new Refused('Say the port of the host, a number from 1 to 65535.')
    }
    const { workspaceId } = this.#store.getChat(caller.turn.chatId)
    let local: number
    try {
      local = await this.#network.forward(workspaceId, host, port)
    } catch (error) {
      throw new Refused((error as Error).message)
    }
    return `127.0.0.1:${local} leads to ${host} port ${port} while this task lasts. Connect the program there, and keep checking the certificate of ${host} where it can, like psql with "host=${host} hostaddr=127.0.0.1 port=${local} sslmode=verify-full".`
  }

  /**
   * A command that the data guard blocks, run outside it in the folder of the task once the user allows it: once, or
   * with Full access for the project, which then never asks again. A turn keeps its guard until its next message, so
   * after Full access this runs without asking for the rest of the turn. With full permission nobody is asked: it runs in
   * the minimum guard, or is left out. `noGuard`: its agent says that it needs what that one keeps closed.
   */
  async #outsideGuard(caller: Caller, command: string, why: string, noGuard: boolean): Promise<string> {
    if (!command) throw new Refused('Say which command to run.')
    if (!why) throw new Refused('Say why it has to run outside the data guard.')
    const isThere = this.#decisions.whileThere(caller.turn)
    await this.#runner.untilPlace(caller.turn, true)
    if (!isThere()) throw new TurnEnded()
    const project = this.#store.getProject(caller.projectId)
    const workspaceId = this.#store.getChat(caller.turn.chatId).workspaceId
    const { path } = this.#store.getWorkspace(workspaceId)
    // What it would open in another app, Vecdo shows itself, like for a command in the guard: nothing is asked for it.
    // Read in the language in which it would run here, see `runOutside`.
    const shell = isWindows ? 'powershell' : 'sh'
    const instead = await this.#openHere?.instead(caller.turn, command, path, path, shell)
    if (instead?.shown) return instead.message
    if (instead) throw new Refused(instead.message)
    const folders = this.#workspaces.folders(workspaceId).map(({ path }) => path)
    const leaks = await this.#runner.leaksInPush(caller.turn, command, folders, path, shell)
    if (leaks) throw new Refused(leaks)
    let given = ''
    // What the chat says once it has run well, like data of a database here that went without a question.
    let told: string[] = []
    // What stood on the list of the user and is done with it, where how it ended is written down.
    let used: string[] = []
    // What the user did not allow themselves runs in the minimum guard, never without any.
    let within: ((command: string[]) => string[]) | null = null
    // Whether that guard is what may stop it.
    let isHeld = false
    // The folder of a git that nobody let run a hook.
    let noHooks: string | undefined
    // In a task of Vecdo Bot, Full access is a guard too (`accessOf`), so the user is asked as without Full access:
    // nothing that the bot began runs without a guard, but the one command that they allow.
    const { unguarded, led } = accessOf(this.#store, project.id, caller.turn.chatId)
    if (!unguarded || led) {
      // Neither for another task whose step waits for the user, nor before it was tried in the guard.
      const waits = this.#runner.waitsForUser(caller.turn, command, undefined, true)
      if (waits) throw new Refused(waits)
      const tries = (asks: boolean) => this.#runner.tries(caller.turn, command, shell, asks)
      // One question for the whole line, which also names what else in it is asked, like a forced push.
      const answer = await this.#decisions.outsideGuard(caller.turn, command, why, folders, noGuard, tries, isThere)
      if ('refused' in answer) throw new Refused(answer.refused)
      told = answer.told
      used = answer.used
      const { opens, listing } = answer
      if (listing) within = () => jobbed(listing)
      else if (opens) within = (line) => this.#guard(line, [...withTheirGit(folders), ...opens])
      else if (answer.minimum) within = (line) => fullAccessGuard(true)(line, withTheirGit(folders))
      isHeld = answer.minimum
      noHooks = answer.noHooks
      if (answer.ran === 'full') {
        this.#store.setProjectAccess(project.id, 'full')
        given = led
          ? `The user gave ${project.name} Full access: from the next message on you work in Vecdo's minimum guard, as a task that Vecdo Bot leads. What it blocks goes with this tool, which asks each time.\n\n`
          : `The user gave ${project.name} Full access: from the next message on you work without the data guard. Until then, run what it blocks with this tool, which no longer asks.\n\n`
      }
    } else {
      // Full access asks nothing else, but deleting data and rewriting the history of git are still asked, here too.
      const asks = [caller.turn, command, folders, undefined, why, null, 'sh', false, isThere] as const
      const permission = await this.#decisions.permit(...asks)
      if (!permission.allowed) throw new Refused(permission.message)
      told = permission.told ?? []
      used = permission.used ?? []
    }
    // It ends with the turn, so that Stop also stops what runs outside the guard.
    const ended = () => this.#store.findTurn(caller.turn.id)?.status !== 'running'
    // It may write where the data guard let nothing write, like over the `.env` of the user's own checkout.
    await this.#decisions.keepEnv(caller.turn, [...folders, project.path, ...project.repositories])
    const isOver = this.#runner.beginsOutside(caller.turn, command, { folders, folder: path, dialect: shell })
    // What it changes in git is what the user let it do: no turn puts it back (turn-git.ts).
    const marks = this.#runner.marksFor(caller.turn.chatId)
    const env = { ...(noHooks === undefined ? process.env : withoutHooks(noHooks)), ...marks }
    const { output, code, stopped } = await asTheUserLet(folders, () =>
      runOutside(command, path, ended, within, env),
    ).finally(isOver)
    const isWell = code === 0 && !stopped
    this.#store.endAside(used, endOf(command, isWell))
    this.#store.endPassed(caller.turn, command, endOf(command, isWell))
    if (isWell) {
      for (const text of told) this.#store.append(caller.turn, { type: 'notice', text })
      // Done now, so it waits for the user no more, should it stand on their list.
      this.#store.settleRun(caller.turn.chatId, command, null, true, endOf(command, true))
    }
    // It was not asked, so nobody could tell its agent that this guard is what stopped it.
    isHeld &&= !stopped && code !== 0 && this.#store.fullPermissionIn(caller.turn.chatId)
    const end =
      stopped === 'time'
        ? `It was stopped after ${OUTSIDE_MINUTES} minutes.`
        : stopped === 'turn'
          ? 'It was stopped, because this turn ended.'
          : `It ended with exit code ${code}.`
    return `${given}${end}${isHeld ? HELD_THERE : ''}\n${output || '(It printed nothing.)'}`
  }

  /**
   * Moves files and folders to the Trash after the user allowed it, each measured by Vecdo itself, as the owner decided on
   * 2026-12-10: the gentle way to free space on this computer, from where things can be put back.
   */
  async #trash(caller: Caller, given: unknown, why: string): Promise<string> {
    const paths = [
      ...new Set(Array.isArray(given) ? given.filter((path): path is string => typeof path === 'string') : []),
    ]
    if (paths.length === 0) throw new Refused(`Give the whole paths of what should go to the ${TRASH}.`)
    if (paths.length > MOST_IN_TRASH) throw new Refused(`At most ${MOST_IN_TRASH} at once.`)
    if (!why) throw new Refused('Say why they can go.')
    if (this.#trashCan.missing) throw new Refused(`Nothing went to the ${TRASH}. ${this.#trashCan.missing}`)
    // Before anything looks at them: a path of another computer would sign the user in to that server.
    if (paths.some(isElsewhere))
      throw new Refused(`Nothing went to the ${TRASH}. Give files and folders of this computer.`)
    const projects = this.#store.listProjects().flatMap(({ path, repositories }) => [path, ...repositories])
    const { home, move } = this.#trashCan
    const refused = paths
      .map((path) => trashRefusal(path, { dataDir: this.#dataDir, projects, home }))
      .filter((reason) => reason !== null)
    if (refused.length > 0) throw new Refused(`Nothing went to the ${TRASH}. ${refused.join('. ')}.`)
    const whole = [...new Set(paths.flatMap((path) => trashPath(path, home) ?? []))]
    const isThere = this.#decisions.whileThere(caller.turn)
    const items = await measure(whole)
    const answer = await this.#decisions.moveToTrash(caller.turn, items, why, home, isThere)
    if ('refused' in answer) throw new Refused(answer.refused)
    const failed = await move(answer.chosen)
    this.#store.endAside(answer.used ?? [], failed.length === 0 ? 'well' : 'failed')
    const largestFirst = [...items].sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1))
    this.#store.endPassed(caller.turn, trashLines(largestFirst, home), failed.length === 0 ? 'well' : 'failed')
    const moved = largestFirst.filter(
      ({ path }) => answer.chosen.includes(path) && !failed.some((one) => one.path === path),
    )
    const kept = largestFirst.filter(({ path }) => !answer.chosen.includes(path))
    const total = totalOf(moved)
    if (moved.length > 0) {
      const size = total === null ? '' : `, ${bytesInWords(total)}`
      this.#store.append(caller.turn, {
        type: 'notice',
        text: `Moved to the ${TRASH}${size}:\n${trashLines(moved, home)}`,
      })
    }
    const lines = [
      moved.length > 0 &&
        `Moved to the ${TRASH}${total === null ? '' : `, ${bytesInWords(total)} together`}:\n${trashLines(moved, home)}\nThey can be put back from the ${TRASH}. Their space is free only when it is emptied: ask the user before you empty it.`,
      kept.length > 0 && `The user kept these, so leave them as they are:\n${trashLines(kept, home)}`,
      failed.length > 0 &&
        `These could not be moved:\n${failed.map(({ path, why: reason }) => `- ${path}: ${reason}`).join('\n')}`,
    ]
    return lines.filter(Boolean).join('\n\n')
  }

  /** What another task is told of the steps of this one that wait for the user, so that it does none of them for it. */
  #asides(caller: Caller): string {
    return this.#toldOthers(caller, handedAsides(asidesOfTask(this.#store, caller.turn.chatId)))
  }

  /** What another task is told of the artifacts of this project that it should read, with their whole paths. */
  #handed(caller: Caller, wanted: string[]): string {
    if (wanted.length === 0) return ''
    const known = this.#context.listArtifacts(caller.projectId)
    const pages = wanted.map((name) => {
      const entry = known.find((one) => one.name === name.trim())
      if (!entry) {
        const all = known.map((one) => one.name).join(', ') || 'none'
        throw new Refused(`There is no artifact ${name} in this project. Its artifacts: ${all}.`)
      }
      this.#gate?.spreads(entry.chatId, caller.turn.chatId)
      return { title: entry.title, file: this.#context.artifactFile(caller.projectId, entry.name) }
    })
    return handedArtifacts(pages)
  }

  #listArtifacts(caller: Caller, which: string): string {
    const project = which ? this.#project(which) : this.#store.getProject(caller.projectId)
    const pages = this.#context.listArtifacts(project.id)
    if (pages.length === 0) return `${project.name} has no artifacts yet.`
    const chats = this.#store.listChats()
    const careful = this.#careful(caller)
    return pages
      .map(({ name, title, kind, chatId, at }) => {
        const by = chats.find(({ id }) => id === chatId)?.title ?? 'a task that is gone'
        const when = new Date(at).toISOString().slice(0, 16).replace('T', ' ')
        const what = kind === 'html' ? 'a page' : 'Markdown'
        const isBot = this.#bot.is(caller.turn.chatId)
        const marked = careful && chatId !== caller.turn.chatId && this.#store.outsideOf(chatId, 'ever') !== null
        // The bot needs the titles to know which page is meant. It has these words before it then, but only in this turn,
        // while a task that it leads would carry them from now on.
        if (marked && isBot) this.#gate?.spreads(chatId, caller.turn.chatId)
        if (marked && !isBot)
          return `- ${name}: ${what} of the task ${shortId(chatId)} at ${when} UTC, which read text from outside, so its title is not here: read_artifact shows the page`
        return `- ${name}: "${title}", ${what}, shown by "${by}" at ${when} UTC`
      })
      .join('\n')
  }

  #readArtifact(caller: Caller, name: string, which: string): string {
    if (!name) throw new Refused('Say which artifact.')
    const project = which ? this.#project(which) : this.#store.getProject(caller.projectId)
    let text: string
    try {
      text = this.#context.readArtifact(project.id, name).text
    } catch {
      throw new Refused(`There is no artifact ${name} in ${project.name}. list_artifacts shows its artifacts.`)
    }
    const by = this.#context.listArtifacts(project.id).find((page) => page.name === name)?.chatId
    if (by) this.#gate?.spreads(by, caller.turn.chatId)
    return text.length > MOST_READ ? `${text.slice(0, MOST_READ)}\n\n[The rest is cut.]` : text
  }

  /**
   * A page in the chat that opens beside it, kept in the notes of the project, where every agent of the project can
   * read it. It changes nothing of the user's, so nobody is asked.
   */
  #showArtifact(caller: Caller, title: string, wanted: string, html: unknown, markdown: unknown): string {
    if (!title) throw new Refused('Say what the page is, with title.')
    const kind = typeof html === 'string' && html.trim() ? 'html' : 'markdown'
    const given = kind === 'html' ? (html as string) : typeof markdown === 'string' ? markdown : ''
    // It goes into the notes of the project, which every other task reads.
    const text = this.#toldOthers(caller, given)
    if (!text.trim()) throw new Refused('Give the page as html, or as markdown.')
    if (text.length > MOST_ARTIFACT) throw new Refused(`The page is too long, at most ${MOST_ARTIFACT} letters.`)
    // A title in another script, like Burmese, has no letters for a name: its own short hash keeps it apart.
    const name = slug(wanted || title, '') || `page-${createHash('sha256').update(title).digest('hex').slice(0, 8)}`
    const shown = title.slice(0, 200)
    this.#context.saveArtifact(caller.projectId, { name, kind, text, title: shown, chatId: caller.turn.chatId })
    this.#store.append(caller.turn, { type: 'artifact', name, title: shown, kind })
    return `The user sees the page "${title}" in the chat now, as the artifact ${name}. Agents of this project find it with list_artifacts, and another task gets it when you name it in new_task, new_tasks or message_task.`
  }

  /** A file of the agent, like a screenshot of the app it tested, in the chat, as a copy that the chat keeps. */
  async #showFile(caller: Caller, path: string, title: string): Promise<string> {
    if (!path) throw new Refused('Give the path of the file.')
    const { path: folder } = this.#store.getWorkspace(this.#store.getChat(caller.turn.chatId).workspaceId)
    const from = fileOf(path, folder)
    const kept = await this.#attachments.keepFile(from)
    const { path: _copy, ...file } = kept
    // Where the agent's file is, the original, for Show in Finder.
    this.#store.append(caller.turn, { type: 'file.shown', file, title: title.slice(0, 200) || null, from })
    return `The user sees ${file.name} in the chat now.`
  }

  /**
   * A question with a picture on each choice that has one, as the owner chose on 2026-12-10, so that the user sees
   * what they choose, also in the main chat of the task. The pictures are kept with the chat, like those of show_file.
   * The user may also answer in their own words.
   */
  async #askUser(caller: Caller, question: string, given: unknown, multiple: boolean): Promise<string> {
    if (!question) throw new Refused('Give the question.')
    const listed = Array.isArray(given) ? given : []
    const choices = listed.flatMap((option) => {
      if (typeof option !== 'object' || option === null) return []
      const { label, description, picture } = option as Record<string, unknown>
      const name = typeof label === 'string' ? label.trim() : ''
      if (!name) return []
      return [
        {
          label: name.slice(0, 200),
          description: typeof description === 'string' && description.trim() ? description.trim().slice(0, 500) : null,
          picture: typeof picture === 'string' ? picture.trim() : '',
        },
      ]
    })
    if (choices.length < 2) throw new Refused('Give at least two options, each with a label.')
    if (choices.length > MOST_CHOICES) throw new Refused(`At most ${MOST_CHOICES} options.`)
    if (new Set(choices.map(({ label }) => label)).size !== choices.length) {
      throw new Refused('Give each option a label of its own.')
    }
    const { path: folder } = this.#store.getWorkspace(this.#store.getChat(caller.turn.chatId).workspaceId)
    // Copies that the chat keeps, made in the data guard like those of show_file, so that a picture that leads to what
    // agents may not read is not kept. A file that is not there, too large, closed to agents, no picture or that could
    // not be copied refuses the whole question, and the copies made before it go. At most 10 MB each, like a file of a
    // message: a question card reads all of its pictures at once, and so much at once could cut the window off.
    const kept: string[] = []
    const options: { label: string; description: string | null; picture?: Attachment & { from: string } }[] = []
    for (const { label, description, picture } of choices) {
      if (!picture) {
        options.push({ label, description })
        continue
      }
      try {
        const from = fileOf(picture, folder)
        const { path: copy, ...file } = await this.#attachments.keepFile(from, ATTACHMENT_BYTES)
        kept.push(file.id)
        // By what the copy is, not by its name.
        if (!isShownPicture(copy, file.mediaType)) {
          throw new Refused(
            `${file.name} of "${label}" is no picture that Vecdo shows: PNG, JPEG, GIF, WebP or SVG. Show other files with show_file.`,
          )
        }
        options.push({ label, description, picture: { ...file, from } })
      } catch (error) {
        this.#attachments.forget(kept)
        throw error
      }
    }
    const id = randomUUID()
    let answer: string
    try {
      answer = await this.#decisions.ask(
        caller.turn,
        { title: question.slice(0, 500), detail: null, options, multiple },
        id,
      )
    } catch (error) {
      // The turn ended while the pictures were copied: nothing was asked, and no question keeps the copies.
      if (error instanceof TurnEnded) this.#attachments.forget(kept)
      throw error
    }
    return this.#decisions.toldAnswer(id, answer) ?? `The user answered: ${answer}`
  }

  /** The folder of a project or of a task on another branch, after the user has read what that does. */
  async #switchBranch(caller: Caller, branch: string, task: string, which: string): Promise<string> {
    if (!branch) throw new Refused('Say which branch.')
    const found = task ? this.#task(caller, task) : null
    const project = found
      ? this.#store.getProject(found.workspace.projectId)
      : which
        ? this.#project(which)
        : this.#store.getProject(caller.projectId)
    const target = found ? { workspaceId: found.workspace.id, branch } : { projectId: project.id, branch }
    const where = found ? `the task "${found.workspace.name}"` : `the folder of ${project.name}`
    const preview = await this.#workspaces.switchPreview(target)
    if (!preview.canSwitch) throw new Refused(preview.consequences.join(' '))
    await this.#allow(caller, `Switch ${where} to ${branch}`, preview.consequences.join('\n'), {
      onPhone: 'same',
      ...{ alsoFull: this.#isLed(caller), fate: switchFate(!found) },
    })
    await this.#workspaces.switchBranch(target)
    return `Switched ${where} to ${branch}.`
  }

  /**
   * Asks the user, unless they have allowed the same for this task or for good in this project, or gave the project Full
   * access. `alsoFull`: not even then, like when a task of Vecdo Bot reaches beyond what the bot leads, so that nothing
   * gets further through a project with Full access than through the bot itself. `reach`: whether Vecdo Bot may allow
   * it, because it stays within the tasks that it leads; without it, it reaches beyond them. `spends`: it chooses an API
   * key, which neither Full access nor a bypass of all permissions answers. `fate`: what becomes of it with full
   * permission (full-permission-own.ts), where it runs unless it says else. `onPhone`: what a phone of the user is told
   * of it, never a login or a key, nor a folder that the agent did not name itself.
   */
  async #allow(
    caller: Caller,
    title: string,
    detail: string,
    how: { onPhone: OnPhone; alsoFull?: boolean; spends?: boolean; reach?: Judged; fate?: Fate },
  ): Promise<void> {
    const about = { reach: BEYOND, fate: OF_VECDO, ...how }
    const permission = await this.#decisions.allowTool(caller.turn, title, detail, null, about)
    if (!permission.allowed) throw new Refused(permission.message)
    caller.used?.push(...(permission.used ?? []))
  }

  /** What the task that asks read from outside, like a page of the web. */
  #readOutside({ turn }: Caller): string | null {
    return outsideTold(this.#store.outsideOf(turn.chatId))
  }

  /** What becomes of giving work to another task with full permission: `unguarded` says how that one works. */
  #handsOn(caller: Caller, to: { key: boolean; unguarded: boolean }): Fate {
    const own = accessOf(this.#store, caller.projectId, caller.turn.chatId)
    return handsOnFate({
      ...{ key: to.key, freer: to.unguarded && !own.unguarded, outside: this.#readOutside(caller) },
    })
  }

  /** The same of new tasks, by the worst of them. The key that the user chose for this task is not a choice of its agent. */
  #startFate(caller: Caller, plans: readonly Plan[]): Fate {
    const fates = plans.map(({ account, project }) =>
      this.#handsOn(caller, { key: this.#choosesKey(caller, account), unguarded: project.access === 'full' }),
    )
    return fates.find(({ does }) => does === 'critical') ?? OF_VECDO
  }

  #tasks(projectId?: string): Task[] {
    const workspaces = new Map(this.#store.listWorkspaces(projectId).map((workspace) => [workspace.id, workspace]))
    return this.#store.listChats().flatMap((chat) => {
      const workspace = workspaces.get(chat.workspaceId)
      return workspace ? [{ workspace, chat }] : []
    })
  }

  /**
   * By id, name or branch, also by the name that it was made with. A name is looked for in the caller's project first. Of
   * two with the same one none is taken for the other.
   */
  #task(caller: Caller, which: string): Task {
    if (!which) throw new Refused('Say which task: its id, name or branch.')
    const all = this.#tasks()
    const byId = all.find(({ chat, workspace }) => chat.id === which || workspace.id === which)
    if (byId) return byId
    const named = (tasks: Task[]) =>
      tasks.filter(({ workspace: { name, formerName = name, branch } }) =>
        [name, formerName, branch].some((one) => same(one, asName(which))),
      )
    const here = named(all.filter(({ workspace }) => workspace.projectId === caller.projectId))
    const found = here.length > 0 ? here : named(all)
    if (found.length === 1 && found[0]) return found[0]
    if (found.length === 0) throw new Refused(`There is no task "${which}". list_tasks shows them.`)
    const each = found.map(({ chat, workspace }) => `${chat.id} "${workspace.name}"`)
    throw new Refused(`Several tasks are or were called "${which}": ${each.join(', ')}. Use the id.`)
  }

  /** Another task than the one that asks. */
  #other(caller: Caller, which: string): Task {
    const task = this.#task(caller, which)
    if (task.chat.id === caller.turn.chatId) throw new Refused('This is your own task.')
    if (this.#bot.is(task.chat.id)) throw new Refused(NOT_THE_BOT)
    return task
  }

  #project(which: string): Project {
    const projects = this.#store.listProjects()
    const found = projects.find(({ id, name }) => id === which || same(name, which))
    if (!found) throw new Refused(`There is no project "${which}". list_projects shows them.`)
    return found
  }

  #account(which: string): Account {
    const accounts = this.#store.listAccounts()
    const found = accounts.find(({ id, label }) => id === which || same(label, which))
    if (!found) throw new Refused(`There is no account "${which}". list_accounts shows them.`)
    return found
  }

  #accountName(id: string): string {
    return this.#store.listAccounts({ removed: true }).find((account) => account.id === id)?.label ?? 'an account'
  }
}

/** The folders of a task, each with the git folder that holds its commits, when it has one. */
const withTheirGit = (folders: string[]): string[] =>
  folders.flatMap((folder) => {
    try {
      return [folder, gitCommonDir(folder)]
    } catch {
      return [folder] // a folder without git, or a broken one
    }
  })

/** The file that an agent names, before anything looks at it. */
const fileOf = (path: string, folder: string) => {
  const file = namedByAgent(path, folder)
  if (file === null) throw new Refused('Give a file of this computer.')
  return file
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

const short = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > LINE ? `${line.slice(0, LINE - 1)}…` : line
}

/** How long a command outside the guard may run. */
const OUTSIDE_MINUTES = 10
/** How much of its output the agent gets: the end, where the result and the errors are. */
const OUTSIDE_OUTPUT = 40_000
/** How long a command outside the guard has to end by itself after it was asked to. */
const OUTSIDE_STOP_MS = 3_000

/**
 * Runs a command as the user, outside the data guard, in `cwd`, until it ends, `ended` says so, or the time is up. What
 * it prints, the end of it when it is long.
 *
 * `within`: the guard that it runs in all the same, when not the user allowed it but Vecdo Bot (phase P2 of its
 * design), which lets nothing run without a guard: the minimum guard, with the folders of the task (`fullAccessGuard`).
 * When that guard cannot be made, it throws and nothing runs.
 */
export function runOutside(
  command: string,
  cwd: string,
  ended: () => boolean,
  within: ((command: string[]) => string[]) | null = null,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ output: string; code: number | null; stopped: 'time' | 'turn' | null }> {
  return new Promise((done) => {
    // Agents write PowerShell on Windows, and sh elsewhere.
    const line = isWindows ? jobbed(inPowerShell(command)) : inShell(command)
    const [shell = '', ...args] = givingWay(within ? within(line) : line)
    // In a group of its own, so that a stop also ends what it started.
    const quiet = { ...env, ...gitAsksNobody() }
    const child = spawn(shell, args, { cwd, env: quiet, detached: !isWindows, windowsHide: true })
    giveWay(child.pid)
    let output = ''
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-OUTSIDE_OUTPUT * 2)
    }
    child.stdout?.on('data', keep)
    child.stderr?.on('data', keep)
    let stopped: 'time' | 'turn' | null = null
    // Politely first, like the CLIs and the checks: a git that is killed at once leaves its `index.lock`, and no `add`,
    // `commit` or `merge` works in the task after it. Then for sure. On Windows the helper of its job asks it with Ctrl+C.
    const stop = (why: 'time' | 'turn') => {
      if (stopped) return
      stopped = why
      killTree(child)
      setTimeout(() => killTree(child, 'SIGKILL'), OUTSIDE_STOP_MS).unref()
    }
    const timer = setTimeout(() => stop('time'), OUTSIDE_MINUTES * 60_000)
    const watch = setInterval(() => ended() && stop('turn'), 1000)
    let finished = false
    const finish = (code: number | null) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      clearInterval(watch)
      const cut = output.length > OUTSIDE_OUTPUT
      done({ output: (cut ? `…\n${output.slice(-OUTSIDE_OUTPUT)}` : output).trimEnd(), code, stopped })
    }
    child.on('error', (error) => {
      output += error.message
      finish(null)
    })
    // A server that the command started in the background keeps the output open: the command is done when the shell
    // ends, after a moment for what it printed last.
    child.on('exit', (code) => setTimeout(() => finish(code), 300))
    child.on('close', (code) => finish(code))
  })
}

/** The pictures that the app shows on a choice, by the media type of their name. */
const SHOWN_PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'])

/**
 * Whether a kept file is a picture that the app shows: by its name, and by its first bytes, which a name cannot fake,
 * like a text file named shot.png. A picture of another of these kinds than its name says is still one.
 */
export function isShownPicture(path: string, mediaType: string): boolean {
  if (!SHOWN_PICTURES.has(mediaType)) return false
  const head = Buffer.alloc(256)
  let length = 0
  let fd: number | null = null
  try {
    // Only the copy itself, like readFileItself of as-agent.ts: never through a link, never waiting on a pipe.
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0))
    if (!fstatSync(fd).isFile()) return false
    length = readSync(fd, head, 0, head.length, 0)
  } catch {
    return false
  } finally {
    if (fd !== null) closeSync(fd)
  }
  const bytes = head.subarray(0, length)
  const starts = (at: number, text: string) => bytes.subarray(at, at + text.length).toString('latin1') === text
  const png = starts(0, '\x89PNG\r\n\x1a\n')
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  const gif = starts(0, 'GIF87a') || starts(0, 'GIF89a')
  const webp = starts(0, 'RIFF') && starts(8, 'WEBP')
  const svg = /^(\uFEFF)?\s*</.test(bytes.toString('utf8'))
  return png || jpeg || gif || webp || (mediaType === 'image/svg+xml' && svg)
}
