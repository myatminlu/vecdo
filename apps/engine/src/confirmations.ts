import { randomUUID } from 'node:crypto'
import {
  AT_ONCE,
  type Confirmation,
  doneAnyway,
  FULL_ACCESS_KEEPS,
  FULL_ACCESS_MEANS,
  FULL_PERMISSION_RISK,
  type FullAccess,
  getsFullAccess,
  isProven,
  LEFT_OUT_THEN,
  type Proof,
  RequestError,
  STAYS,
  STILL_GUARDED,
  type Stays,
  WITHOUT_TELEMETRY,
} from '@vecdo/protocol'
import type { Store } from './store.ts'
import { personTime } from './vecdo-bot-board.ts'
import { inLine } from './vecdo-bot-lines.ts'

// What `vecdo` in a terminal asks that only an app grants, as the owner chose on 2026-12-19: the terminal waits, the app
// shows what it would do, and nothing changes until the user says yes there (`devices.ts`).

/** How long a terminal waits for the yes. */
const WAIT_MS = 10 * 60_000
/** How long Vecdo Bot waits for the app that sent the message in which the user asked for it, which answers by itself. */
const ASKED_WAIT_MS = 60_000
/** Whose values are never shown: a key of an API, the variables and headers of a server. */
const SECRET = /key|token|secret|password|authorization|env|headers/i
const DETAIL_MAX = 2_000

interface Waiting {
  confirmation: Confirmation
  /** Whoever asked, so that what waits is dropped when it goes away. */
  from: object
  resolve: (answer: { by: string; proof: Proof | undefined }) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export class Confirmations {
  readonly #store: Store
  readonly #waiting = new Map<string, Waiting>()
  readonly #listeners = new Set<(confirmations: Confirmation[]) => void>()
  readonly #waitMs: number

  constructor(store: Store, waitMs = WAIT_MS) {
    this.#store = store
    this.#waitMs = waitMs
  }

  onChange(listener: (confirmations: Confirmation[]) => void): void {
    this.#listeners.add(listener)
  }

  /** Everything that waits, the oldest first. */
  list(): Confirmation[] {
    return [...this.#waiting.values()].map(({ confirmation }) => confirmation)
  }

  /**
   * Waits until the user says yes in an app, and gives the app that said so, with its signature when the request needs
   * one. A no, a terminal that went away and too long a wait end it with an error, and nothing was changed. `asked`: the
   * user asked Vecdo Bot for it with this message (in-their-place.ts), so the app that they wrote it in says yes itself.
   */
  ask(
    from: object,
    method: string,
    params: unknown,
    asked?: Confirmation['asked'],
  ): Promise<{ by: string; proof: Proof | undefined }> {
    const id = randomUUID()
    const { title, detail } = describe(this.#store, method, params)
    const confirmation = {
      id,
      method,
      params: isProven(method) ? params : masked(params),
      title,
      detail,
      proven: isProven(method),
      at: Date.now(),
      ...(asked ? { asked } : {}),
    }
    const late = asked
      ? 'The app of the owner has to sign this, and none did, so it is probably closed. Nothing was changed. It is done when they write it again with the app open.'
      : 'Nobody confirmed it in the Vecdo app in time. Nothing was changed.'
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.#drop(id)
          reject(new RequestError('unauthorized', late))
        },
        asked ? Math.min(ASKED_WAIT_MS, this.#waitMs) : this.#waitMs,
      )
      timer.unref()
      this.#waiting.set(id, { confirmation, from, resolve, reject, timer })
      this.#changed()
    })
  }

  /** The yes or no of the user in an app. */
  answer(id: string, yes: boolean, by: string, proof: Proof | undefined): void {
    const waiting = this.#waiting.get(id)
    if (!waiting) throw new RequestError('not_found', 'This no longer waits')
    this.#drop(id)
    if (yes) waiting.resolve({ by, proof })
    else waiting.reject(new RequestError('unauthorized', 'You said no in the Vecdo app. Nothing was changed.'))
  }

  /** The exact request that waits, which an app signs. */
  requestOf(id: string): { method: string; from: object } | null {
    const waiting = this.#waiting.get(id)
    return waiting ? { method: waiting.confirmation.method, from: waiting.from } : null
  }

  /** Whoever asked went away: nothing of theirs waits any longer. */
  left(from: object): void {
    for (const [id, waiting] of this.#waiting) {
      if (waiting.from !== from) continue
      this.#drop(id)
      waiting.reject(new RequestError('unauthorized', 'The terminal went away before you confirmed it.'))
    }
  }

  #drop(id: string): void {
    const waiting = this.#waiting.get(id)
    if (!waiting) return
    clearTimeout(waiting.timer)
    this.#waiting.delete(id)
    this.#changed()
  }

  #changed(): void {
    const all = this.list()
    for (const listener of this.#listeners) listener(all)
  }
}

/** The same value without what must not be shown, like the key of an API or the variables of a server. */
export function masked(value: unknown, key = ''): unknown {
  if (value === null || value === undefined) return value
  if (key && SECRET.test(key)) return '•••'
  if (Array.isArray(value)) return value.map((each) => masked(each))
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, masked(each, name)]))
  }
  return value
}

const shown = (value: unknown): string => {
  const text = JSON.stringify(masked(value), null, 2) ?? ''
  return text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX - 1)}…` : text
}

/** The risk of full permission, told before the user turns it on, in the words that the app says it in everywhere. */
const riskOf = (store: Store): string => {
  const { askBefore, fullAccess } = store.getSettings()
  return [
    `${FULL_PERMISSION_RISK.lead} ${FULL_PERMISSION_RISK.text}`,
    ...[STILL_GUARDED, LEFT_OUT_THEN, doneAnyway(askBefore, fullAccess), AT_ONCE],
  ]
    .filter(Boolean)
    .join('\n')
}

/** How a switch is called after "From the terminal:", for the switches the user knows by name. */
const SWITCHES: Record<string, [on: string, off: string]> = {
  fullPermission: [
    'turn full permission on, so that agents work without asking you first',
    'turn full permission off, so that agents ask you first',
  ],
  autoSwitch: ['go on with another account at a limit', 'stop going on with another account at a limit'],
  review: ['review the work of agents', 'stop reviewing the work of agents'],
  goOnAtReset: ['go on when a limit resets', 'stop going on when a limit resets'],
  goOnAfterRestart: ['go on after a restart', 'stop going on after a restart'],
  learnPreferences: ['learn how you like to work', 'stop learning how you like to work'],
  wakeLeads: ['tell a chat about the tasks it started', 'stop telling a chat about the tasks it started'],
  cleanUpFinished: ['archive finished tasks by itself', 'stop archiving finished tasks by itself'],
  claudeTelemetry: [
    'let Claude Code send Anthropic its usage metrics and error reports',
    'stop Claude Code from sending Anthropic its usage metrics and error reports',
  ],
  'askBefore.push': ['ask before a push to other branches', 'stop asking before a push to other branches'],
  'askBefore.publish': ['ask before publishing', 'stop asking before publishing'],
  'askBefore.branch': ['ask before agents push their own branch', 'stop asking before agents push their own branch'],
  'askBefore.backedUp': [
    'ask before git history goes that Vecdo kept first',
    'stop asking before git history goes that Vecdo kept first',
  ],
  'askBefore.unread': [
    'ask before scripts that Vecdo cannot read first',
    'stop asking before scripts that Vecdo cannot read first, in the data guard',
  ],
  'docker.opens': ['open Docker by itself when work needs it', 'stop opening Docker by itself'],
  'docker.closes': ['close Docker again when it opened it itself', 'leave Docker open that it opened itself'],
  'decider.merge': ['let the Decider merge when everything is green', 'stop the Decider from merging'],
}

/** What a setting set to `value` does, in words, for each part of it that is set. */
export function settingInWords(key: string, value: unknown): string[] {
  if (key === 'decider' && value && typeof value === 'object') {
    return Object.entries(value).map(([part, each]) => {
      if (part === 'mode') return each === 'off' ? 'turn the Decider off' : `turn the Decider ${String(each)}`
      const words = SWITCHES[`decider.${part}`]
      if (words && typeof each === 'boolean') return each ? words[0] : words[1]
      return `set ${part} of the Decider to ${JSON.stringify(each)}`
    })
  }
  if (key === 'vecdoBot' && value && typeof value === 'object') {
    return Object.entries(value).map(([part, each]) => {
      if (part === 'on') return each ? 'turn Vecdo Bot on' : 'turn Vecdo Bot off'
      if (part === 'answers') {
        return each
          ? 'let Vecdo Bot answer the questions of its tasks for you'
          : 'stop Vecdo Bot from answering the questions of its tasks for you'
      }
      if (part === 'logins') {
        const logins = Array.isArray(each) ? each.length : 0
        return `let Vecdo Bot use ${logins} ${logins === 1 ? 'account' : 'accounts'} that you ticked`
      }
      if (part === 'keys') {
        const keys = Array.isArray(each) ? each.length : 0
        if (keys === 0) return 'let the tasks of Vecdo Bot use no API key'
        return `let the tasks of Vecdo Bot spend the budget of ${keys} ${keys === 1 ? 'API key' : 'API keys'} that you ticked`
      }
      if (part === 'keysAtLimit') {
        return each
          ? 'let the tasks of Vecdo Bot go on with a ticked API key by themselves when no ticked account has anything left'
          : 'stop the tasks of Vecdo Bot from going on with an API key by themselves'
      }
      if (part === 'agents' && each === null)
        return 'let as many agents of Vecdo Bot work at once as this computer has room for'
      if (part === 'tasksADay' && each === null) return 'let Vecdo Bot start as many tasks a day as the work needs'
      if (part === 'agents') return `let ${String(each)} agents of Vecdo Bot work at once at most`
      if (part === 'worksOn')
        return each === null ? 'let Vecdo choose the account of Vecdo Bot' : 'choose the account of Vecdo Bot'
      if (part === 'keep') return `keep ${String(each)} percent of every account from Vecdo Bot`
      if (part === 'tasksADay') return `let Vecdo Bot start ${String(each)} tasks a day at most`
      return `set ${part} of Vecdo Bot to ${JSON.stringify(each)}`
    })
  }
  if (key === 'fullAccess' && value && typeof value === 'object') {
    return Object.entries(value as Partial<FullAccess>).map(([part, each]) => {
      if (part === 'all')
        return each
          ? 'give every project Full access, also those that you add later'
          : 'take back Full access for every project'
      const what = STAYS[part as Stays]
      if (each === 'nowhere') return `let agents do this by themselves where they have Full access: ${what}`
      return `keep ${what} yours ${each === 'web' ? 'in web frontends' : 'in every project'}`
    })
  }
  if ((key === 'askBefore' || key === 'docker') && value && typeof value === 'object') {
    return Object.entries(value).map(([part, each]) => {
      const words = SWITCHES[`${key}.${part}`]
      return words && typeof each === 'boolean' ? (each ? words[0] : words[1]) : `set ${key}.${part}`
    })
  }
  const words = SWITCHES[key]
  if (words && typeof value === 'boolean') return [value ? words[0] : words[1]]
  if (key === 'fullPermission') return ['let agents ask you first until you choose about full permission']
  if (key === 'answerAfter') {
    return [value === null ? 'never answer a question by itself' : `answer a question after ${String(value)} minutes`]
  }
  if (key === 'startsOn') {
    return [value === null ? 'start new tasks on the account of your last message' : 'choose the account of new tasks']
  }
  return [`change the setting ${key}`]
}

/** What becomes of something that a request names by what it was and what it is to be. */
const doesTo = ({ was, now }: Record<string, unknown>): string =>
  now === null ? 'delete' : was === null ? 'add' : 'change'

/** Until when something would be handed to Vecdo Bot, after what it is. */
const untilWords = (until: unknown): string => (typeof until === 'number' ? ` until ${personTime(until)}` : '')

/** The task of a chat, as the user sees it in the sidebar. */
function taskOf(store: Store, chatId: unknown): string {
  const chat = store.findChat(String(chatId))
  return (chat && store.findWorkspace(chat.workspaceId)?.name) || 'a task'
}

/** The tasks of a request for many by their names, which their ids say to nobody. */
function those(store: Store, given: unknown): string {
  const ids = Array.isArray(given) ? given.map((one: { workspaceId?: unknown }) => String(one?.workspaceId ?? '')) : []
  const names = ids.map((id) => `“${inLine(store.findWorkspace(id)?.name ?? 'a task that is gone', 60)}”`)
  const more = names.length > NAMED ? ` and ${names.length - NAMED} more` : ''
  return `${ids.length} ${ids.length === 1 ? 'task' : 'tasks'}: ${names.slice(0, NAMED).join(', ')}${more},`
}

/** How many tasks a question names. */
const NAMED = 12

/** What a request would do, in words after "From the terminal:", and the exact request without secrets. */
export function describe(store: Store, method: string, params: unknown): { title: string; detail: string | null } {
  const given = (params ?? {}) as Record<string, unknown>
  const named = (what: 'project' | 'account', id: unknown): string => {
    try {
      if (what === 'project') return store.getProject(String(id)).name
      return store.listAccounts({ removed: true }).find((account) => account.id === id)?.label ?? 'an account'
    } catch {
      return what === 'project' ? 'a project' : 'an account'
    }
  }
  const detail = shown(params)
  if (method === 'settings.set') {
    // Only what it would change: `vecdo` sends a setting with all its parts, also those that stay as they are.
    const now = store.getSettings() as Record<string, unknown>
    const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
    const words = Object.entries(given)
      .filter(([, value]) => value !== undefined)
      .flatMap(([key, value]) => {
        const before = now[key]
        if (!value || typeof value !== 'object' || Array.isArray(value) || !before || typeof before !== 'object') {
          return differs(value, before) ? settingInWords(key, value) : []
        }
        const was = before as Record<string, unknown>
        const changed = Object.entries(value).filter(([part, each]) => differs(each, was[part]))
        return changed.length > 0 ? settingInWords(key, Object.fromEntries(changed)) : []
      })
    const risks = given.fullPermission === true && now.fullPermission !== true ? [riskOf(store)] : []
    if ((given.fullAccess as Partial<FullAccess> | undefined)?.all && !store.fullAccess().all)
      risks.push(getsFullAccess(store.listProjects()), FULL_ACCESS_MEANS, FULL_ACCESS_KEEPS)
    if (given.claudeTelemetry === false && now.claudeTelemetry !== false) risks.push(WITHOUT_TELEMETRY)
    return {
      title: words.join(', ') || 'keep the settings as they are',
      detail: [...risks, detail].join('\n'),
    }
  }
  if (method === 'project.fullPermission') {
    const name = named('project', given.project)
    const isOn = given.on === true || (given.on === null && store.getSettings().fullPermission === true)
    return {
      title:
        given.on === null
          ? `take full permission in ${name} from the settings, where it is ${isOn ? 'on' : 'off'}`
          : `turn full permission ${given.on ? 'on' : 'off'} in ${name}`,
      detail: isOn ? riskOf(store) : null,
    }
  }
  if (method === 'project.access') {
    const name = named('project', given.id)
    return {
      title: given.access === 'full' ? `give ${name} Full access` : `put ${name} back in the data guard`,
      detail:
        given.access === 'full'
          ? 'Its agents and checks would run without the data guard and without the usual questions, as in your own terminal.'
          : null,
    }
  }
  if (method === 'secret.reveal' || method === 'secret.remove') {
    const secret = `the secret ${String(given.name ?? '')} of ${taskOf(store, given.chatId)}`
    return method === 'secret.reveal'
      ? {
          title: `show ${secret}`,
          detail:
            'The terminal gets its value, and with it every program that asked in your place. Say yes only when you just asked for it with vecdo secret.',
        }
      : { title: `remove ${secret}`, detail: 'Its file goes for good, and its agent can no longer read it.' }
  }
  const titles: Record<string, string> = {
    'checks.set': `set the checks of ${named('project', given.projectId)}`,
    'ci.set': `set the CI on this computer of ${named('project', given.projectId)}`,
    'project.remove': `forget ${named('project', given.id)} and delete its tasks`,
    'workspace.archive': 'archive a task with files that only its folder has, which go for good',
    'workspace.delete': 'delete a task with its folder and its copies for Undo',
    'workspace.archiveMany': `archive ${those(store, given.tasks)} with files that only their folders have, which go for good`,
    'workspace.deleteMany': `delete ${those(store, given.tasks)} with their folders and their copies for Undo`,
    'storage.clean': 'delete what Vecdo keeps on the disk',
    'branch.cleanup': `delete the merged branches of ${named('project', given.projectId)}`,
    'account.add': `add the account ${String(given.label ?? '')}${given.key ? ' with an API key' : ''}`,
    'account.change': `change the account ${named('account', given.id)}`,
    'account.remove': `remove the account ${named('account', given.id)}`,
    'account.pause': `${given.pause ? 'pause' : 'resume'} the account ${named('account', given.id)}`,
    'account.login': `sign in the account ${named('account', given.id)}`,
    'account.follow': `follow the sign-in of the account ${named('account', given.id)}`,
    'account.separate': `give the account ${named('account', given.id)} a folder of its own`,
    'agent.install': `install or update ${String(given.what ?? 'an agent')}`,
    'service.set': given.on ? 'start the engine with your session' : 'stop starting the engine with your session',
    'mcp.add': `add the MCP server ${String(given.name ?? '')}`,
    'mcp.import': 'bring in MCP servers from your CLIs',
    'mcp.importFound': 'bring in the MCP servers of your CLIs',
    'mcp.login': 'sign in to an MCP server',
    'mcp.remove': 'remove an MCP server',
    'mcp.trust': given.trusted ? 'trust what an MCP server says about its tools' : 'stop trusting an MCP server',
    'mcp.folders': 'change the folders that an MCP server may use',
    'skill.add': 'add skills',
    'skill.write': `write the skill ${String(given.name ?? '')}`,
    'skill.remove': 'remove a skill',
    'skill.update': 'update a skill',
    'automation.save': `save the automation ${String(given.name ?? '')}`,
    'automation.switch': given.on ? 'turn an automation on' : 'turn an automation off',
    'automation.remove': 'remove an automation',
    'automation.run': 'run an automation now',
    'automation.writeNotes': 'write the notes of an automation',
    'preference.save': 'save how you like to work',
    'preference.remove': 'remove something Vecdo learned about how you like to work',
    'decider.rate': 'rate a decision of the Decider, which it learns from',
    'decider.forget': 'make the Decider forget a lesson',
    'decider.pause': given.paused ? 'pause the Decider for a topic' : 'let the Decider decide a topic again',
    'allowed.remove': 'ask again for a command that is always allowed',
    'bot.switch': given.on
      ? `turn Vecdo Bot on${given.answers === true ? ', and let it answer the questions of its tasks for you' : ''}`
      : 'turn Vecdo Bot off',
    'bot.resume': 'let Vecdo Bot go on, with the tasks that its stop paused',
    'bot.hand': given.to ? `hand a task to Vecdo Bot${untilWords(given.until)}` : 'take a task back from Vecdo Bot',
    'bot.handProject': given.to
      ? `hand ${named('project', given.projectId)} to Vecdo Bot, with all tasks that begin there later${untilWords(given.until)}`
      : `take ${named('project', given.projectId)} back from Vecdo Bot, with all its tasks`,
    'bot.handEverything': given.to
      ? `hand everything to Vecdo Bot, in every project and with what begins there later, which answers for you meanwhile, so that you are not asked${untilWords(given.until)}`
      : 'take everything back from Vecdo Bot, in every project',
    'bot.manage':
      given.who === 'bot'
        ? 'let Vecdo Bot manage the tasks of a main chat directly'
        : 'let a main chat manage its own tasks again, not Vecdo Bot',
    'bot.lend':
      given.until === null
        ? 'take back what is kept for you of an account'
        : 'let Vecdo Bot use what is kept for you of an account until its limit resets',
    'bot.handOver': `let Vecdo Bot do this by itself from now on: ${String(given.rule || given.title || '')}`,
    'bot.note': given.text ? `change the note ${String(given.name ?? '')} of Vecdo Bot` : 'delete a note of Vecdo Bot',
    'bot.changeNote': `${doesTo(given)} an entry in the notes of Vecdo Bot`,
    'bot.order': `${doesTo(given)} an order for Vecdo Bot, which it goes by in every answer`,
    'bot.undoNote': 'take back what became of entries in the notes of Vecdo Bot',
  }
  return { title: titles[method] ?? method, detail }
}
