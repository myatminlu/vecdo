import { randomUUID } from 'node:crypto'
import {
  amountIn,
  type Decision,
  type DecisionOption,
  DONT_SPEND,
  dollars,
  FULL_ACCESS,
  PERMISSION,
  RequestError,
  type TrashItem,
  type Turn,
  trashChosen,
} from '@vecdo/protocol'
import type { Permission, Question } from './adapter.ts'
import type { Decider } from './decider.ts'
import { onlyReports } from './instructions.ts'
import { type Concern, concernsOf } from './policy.ts'
import { callsIn, type Dialect, dialectOf, withoutShell } from './shell.ts'
import { bytesInWords, totalOf, trashLines } from './trash.ts'

/** The answers that bypass all permissions of a task, also the one of older versions. */
const BYPASS_ANSWERS = new Set<string>([PERMISSION.everything, 'Allow everything in this task'])

import type { Store } from './store.ts'

/** Never allowed for good, because they can lose data. */
const ALWAYS_ASKED = new Set<Decision['category']>(['data', 'history'])
/** After this many answers that allowed the same once, "Always" is suggested. */
const SUGGEST_AFTER = 2
/** The answer that trusts an MCP server, so that the tools it marks as only reading stop asking. */
export const trustLabel = (server: string) => `Trust ${server}`

/** How an agent marks the option it recommends, like Claude Code does. Agents are told to do the same. */
const RECOMMENDED = /\(recommended\)/i

interface Options {
  /** How long a minute of the settings lasts. Shorter in tests. */
  minuteMs?: number
}

/** Questions of agents that wait for the user. */
export class Decisions {
  readonly #store: Store
  readonly #minuteMs: number
  readonly #waiting = new Map<
    string,
    { turnId: string; resolve: (answer: string) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }
  >()
  #decider: Decider | null = null

  constructor(store: Store, { minuteMs = 60_000 }: Options = {}) {
    this.#store = store
    this.#minuteMs = minuteMs
  }

  /** The Decider thinks about the questions of agents, when the user has turned it on. */
  useDecider(decider: Decider): void {
    this.#decider = decider
  }

  /** Ends the waiting of a turn that is being stopped. */
  cancel(turnId: string): void {
    this.#decider?.cancel(turnId)
    for (const [id, waiting] of this.#waiting) {
      if (waiting.turnId !== turnId) continue
      clearTimeout(waiting.timer)
      this.#waiting.delete(id)
      waiting.reject(new Error('The turn was stopped'))
    }
  }

  /**
   * Waits until somebody answers. When the user wants it, a question that waits too long is answered with the option
   * the agent recommends, so that the work goes on.
   */
  ask(turn: Turn, question: Question): Promise<string> {
    const options = question.options.map((option) =>
      RECOMMENDED.test(option.label) ? { ...option, recommended: true } : option,
    )
    const id = randomUUID()
    const answered = this.#wait(turn, { category: 'question', ...question, options }, id)
    this.#decider?.consider(turn, this.#store.getDecision(id))
    const recommended = options.filter((option) => option.recommended).map(({ label }) => label)
    const minutes = this.#store.getSettings().answerAfter
    const waiting = this.#waiting.get(id)
    if (minutes && waiting && recommended.length > 0 && (question.multiple || recommended.length === 1)) {
      const answer = recommended.join(', ')
      waiting.timer = setTimeout(() => {
        try {
          this.answer(id, answer, 'vecdo')
        } catch {
          return // answered or stopped in the meantime
        }
        const time = minutes === 1 ? '1 minute' : `${minutes} minutes`
        const text = `Nobody answered in ${time}, so the agent goes on with what it recommended: ${answer}`
        this.#store.append(turn, { type: 'notice', text })
      }, minutes * this.#minuteMs)
      waiting.timer.unref()
    }
    return answered
  }

  /**
   * Before a login signs in to a server that its CLI connects to itself, like Figma, which only the user can do in the
   * browser. The Decider never answers it, and nobody's silence does: a sign-in is the user's. Gives whether to sign in
   * now, or what the user said instead.
   */
  async signIn(
    turn: Turn,
    { server, login, cli }: { server: string; login: string; cli: string },
  ): Promise<{ signIn: true } | { signIn: false; said: string | null }> {
    const name = server.charAt(0).toUpperCase() + server.slice(1)
    const yes = `Sign in to ${name}`
    const no = `Go on without ${name}`
    const answer = await this.#wait(turn, {
      category: 'signIn',
      title: yes,
      about: `${name} needs a sign-in for this login`,
      detail: `${name} is added in Vecdo, but the login ${login} of ${cli} has not signed in to it yet. Your browser opens ${name}: choose Allow access there. The agent goes on by itself when you are done.`,
      options: [yes, no].map((label) => ({ label, description: null })),
      multiple: false,
    })
    if (answer === yes) return { signIn: true }
    return { signIn: false, said: answer === no ? null : answer }
  }

  /**
   * Before a task spends money with an API key, and again when it has spent what was allowed. No estimate, as the owner
   * decided: a cap, which the user can change by answering with another amount. Gives the amount, `null` for nothing.
   */
  async spend(
    turn: Turn,
    {
      id,
      label,
      offer,
      left,
      budget,
      allowed,
    }: { id: string; label: string; offer: number; left: number; budget: number; allowed: number },
  ): Promise<number | null> {
    const title =
      allowed > 0
        ? `This task has spent the ${dollars(allowed)} allowed with "${label}". Spend up to ${dollars(offer)} more?`
        : `Use the key "${label}" for this task, up to ${dollars(offer)}?`
    const detail = `Every message with a key costs money. ${dollars(left)} of ${dollars(budget)} is left this month. Answer with another amount to allow that instead.`
    const options = [`Spend up to ${dollars(offer)}`, DONT_SPEND].map((option) => ({
      label: option,
      description: null,
    }))
    return amountIn(await this.#wait(turn, { category: 'spend', title, detail, options, multiple: false }, id))
  }

  /**
   * Lets a command pass, or asks when it cannot be undone or leaves this computer. What the user has turned off in
   * "When to ask" passes, but only when nothing else in the same line needs a question. `workspace`: the folders of the
   * task, its own first. `run`: what the run of an automation may do that this turn is, as the owner decided on
   * 2026-12-09 (2A): a run that only reports is refused without a question, and one that changes code pushes its own
   * branch and keeps its pull request without one.
   */
  async permit(
    turn: Turn,
    command: string,
    workspace: string | readonly string[],
    folder?: string,
    about: string | null = null,
    run: 'report' | 'code' | null = null,
    shell: Dialect = 'sh',
  ): Promise<Permission> {
    // In a chat of This computer, deleting outside the agent's own folder is asked too.
    const { computer } = this.#store.getProject(this.#store.projectOf(turn.chatId))
    const concerns = concernsOf(command, workspace, folder, 0, computer, shell)
    const [first] = concerns
    if (run === 'report' && first) {
      return { allowed: false, message: onlyReports(first.title.replace(/\?$/, '').toLowerCase()) }
    }
    // Data on this computer that the project makes again, like a database on localhost, goes without a question, as the
    // owner decided on 2026-12-10, and the chat says what went and how to make it again, once the command may run.
    const told = concerns.flatMap(({ told }) => (told ? [told] : []))
    const tell = () => {
      for (const text of told) this.#store.append(turn, { type: 'notice', text })
    }
    const [concern] = concerns.filter(
      (concern) => !concern.told && this.#asks(concern) && !(run === 'code' && concern.own),
    )
    if (!concern) {
      const own = run === 'code' ? concerns.filter((concern) => concern.own && this.#asks(concern)) : []
      if (own.length > 0) {
        const text = `The automation changes code on its own branch, so nobody was asked: ${withoutShell(command)}`
        this.#store.append(turn, { type: 'notice', text })
      }
      tell()
      return { allowed: true }
    }
    const detail = withoutShell(command)
    // A refusal holds up the whole line, also the harmless parts that the agent still needs.
    const others =
      callsIn(detail, dialectOf(command, shell)).length > 1
        ? ' Nothing of this command has run. Run its other parts without it.'
        : ''
    // The same question, not everything of its kind: allowing a push does not allow merging a pull request.
    const isSame = (earlier: Decision) => earlier.category === concern.category && earlier.title === concern.title
    const { category, title, rule = detail } = concern
    const permission = await this.#allow(turn, { category, title, detail, about: aboutOf(about) }, rule, isSame, others)
    if (permission.allowed) tell()
    return permission
  }

  /**
   * Asks before an agent uses a tool of an MCP server that may change or delete something, or that says it only reads
   * when the server is not trusted. Then `trust` offers to believe the server from now on.
   */
  allowTool(
    turn: Turn,
    title: string,
    detail: string,
    trust: { server: string; trust: () => void } | null = null,
  ): Promise<Permission> {
    const isSame = (earlier: Decision) => earlier.category === 'tool' && earlier.title === title
    const extra = trust && {
      label: trustLabel(trust.server),
      description:
        'Believe what it says about its tools: those it marks as only reading run without asking from now on.',
      chosen: trust.trust,
    }
    return this.#allow(turn, { category: 'tool', title, detail, about: null }, null, isSame, '', extra)
  }

  /**
   * Asks before an agent uses a site in the browser of its task, which has the sign-ins of the user: once, for the task,
   * or for good in the project. `detail` says what it wants to do there first.
   */
  allowSite(turn: Turn, site: string, detail: string): Promise<Permission> {
    const title = `Use ${site} in the browser`
    const isSame = (earlier: Decision) => earlier.category === 'tool' && earlier.title === title
    const covers = `everything agents do on ${site} in the browser`
    return this.#allow(turn, { category: 'tool', title, detail, about: null }, null, isSame, '', null, covers)
  }

  /**
   * Asks before a command that the data guard blocked runs outside it: once, or with Full access for the whole project
   * from now on. Only the user answers it, like every permission, never the Decider or the time.
   */
  async outsideGuard(turn: Turn, command: string, why: string): Promise<'once' | 'full' | { refused: string }> {
    const project = this.#store.getProject(this.#store.projectOf(turn.chatId))
    const options: DecisionOption[] = [
      { label: PERMISSION.once, description: 'Only this command runs outside the guard, as you.' },
      {
        label: FULL_ACCESS,
        description: `Every agent of ${project.name} works without the data guard and without the usual questions, as in your own terminal. Deleting data, rewriting the history of git and spending money are still asked. You can change it in the settings of the project.`,
      },
      { label: PERMISSION.no, description: null },
    ]
    const decision = { category: 'guard' as const, title: 'Run outside the data guard', detail: command, about: why }
    const answer = await this.#wait(turn, { ...decision, options, multiple: false })
    if (answer === PERMISSION.once) return 'once'
    if (answer === FULL_ACCESS) return 'full'
    const words = answer === PERMISSION.no ? '' : ` They said: ${answer}`
    return {
      refused: `The user did not let this run outside the data guard.${words} Do not reach the same in another way, like by skipping or weakening tests.`,
    }
  }

  /**
   * Asks before Vecdo moves files and folders to the Trash for an agent, each with its size as Vecdo measured it, as the
   * owner decided on 2026-12-10. Asked every time, like deleting data, and only the user answers it.
   */
  async moveToTrash(
    turn: Turn,
    items: TrashItem[],
    why: string,
    home?: string,
  ): Promise<{ chosen: string[] } | { refused: string }> {
    const total = totalOf(items)
    const count = items.length === 1 ? 'one item' : `${items.length} items`
    const options: DecisionOption[] = [
      {
        label: PERMISSION.once,
        description: 'They go to the Trash, from where they can be put back until it is emptied.',
      },
      { label: PERMISSION.no, description: null },
    ]
    const title = `Move ${count} to the Trash?${total === null ? '' : ` ${bytesInWords(total)}`}`
    const largestFirst = [...items].sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1))
    const detail = trashLines(largestFirst, home)
    const decision = { category: 'data' as const, title, detail, about: aboutOf(why), trash: largestFirst }
    const answer = await this.#wait(turn, { ...decision, options, multiple: false })
    const chosen = trashChosen(answer, items)
    if (chosen) return { chosen }
    const words = answer === PERMISSION.no ? '' : ` They said: ${answer}`
    return { refused: `The user did not let these go to the Trash.${words} Do not delete them in another way.` }
  }

  /** Whether the user wants to be asked about this. Deleting and spending money are always asked. */
  #asks(concern: Concern): boolean {
    const { askBefore } = this.#store.getSettings()
    if (concern.own) return askBefore.branch
    if (concern.category === 'push' || concern.category === 'deploy') return askBefore.push
    if (concern.category === 'publish') return askBefore.publish
    return true
  }

  /**
   * Asks, unless the user has allowed the same before: for the whole task, or for good in this project. `rule` is what
   * "Always" allows from then on, like every `gh pr merge`; `null` for a tool, where the tool counts, since its
   * arguments differ every time.
   */
  async #allow(
    turn: Turn,
    decision: Pick<Decision, 'category' | 'title' | 'detail' | 'about'>,
    rule: string | null,
    isSame: (earlier: Decision) => boolean,
    afterRefusal: string,
    extra: { label: string; description: string; chosen: () => void } | null = null,
    /** What "Always" allows, in words, when it is not the rule or one tool, like a site of the browser. */
    covering: string | null = null,
  ): Promise<Permission> {
    const before = this.#store.listDecisions({ status: 'answered', chatId: turn.chatId })
    if (before.some((d) => isSame(d) && d.answer === PERMISSION.forTask)) return { allowed: true }
    const { category, title } = decision
    // A project with Full access works as in the user's own terminal: only what can lose data is still asked, and money
    // has its own question, as the owner decided on 2026-12-09.
    if (!ALWAYS_ASKED.has(category) && this.#store.getProject(this.#store.projectOf(turn.chatId)).access === 'full') {
      const what = category === 'tool' ? title : (decision.detail ?? title)
      this.#store.append(turn, { type: 'notice', text: `Full access, so nobody was asked: ${what}` })
      return { allowed: true }
    }
    // The user bypassed all permissions in this task: only what can lose data is still asked, and money has its own
    // question. Also the answer of older versions, which said "Allow everything in this task".
    if (!ALWAYS_ASKED.has(category) && before.some((d) => d.answer && BYPASS_ANSWERS.has(d.answer))) {
      // A tool says what it is by its name; its arguments, like {} or a long JSON, say nothing to the user.
      const what = category === 'tool' ? title : (decision.detail ?? title)
      const text = `You bypassed all permissions in this task, so nobody was asked: ${what}`
      this.#store.append(turn, { type: 'notice', text })
      return { allowed: true }
    }
    const projectId = this.#store.projectOf(turn.chatId)
    // Before, "Always" allowed only exactly the same command. Those rules still count.
    const allowed =
      this.#store.findAllowed(projectId, { category, title, detail: rule }) ??
      (rule !== null && rule !== decision.detail
        ? this.#store.findAllowed(projectId, { category, title, detail: decision.detail })
        : undefined)
    if (allowed) {
      const text = `It is always allowed in this project, so nobody was asked: ${category === 'tool' ? title : (allowed.detail ?? title)}`
      this.#store.append(turn, { type: 'notice', text })
      return { allowed: true }
    }
    const canAlways = !ALWAYS_ASKED.has(category)
    // Allowed again and again: the user probably wants it for good.
    const times = this.#store
      .listDecisions({ status: 'answered' })
      .filter((d) => isSame(d) && (d.answer === PERMISSION.once || d.answer === PERMISSION.forTask))
      .filter((d) => this.#store.projectOf(d.chatId) === projectId).length
    const suggested = canAlways && times >= SUGGEST_AFTER
    const covers = covering ?? (rule === null ? 'this tool' : rule)
    const options: DecisionOption[] = Object.values(PERMISSION)
      .filter((label) => label !== PERMISSION.everything && (canAlways || label !== PERMISSION.always))
      .map((label) =>
        label === PERMISSION.always
          ? {
              label,
              description: `${suggested ? `You allowed this ${times} times. ` : ''}Also later in this project: ${covers}`,
              ...(suggested ? { recommended: true } : {}),
            }
          : { label, description: null },
      )
    // Before "Don't allow", the last one.
    if (extra) options.splice(options.length - 1, 0, { label: extra.label, description: extra.description })
    if (canAlways) {
      const everything = {
        label: PERMISSION.everything,
        description:
          'This and every later tool and command of this task, without asking. What can lose data or rewrite the history of git is still asked, and so is spending money.',
      }
      options.splice(options.length - 1, 0, everything)
    }
    const id = randomUUID()
    const answer = await this.#wait(turn, { ...decision, options, multiple: false }, id)
    if (extra && answer === extra.label) {
      extra.chosen()
      return { allowed: true }
    }
    if (answer === PERMISSION.always && canAlways) {
      this.#store.addAllowed({ id: randomUUID(), projectId, category, title, detail: rule, decisionId: id })
      return { allowed: true }
    }
    if (answer === PERMISSION.once || answer === PERMISSION.forTask) return { allowed: true }
    if (answer === PERMISSION.everything && canAlways) return { allowed: true }
    const words = answer === PERMISSION.no ? '' : ` They said: ${answer}`
    return {
      allowed: false,
      message: `The user did not allow this.${words} Do not try to reach the same in another way.${afterRefusal}`,
    }
  }

  /** `vecdo`: with what the agent recommended, because nobody answered in time. `decider`: by the Decider. */
  answer(id: string, answer: string, by: 'user' | 'vecdo' | 'decider' = 'user'): Decision {
    if (!this.#store.answerDecision(id, answer, by)) {
      const { status } = this.#store.getDecision(id)
      throw new RequestError(
        'invalid',
        status === 'answered' ? 'This was already answered' : 'This task no longer waits',
      )
    }
    const waiting = this.#waiting.get(id)
    clearTimeout(waiting?.timer)
    waiting?.resolve(answer)
    this.#waiting.delete(id)
    const decision = this.#store.getDecision(id)
    this.#decider?.answered(decision)
    return decision
  }

  #wait(
    turn: Turn,
    decision: Pick<Decision, 'category'> & Question & Partial<Pick<Decision, 'about' | 'trash'>>,
    id: string = randomUUID(),
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { turnId: turn.id, resolve, reject })
      this.#store.addDecision(turn, { id, ...decision })
    })
  }
}

/** The words of an agent about its command, as one short line. `null` when it said nothing. */
export function aboutOf(words: string | null | undefined): string | null {
  const line = words?.replace(/\s+/g, ' ').trim()
  if (!line) return null
  return line.length > 300 ? `${line.slice(0, 299).trimEnd()}…` : line
}
