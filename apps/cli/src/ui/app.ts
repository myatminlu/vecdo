import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  CombinedAutocompleteProvider,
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
} from '@earendil-works/pi-tui'
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  APP,
  type ChatEvent,
  CONTINUE,
  type Decision,
  FAMILY_NAMES,
  type Project,
  type Turn,
  type Workspace,
} from '@vecdo/protocol'
import { parseAnswer } from '../answer.ts'
import { editText } from '../edit.ts'
import { describeBudget, describeLimit, dollars } from '../print.ts'
import {
  createTask,
  defaultModel,
  leftOf,
  listTasks,
  mostLeft,
  ONLY_KEYS,
  projectAt,
  type Task,
  taskName,
  usualAccounts,
} from '../tasks.ts'
import { ends, header, Lines, Picker, Prompt } from './parts.ts'
import { amber, blue, bold, quiet, red, strongAmber, strongBlue } from './theme.ts'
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
}

/** The interactive screen. Ends when the user leaves it, tasks go on without it. */
export async function openApp(client: EngineClient, options: Options = {}): Promise<void> {
  const app = new App(client, options)
  await app.run()
}

interface Command {
  name: string
  description: string
  run(argument: string): Promise<unknown> | unknown
}

class App {
  readonly #client: EngineClient
  readonly #folder: string
  readonly #edit: (before: string, name: string) => Promise<string>
  readonly #tui: TUI
  readonly #transcript = new Transcript((id) => this.#nameOf(id))
  readonly #slot = new Container()
  readonly #prompt: Prompt
  readonly #left = Promise.withResolvers<void>()

  #accounts: Account[] = []
  #account: Account | null = null
  #model: string | null = null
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
  /** By chat: what was written while the agent works, to be sent afterwards. */
  readonly #queues = new Map<string, string[]>()
  /** By chat: the account and model for its next message, as the status line shows them while it is open. */
  readonly #choices = new Map<string, { accountId: string; model: string }>()
  #waiting: Decision[] = []
  #highlighted = 0
  /** While a list is open. */
  #closePicker: (() => void) | null = null
  #leaveUntil = 0
  #timer: NodeJS.Timeout | undefined

  constructor(client: EngineClient, { terminal, folder, edit }: Options) {
    this.#client = client
    this.#folder = folder ?? process.cwd()
    this.#edit = edit ?? editText
    this.#tui = new TuiMainScreen(terminal ?? new ProcessTerminal())
    this.#prompt = new Prompt(this.#tui, () => {
      if (this.#decision) return 'Choose above, or answer in your own words'
      return this.#task ? 'What next?' : 'What should be done?'
    })
    this.#prompt.onSubmit = (text) => this.#submit(text)
    const commands = this.#commands.map(({ name, description }) => ({ name, description }))
    this.#prompt.setAutocompleteProvider(new CombinedAutocompleteProvider(commands, this.#folder))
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
    tui.addInputListener((data) => (this.#key(data) ? { consume: true } : undefined))
    this.#client.onDecision((decision) => this.#decided(decision))
    this.#accounts = await this.#client.request('account.list', {})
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
      tui.stop()
      await tui.terminal.drainInput()
    }
    if (this.#turn && this.#task) console.log(`${taskName(this.#task.workspace)} keeps running. Come back with: vecdo`)
    for (const text of [...this.#queues.values()].flat()) console.log(`This was not sent any more: ${text}`)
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
        'Leave with ctrl+d and add the login you already use in the terminal:\n\n' +
          'vecdo accounts add claude "Main" --default\nvecdo accounts add codex "Main" --default\n' +
          'vecdo accounts add antigravity "Google"',
      )
      return
    }
    const tasks = await listTasks(this.#client)
    const count = (status: Turn['status']) => tasks.filter(({ chat }) => chat.lastTurn?.status === status).length
    const open = count('running') - this.#waiting.length
    const lines = [
      this.#waiting.length > 0 && `${amber(`${this.#waiting.length} waiting for you`)}${quiet(' · /decisions')}`,
      open > 0 && `${blue(`${open} running`)}${quiet(' · /tasks')}`,
      count('interrupted') > 0 && `${amber(`${count('interrupted')} cut off`)}${quiet(' · /continue')}`,
    ].filter(Boolean)
    if (lines.length) this.#transcript.say(lines.join(quiet('   ')), (text) => text)
  }

  #status(width: number): string[] {
    if (!this.#turn) return []
    const frame = FRAMES[Math.floor(Date.now() / 100) % FRAMES.length] ?? ''
    const time = duration(Date.now() - this.#turn.createdAt)
    const doing = this.#decision ? strongAmber('Waiting for you') : `${blue(frame)} ${this.#doing || 'Working'}`
    const queued = this.#queued.map((text) => quiet(`   next: ${text.split('\n')[0]}`))
    return [ends(` ${doing}`, quiet(`${time} · esc to stop `), width), ...queued]
  }

  /** The question of the open task, above the place for the answer. */
  #question(width: number): string[] {
    const decision = this.#decision
    if (!decision) return []
    const options = decision.options.flatMap(({ label, description }, n) => {
      const text = `${n + 1}  ${label}`
      const isHighlighted = n === this.#highlighted && this.#prompt.getText() === ''
      const about = description ? new Text(quiet(description), 6, 0).render(width) : []
      return [` ${isHighlighted ? strongBlue(`❯ ${text}`) : `  ${text}`}`, ...about]
    })
    const title = new Text(strongAmber(decision.title), 1, 0).render(width)
    const detail = decision.detail ? new Text(decision.detail, 1, 0).render(width).slice(0, 12) : []
    const several = decision.multiple ? [quiet('   Several are possible, like 1,3')] : []
    return ['', ...title, ...detail, ...options, ...several]
  }

  #footer(width: number): string[] {
    const account = this.#account
    const who = account
      ? [this.#nameOf(account.id), this.#modelName(), this.#leftOf(account)].filter(Boolean)
      : [usualAccounts(this.#accounts).length ? 'looking for the account with the most left' : 'no account chosen']
    const others = this.#waiting.filter((d) => d.chatId !== this.#task?.chat.id).length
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
      const text = `API key, ${dollars(left)} left`
      return isLow ? amber(text) : text
    }
    if (!account.info?.limits.length) return ''
    const left = Math.round(leftOf(account, this.#model))
    return left <= 10 ? amber(`${left}% left`) : `${left}% left`
  }

  get #queued(): string[] {
    return this.#queues.get(this.#task?.chat.id ?? '') ?? []
  }

  /** The question that the open task waits for. */
  get #decision(): Decision | undefined {
    return this.#waiting.find((decision) => decision.chatId === this.#task?.chat.id)
  }

  #nameOf(accountId: string): string {
    const account = this.#accounts.find((a) => a.id === accountId)
    if (!account) return 'An account'
    const family = FAMILY_NAMES[account.family]
    return account.label.toLowerCase().startsWith(family.toLowerCase()) ? account.label : `${family} ${account.label}`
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
    if (matchesKey(data, 'escape') && this.#turn && !this.#prompt.isShowingAutocomplete()) {
      this.#client.request('turn.stop', { id: this.#turn.id }).catch((error) => this.#complain(error))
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
    const command = name && this.#commands.find((c) => c.name === name)
    if (command) Promise.resolve(command.run(argument.trim())).catch((error) => this.#complain(error))
    else if (name) this.#complain(new Error(`There is no /${name}. Type / to see all.`))
    else if (this.#decision) this.#answer(this.#decision, text)
    else if (this.#turn && this.#task) this.#queues.set(this.#task.chat.id, [...this.#queued, text])
    else this.#send(text)
    this.#tui.requestRender()
  }

  #answer(decision: Decision, typed: string): void {
    const answer = parseAnswer(decision, typed)
    // Gone at once, so that a second enter does not answer it again.
    this.#waiting = this.#waiting.filter(({ id }) => id !== decision.id)
    this.#client.request('decision.answer', { id: decision.id, answer }).catch((error) => this.#complain(error))
  }

  async #send(text: string): Promise<void> {
    try {
      await this.#ready
      if (!this.#account || !this.#model) throw new Error('No account is signed in. See: vecdo accounts')
      if (!this.#task) {
        const project = await this.#findProject()
        if (!project) return this.#prompt.setText(text)
        await this.#open(await createTask(this.#client, project, text))
      }
      const chatId = this.#task?.chat.id ?? ''
      const turn = { id: randomUUID(), chatId, accountId: this.#account.id, model: this.#model, text }
      await this.#client.request('turn.start', turn)
    } catch (error) {
      this.#complain(error)
      if (!this.#prompt.getText()) this.#prompt.setText(text) // so that nothing has to be written again
    }
  }

  /** The repository of the folder, or one that the user chooses. */
  async #findProject(): Promise<Project | null> {
    if (this.#project) return this.#project
    try {
      this.#project = await projectAt(this.#client, this.#folder)
    } catch (error) {
      const projects = await this.#client.request('project.list', {})
      if (projects.length === 0) throw error
      const items = projects.map(({ id, name, path }) => ({ value: id, label: name, description: path }))
      const id = await this.#pick('This folder is not a repository. Where should the work be done?', items)
      this.#project = projects.find((project) => project.id === id) ?? null
    }
    return this.#project
  }

  // ---- What the engine reports ----

  /** Shows a task, and everything new in it from now on. */
  async #open(task: Task): Promise<void> {
    this.#task = task
    this.#turn = null
    this.#doing = ''
    this.#highlighted = 0
    this.#transcript.rule(taskName(task.workspace))
    this.#tui.terminal.setTitle(`${APP.name} · ${taskName(task.workspace)}`)
    const { lastTurn } = task.chat
    this.#worker = this.#accounts.find((a) => a.id === lastTurn?.accountId)
    // An account that was chosen here and not used was meant for something else, like a new task.
    const choice = (this.#queued.length > 0 && this.#choices.get(task.chat.id)) || lastTurn
    const account = this.#accounts.find((a) => a.id === choice?.accountId)
    this.#use(account ?? this.#account, account && choice ? choice.model : this.#model)

    let history: ChatEvent[] | null = []
    await this.#client.watch(task.chat.id, 0, (record) => {
      if (history) history.push(record)
      else this.#receive(record)
    })
    const starts = history.flatMap((e, n) => (e.event.type === 'turn.started' ? [n] : []))
    const from = starts.at(-TURNS_SHOWN) ?? 0
    if (from > 0) this.#transcript.say(`Earlier messages: vecdo watch ${taskName(task.workspace)}`)
    for (const record of history.slice(from)) this.#add(record)
    history = null
    if (!this.#turn) this.#takeBack() // it failed while another task was open
  }

  /** Something new in a task that was opened here. It may not be the open one any more. */
  #receive(record: ChatEvent): void {
    const { chatId, turnId, event } = record
    const isOpen = chatId === this.#task?.chat.id
    if (isOpen) this.#add(record)
    const choice = this.#choices.get(chatId)
    if (event.type === 'account.switched' && choice?.accountId === event.from) {
      this.#choices.set(chatId, { ...choice, accountId: event.to })
      if (isOpen) this.#use(this.#accounts.find((a) => a.id === event.to) ?? null, choice.model)
    }
    if (event.type === 'turn.finished') this.#sendNext(chatId, turnId)
    if (!isOpen) return
    if (event.type === 'turn.failed' || event.type === 'turn.stopped') this.#takeBack()
    if (!this.#turn && this.#account) this.#check(this.#account.id)
    this.#tui.requestRender()
  }

  /** Puts messages that were not sent back into the prompt, where the user decides what happens with them. */
  #takeBack(): void {
    const texts = this.#queued
    if (!this.#task || texts.length === 0) return
    this.#queues.delete(this.#task.chat.id)
    this.#prompt.setText([...texts, this.#prompt.getText()].filter(Boolean).join('\n'))
  }

  #add(record: ChatEvent): void {
    const { event, turnId, at } = record
    this.#transcript.show(record)
    this.#doing = ''
    if (event.type === 'turn.started') {
      this.#turn = { id: turnId, createdAt: at }
      this.#worker = this.#accounts.find((a) => a.id === event.accountId)
    }
    if (event.type === 'tool.started' && event.kind === 'command')
      this.#doing = `Running ${event.title.split('\n')[0]?.slice(0, 60)}`
    if (event.type === 'turn.finished' || event.type === 'turn.failed' || event.type === 'turn.stopped')
      this.#turn = null
    this.#animate()
  }

  /** Goes on with what was written in the meantime, with the account and model that are chosen for this task now. */
  async #sendNext(chatId: string, turnId: string): Promise<void> {
    const [text, ...rest] = this.#queues.get(chatId) ?? []
    if (!text) return
    this.#queues.set(chatId, rest)
    try {
      const chat = (await this.#client.request('chat.list', {})).find(({ id }) => id === chatId)
      if (chat?.lastTurn?.id !== turnId) throw new Error('Somebody else has gone on with this task.')
      const { accountId, model } = this.#choices.get(chatId) ?? chat.lastTurn
      await this.#client.request('turn.start', { id: randomUUID(), chatId, accountId, model, text })
    } catch (error) {
      this.#complain(new Error(`Not sent: ${text}\n${(error as Error).message}`))
    }
  }

  #decided(decision: Decision): void {
    this.#waiting = this.#waiting.filter(({ id }) => id !== decision.id)
    if (decision.status === 'waiting') this.#waiting.push(decision)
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

  /** Asks all CLIs what is left, and takes the best account of the same agent as the first one. */
  async #chooseAccount(): Promise<void> {
    if (this.#accounts.length === 0) return
    const usual = usualAccounts(this.#accounts).map(({ id }) => id)
    const checks = this.#accounts.map(({ id }) => ({ id, done: this.#check(id) }))
    this.#checked = Promise.all(checks.map(({ done }) => done))
    await Promise.all(checks.filter(({ id }) => usual.includes(id)).map(({ done }) => done))
    try {
      // The user may have opened a task or chosen an account in the meantime.
      if (this.#account) return
      if (usual.length === 0) throw new Error(`${ONLY_KEYS} /account`)
      const best = mostLeft(this.#accounts.filter(({ id }) => usual.includes(id)))
      this.#use(best, await defaultModel(this.#client, best))
    } catch (error) {
      this.#complain(error)
    }
    this.#tui.requestRender()
  }

  #use(account: Account | null, model: string | null): void {
    this.#account = account
    this.#model = model
    if (this.#task && account && model) this.#choices.set(this.#task.chat.id, { accountId: account.id, model })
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
    { name: 'tasks', description: 'open another task', run: () => this.#pickTask() },
    { name: 'new', description: 'start another task', run: (text) => this.#newTask(text) },
    { name: 'decisions', description: 'what waits for you, in all tasks', run: () => this.#pickDecision() },
    { name: 'account', description: 'use another account, or see what is left', run: () => this.#pickAccount() },
    { name: 'model', description: 'use another model', run: () => this.#pickModel() },
    { name: 'continue', description: 'go on with what was cut off', run: () => this.#continue() },
    { name: 'undo', description: 'put the files back to before the last message', run: () => this.#undo() },
    { name: 'notes', description: 'what agents know about the project or the task', run: () => this.#notes() },
    {
      name: 'rules',
      description: 'what agents have to follow here, "/rules all" for all projects',
      run: (all) => this.#change('rules', all === 'all'),
    },
    { name: 'style', description: 'how agents talk to you', run: () => this.#change('style', true) },
    {
      name: 'memory',
      description: 'what agents have learned about this project',
      run: () => this.#change('memory', false),
    },
    { name: 'help', description: 'keys and commands', run: () => this.#help() },
    { name: 'quit', description: 'leave, tasks keep running', run: () => this.#left.resolve() },
  ]

  #help(): void {
    const keys = [
      ['enter', 'send'],
      ['shift+enter', 'new line'],
      ['esc', 'stop the agent'],
      ['ctrl+c', 'clear the line, twice to leave'],
      ['@', 'name a file'],
    ]
    const commands = this.#commands.map(({ name, description }) => [`/${name}`, description])
    const rows = [...keys, ...commands].map(([key = '', what]) => `${key.padEnd(14)}${quiet(what ?? '')}`)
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

  async #pickTask(): Promise<void> {
    const [tasks, projects] = await Promise.all([listTasks(this.#client), this.#client.request('project.list', {})])
    if (tasks.length === 0) return this.#transcript.say('No tasks yet.')
    const projectOf = ({ projectId }: Workspace) => projects.find((p) => p.id === projectId)?.name ?? ''
    const newest = tasks.toSorted((a, b) => (b.chat.lastTurn?.createdAt ?? 0) - (a.chat.lastTurn?.createdAt ?? 0))
    const items = newest.map(({ chat, workspace }) => {
      const status = this.#waiting.some((d) => d.chatId === chat.id)
        ? 'waiting for you'
        : (chat.lastTurn?.status ?? 'empty')
      const who = chat.lastTurn ? this.#nameOf(chat.lastTurn.accountId) : ''
      return { value: chat.id, label: taskName(workspace), description: `${status} · ${projectOf(workspace)} · ${who}` }
    })
    const id = await this.#pick('Tasks', items, this.#task?.chat.id)
    const task = tasks.find(({ chat }) => chat.id === id)
    if (task) await this.#open(task)
    this.#tui.requestRender()
  }

  async #pickDecision(): Promise<void> {
    if (this.#waiting.length === 0) return this.#transcript.say('Nobody waits for you.')
    const tasks = await listTasks(this.#client)
    const items = this.#waiting.map(({ chatId, title }) => {
      const task = tasks.find(({ chat }) => chat.id === chatId)
      return { value: chatId, label: task ? taskName(task.workspace) : 'unknown', description: title }
    })
    const id = await this.#pick('Waiting for you', items)
    const task = tasks.find(({ chat }) => chat.id === id)
    if (task && task.chat.id !== this.#task?.chat.id) await this.#open(task)
    this.#tui.requestRender()
  }

  async #newTask(text: string): Promise<void> {
    this.#task = null
    this.#turn = null
    this.#animate()
    this.#tui.terminal.setTitle(APP.name)
    if (text) await this.#send(text)
  }

  async #pickAccount(): Promise<void> {
    const { autoSwitch } = await this.#client.request('settings.get', {})
    await Promise.race([this.#checked, sleep(LOOK_MS)])
    const items = this.#accounts.map((account) => {
      const { id, info } = account
      if (account.kind === 'key') {
        const description = `API key, costs money · ${describeBudget(account).text}`
        return { value: id, label: this.#nameOf(id), description }
      }
      const all = info?.limits ?? []
      const general = all.filter(({ model }) => model === null)
      const limits = (general.length > 0 ? general : all).map(describeLimit)
      const left = limits.map(({ text, resets }) => `${text}${resets && `, ${resets}`}`).join(' · ')
      const description = !info ? 'did not answer' : info.signedIn ? left || 'no limits reported' : 'not signed in'
      return { value: id, label: this.#nameOf(id), description }
    })
    const onOff = autoSwitch ? 'on' : 'off'
    const hint = `${onOff} · go on with the one that has the most left`
    items.push({ value: 'switch', label: 'At a limit, switch', description: hint })
    const id = await this.#pick('Accounts', items, this.#account?.id)
    if (id === 'switch') {
      await this.#client.request('settings.set', { autoSwitch: !autoSwitch })
      this.#transcript.say(
        autoSwitch
          ? 'At a limit, tasks stop and wait for you.'
          : 'At a limit, tasks go on with the account of the same agent that has the most left. The terms of OpenAI forbid going around limits, and those of Anthropic are not clear about it. An account could be blocked.',
      )
    }
    const account = this.#accounts.find((a) => a.id === id)
    if (!account) return
    const sameFamily = account.family === this.#account?.family
    const model = sameFamily && this.#model ? this.#model : await defaultModel(this.#client, account)
    const before = this.#task && this.#worker
    if (before && before.family !== account.family) {
      this.#transcript.say(
        `${this.#nameOf(account.id)} takes over this task with your next message. ` +
          `You can go back to ${this.#nameOf(before.id)} at any time.`,
      )
    }
    this.#use(account, model)
    this.#check(account.id)
    this.#tui.requestRender()
  }

  async #pickModel(): Promise<void> {
    await this.#ready
    const models = this.#account?.info?.models ?? []
    if (models.length === 0) return this.#transcript.say('The account does not say which models it has.')
    const items = models.map(({ id, name, isDefault }) => ({
      ...{ value: id, label: name },
      description: isDefault ? `${id} · default` : id,
    }))
    const id = await this.#pick(
      `Models of ${this.#account ? this.#nameOf(this.#account.id) : ''}`,
      items,
      this.#model ?? '',
    )
    if (id) this.#use(this.#account, id)
    this.#tui.requestRender()
  }

  async #continue(): Promise<void> {
    if (this.#turn) return this.#transcript.say('It is still running.')
    if (this.#task) return this.#send(CONTINUE)
    const cutOff = (await listTasks(this.#client)).filter(({ chat }) => chat.lastTurn?.status === 'interrupted')
    if (cutOff.length === 0)
      return this.#transcript.say('Nothing was cut off. Open a task with /tasks to go on with it.')
    const [first] = cutOff
    for (const { chat } of cutOff) {
      if (!chat.lastTurn) continue
      const { accountId, model } = chat.lastTurn
      await this.#client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model, text: CONTINUE })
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

  async #notes(): Promise<void> {
    const scope = this.#task ? { workspaceId: this.#task.workspace.id } : { projectId: (await this.#findProject())?.id }
    if (!scope.workspaceId && !scope.projectId) return
    for (const { name, text } of await this.#client.request('context.read', scope)) {
      if (text.trim()) this.#transcript.markdown(`\`${name}\`\n\n${text.trim()}`)
    }
    this.#tui.requestRender()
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
