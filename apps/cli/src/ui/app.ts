import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { homedir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  Container,
  isKeyRelease,
  matchesKey,
  ProcessTerminal,
  type SelectItem,
  Spacer,
  type Terminal,
  Text,
  type TUI,
  TuiMainScreen,
  type TuiStopOptions,
} from '@earendil-works/pi-tui'
import type { EngineClient } from '@vecdo/client'
import { spawn } from '@vecdo/engine/processes'
import {
  type About,
  type Account,
  APP,
  ASK_ME_FIRST,
  ago,
  type ChatEvent,
  type ChatStatus,
  CONTINUE,
  checksWaitFor,
  type Decision,
  DOCS_ANSWERS,
  DocsAnswer,
  type DocsOffer,
  EFFORT_NAMES,
  Effort,
  FAMILY_NAMES,
  type FileChange,
  FULL_PERMISSION,
  GO_ON_ANSWERS,
  hasFullPermission,
  isLookedFirst,
  isPaused,
  LOW_LEFT,
  leftNow,
  leftWithAge,
  linedWords,
  modelKey,
  type Project,
  stateOf,
  type Turn,
  type Workspace,
} from '@vecdo/protocol'
import { parseAnswer } from '../answer.ts'
import { asideNote } from '../aside.ts'
import { answeredDocs, describeOffer, offeredDocs } from '../docs.ts'
import { editText } from '../edit.ts'
import {
  botWords,
  describeApplied,
  describeBudget,
  describeChecks,
  describeContext,
  describeKey,
  describeLimit,
  describeReview,
  describeServers,
  describeSkills,
  describeTakenOut,
  dollars,
  looksFirst,
  pauseWords,
  triedLine,
} from '../print.ts'
import { focusIn, Reading } from '../reading.ts'
import {
  type AskDone,
  createTask,
  cutOffTasks,
  defaultModel,
  endTask,
  goOnAsAsked,
  inSight,
  leftOf,
  leftStopped,
  listTasks,
  needsOf,
  ONLY_KEYS,
  pauseTasks,
  projectAt,
  resumeTasks,
  type Start,
  standsNow,
  startingFamilies,
  startWith,
  type Task,
  taskName,
  usualAccounts,
} from '../tasks.ts'
import { ends, header, Lines, Picker, Prompt, Suggestions } from './parts.ts'
import { amber, blue, bold, green, quiet, red, strongAmber, strongBlue } from './theme.ts'
import { duration, Transcript } from './transcript.ts'

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
const LEAVE_MS = 2_000
/** How long a list waits for accounts that have not answered yet. */
const LOOK_MS = 4_000
/** How much of an older task is shown when it is opened. */
const TURNS_SHOWN = 3

interface Options {
  terminal?: Terminal
  /** The folder that new tasks belong to. */
  folder?: string
  edit?: (before: string, name: string) => Promise<string>
  /** Puts text on the clipboard. */
  copy?: (text: string) => Promise<void>
}

/** The interactive screen. Ends when the user leaves it, tasks go on without it. */
export async function openApp(client: EngineClient, options: Options = {}): Promise<void> {
  const app = new App(client, options)
  await app.run()
}

interface Command {
  name: string
  /** Other names that do the same. */
  aliases?: string[]
  /** Like "[on|off]", shown in the list. */
  argument?: string
  description: string
  run(argument: string): Promise<unknown> | unknown
  /** Suggestions for the argument, while it is typed. */
  complete?(prefix: string): SelectItem[] | Promise<SelectItem[]>
}

/** Patches longer than this are not shown whole. */
const SHORT_PATCH = 150
/** A very long patch is cut on the screen. */
const LONG_PATCH = 600
const CLEAR = '\x1b[2J\x1b[H\x1b[3J'

/** For the prompt the name is put in, not the id. */
const byName = (items: SelectItem[]) => items.map((item) => ({ ...item, value: item.label }))

const lineCount = (files: FileChange[]) => {
  const sum = (key: 'added' | 'removed') => files.reduce((total, file) => total + (file[key] ?? 0), 0)
  return `+${sum('added')} −${sum('removed')}`
}

/** The clipboard of macOS, or of the terminal itself through OSC 52. */
async function copyText(text: string, terminal: Terminal): Promise<void> {
  if (process.platform === 'darwin') {
    const copy = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'] })
    copy.stdin.end(text)
    const [code] = await once(copy, 'close')
    if (code === 0) return
  }
  terminal.write(`\x1b]52;c;${Buffer.from(text).toString('base64')}\x07`)
}

/** Whether words are like a name: the same, or the start of the name or of one of its words. */
const fits = (words: string, ...names: string[]) => {
  const wanted = words.trim().toLowerCase()
  return names.some((name) => {
    const lower = name.toLowerCase()
    return lower.startsWith(wanted) || lower.split(/[\s/·-]+/).some((word) => word.startsWith(wanted))
  })
}

/** Asks the terminal to say when it comes to the front or goes behind another window, and to stop saying it. */
const FOCUS_REPORTS_ON = '\x1b[?1004h'
const FOCUS_REPORTS_OFF = '\x1b[?1004l'

/**
 * The screen, which also hears from the terminal when it comes to the front or goes behind another window, for what the
 * user has seen. The terminal stops reporting it whenever the screen stops, also when the process ends without stopping it.
 */
class Screen extends TuiMainScreen {
  override start(): void {
    super.start()
    this.terminal.write(FOCUS_REPORTS_ON)
  }

  override stop(options?: TuiStopOptions): void {
    this.terminal.write(FOCUS_REPORTS_OFF)
    super.stop(options)
  }

  protected override getExitRestoreSuffix(): string {
    return `${super.getExitRestoreSuffix()}${FOCUS_REPORTS_OFF}`
  }
}

class App {
  readonly #client: EngineClient
  readonly #folder: string
  readonly #edit: (before: string, name: string) => Promise<string>
  readonly #copy: (text: string) => Promise<void>
  readonly #tui: TUI
  readonly #transcript = new Transcript(
    (id) => this.#nameOf(id),
    (id) => this.#accounts.some((account) => account.id === id && account.kind === 'key'),
  )
  readonly #slot = new Container()
  readonly #prompt: Prompt
  readonly #left = Promise.withResolvers<void>()
  /** What the user has seen of the open task, which the engine keeps for every app. */
  readonly #reading: Reading

  #accounts: Account[] = []
  /** Accounts that were removed, for their names in old chats. */
  #removed: Account[] = []
  /** The order of the models that the user has given, by `modelKey`. */
  #modelOrder: string[] = []
  #account: Account | null = null
  #model: string | null = null
  #effort: Effort | null = null
  /** The user chose these here, and has not used them yet: a new task keeps them then. */
  #chosen = false
  /** The account, model and effort that the open task goes on with by itself, until another one is chosen here. */
  #given = ''
  /** The last message of the open task, for /retry. */
  #last: { id: string; text: string; about: About | null } | null = null
  /** Resolves when it is known which account to use. */
  #ready: Promise<void> = Promise.resolve()
  /** Resolves when all accounts have answered. */
  #checked: Promise<unknown> = Promise.resolve()
  #project: Project | null = null
  #task: Task | null = null
  /** The account that has worked on the open task last. */
  #worker: Account | undefined
  #turn: Pick<Turn, 'id' | 'createdAt'> | null = null
  #doing = ''
  /** What the checks of the turn wait for, until they start, whatever comes in between, like a message. */
  #checksWait = ''
  /** The offer about documents that stands here for the open task, by its time: only that one is answered. */
  #offered: number | null = null
  #waiting: Decision[] = []
  /** The chats of the tasks that no list shows, because the user hid them (`inSight`): what waited in them then is known. */
  #away = new Set<string>()
  #highlighted = 0
  /** While a list is open. */
  #closePicker: (() => void) | null = null
  #leaveUntil = 0
  #timer: NodeJS.Timeout | undefined

  constructor(client: EngineClient, { terminal, folder, edit, copy }: Options) {
    this.#client = client
    // What says what agents may do waits for a yes in the app, where an app of the user is known.
    client.onConfirming(() => {
      this.#transcript.say('Confirm it in the Vecdo app …')
      this.#tui.requestRender()
    })
    this.#reading = new Reading(client)
    this.#folder = folder ?? process.cwd()
    this.#edit = edit ?? editText
    this.#tui = new Screen(terminal ?? new ProcessTerminal())
    this.#copy = copy ?? ((text) => copyText(text, this.#tui.terminal))
    this.#prompt = new Prompt(this.#tui, () => {
      if (this.#decision) return 'Choose above, or answer in your own words'
      return this.#task ? 'What next?' : 'What should be done?'
    })
    this.#prompt.onSubmit = (text) => this.#submit(text)
    const commands = this.#commands.map(({ name, aliases, argument, description, complete }) => {
      // Suggestions that cannot be found, also when the engine is gone, are no suggestions. Nobody waits for the error.
      const getArgumentCompletions =
        complete && (async (prefix: string) => (await Promise.resolve(complete(prefix)).catch(() => null)) ?? null)
      return { name, description, argumentHint: argument, getArgumentCompletions, aliases }
    })
    this.#prompt.setAutocompleteProvider(new Suggestions(commands, this.#folder))
    this.#slot.addChild(this.#prompt)
  }

  async run(): Promise<void> {
    const tui = this.#tui
    tui.addChild(header(() => this.#about()))
    tui.addChild(this.#transcript)
    tui.addChild(new Spacer(1))
    tui.addChild(new Lines((width) => this.#status(width)))
    tui.addChild(new Lines((width) => this.#question(width)))
    tui.addChild(this.#slot)
    tui.addChild(new Lines((width) => this.#footer(width)))
    tui.setFocus(this.#prompt)
    // The terminal says when it comes to the front or goes behind another window: only in front is the open task seen.
    tui.addInputListener((data) => {
      const { front, rest } = focusIn(data)
      if (front === null) return undefined
      this.#reading.front(front)
      return rest ? { data: rest } : { consume: true }
    })
    tui.addInputListener((data) => (this.#key(data) ? { consume: true } : undefined))
    this.#client.onDecision((decision) => this.#decided(decision))
    this.#setAccounts(await this.#client.request('account.list', { removed: true }))
    this.#waiting = await this.#client.request('decision.list', { status: 'waiting' })
    this.#ready = this.#chooseAccount()
    tui.start()
    tui.terminal.setTitle(APP.name)
    await this.#greet()
    tui.requestRender()
    const lost = this.#client.closed.then(() => Promise.reject(new Error('The engine was stopped. Start again: vecdo')))
    try {
      await Promise.race([this.#left.promise, lost])
    } finally {
      lost.catch(() => {})
      clearInterval(this.#timer)
      this.#reading.open(null)
      tui.stop()
      await tui.terminal.drainInput()
    }
    if (this.#turn && this.#task) console.log(`${taskName(this.#task.workspace)} keeps running. Come back with: vecdo`)
  }

  // ---- What is shown ----

  #about(): string[] {
    const families = Map.groupBy(this.#accounts, ({ family }) => family)
    const counts = [...families].map(([family, all]) => `${all.length} ${FAMILY_NAMES[family]}`).join(', ')
    return [
      bold(APP.name),
      quiet(this.#accounts.length ? `Accounts: ${counts}` : 'No accounts yet'),
      quiet(this.#folder.replace(homedir(), '~')),
      '',
    ]
  }

  async #greet(): Promise<void> {
    if (this.#accounts.length === 0) {
      this.#transcript.say(
        'Leave with ctrl+d and add the account you already use in the terminal:\n\n' +
          'vecdo accounts add claude "Main" --default\nvecdo accounts add codex "Main" --default\n' +
          'vecdo accounts add antigravity "Google"',
      )
      return
    }
    const tasks = await this.#listed()
    const count = (status: ChatStatus) => tasks.filter(({ chat }) => chat.status === status && !chat.lined).length
    const soon = tasks.filter(({ chat }) => chat.lined).length
    const working = tasks.filter(({ chat }) => stateOf(chat).is === 'works' && !chat.lined).length
    const waiting = this.#waitingElsewhere + needsOf(tasks).length
    const cutOff = cutOffTasks(tasks).cutOff.length
    const lines = [
      waiting > 0 && `${amber(`${waiting} waiting for you`)}${quiet(' · /decisions')}`,
      working > 0 && `${blue(`${working} working`)}${quiet(' · /tasks')}`,
      soon > 0 && `${blue(`${soon} ${soon === 1 ? 'goes' : 'go'} on soon`)}${quiet(' · /tasks')}`,
      cutOff > 0 && `${amber(`${cutOff} cut off`)}${quiet(' · /continue')}`,
      count('paused') > 0 && `${amber(`${count('paused')} paused`)}${quiet(' · /unpause')}`,
    ].filter(Boolean)
    if (lines.length) this.#transcript.say(lines.join(quiet('   ')), (text) => text)
    // The first time: the work of before Vecdo.
    if ((await this.#client.request('project.list', {})).length === 0) void this.#offerImport()
  }

  async #offerImport(): Promise<void> {
    const found = await this.#client.request('import.scan', {}).catch(() => [])
    if (found.length === 0) return
    const chats = found.reduce((sum, { chats }) => sum + chats, 0)
    const [have, them] = found.length === 1 ? ['repository has', 'it'] : ['repositories have', 'them']
    const of = `${chats} ${chats === 1 ? 'chat' : 'chats'} of Claude Code and Codex`
    this.#transcript.say(`${found.length} ${have} ${of}. Bring ${them} in: /import`)
    this.#tui.requestRender()
  }

  #status(width: number): string[] {
    if (!this.#turn) return []
    const frame = FRAMES[Math.floor(Date.now() / 100) % FRAMES.length] ?? ''
    // Only the time it really worked: while it waits for the user, the question says for how long.
    const time = duration(this.#transcript.workedUntil(Date.now()))
    const waits = this.#decision && strongAmber(looksFirst(this.#decision) ?? 'Waiting for you')
    const doing = waits ?? `${blue(frame)} ${this.#checksWait || this.#doing || 'Working'}`
    return [ends(` ${doing}`, quiet(`${time} · esc to stop `), width)]
  }

  /** The question of the open task, above the place for the answer. */
  #question(width: number): string[] {
    const decision = this.#decision
    if (!decision) return []
    const options = decision.options.flatMap(({ label, description, picture }, n) => {
      const text = `${n + 1}  ${label}`
      const isHighlighted = n === this.#highlighted && this.#prompt.getText() === ''
      const about = description ? new Text(quiet(description), 6, 0).render(width) : []
      // Its picture, which the app shows on the choice: here where it is, which most terminals open with a ⌘-click.
      const shown = picture ? new Text(quiet(`Picture: ${picture.from ?? picture.name}`), 6, 0).render(width) : []
      return [` ${isHighlighted ? strongBlue(`❯ ${text}`) : `  ${text}`}`, ...about, ...shown]
    })
    const title = new Text(strongAmber(decision.title), 1, 0).render(width)
    // What the answer brings about, where the engine says it exactly, like what deleting a worktree loses.
    const consequence = decision.consequence ? new Text(decision.consequence, 1, 0).render(width).slice(0, 4) : []
    // One answer for the whole line: the question is about the most severe of what it does, and names the others.
    const also = decision.also.length
      ? new Text(quiet(`Also in this command: ${decision.also.map(({ title }) => title).join(' · ')}`), 1, 0).render(
          width,
        )
      : []
    // Whether Undo will put back what goes, as the engine found it.
    const backup = decision.backup
      ? new Text(
          quiet(`${decision.backup.kept ? 'Vecdo keeps it first.' : 'No backup.'} ${decision.backup.text}`),
          1,
          0,
        ).render(width)
      : []
    // How a command that would run outside the guard ended in it.
    const tried = decision.tried ? new Text(quiet(triedLine(decision.tried)), 1, 0).render(width).slice(0, 4) : []
    // How long it has waited for the user, above it like in the app: here, and never on the clock of the status line.
    const waits = looksFirst(decision) ?? 'Waiting for your answer'
    const waited = new Text(quiet(`${waits} · ${duration(Date.now() - decision.createdAt)}`), 1, 0)
    // What Vecdo Bot prepared, and why it is the user's.
    const bot = botWords(decision).flatMap((line) => new Text(quiet(line), 1, 0).render(width))
    // What the agent says its command does, before the command.
    const about = decision.about ? new Text(decision.about, 1, 0).render(width).slice(0, 4) : []
    const detail = decision.detail
      ? new Text(decision.about ? quiet(decision.detail) : decision.detail, 1, 0).render(width).slice(0, 12)
      : []
    const several = decision.multiple ? [quiet('   Several are possible, like 1,3')] : []
    return [
      ...['', ...waited.render(width), ...title, ...consequence, ...also, ...backup, ...tried, ...bot],
      ...[...about, ...detail, ...options, ...several],
    ]
  }

  #footer(width: number): string[] {
    const account = this.#account
    const who = account
      ? [
          ...[this.#nameOf(account.id), this.#modelName(), this.#effortName(), this.#leftOf(account)],
          isPaused(account) && amber('paused'),
        ].filter(Boolean)
      : [usualAccounts(this.#accounts).length ? 'looking for the account with the most left' : 'no account chosen']
    const others = this.#waitingElsewhere
    const task = this.#task ? taskName(this.#task.workspace) : 'new task'
    const right = others ? amber(`${others} waiting · /decisions`) : quiet('? for help')
    return [
      ends(`  ${quiet(who.join(' · '))}`, `${quiet(task)}  `, width),
      ends(quiet('  / for commands'), `${right}  `, width),
    ]
  }

  #leftOf(account: Account): string {
    if (account.kind === 'key') {
      const { left, isLow } = describeBudget(account)
      const text = left === null ? 'API key, asks before it spends' : `API key, ${dollars(left)} left`
      return isLow ? amber(text) : text
    }
    if (!account.info?.limits.length) return ''
    const known = leftNow(account, this.#model)
    if (!known.sure || known.left === null) return leftWithAge(known) ?? 'not sure what is left'
    const left = Math.round(known.left)
    return left <= LOW_LEFT ? amber(`${left}% left`) : `${left}% left`
  }

  /** How many questions wait for the user in the other tasks. What somebody looks at first is not theirs yet. */
  get #waitingElsewhere(): number {
    const { chat } = this.#task ?? {}
    return this.#waiting.filter((d) => d.chatId !== chat?.id && !isLookedFirst(d) && !this.#away.has(d.chatId)).length
  }

  /** The question that the open task waits for. */
  get #decision(): Decision | undefined {
    return this.#waiting.find((decision) => decision.chatId === this.#task?.chat.id)
  }

  #nameOf(accountId: string): string {
    const account = [...this.#accounts, ...this.#removed].find((a) => a.id === accountId)
    if (!account) return 'An account'
    const family = FAMILY_NAMES[account.family]
    return account.label.toLowerCase().startsWith(family.toLowerCase()) ? account.label : `${family} ${account.label}`
  }

  #effortName(): string {
    return this.#effort ? EFFORT_NAMES[this.#effort].toLowerCase() : ''
  }

  /** The levels the model lets choose, `null` while the account has not said which models it has. */
  #levels(account = this.#account, model = this.#model): Effort[] | null {
    const known = account?.info?.models.find((m) => m.id === model)
    return known ? known.efforts : null
  }

  #modelName(): string {
    return this.#account?.info?.models.find((m) => m.id === this.#model)?.name ?? this.#model ?? ''
  }

  #complain(error: unknown): void {
    this.#transcript.say((error as Error).message, red)
    this.#tui.requestRender()
  }

  // ---- What the user does ----

  /** Keys that belong to the whole screen. Returns whether the key is used up. */
  #key(data: string): boolean {
    if (isKeyRelease(data)) return false
    const isEmpty = this.#prompt.getText() === ''
    if (matchesKey(data, 'ctrl+c')) {
      if (this.#closePicker) this.#closePicker()
      else if (!isEmpty) this.#prompt.setText('')
      else if (Date.now() < this.#leaveUntil) this.#left.resolve()
      else {
        this.#leaveUntil = Date.now() + LEAVE_MS
        this.#transcript.say(`Press ctrl+c again to leave.${this.#turn ? ' The task keeps running.' : ''}`)
      }
      this.#tui.requestRender()
      return true
    }
    if (this.#closePicker) return false
    if (matchesKey(data, 'ctrl+d') && isEmpty) {
      this.#left.resolve()
      return true
    }
    if (matchesKey(data, 'escape') && this.#task && !this.#prompt.isShowingAutocomplete()) {
      // Also a task that waits for its turn to go on, which only the engine knows. Nothing is said when nothing runs.
      this.#stop(true).catch((error) => this.#complain(error))
      return this.#turn !== null
    }
    if (matchesKey(data, 'ctrl+l')) {
      this.#clear()
      return true
    }
    if (data === '?' && isEmpty) {
      this.#help()
      return true
    }
    const decision = this.#decision
    if (!decision || !isEmpty || decision.options.length === 0) return false
    const last = decision.options.length - 1
    if (matchesKey(data, 'up')) this.#highlighted = this.#highlighted === 0 ? last : this.#highlighted - 1
    else if (matchesKey(data, 'down')) this.#highlighted = this.#highlighted === last ? 0 : this.#highlighted + 1
    else if (matchesKey(data, 'enter')) this.#answer(decision, String(this.#highlighted + 1))
    else return false
    this.#tui.requestRender()
    return true
  }

  #submit(typed: string): void {
    const text = typed.trim()
    if (!text) return
    this.#prompt.addToHistory(text)
    const [, name, argument = ''] = /^\/([a-z-]+)(?:\s+(.*))?$/s.exec(text) ?? []
    const command = name && this.#commands.find((c) => c.name === name || c.aliases?.includes(name))
    if (command) {
      // What a command says is drawn when it is done, also when it said something and returned early.
      Promise.resolve(command.run(argument.trim()))
        .catch((error) => this.#complain(error))
        .finally(() => this.#tui.requestRender())
    } else if (name) this.#complain(new Error(`There is no /${name}. Type / to see all.`))
    else if (this.#decision) this.#answer(this.#decision, text)
    else this.#send(text) // while the agent works, it takes this in at its next step
    this.#tui.requestRender()
  }

  #answer(decision: Decision, typed: string): void {
    const answer = parseAnswer(decision, typed)
    // Gone at once, so that a second enter does not answer it again.
    this.#waiting = this.#waiting.filter(({ id }) => id !== decision.id)
    this.#client
      .request('decision.answer', { id: decision.id, answer })
      .then((answered) => {
        // A terminal answers once: what lasts longer is given in the app, which this says in dim words.
        if (!answered.fromTerminal || answered.answer === answer) return
        this.#transcript.say('Counted once. For the task, always or Full access, answer in the Vecdo app.')
        this.#tui.requestRender()
      })
      .catch((error) => this.#complain(error))
  }

  /** `again`: it is this earlier message, sent once more. */
  async #send(text: string, about: About | null = null, again?: string): Promise<void> {
    try {
      await this.#ready
      if (!this.#account || !this.#model) throw new Error('No account is signed in. See: vecdo accounts')
      if (!this.#task) {
        const project = await this.#findProject()
        if (!project) return this.#prompt.setText(text)
        await this.#open(await createTask(this.#client, project, text))
      } else if (!this.#turn) await this.#takeSwitch(this.#task)
      const chatId = this.#task?.chat.id ?? ''
      const turn = {
        id: randomUUID(),
        chatId,
        accountId: this.#account.id,
        model: this.#model,
        effort: this.#effort,
        text,
        about,
        ...(again ? { again } : {}),
      }
      await this.#client.write(turn)
      this.#chosen = false
      this.#given = this.#picked()
    } catch (error) {
      this.#complain(error)
      if (!this.#prompt.getText()) this.#prompt.setText(text) // so that nothing has to be written again
    }
  }

  /** The repository or the folder of the work, or one that the user chooses when this folder cannot be one. */
  async #findProject(): Promise<Project | null> {
    if (this.#project) return this.#project
    try {
      this.#project = await projectAt(this.#client, this.#folder)
      if (this.#project.computer) {
        const settings = await this.#client.request('settings.get', {})
        const asks = hasFullPermission(settings, this.#project)
          ? 'has full permission here, so it changes and deletes without asking'
          : 'asks before it changes or deletes something'
        this.#transcript.say(
          `This computer: talk about anything, and about this computer itself. The agent reads everything, keeps its own files in a folder of Vecdo, and ${asks}.`,
        )
      } else if (!this.#project.git) {
        const where = this.#project.path.replace(homedir(), '~')
        this.#transcript.say(
          `${where} has no git, and Vecdo adds none unless you say so (vecdo git connect). Each task works in a copy, and /apply puts its changes into the folder.`,
        )
      }
    } catch (error) {
      const projects = await this.#client.request('project.list', {})
      if (projects.length === 0) throw error
      // The title of a list has to fit on one line.
      this.#transcript.say((error as Error).message)
      const items = projects.map(({ id, name, path }) => ({ value: id, label: name, description: path }))
      const id = await this.#pick('Where should the work be done?', items)
      this.#project = projects.find((project) => project.id === id) ?? null
    }
    return this.#project
  }

  // ---- What the engine reports ----

  /** Shows a task, and everything new in it from now on. */
  async #open(task: Task): Promise<void> {
    this.#task = task
    this.#reading.open(task.chat.id)
    this.#turn = null
    this.#doing = ''
    this.#checksWait = ''
    this.#offered = null
    this.#highlighted = 0
    this.#transcript.rule(taskName(task.workspace))
    this.#tui.terminal.setTitle(`${APP.name} · ${taskName(task.workspace)}`)
    const { lastTurn } = task.chat
    this.#worker = this.#accounts.find((a) => a.id === lastTurn?.accountId)
    // An account that was chosen here and not used was meant for something else, like a new task.
    const next = task.chat.next ?? lastTurn
    const account = this.#accounts.find((a) => a.id === next?.accountId)
    if (account && next) {
      this.#use(account, next.model, next.effort)
      this.#chosen = false
    } else this.#use(this.#account, this.#model)
    this.#given = this.#picked()
    this.#last = null

    let history: ChatEvent[] | null = []
    await this.#client.watch(task.chat.id, 0, (record) => {
      if (history) history.push(record)
      else this.#receive(record)
    })
    // Up and down bring back what was asked before.
    for (const { event } of history)
      if (event.type === 'turn.started' && event.text !== CONTINUE) this.#prompt.addToHistory(event.text)
    const starts = history.flatMap((e, n) => (e.event.type === 'turn.started' ? [n] : []))
    const from = starts.at(-TURNS_SHOWN) ?? 0
    if (from > 0) this.#transcript.say(`Earlier messages: vecdo watch ${taskName(task.workspace)}`)
    for (const record of history.slice(from)) this.#add(record)
    const last = history.at(-1)
    if (last) this.#reading.shown(task.chat.id, last.seq, true)
    if (task.chat.lined) this.#transcript.say(linedWords(task.chat.lined, task.chat.status === 'running'))
    // They stopped the work here, and something happened for which it would have to go on.
    if (task.chat.goOn)
      this.#transcript.say(`${task.chat.goOn.why} To go on: /continue · Done with it as it is: /enough`, amber)
    if (task.chat.docs) this.#offer(task.chat.docs)
    history = null
  }

  /** The one question about documents that the work of the open task left behind. Nothing waits for it. */
  #offer(offer: DocsOffer): void {
    this.#offered = offer.at
    const [question = '', ...rest] = describeOffer(offer, '/docs')
    this.#transcript.say([question, ...rest.map(quiet)].join('\n'), (text) => text)
    this.#tui.requestRender()
  }

  /** At the end of an answer, whether it asks about documents now, once for each time that it does. */
  async #askDocs({ chat }: Task): Promise<void> {
    const offer = await offeredDocs(this.#client, chat).catch(() => null)
    const isHere = this.#task?.chat.id === chat.id && !this.#turn
    if (offer && isHere && this.#offered !== offer.at) this.#offer(offer)
  }

  /** Something new in a task that was opened here. It may not be the open one any more. */
  #receive(record: ChatEvent): void {
    const { chatId, event } = record
    if (chatId !== this.#task?.chat.id) return
    this.#add(record)
    // At the end of a turn and at a question at once, else after a moment, so not after every word.
    const now = ['turn.finished', 'turn.failed', 'turn.stopped', 'turn.paused', 'decision.asked'].includes(event.type)
    this.#reading.shown(chatId, record.seq, now)
    // The next message goes on with the account that has taken over at a limit.
    if (event.type === 'account.switched' && this.#account?.id === event.from) {
      const { model = this.#model, effort = this.#effort } = event
      this.#use(this.#accounts.find((a) => a.id === event.to) ?? null, model, effort)
      this.#given = this.#picked()
    }
    if (!this.#turn && this.#account) this.#check(this.#account.id)
    if (event.type === 'turn.finished') void this.#askDocs(this.#task)
    this.#tui.requestRender()
  }

  #add(record: ChatEvent): void {
    const { event, turnId, at } = record
    this.#transcript.show(record)
    this.#doing = ''
    if (event.type === 'turn.started') {
      this.#turn = { id: turnId, createdAt: at }
      this.#last = { id: turnId, text: event.text, about: event.about ?? null }
      this.#worker = this.#accounts.find((a) => a.id === event.accountId)
    }
    if (event.type === 'tool.started' && event.kind === 'command')
      this.#doing = `Running ${event.title.split('\n')[0]?.slice(0, 60)}`
    // Not those of a merge, which checks after its turn has ended.
    if (event.type === 'check.waiting' && turnId === this.#turn?.id)
      this.#checksWait = `Waiting to check · ${checksWaitFor(event)}`
    if (event.type === 'check.started') {
      this.#doing = `Checking ${event.name}`
      if (turnId === this.#turn?.id) this.#checksWait = ''
    }
    const ended =
      event.type === 'turn.finished' ||
      event.type === 'turn.failed' ||
      event.type === 'turn.stopped' ||
      event.type === 'turn.paused'
    if (ended) {
      this.#turn = null
      this.#checksWait = ''
    }
    this.#animate()
  }

  #decided(decision: Decision): void {
    this.#waiting = this.#waiting.filter(({ id }) => id !== decision.id)
    if (decision.status === 'waiting') {
      this.#waiting.push(decision)
      this.#away.delete(decision.chatId)
    }
    if (decision.chatId === this.#task?.chat.id) this.#highlighted = 0
    this.#tui.requestRender()
  }

  #animate(): void {
    if (this.#turn && !this.#timer) this.#timer = setInterval(() => this.#tui.requestRender(), 100)
    if (this.#turn) return
    clearInterval(this.#timer)
    this.#timer = undefined
  }

  // ---- Accounts ----

  /**
   * Asks all CLIs what is left, and takes the login that the user set for new tasks, else that of the last message, by
   * the rule of `startWith`.
   */
  async #chooseAccount(): Promise<void> {
    if (this.#accounts.length === 0) return
    const checks = this.#accounts.map(({ id }) => ({ id, done: this.#check(id) }))
    this.#checked = Promise.all(checks.map(({ done }) => done))
    try {
      const settings = await this.#client.request('settings.get', {})
      this.#modelOrder = settings.modelOrder
      // Only the agents it may choose from have to answer first.
      const families = startingFamilies(this.#accounts, settings)
      const needed = this.#accounts.filter((a) => a.kind === 'login' && families.has(a.family)).map(({ id }) => id)
      await Promise.all(checks.filter(({ id }) => needed.includes(id)).map(({ done }) => done))
      // The user may have opened a task or chosen an account in the meantime.
      if (this.#account) return
      if (usualAccounts(this.#accounts).length === 0) throw new Error(`${ONLY_KEYS} /account`)
      const start = startWith(this.#accounts, settings)
      const choice = start.model ? start : await defaultModel(this.#client, start.account)
      this.#use(start.account, choice.model, choice.effort)
    } catch (error) {
      this.#complain(error)
    }
    this.#tui.requestRender()
  }

  #setAccounts(everyone: Account[]): void {
    this.#accounts = everyone.filter(({ removedAt }) => removedAt === null)
    this.#removed = everyone.filter(({ removedAt }) => removedAt !== null)
  }

  /**
   * With what the next new task starts, as in the app: what is set for that can be something else than when this screen
   * was opened, and the open task may have worked with another login. `null`: with what this screen has now, like what the
   * user chose here for it.
   */
  async #nextStart(): Promise<Start | null> {
    if (this.#chosen) return null
    try {
      const [everyone, settings] = await Promise.all([
        this.#client.request('account.list', { removed: true }),
        this.#client.request('settings.get', {}),
      ])
      // One that the user paused or removed meanwhile is not taken by itself.
      this.#setAccounts(everyone)
      const start = startWith(this.#accounts, settings)
      if (this.#chosen || !start.model) return null
      // While no login has anything left, it stays where the user worked last, like on another agent or an API key.
      const own = this.#accounts.find(({ id }) => id === this.#account?.id)
      return leftOf(start.account, start.model) > 0 || !own || isPaused(own) ? start : null
    } catch {
      return null // the same without a login that can be used
    }
  }

  /**
   * The user may have chosen since the task was opened here with what it goes on, like in the chat of Vecdo Bot: the next
   * message takes that, unless they chose something else here.
   */
  async #takeSwitch({ chat, workspace }: Task): Promise<void> {
    const chats = await this.#client.request('chat.list', { workspaceId: workspace.id })
    const next = chats.find(({ id }) => id === chat.id)?.next
    const account = this.#accounts.find(({ id }) => id === next?.accountId)
    if (!next || !account || this.#picked() !== this.#given) return
    this.#use(account, next.model, next.effort)
    this.#given = this.#picked()
  }

  #picked = (): string => [this.#account?.id, this.#model, this.#effort].join(' ')

  /** The effort stays when the model has it too. */
  #use(account: Account | null, model: string | null, effort: Effort | null = this.#effort): void {
    this.#account = account
    this.#model = model
    const levels = this.#levels(account, model)
    this.#effort = effort && (levels === null || levels.includes(effort)) ? effort : null
  }

  /** What is left changes with every message. */
  async #check(id: string): Promise<void> {
    const checked = await this.#client.request('account.check', { id }).catch(() => null)
    if (!checked) return
    this.#accounts = this.#accounts.map((account) => (account.id === id ? checked : account))
    if (this.#account?.id === id) this.#account = checked
    this.#tui.requestRender()
  }

  // ---- Commands ----

  readonly #commands: Command[] = [
    {
      name: 'tasks',
      aliases: ['resume'],
      argument: '[task]',
      description: 'open another task',
      run: (name) => this.#pickTask(name),
      complete: async (prefix) =>
        byName((await this.#taskItems(prefix !== '')).filter(({ label }) => !prefix || fits(prefix, label))),
    },
    { name: 'new', argument: '[what to do]', description: 'start another task', run: (text) => this.#newTask(text) },
    { name: 'decisions', description: 'what waits for you, in all tasks', run: () => this.#pickDecision() },
    {
      name: 'account',
      argument: '[account]',
      description: 'use another account, or see what is left',
      run: (name) => this.#pickAccount(name),
      complete: (prefix) => byName(this.#accountItems().filter(({ label }) => !prefix || fits(prefix, label))),
    },
    {
      name: 'model',
      argument: '[model]',
      description: 'use another model',
      run: (name) => this.#pickModel(name),
      complete: (prefix) => this.#modelItems().filter(({ value, label }) => !prefix || fits(prefix, value, label)),
    },
    {
      name: 'effort',
      argument: '[level]',
      description: 'how much the model thinks: more is better, and uses up the plan faster',
      run: (level) => this.#pickEffort(level),
      complete: (prefix) => this.#effortItems().filter(({ value, label }) => !prefix || fits(prefix, value, label)),
    },
    { name: 'status', description: 'task, folder, account, model and what is left', run: () => this.#showStatus() },
    {
      name: 'diff',
      argument: '[file]',
      description: 'what the task has changed, also what is not committed',
      run: (file) => this.#diff(file),
      complete: async (prefix) => (await this.#changedFiles()).filter(({ value }) => value.includes(prefix)),
    },
    { name: 'stop', description: 'stop the agent, like esc', run: () => this.#stop() },
    {
      name: 'enough',
      argument: '[undo]',
      description: 'mark this task as done: checks, review and fixes end, and nothing goes on here by itself',
      run: (word) => this.#enough(word?.trim() ?? ''),
      // Only once some of it is typed: enter after "/enough " is no undo.
      complete: (prefix) =>
        prefix && 'undo'.startsWith(prefix)
          ? [{ value: 'undo', label: 'undo', description: 'open the work here again' }]
          : [],
    },
    {
      name: 'docs',
      argument: '[yes|no|always]',
      description: 'answer whether documents like the README are brought up to date with the work here',
      run: (word) => this.#docs(word?.trim() ?? ''),
      // Never one that is not typed so: enter would take it, and a "yes" begins something.
      complete: (prefix) =>
        DocsAnswer.options
          .filter((answer) => prefix && answer.startsWith(prefix))
          .map((value) => ({ value, label: value, description: DOCS_ANSWERS[value].means })),
    },
    {
      name: 'pause',
      argument: '[all|anyway]',
      description: 'pause this task at a safe point, "/pause all" everything that works',
      run: (word) => this.#pause(word?.trim() ?? ''),
      complete: () => [
        { value: 'all', label: 'all', description: 'everything that works, and follow-ups and automations' },
        { value: 'anyway', label: 'anyway', description: 'also with a command in the background, which ends' },
      ],
    },
    {
      // Not "/resume", which opens another task here, like in the CLIs of the agents.
      name: 'unpause',
      argument: '[key|anyway]',
      description: 'go on with this task, and after "/pause all" with everything',
      run: (word) => this.#unpause(word?.trim() ?? ''),
      complete: () => [
        {
          value: 'key',
          label: 'key',
          description: 'also what works with an API key without a budget, which costs money',
        },
        { value: 'anyway', label: 'anyway', description: 'also when the internet is not there' },
      ],
    },
    { name: 'retry', description: 'send the last message again', run: () => this.#retry() },
    { name: 'continue', description: 'go on with what was cut off', run: () => this.#continue() },
    { name: 'undo', description: 'put the files back to before the last message', run: () => this.#undo() },
    {
      name: 'apply',
      argument: '[undo]',
      description: 'put the changes of the task into its folder without git, or take them out again',
      run: (word) => (word?.trim() === 'undo' ? this.#takeOut() : this.#apply()),
    },
    { name: 'copy', description: 'copy the last answer', run: () => this.#copyAnswer() },
    { name: 'clear', description: 'clear the screen, like ctrl+l. The task stays', run: () => this.#clear() },
    { name: 'notes', description: 'what agents know about the project or the task', run: () => this.#notes() },
    {
      name: 'rules',
      argument: '[all]',
      description: 'what agents have to follow here, "/rules all" for all projects',
      run: (all) => this.#change('rules', all === 'all'),
      complete: () => [{ value: 'all', label: 'all', description: 'for all projects' }],
    },
    { name: 'style', description: 'how agents talk to you', run: () => this.#change('style', true) },
    {
      name: 'import',
      description: 'bring in a repository that has chats of Claude Code or Codex',
      run: () => this.#import(),
    },
    {
      name: 'chats',
      description: 'go on with a chat of Claude Code or Codex in this project',
      run: () => this.#oldChats(),
    },
    {
      name: 'review',
      argument: '[on|off]',
      description: 'a change is reviewed by an agent in a clean session',
      run: (value) => this.#review(value),
      complete: () => [
        { value: 'on', label: 'on', description: 'review every change that is more than documentation' },
        { value: 'off', label: 'off', description: 'no reviews' },
      ],
    },
    {
      name: 'checks',
      description: 'what Vecdo runs itself after a change, like the tests',
      run: () => this.#checks(),
    },
    { name: 'skills', description: 'the skills every agent sees', run: () => this.#skills() },
    { name: 'mcp', description: 'the MCP servers whose tools every agent gets', run: () => this.#servers() },
    {
      name: 'memory',
      description: 'what agents have learned about this project',
      run: () => this.#change('memory', false),
    },
    {
      name: 'auto-switch',
      argument: '[on|off]',
      description: 'at a limit, go on with the account of the same agent that has the most left',
      run: (value) => this.#autoSwitch(value),
      complete: () => [
        { value: 'on', label: 'on', description: 'go on with another account' },
        { value: 'off', label: 'off', description: 'stop and wait for you' },
      ],
    },
    {
      name: 'budget',
      argument: '<dollars>',
      description: 'the monthly budget of this API key: as far as that nobody is asked for money',
      run: (dollars) => this.#budget(dollars),
    },
    { name: 'help', description: 'keys and commands', run: () => this.#help() },
    { name: 'exit', aliases: ['quit'], description: 'leave, tasks keep running', run: () => this.#left.resolve() },
  ]

  #help(): void {
    const keys = [
      ['enter', 'send'],
      ['shift+enter', 'new line'],
      ['esc', 'stop the agent'],
      ['↑ ↓', 'earlier messages'],
      ['tab', 'complete a command, a file or a name'],
      ['@', 'name a file'],
      ['ctrl+l', 'clear the screen'],
      ['ctrl+c', 'clear the line, twice to leave'],
      ['ctrl+d', 'leave'],
    ]
    const commands = this.#commands.map(({ name, aliases = [], argument = '', description }) => [
      `/${name}${argument && ` ${argument}`}`,
      aliases.length > 0 ? `${description} (also ${aliases.join(', ')})` : description,
    ])
    const width = Math.max(...[...keys, ...commands].map(([key = '']) => key.length)) + 2
    const rows = [...keys, ...commands].map(([key = '', what]) => `${key.padEnd(width)}${quiet(what ?? '')}`)
    this.#transcript.say(rows.join('\n'), (text) => text)
    this.#tui.requestRender()
  }

  /** Shows a list in the place of the prompt. Returns nothing when the user closes it. */
  #pick(title: string, items: SelectItem[], selected?: string): Promise<string | null> {
    return new Promise((resolve) => {
      const done = (value: string | null) => {
        this.#closePicker = null
        this.#show(this.#prompt) // at once, so that nothing is lost that is typed right after
        resolve(value)
      }
      this.#closePicker = () => done(null)
      this.#show(new Picker(title, items, done, selected))
    })
  }

  #show(component: Picker | Prompt): void {
    this.#slot.clear()
    this.#slot.addChild(component)
    this.#tui.setFocus(component)
    this.#tui.requestRender()
  }

  /** The tasks that a list shows. What the user hid is left out, and found by its name. */
  async #listed(all = false): Promise<Task[]> {
    const tasks = await listTasks(this.#client)
    const seen = inSight(tasks)
    this.#away = new Set(tasks.filter((task) => !seen.includes(task)).map(({ chat }) => chat.id))
    return all ? tasks : seen
  }

  /** The tasks of a list, or `all`, the newest first. */
  async #taskItems(all: boolean): Promise<SelectItem[]> {
    const [tasks, projects] = await Promise.all([this.#listed(all), this.#client.request('project.list', {})])
    const projectOf = ({ projectId }: Workspace) => projects.find((p) => p.id === projectId)?.name ?? ''
    const newest = tasks.toSorted((a, b) => (b.chat.lastTurn?.createdAt ?? 0) - (a.chat.lastTurn?.createdAt ?? 0))
    return newest.map(({ chat, workspace }) => {
      const { is, left } = standsNow(chat)
      const who = chat.lastTurn ? this.#nameOf(chat.lastTurn.accountId) : ''
      const hidden = workspace.hiddenAt ? 'hidden' : null
      return {
        value: chat.id,
        label: taskName(workspace),
        description: [is, hidden, projectOf(workspace), who, left].filter((part) => part !== null).join(' · '),
      }
    })
  }

  async #pickTask(name: string): Promise<void> {
    const items = await this.#taskItems(name !== '')
    if (items.length === 0) return this.#transcript.say(this.#away.size > 0 ? 'All tasks are hidden.' : 'No tasks yet.')
    const chosen = name
      ? this.#one(name, items, 'task', 'tasks')
      : await this.#pick('Tasks', items, this.#task?.chat.id)
    const task = (await listTasks(this.#client)).find(({ chat }) => chat.id === chosen)
    if (task) await this.#open(task)
    this.#tui.requestRender()
  }

  /** The value of the one item that fits the words, or a mistake that says why there is none. */
  #one(words: string, items: SelectItem[], what: string, command = what): string {
    const exact = items.filter(({ value, label }) =>
      [value, label].some((name) => name.toLowerCase() === words.toLowerCase()),
    )
    const near = exact.length > 0 ? exact : items.filter(({ value, label }) => fits(words, value, label))
    const [first] = near
    if (near.length === 1 && first) return first.value
    if (near.length > 1) throw new Error(`Which ${what} do you mean: ${near.map(({ label }) => label).join(', ')}?`)
    throw new Error(`There is no ${what} "${words}". Choose one from the list: /${command}`)
  }

  async #pickDecision(): Promise<void> {
    const tasks = await this.#listed()
    const waiting = this.#waiting.filter(({ chatId }) => !this.#away.has(chatId))
    const itemOf = (decision: Decision) => {
      const task = tasks.find(({ chat }) => chat.id === decision.chatId)
      const description = [looksFirst(decision), decision.title].filter((part) => part !== null).join(' · ')
      return { value: decision.chatId, label: task ? taskName(task.workspace) : 'unknown', description }
    }
    const items = waiting.filter((decision) => !isLookedFirst(decision)).map(itemOf)
    for (const { task, text } of needsOf(tasks))
      items.push({ value: task.chat.id, label: taskName(task.workspace), description: text })
    const isTheirs = items.length > 0
    // What somebody looks at first they may answer too, so it is there, after what waits for them.
    items.push(...waiting.filter(isLookedFirst).map(itemOf))
    if (items.length === 0) {
      const bot = await this.#client.request('bot.get', {}).catch(() => null)
      const aside = bot?.board?.aside ?? []
      return this.#transcript.say(`Nobody waits for you.${aside.length > 0 ? ` ${asideNote(aside.length)}` : ''}`)
    }
    const id = await this.#pick(isTheirs ? 'Waiting for you' : 'Looked at before you are asked', items)
    const task = tasks.find(({ chat }) => chat.id === id)
    if (task && task.chat.id !== this.#task?.chat.id) await this.#open(task)
    this.#tui.requestRender()
  }

  async #newTask(text: string): Promise<void> {
    this.#task = null
    this.#turn = null
    this.#animate()
    this.#tui.terminal.setTitle(APP.name)
    await this.#ready
    const start = await this.#nextStart()
    // The user may have opened another task meanwhile. That keeps its login, and these words still begin a new one.
    if (text) {
      this.#task = null
      this.#turn = null
    }
    if (start && !this.#task) this.#use(start.account, start.model, start.effort)
    this.#tui.requestRender()
    if (text) await this.#send(text)
  }

  #accountItems(): SelectItem[] {
    return this.#accounts.map((account) => {
      const { id, info } = account
      if (account.kind === 'key') {
        const description = [`${describeKey(account)}, costs money`, describeBudget(account).text, pauseWords(account)]
          .filter(Boolean)
          .join(' · ')
        return { value: id, label: this.#nameOf(id), description }
      }
      const all = info?.limits ?? []
      const general = all.filter(({ model }) => model === null)
      const limits = (general.length > 0 ? general : all).map(describeLimit)
      const left = limits.map(({ text, resets }) => `${text}${resets && `, ${resets}`}`).join(' · ')
      // An old figure says how old it is.
      const { sure, at } = leftNow(account, this.#model)
      const old = sure || left === '' ? '' : `not sure, as of ${at === null ? 'some time' : ago(at)} ago: `
      const said = !info ? 'did not answer' : info.signedIn ? old + left || 'no limits reported' : 'not signed in'
      // First, because what is left can be cut off: the user can still choose it, which only Vecdo itself never does.
      return {
        value: id,
        label: this.#nameOf(id),
        description: [pauseWords(account), said].filter(Boolean).join(' · '),
      }
    })
  }

  async #pickAccount(name: string): Promise<void> {
    const { autoSwitch } = await this.#client.request('settings.get', {})
    if (!name) await Promise.race([this.#checked, sleep(LOOK_MS)])
    const items = this.#accountItems()
    const switching = {
      value: 'switch',
      label: 'At a limit, switch',
      description: `${autoSwitch ? 'on' : 'off'} · go on with the one that has the most left`,
    }
    const id = name
      ? this.#one(name, items, 'account')
      : await this.#pick('Accounts', [...items, switching], this.#account?.id)
    if (id === 'switch') await this.#autoSwitch(autoSwitch ? 'off' : 'on')
    const account = this.#accounts.find((a) => a.id === id)
    if (!account) return
    const sameFamily = account.family === this.#account?.family
    const choice =
      sameFamily && this.#model
        ? { model: this.#model, effort: this.#effort }
        : await defaultModel(this.#client, account)
    const before = this.#task && this.#worker
    if (before && before.family !== account.family) {
      this.#transcript.say(
        this.#turn
          ? `${this.#nameOf(account.id)} takes over this task after this turn. Until then, what you write goes to ${this.#nameOf(before.id)}.`
          : `${this.#nameOf(account.id)} takes over this task with your next message. ` +
              `You can go back to ${this.#nameOf(before.id)} at any time.`,
      )
    }
    this.#use(account, choice.model, choice.effort)
    this.#chosen = true
    this.#check(account.id)
    this.#tui.requestRender()
  }

  /** In the order the user has given the models, those without a place after them. */
  #modelItems(): SelectItem[] {
    const family = this.#account?.family
    const place = (id: string) => {
      const at = family ? this.#modelOrder.indexOf(modelKey(family, id)) : -1
      return at === -1 ? Number.MAX_SAFE_INTEGER : at
    }
    const models = (this.#account?.info?.models ?? []).toSorted((a, b) => place(a.id) - place(b.id))
    return models.map(({ id, name, isDefault, efforts }) => {
      const levels = efforts.length ? `effort ${efforts.join(', ')}` : ''
      return { value: id, label: name, description: [id, isDefault && 'default', levels].filter(Boolean).join(' · ') }
    })
  }

  async #pickModel(name: string): Promise<void> {
    await this.#ready
    const items = this.#modelItems()
    if (items.length === 0) return this.#transcript.say('The account does not say which models it has.')
    const title = `Models of ${this.#account ? this.#nameOf(this.#account.id) : ''}`
    const id = name ? this.#one(name, items, 'model') : await this.#pick(title, items, this.#model ?? '')
    if (id) {
      this.#use(this.#account, id)
      this.#chosen = true
    }
    this.#tui.requestRender()
  }

  #effortItems(): SelectItem[] {
    const known = this.#account?.info?.models.find((m) => m.id === this.#model)
    const levels = known?.efforts ?? []
    if (levels.length === 0) return []
    const standard = known?.defaultEffort ? ` (${EFFORT_NAMES[known.defaultEffort].toLowerCase()})` : ''
    return [
      { value: 'default', label: 'Default', description: `what the CLI chooses${standard}` },
      ...levels.map((level) => ({
        value: level,
        label: EFFORT_NAMES[level],
        description: level === this.#effort ? 'now' : '',
      })),
    ]
  }

  async #pickEffort(words: string): Promise<void> {
    await this.#ready
    const items = this.#effortItems()
    if (items.length === 0) {
      const part = this.#account?.family === 'antigravity' ? ' For Antigravity it is part of the model: /model' : ''
      return this.#transcript.say(`${this.#modelName() || 'This model'} has no choice of effort.${part}`)
    }
    const level = words
      ? this.#one(words, items, 'effort')
      : await this.#pick('Effort, more is better and uses up the plan faster', items, this.#effort ?? 'default')
    if (!level) return
    this.#use(this.#account, this.#model, level === 'default' ? null : Effort.parse(level))
    this.#chosen = true
    this.#transcript.say(`Effort: ${this.#effortName() || 'what the CLI chooses'}, from the next message on.`)
    this.#tui.requestRender()
  }

  async #showStatus(): Promise<void> {
    const task = this.#task
    const settings = await this.#client.request('settings.get', {})
    const { autoSwitch } = settings
    const rows: [string, string][] = []
    if (task) {
      const { workspace } = task
      const project = (await this.#client.request('project.list', {})).find((p) => p.id === workspace.projectId)
      const [chat] = (await this.#client.request('chat.list', { workspaceId: workspace.id })).slice(-1)
      const { is, left } = standsNow(chat ?? task.chat)
      rows.push(['Task', [taskName(workspace), is, left].filter((part) => part !== null).join(' · ')])
      rows.push(['Branch', workspace.branch])
      rows.push(['Folder', workspace.path.replace(homedir(), '~')])
      if (project) {
        rows.push(['Project', `${project.name} · ${project.path.replace(homedir(), '~')}`])
        const asks = hasFullPermission(settings, project) ? `${FULL_PERMISSION} · vecdo log` : ASK_ME_FIRST
        rows.push(['Permissions', `${asks} · vecdo ask`])
      }
      const { files } = await this.#client.request('workspace.changes', { id: workspace.id })
      rows.push(['Changed', files.length ? `${files.length} files, ${lineCount(files)} · /diff` : 'nothing yet'])
      if (chat?.context) rows.push(['Context', describeContext(chat.context)])
    } else rows.push(['Task', 'none open, the next message starts one'])
    const account = this.#account
    if (account) {
      const left = this.#leftOf(account) || 'no limits reported'
      rows.push(['Account', [this.#nameOf(account.id), left, pauseWords(account)].filter(Boolean).join(' · ')])
      rows.push([
        'Model',
        [this.#modelName(), this.#effortName() && `effort ${this.#effortName()}`].filter(Boolean).join(' · '),
      ])
    }
    rows.push([
      'At a limit',
      autoSwitch ? 'go on with the account of the same agent that has the most left' : 'stop and wait for you',
    ])
    const others = this.#waitingElsewhere
    if (others) rows.push(['Waiting', `${others} in other tasks · /decisions`])
    const width = Math.max(...rows.map(([name]) => name.length)) + 2
    this.#transcript.say(rows.map(([name, value]) => `${quiet(name.padEnd(width))}${value}`).join('\n'), (text) => text)
    this.#tui.requestRender()
  }

  async #changedFiles(): Promise<SelectItem[]> {
    if (!this.#task) return []
    const { files } = await this.#client.request('workspace.changes', { id: this.#task.workspace.id })
    return files.map(({ path, status }) => ({ value: path, label: path, description: status }))
  }

  async #diff(file: string): Promise<void> {
    const task = this.#task
    if (!task) return this.#transcript.say('Open a task first: /tasks')
    const id = task.workspace.id
    const { files } = await this.#client.request('workspace.changes', { id })
    if (files.length === 0) return this.#transcript.say('Nothing has changed yet.')
    if (file) {
      const path = this.#one(
        file,
        files.map(({ path }) => ({ value: path, label: path })),
        'file',
        'diff',
      )
      return this.#showPatch(id, path, Infinity)
    }
    const letters = { added: green('A'), modified: blue('M'), deleted: red('D'), renamed: blue('R') }
    const rows = files.map(({ path, from, status, added, removed }) => {
      const lines = added === null ? quiet('not text') : `${green(`+${added}`)} ${red(`−${removed}`)}`
      return `${letters[status]}  ${from ? `${from} → ` : ''}${path}  ${lines}`
    })
    this.#transcript.say([`${files.length} files, ${lineCount(files)}`, ...rows].join('\n'), (text) => text)
    await this.#showPatch(id, undefined, SHORT_PATCH)
  }

  /** The patch, when it is not longer than `most` lines. */
  async #showPatch(id: string, path: string | undefined, most: number): Promise<void> {
    const { patch, isCut } = await this.#client.request('workspace.diff', { id, ...(path ? { path } : {}) })
    const rows = patch.split('\n')
    if (rows.length > most) return this.#transcript.say('Too long to show here. One file: /diff <file>')
    this.#transcript.patch(rows.slice(0, LONG_PATCH).join('\n'))
    if (isCut || rows.length > LONG_PATCH)
      this.#transcript.say(`The rest is in the folder: git diff ${this.#task?.workspace.base ?? ''}`)
    this.#tui.requestRender()
  }

  /** Stops what runs in the open task, or what waits there for its turn to go on by itself, as the engine says it now. */
  async #stop(quietly = false): Promise<void> {
    const chatId = this.#task?.chat.id
    const running = this.#turn?.id
    const chats = running || !chatId ? [] : await this.#client.request('chat.list', {})
    const chat = chats.find(({ id }) => id === chatId)
    const id = running ?? (chat?.lined ? chat.lastTurn?.id : undefined)
    if (id) {
      await this.#client.request('turn.stop', { id })
      if (!running) this.#transcript.say('Stopped. It does not go on by itself.')
    } else if (!quietly) this.#transcript.say('Nothing is running.')
    this.#tui.requestRender()
  }

  /** Pauses the open task, or with "all" everything that works. */
  async #pause(word: string): Promise<void> {
    const words = word.split(/\s+/)
    const all = words.includes('all') || !this.#task
    const how = { anyway: words.includes('anyway'), screen: true }
    const lines = await pauseTasks(this.#client, all || !this.#task ? null : [this.#task], how)
    this.#transcript.say(lines.join('\n'))
    this.#tui.requestRender()
  }

  /** Goes on with the open task by its name, where the user paused it by itself, and after "Pause all" with everything. */
  async #unpause(word: string): Promise<void> {
    const words = word.split(/\s+/)
    const how = { anyway: words.includes('anyway'), keys: words.includes('key'), screen: true }
    const { all, own = [] } = await this.#client.request('pause.get', {})
    const here = this.#task && own.includes(this.#task.chat.id) ? [this.#task] : null
    const lines = here ? await resumeTasks(this.#client, here, how) : []
    if (!here || all !== null) lines.push(...(await resumeTasks(this.#client, null, how)))
    this.#transcript.say(lines.join('\n'))
    this.#tui.requestRender()
  }

  /** The user marks the open task as done, or takes that back. */
  async #enough(word: string): Promise<void> {
    if (!this.#task) return this.#transcript.say('Open a task first: /tasks')
    if (word && word !== 'undo') throw new Error('Say "/enough", or "/enough undo"')
    const how = { on: word !== 'undo', ask: this.#askDone, screen: true }
    this.#transcript.say(await endTask(this.#client, this.#task, how))
    this.#tui.requestRender()
  }

  /** What ends with it they read first. What the list shows at first changes nothing, so that one more enter does no harm. */
  #askDone: AskDone = async ({ title, lines, answers }) => {
    this.#transcript.say(lines.join('\n'))
    const items = answers.map(({ label, means }) => ({ value: label, label, ...(means && { description: means }) }))
    const leave = { value: '', label: GO_ON_ANSWERS.leave }
    const chosen = await this.#pick(title, [...items, leave], leave.value)
    return answers.find(({ label }) => label === chosen) ?? null
  }

  /** What the user says to the offer about documents that stands here. */
  async #docs(word: string): Promise<void> {
    if (!this.#task) return this.#transcript.say('Open a task first: /tasks')
    const answer = DocsAnswer.safeParse(word)
    if (word && !answer.success) throw new Error('Say "/docs yes", "/docs no" or "/docs always"')
    const { chat } = this.#task
    const offer = await offeredDocs(this.#client, chat)
    if (!offer) return this.#transcript.say('This task asks about no documents now.')
    // One that came since is shown first: nobody says yes to what they have not seen.
    if (!answer.success || this.#offered !== offer.at) return this.#offer(offer)
    await this.#client.request('chat.docs', { id: chat.id, answer: answer.data, asked: offer.at })
    const said = answeredDocs(answer.data)
    if (said) this.#transcript.say(said)
  }

  async #retry(): Promise<void> {
    if (this.#turn) return this.#transcript.say('It is still running.')
    if (!this.#task || !this.#last) return this.#transcript.say('There is nothing to send again.')
    await this.#send(this.#last.text, this.#last.about, this.#last.id)
  }

  async #copyAnswer(): Promise<void> {
    if (!this.#task) return this.#transcript.say('Open a task first: /tasks')
    const [chat] = (await this.#client.request('chat.list', { workspaceId: this.#task.workspace.id })).slice(-1)
    const answer = chat?.lastTurn?.result
    if (!answer) return this.#transcript.say('There is no answer to copy yet.')
    await this.#copy(answer)
    this.#transcript.say('Copied the last answer.')
    this.#tui.requestRender()
  }

  #clear(): void {
    this.#transcript.reset()
    if (this.#task) this.#transcript.rule(taskName(this.#task.workspace))
    this.#tui.terminal.write(CLEAR)
    this.#tui.requestRender(true)
  }

  async #autoSwitch(value: string): Promise<void> {
    const { autoSwitch } = await this.#client.request('settings.get', {})
    if (value && value !== 'on' && value !== 'off') throw new Error('Say "/auto-switch on" or "/auto-switch off"')
    const on = value ? value === 'on' : !autoSwitch
    await this.#client.request('settings.set', { autoSwitch: on })
    this.#transcript.say(
      on
        ? 'At a limit, tasks go on with the account of the same agent that has the most left. The terms of OpenAI forbid going around limits, and those of Anthropic are not clear about it. An account could be blocked.'
        : 'At a limit, tasks stop and wait for you.',
    )
    this.#tui.requestRender()
  }

  async #budget(words: string): Promise<void> {
    const account = this.#account
    if (account?.kind !== 'key') return this.#transcript.say('Only API keys have a budget. Choose one with /account')
    const budget = Number(words.replace(/^\$/, ''))
    if (!(budget > 0)) throw new Error('Say how many US dollars may be spent in a month, like: /budget 20')
    const changed = await this.#client.request('account.change', { id: account.id, budget })
    this.#accounts = this.#accounts.map((a) => (a.id === changed.id ? changed : a))
    this.#account = changed
    this.#transcript.say(`${this.#nameOf(changed.id)}: ${describeBudget(changed).text}.`)
    this.#tui.requestRender()
  }

  async #continue(): Promise<void> {
    if (this.#turn) return this.#transcript.say('It is still running.')
    if (this.#task) {
      // A paused task goes on with what it waited for, like with /unpause.
      const { chat, workspace } = this.#task
      const now = (await this.#client.request('chat.list', { workspaceId: workspace.id })).find(
        ({ id }) => id === chat.id,
      )
      const asked = now && (await goOnAsAsked(this.#client, { chat: now, workspace }))
      if (asked) return this.#transcript.say(asked)
      if (now?.status !== 'paused') return this.#send(CONTINUE)
      const lines = await resumeTasks(this.#client, [this.#task], { anyway: false, keys: false, screen: true })
      return this.#transcript.say(lines.join('\n'))
    }
    const { cutOff, soon, stopped } = cutOffTasks(await listTasks(this.#client))
    const left = leftStopped(stopped, true)
    if (left) this.#transcript.say(left)
    if (cutOff.length === 0) {
      if (left && soon === 0) return
      const what = soon > 0 ? 'What was cut off goes on by itself.' : 'Nothing was cut off.'
      return this.#transcript.say(`${what} Open a task with /tasks to go on with it now.`)
    }
    const [first] = cutOff
    for (const { chat } of cutOff) {
      if (!chat.lastTurn) continue
      const { accountId, model, effort } = chat.next ?? chat.lastTurn
      const turn = { id: randomUUID(), chatId: chat.id, accountId, model, effort, text: CONTINUE }
      await this.#client.request('turn.start', turn)
    }
    if (cutOff.length === 1 && first) return this.#open(first)
    this.#transcript.say(
      `Going on: ${cutOff.map(({ workspace }) => taskName(workspace)).join(', ')}. See them with /tasks.`,
    )
    this.#tui.requestRender()
  }

  async #undo(): Promise<void> {
    if (!this.#task) return this.#transcript.say('Open a task first: /tasks')
    const [chat] = (await this.#client.request('chat.list', { workspaceId: this.#task.workspace.id })).slice(-1)
    if (!chat?.lastTurn) return this.#transcript.say('There is nothing to undo.')
    await this.#client.request('turn.undo', { id: chat.lastTurn.id })
  }

  /** A task of a folder without git works in a copy. This puts what it changed into the folder. */
  async #apply(): Promise<void> {
    if (!this.#task) return this.#transcript.say('Open a task first: /tasks')
    const { workspace } = this.#task
    const put = (keep?: Record<string, 'folder' | 'task'>) =>
      this.#client.request('workspace.apply', { id: workspace.id, ...(keep ? { keep } : {}) })
    let result = await put()
    if (result.conflicts.length > 0) {
      const files = result.conflicts.join(', ')
      const items = [
        { value: 'task', label: "Take the task's", description: 'the version of the task' },
        { value: 'folder', label: "Keep the folder's", description: 'the version that is in the folder now' },
      ]
      this.#transcript.say(`Changed in the folder as well: ${files}`)
      const choice = await this.#pick('Which version of them stays?', items)
      if (choice !== 'task' && choice !== 'folder') return this.#transcript.say('Nothing was put into the folder.')
      result = await put(Object.fromEntries(result.conflicts.map((path) => [path, choice])))
    }
    const project = (await this.#client.request('project.list', {})).find(({ id }) => id === workspace.projectId)
    this.#transcript.say(describeApplied(result, (project?.path ?? '').replace(homedir(), '~')))
  }

  /** Takes what the task put into its folder out again. */
  async #takeOut(): Promise<void> {
    if (!this.#task) return this.#transcript.say('Open a task first: /tasks')
    const { workspace } = this.#task
    const take = (keep?: Record<string, 'folder' | 'before'>) =>
      this.#client.request('workspace.unapply', { id: workspace.id, ...(keep ? { keep } : {}) })
    let result = await take()
    if (result.conflicts.length > 0) {
      const files = result.conflicts.join(', ')
      const items = [
        { value: 'before', label: 'Put back what was before', description: 'the version before the task was put in' },
        { value: 'folder', label: "Keep the folder's", description: 'the version that is in the folder now' },
      ]
      this.#transcript.say(`Changed in the folder after they were put in: ${files}`)
      const choice = await this.#pick('Which version of them stays?', items)
      if (choice !== 'before' && choice !== 'folder')
        return this.#transcript.say('Nothing was taken out of the folder.')
      result = await take(Object.fromEntries(result.conflicts.map((path) => [path, choice])))
    }
    const project = (await this.#client.request('project.list', {})).find(({ id }) => id === workspace.projectId)
    this.#transcript.say(describeTakenOut(result, (project?.path ?? '').replace(homedir(), '~')))
  }

  async #notes(): Promise<void> {
    const scope = this.#task ? { workspaceId: this.#task.workspace.id } : { projectId: (await this.#findProject())?.id }
    if (!scope.workspaceId && !scope.projectId) return
    for (const { name, text } of await this.#client.request('context.read', scope)) {
      if (text.trim()) this.#transcript.markdown(`\`${name}\`\n\n${text.trim()}`)
    }
    this.#tui.requestRender()
  }

  async #import(): Promise<void> {
    this.#transcript.say('Looking for the chats of Claude Code and Codex…')
    this.#tui.requestRender()
    const found = (await this.#client.request('import.scan', {})).filter(({ projectId }) => !projectId)
    if (found.length === 0) return this.#transcript.say('All repositories with chats are added already.')
    const items = found.map(({ name, path, chats, lastUsedAt, families }) => ({
      value: path,
      label: name,
      description: `${chats} ${chats === 1 ? 'chat' : 'chats'} · ${ago(lastUsedAt)} · ${families.map((f) => FAMILY_NAMES[f]).join(', ')} · ${path.replace(homedir(), '~')}`,
    }))
    const path = await this.#pick('Bring in a repository', items)
    if (!path) return
    const project = await this.#client.request('project.add', { id: randomUUID(), path })
    this.#transcript.say(`Added ${project.name}. Go on with one of its chats there: cd ${path} and /chats`)
  }

  /** The chats of Claude Code and Codex in the project of the open task or the folder. */
  async #oldChats(): Promise<void> {
    const projectId = this.#task?.workspace.projectId ?? (await this.#findProject())?.id
    if (!projectId) return
    const chats = await this.#client.request('import.chats', { projectId })
    if (chats.length === 0) return this.#transcript.say('There are no chats of Claude Code or Codex in this project.')
    const items = chats.map(({ family, sessionId, title, updatedAt }) => ({
      value: `${family} ${sessionId}`,
      label: title,
      description: `${ago(updatedAt)} · ${FAMILY_NAMES[family]}`,
    }))
    const chosen = await this.#pick('Go on with a chat. It stays where it is, the task gets its own folder.', items)
    const chat = chats.find(({ family, sessionId }) => `${family} ${sessionId}` === chosen)
    if (!chat) return
    const ids = { chatId: randomUUID(), workspaceId: randomUUID(), projectId }
    const task = await this.#client.request('import.open', { ...ids, family: chat.family, sessionId: chat.sessionId })
    await this.#open(task)
    this.#transcript.say('Write what comes next. The agent has the conversation.')
  }

  async #review(value: string): Promise<void> {
    if (value && value !== 'on' && value !== 'off') throw new Error('Say /review on or /review off.')
    if (value) await this.#client.request('settings.set', { review: value === 'on' })
    const settings = await this.#client.request('settings.get', {})
    const hint = 'Another agent finds more: vecdo review by <account>'
    this.#transcript.say(`${describeReview(settings, this.#accounts)}${settings.review ? `\n${hint}` : ''}`)
  }

  async #checks(): Promise<void> {
    const projectId = this.#task?.workspace.projectId ?? (await this.#findProject())?.id
    if (!projectId) return
    const checks = await this.#client.request('checks.get', { projectId })
    this.#transcript.say([...describeChecks(checks), 'Change them with: vecdo checks set "<command>"'].join('\n'))
  }

  async #skills(): Promise<void> {
    // The project of the open task, or the repository of the folder. Without one only those for all projects.
    const projectId =
      this.#task?.workspace.projectId ??
      this.#project?.id ??
      (await projectAt(this.#client, this.#folder).catch(() => null))?.id
    const skills = await this.#client.request('skill.list', projectId ? { projectId } : {})
    this.#transcript.say(describeSkills(skills).join('\n'))
  }

  async #servers(): Promise<void> {
    const [servers, accounts] = await Promise.all([
      this.#client.request('mcp.list', {}),
      this.#client.request('account.list', {}),
    ])
    this.#transcript.say(describeServers(servers, accounts).join('\n'))
  }

  async #change(what: 'rules' | 'style' | 'memory', forAll: boolean): Promise<void> {
    const project = forAll ? null : await this.#findProject()
    if (!forAll && !project) return
    const scope = project ? { projectId: project.id } : {}
    const name = `${what}.md`
    const before = (await this.#client.request('context.read', scope)).find((file) => file.name === name)?.text ?? ''
    this.#tui.stop()
    const text = await this.#edit(before, name).finally(() => this.#tui.start())
    if (text === before) this.#transcript.say('Nothing changed.')
    else {
      await this.#client.request('context.write', { ...scope, name, text })
      this.#transcript.say(
        `Saved the ${what} for ${project?.name ?? 'all projects'}. Agents get it with the next message.`,
      )
    }
    this.#tui.requestRender(true)
  }
}
