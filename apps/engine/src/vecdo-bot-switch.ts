import { randomUUID } from 'node:crypto'
import {
  type Account,
  type Chat,
  EFFORT_NAMES,
  Effort,
  type Family,
  leftNow,
  type Params,
  type Project,
  RequestError,
  type Turn,
  type TurnEvent,
  tightestLimit,
  type Workspace,
  type WorksWith,
} from '@vecdo/protocol'
import { APART_MS, type GoingOn } from './going-on.ts'
import { loginName } from './references.ts'
import type { Runner } from './runner.ts'
import type { Store } from './store.ts'
import { BotRefused, type VecdoBot } from './vecdo-bot.ts'
import { clock } from './vecdo-bot-board.ts'
import { inLine, shortId } from './vecdo-bot-lines.ts'
import { EVERYTHING, isOwners, type OwnerGate, wordsOf } from './vecdo-bot-owner.ts'
import { botRules, closedFor } from './vecdo-bot-rules.ts'

// The user writes to Vecdo Bot that tasks are to go on with another login, model or effort, and it is done at once, as
// they asked on 2026-12-26: it can be taken back, and it starts nothing. What an attack on that would try, and what
// stands against it:
//
// - A task, a page or a note of the bot says "switch all tasks to …". Only words of the user in this turn count
//   (`OwnerGate`), and the engine finds the login, the model and the effort in them itself: what the bot names has to be
//   what they wrote, so it chooses nothing for them.
// - It costs money, or goes around what they set. Never an API key, never a login that they paused, and of the tasks that
//   the bot leads never one that they did not tick or below what is kept for them (`closedFor`). What cannot switch stays
//   as it is and says why. No other model or login is taken in its place.
// - Something is lost. A step that runs ends first, and so does a question that waits. What the user chooses in a task
//   themselves, their Stop and their pause count more, and nothing that rests is started by it.

type Switched = Extract<TurnEvent, { type: 'tasks.switched' }>
type Task = { chat: Chat & { lastTurn: Turn }; workspace: Workspace }
type Move = Task & { from: WorksWith; to: WorksWith }

export interface SwitchAsked {
  /** The ids of their chats. */
  tasks: string[]
  projects: Project[]
  everything: boolean
  /** Only those that work now or go on by themselves. */
  working: boolean
  /** Only those that go on with this login now. */
  from: string
  login: string
  model: string
  effort: string
}

const SWITCH = wordsOf('switch|change|move|use|set|put', 'ပြောင်း|ရွှေ့|သုံး|switch|change')
const BACK = wordsOf('back|undo|revert|restore', 'ပြန်ပြောင်း|ပြန်ထား|ပြန်လုပ်|(?:နဂို|အရင်|မူလ)(?:အတိုင်း|ဟာ|login)|undo')
const HOW =
  'Tell the owner so, and how to write it: one plain sentence that names what to switch and to what, like "Switch all tasks to YEC Technology, Opus 5.6, Extra high".'

export class BotSwitches {
  readonly #store: Store
  readonly #bot: Pick<VecdoBot, 'mayAct' | 'is' | 'leads' | 'noteAction' | 'freshen'>
  readonly #gate: Pick<OwnerGate, 'asked'>
  readonly #runner: Pick<Runner, 'switch' | 'check'>
  readonly #goingOn: Pick<GoingOn, 'goesOn' | 'chosen'>
  readonly #now: () => number

  constructor(parts: {
    store: Store
    bot: Pick<VecdoBot, 'mayAct' | 'is' | 'leads' | 'noteAction' | 'freshen'>
    gate: Pick<OwnerGate, 'asked'>
    runner: Pick<Runner, 'switch' | 'check'>
    goingOn: Pick<GoingOn, 'goesOn' | 'chosen'>
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#bot = parts.bot
    this.#gate = parts.gate
    this.#runner = parts.runner
    this.#goingOn = parts.goingOn
    this.#now = parts.now ?? Date.now
  }

  /** Switches the tasks that the user named to what they named. What it did, for the bot. */
  async switch(turn: Turn, asked: SwitchAsked): Promise<string> {
    if (!asked.login && !asked.model && !asked.effort)
      throw new BotRefused('Say to which login, model or effort, as the owner named it.')
    if (!asked.everything && asked.tasks.length + asked.projects.length === 0)
      throw new BotRefused('Say which tasks or projects, or everything.')
    const words = () => this.#words(turn, { says: SWITCH, also: asked.everything ? EVERYTHING : undefined })
    const first = this.#named(turn, words(), asked)
    // What is left is asked again first, because it decides what may switch, and the chat says it.
    await Promise.all([this.#bot.freshen(), first.login && this.#runner.check(first.login.id).catch(() => null)])
    // Looking took a while: the user may have stopped it or written something else meanwhile.
    const said = words()
    const { login, effort, from: source } = this.#named(turn, said, asked)
    const closed = login && this.#closed(login, null, false)
    if (closed)
      throw new BotRefused(
        `${loginName(login)} ${closed}, so nothing was switched. Tell the owner, and take no other login.`,
      )
    const moves: Move[] = []
    const not: Switched['not'] = []
    let same = 0
    for (const task of this.#meant(asked)) {
      const from = worksWith(this.#store.goesOnAs(task.chat.lastTurn))
      if (source && from.accountId !== source.id) continue
      const to = this.#target(task, from, login, asked.model, effort)
      if (typeof to === 'string') not.push({ chatId: task.chat.id, why: to })
      else if (isSame(from, to)) same++
      else moves.push({ ...task, from, to })
    }
    const model = asked.model && (moves[0] ? this.#modelName(moves[0].to) : inLine(asked.model, 60))
    const what = [login && loginName(login), model, effort && EFFORT_NAMES[effort]].filter(Boolean).join(' · ')
    const already = same > 0 ? `${tasks(same)} ${same === 1 ? 'has' : 'have'} that already. ` : ''
    if (moves.length + not.length === 0) return `${already || 'There is no such task. '}Nothing was changed.`
    const event = this.#do(turn, { id: randomUUID(), said, moves, not, what })
    return already + this.#told(event, asked.everything)
  }

  /** Gives the tasks of the last switch back what they had, because the user wrote so. */
  back(turn: Turn): string {
    const said = this.#words(turn, { says: BACK, stops: true })
    const last = this.#switches(turn.chatId).find(({ event, undone }) => !undone && !event.back)
    if (!last) throw new BotRefused('There is no switch to take back.')
    return this.#told(this.#takeBack(turn, last.event, said, randomUUID()), false)
  }

  /** The button "Undo" of a switch. Pressed twice, it is still once. */
  undo({ id, switchId }: Params<'bot.switchBack'>): Record<string, never> {
    const { chatId } = this.#store.getBot()
    const turn = chatId ? this.#store.findChat(chatId)?.lastTurn : null
    const found = turn && this.#switches(turn.chatId).find(({ event }) => event.id === switchId)
    if (!turn || !found) throw new RequestError('not_found', 'This switch is not there any more')
    if (!found.undone) this.#takeBack(turn, found.event, '', id)
    return {}
  }

  #takeBack(turn: Turn, { id: back, moved }: Switched, said: string, id: string): Switched {
    const moves: Move[] = []
    const not: Switched['not'] = []
    for (const { chatId, from: to, to: from } of moved) {
      const task = this.#find(chatId)
      if (!task) continue
      const account = this.#store.getAccount(to.accountId)
      const why = !isSame(worksWith(this.#store.goesOnAs(task.chat.lastTurn)), from)
        ? 'was changed again since'
        : this.#stays(account, this.#closed(account, to.model, false))
      if (why) not.push({ chatId, why })
      else moves.push({ ...task, from, to })
    }
    return this.#do(turn, { id, said, moves, not, what: '', back })
  }

  /** The words of the user that ask for it, else why nothing is done. */
  #words(turn: Turn, wanted: Parameters<OwnerGate['asked']>[1]): string {
    this.#bot.mayAct()
    const asked = this.#gate.asked(turn, wanted)
    if (asked.how === 'card') throw new BotRefused(`Nothing was switched. ${asked.why} ${HOW}`)
    return asked.words
  }

  /** What the bot names, once the engine has found the same in the words of the user. */
  #named(
    turn: Turn,
    said: string,
    asked: SwitchAsked,
  ): { login: Account | null; from: Account | null; effort: Effort | null } {
    const accounts = this.#store.listAccounts().filter(({ removedAt }) => removedAt === null)
    const models = accounts.flatMap(({ info }) => info?.models ?? [])
    let words = this.#ownWords(turn, said, asked, [...accounts.flatMap(namesOf), ...models.map(({ name }) => name)])
    // Where they come from only leaves tasks out, so it needs no proof. But left out itself, too many would switch.
    const from = asked.from ? accounts.find((one) => isLogin(one, asked.from)) : undefined
    if (asked.from && !from) throw new BotRefused(`There is no login "${inLine(asked.from, 60)}".`)
    const leaves = accounts.find((one) => namesOf(one).some((name) => placeOf(words, name) === 'from'))
    if (leaves && !from && asked.tasks.length === 0)
      throw new BotRefused(`The owner named ${loginName(leaves)} as where the tasks come from: give it in from.`)
    const login = this.#loginIn(words, accounts, this.#picked(turn, said), asked)
    // What a login is called is no model, no effort and no project.
    for (const name of accounts.flatMap(namesOf)) words = words.replace(finds(name), ' , ')
    if (asked.model) {
      const wanted = models.filter((one) => isModel(one, asked.model))
      if (wanted.length === 0) throw new BotRefused(`No login has a model "${inLine(asked.model, 60)}". ${HOW}`)
      const found = models.filter(({ name }) => finds(name).test(words)).map(({ name }) => modelWords(name))
      const longest = found.filter((name) => !found.some((other) => other !== name && other.includes(name)))
      // "Opus" alone is the newest one of that name.
      const newest = ({ name }: { name: string }) => {
        const [kind = ''] = modelWords(name).split(' ')
        const first = models.find((one) => !one.older && modelWords(one.name).split(' ')[0] === kind)
        return (
          /^[a-z]+$/.test(kind) && first?.name === name && new RegExp(`${finds(kind).source}(?! \\d)`, 'u').test(words)
        )
      }
      if (!wanted.some((one) => longest.includes(modelWords(one.name)) || (longest.length === 0 && newest(one))))
        throw new BotRefused(`The owner did not name the model "${inLine(asked.model, 60)}". ${HOW}`)
    }
    for (const { name } of models) words = words.replace(finds(name), ' , ')
    const effort = asked.effort ? effortOf(asked.effort) : null
    if (asked.effort && !effort) throw new BotRefused('The effort is one of: low, medium, high, xhigh, max.')
    if (effort && !effortsIn(words).has(effort))
      throw new BotRefused(`The owner did not name the effort ${EFFORT_NAMES[effort]}. ${HOW}`)
    // A project holds many tasks, so each has to stand in their words, at least with a part of its name.
    const unnamed = asked.projects.find(({ name }) => {
      const parts = plain(name).split(' ')
      return !parts.some((part) => (part.length > 2 || parts.length === 1) && finds(part).test(words))
    })
    if (unnamed) throw new BotRefused(`The owner did not name the project "${inLine(unnamed.name, 80)}". ${HOW}`)
    if (asked.everything) {
      const project = this.#store.listProjects().find(({ name }) => plain(name).length > 2 && finds(name).test(words))
      if (project)
        throw new BotRefused(
          `The owner named the project "${inLine(project.name, 80)}", so not everything is meant. Give it in projects.`,
        )
    }
    return { login, from: from ?? null, effort }
  }

  /**
   * What they wrote in that message, to look for names in. Without what a task is called, which an agent may have chosen
   * so that it names a login, and without code and quotes, but for a quote that is only a name in `known` or a project.
   */
  #ownWords(turn: Turn, said: string, { tasks }: SwitchAsked, known: string[]): string {
    const message = this.#store
      .readTurn(turn.id)
      .filter(isOwners)
      .findLast(({ text }) => text.trim() === said)
    const names = new Set([...known, ...this.#store.listProjects().map(({ name }) => name)].map(plain))
    const text = (message?.chips ?? [])
      .filter(({ ref }) => ref?.kind !== 'login' && ref?.kind !== 'project')
      .toSorted((one, other) => other.at - one.at)
      .reduce((rest, { at, length }) => `${rest.slice(0, at)} ${rest.slice(at + length)}`, message?.text ?? said)
      .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|^[ \t]*>.*$/gm, ' ')
      .replace(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»|「[^」\n]*」/g, (quote) => (names.has(plain(quote)) ? quote : ' '))
    const called = tasks.flatMap((id) => {
      const chat = this.#store.findChat(id)
      return chat ? [chat.title, this.#store.getWorkspace(chat.workspaceId).name] : []
    })
    return called
      .filter((name) => plain(name).length > 3)
      .toSorted((one, other) => other.length - one.length)
      .reduce((rest, name) => rest.replace(finds(name), ' '), plain(text))
  }

  /** The login that the words of the user name as where the tasks go. Never the first of several, and never a guess. */
  #loginIn(words: string, accounts: Account[], picked: ReadonlySet<string>, { login: which, model }: SwitchAsked) {
    const found = accounts.flatMap((account) =>
      namesOf(account).flatMap((name) => {
        const place = placeOf(words, name)
        return place ? [{ account, name: plain(name), place }] : []
      }),
    )
    // Of "YEC" and "YEC Technology" the longer one is meant, where they wrote it.
    const longest = found.filter(({ name }) => !found.some((other) => other.name !== name && other.name.includes(name)))
    const several = new Set(longest.map(({ name }) => name)).size > 1
    const there = longest.filter(({ place }) => place === 'to' || (place === 'at' && !several && which))
    const some = (accounts: Account[], is: (account: Account) => boolean) =>
      accounts.some(is) ? accounts.filter(is) : accounts
    const families = FAMILY_WORDS.filter(([, names]) => names.test(words)).map(([family]) => family)
    let named = [...new Set(there.map(({ account }) => account))]
    if (families.length > 0) named = named.filter(({ family }) => families.includes(family))
    named = some(named, ({ id }) => picked.has(id))
    if (named.length > 1 && model) named = some(named, ({ info }) => !!info?.models.some((one) => isModel(one, model)))
    const [login, ...more] = named
    if (!which && !login) return null
    if (more.length > 0) {
      const each = named.map(loginName).join(', ')
      throw new BotRefused(
        `Their words may mean several logins: ${each}. Nothing was switched, and you never guess. Ask which one, with Claude, Codex or Antigravity where the names are the same.`,
      )
    }
    if (!login)
      throw new BotRefused(`The owner did not name the login "${inLine(which, 60)}" as where tasks go. ${HOW}`)
    if (!which) throw new BotRefused(`The owner named ${loginName(login)}: give it in login.`)
    if (!isLogin(login, which)) throw new BotRefused(`The owner named ${loginName(login)}, not "${inLine(which, 60)}".`)
    return login
  }

  /** The logins that the user chose from the list of "@" in that message, by their ids. */
  #picked(turn: Turn, said: string): Set<string> {
    const events = this.#store.readTurn(turn.id).filter(isOwners)
    const chips = events.filter(({ text }) => text.trim() === said).flatMap(({ chips = [] }) => chips)
    return new Set(chips.flatMap(({ ref }) => (ref?.kind === 'login' ? [ref.id] : [])))
  }

  /** The tasks that are meant and have worked, each once. Never the chat of the bot, and none that is archived. */
  #meant({ tasks, projects, everything, working }: SwitchAsked): Task[] {
    const ids = new Set(tasks)
    const places = new Set(projects.map(({ id }) => id))
    return this.#store.listChats().flatMap(({ id, status }) => {
      const task = this.#find(id)
      if (!task || !(everything || ids.has(id) || places.has(task.workspace.projectId))) return []
      const goesOn = status === 'running' || status === 'waiting' || this.#goingOn.goesOn(id) !== 'no'
      return working && !goesOn ? [] : [task]
    })
  }

  #find(chatId: string): Task | null {
    const chat = this.#store.findChat(chatId)
    const workspace = chat && this.#store.findWorkspace(chat.workspaceId)
    if (!chat?.lastTurn || !workspace || workspace.archivedAt !== null || this.#bot.is(chatId)) return null
    return { chat: { ...chat, lastTurn: chat.lastTurn }, workspace }
  }

  /** With what a task goes on then, or why it stays as it is. What was not named stays as far as it can. */
  #target({ chat }: Task, from: WorksWith, login: Account | null, wanted: string, effort: Effort | null) {
    const account = login ?? this.#store.getAccount(from.accountId)
    const models = account.info?.models ?? []
    const model = models.find((one) => (wanted ? isModel(one, wanted) : one.id === from.model))
    const moves = account.id !== from.accountId
    const why = this.#closed(account, model?.id ?? null, moves && this.#bot.leads(chat.id))
    if (why) return this.#stays(account, why) ?? why
    if (!model) return `stays, because ${loginName(account)} has no model ${inLine(wanted || from.model, 60)}`
    if (effort && !model.efforts.includes(effort)) return `stays, because ${model.name} has no ${EFFORT_NAMES[effort]}`
    const keeps = from.effort && model.efforts.includes(from.effort) ? from.effort : null
    return { accountId: account.id, model: model.id, effort: effort ?? keeps }
  }

  /**
   * Why a login may not be chosen for the user. `led`: for a task that the bot leads, which gets only what they ticked
   * for it, above what is kept for them. One that stays on its own login keeps it, as when they handed it over.
   */
  #closed(account: Account, model: string | null, led: boolean): string | null {
    if (account.kind === 'key') return 'is an API key, which costs money, so only the owner chooses it, in the task'
    return closedFor(account, model, led ? botRules(this.#store) : { logins: [account.id], keep: 0 }, this.#now())
  }

  #stays = (account: Account, why: string | null): string | null => why && `stays, because ${loginName(account)} ${why}`

  /** Does it, writes it down before and shows it in the chat, with what it means for the logins. */
  #do(
    turn: Turn,
    asked: { id: string; said: string; moves: Move[]; not: Switched['not']; what: string; back?: string },
  ): Switched {
    const { id, said, moves, not, what, back } = asked
    const n = moves.length
    const done = back
      ? `Gave ${tasks(n)} back what ${n === 1 ? 'it' : 'they'} had.`
      : `Switched ${tasks(n)} to ${what}.`
    const title = n > 0 ? done : back ? 'Nothing was taken back.' : `Nothing was switched to ${what}.`
    const before = counted(moves.map(({ from }) => this.#name(from)))
    if (n > 0) {
      const log = [title, said && `You wrote: "${inLine(said, 300)}".`, `Before: ${before}.`].filter(Boolean).join(' ')
      this.#bot.noteAction('switch', log)
    }
    let running = 0
    const moved = moves.map(({ chat, from, to }): Switched['moved'][number] => {
      const { id: chatId, lastTurn } = chat
      if (lastTurn.status === 'running') {
        try {
          this.#runner.switch({ id: lastTurn.id, ...to }, 'bot', running * APART_MS)
          if (isSame(worksWith(lastTurn), to)) return { chatId, from, to, when: 'kept' }
          running++
          return { chatId, from, to, when: 'step' }
        } catch {
          // Its answer has ended in this moment: then it is for what comes next there, like for the others.
        }
      }
      this.#store.choose(chatId, isSame(worksWith(lastTurn), to) ? null : { ...to, by: 'bot' })
      return { chatId, from, to, when: this.#goingOn.goesOn(chatId) === 'no' ? 'next' : 'soon' }
    })
    this.#goingOn.chosen(moved.flatMap(({ chatId, when }) => (when === 'soon' ? [chatId] : [])))
    const of = (when: Switched['moved'][number]['when']) => moved.filter((one) => one.when === when).length
    const [step, kept, soon, next] = [of('step'), of('kept'), of('soon'), of('next')]
    const parts = [
      step > 0 && `${step} once the step that runs there is done`,
      kept > 0 && `${kept} at once, because ${kept === 1 ? 'it' : 'they'} had not switched yet`,
      soon > 0 && `${soon} that waited for a limit ${soon === 1 ? 'goes' : 'go'} on with it soon`,
      next > 0 && `${next} with the next message or when ${next === 1 ? 'it goes' : 'they go'} on`,
    ].filter(Boolean)
    const whys = counted(not.map(({ why }) => why.replace(/^stays, because /, '').replace(/^was /, 'it was ')))
    const stay =
      not.length > 0 ? `${tasks(not.length)} ${not.length === 1 ? 'stays as it is' : 'stay as they are'}: ${whys}.` : ''
    const event: Switched = {
      ...{ type: 'tasks.switched', id, said: inLine(said, 600), moved, not },
      text: [title, parts.length > 0 ? `${parts.join(', ')}.` : '', stay].filter(Boolean).join(' '),
      warning: this.#warning(moved),
      ...(back ? { back } : {}),
    }
    this.#store.append(turn, event)
    return event
  }

  /** What many tasks on one login mean for it, as far as Vecdo knows. */
  #warning(moved: Switched['moved']): string | null {
    const came = moved.filter(
      ({ from, to, when }) => from.accountId !== to.accountId && (when === 'step' || when === 'soon'),
    )
    const lines = [...new Set(came.map(({ to }) => to.accountId))].map((id) => {
      const account = this.#store.getAccount(id)
      const model = came.find(({ to }) => to.accountId === id)?.to.model ?? null
      const { left } = leftNow(account, model, this.#now())
      const resets = tightestLimit(account.info?.limits ?? [], model, this.#now())?.resetsAt
      const works = this.#store.listChats().filter(({ id: chatId, status, lastTurn }) => {
        const goesOn = status === 'running' || status === 'waiting' || this.#goingOn.goesOn(chatId) !== 'no'
        return goesOn && lastTurn && this.#store.goesOnAs(lastTurn).accountId === id
      }).length
      const has = left === null ? 'nobody knows how much is left there' : `${Math.floor(left)}% is left there`
      const until = resets ? `, and its limit resets at ${clock(resets)}` : ''
      const together = works > 1 ? ' Together they may use it up at the same time.' : ''
      return `With this, ${tasks(works)} ${works === 1 ? 'works' : 'work'} on ${loginName(account)}: ${has}${until}.${together}`
    })
    if (lines.length === 0) return null
    return `${lines.join(' ')} The first step on another login uses more, because it reads the conversation from the beginning.`
  }

  #modelName({ accountId, model }: WorksWith): string {
    const { info } = this.#store.getAccount(accountId)
    return info?.models.find(({ id }) => id === model)?.name ?? model
  }

  #name(one: WorksWith): string {
    const account = loginName(this.#store.getAccount(one.accountId))
    return [account, this.#modelName(one), one.effort && EFFORT_NAMES[one.effort]].filter(Boolean).join(' · ')
  }

  /** The switches in the chat of the bot, the newest first, and whether each was taken back. */
  #switches(chatId: string): { event: Switched; undone: boolean }[] {
    const events = this.#store.switchesOf(chatId)
    const undone = new Set(events.map(({ back }) => back))
    return events.map((event) => ({ event, undone: undone.has(event.id) }))
  }

  /** What was done, for the bot, which the user sees in the chat already. */
  #told({ text, warning, not }: Switched, everything: boolean): string {
    const names = not.slice(0, MOST_NAMED).map(({ chatId, why }) => {
      const task = this.#find(chatId)
      return `- ${shortId(chatId)} "${inLine(task?.workspace.name ?? '', 70)}" ${why}`
    })
    const more = not.length > MOST_NAMED ? [`- and ${not.length - MOST_NAMED} more`] : []
    return [
      text,
      ...(warning ? [warning] : []),
      ...names,
      ...more,
      'The owner sees this in the chat, with Undo. Do not ask them whether it is right. Say in a sentence or two what matters: what waits for its step, what stays and what they can do about it. They tick a login for you in Settings › Vecdo Bot, lend what is kept with ask_to_borrow, and choose anything else in the task itself.',
      ...(everything
        ? ['Your own login is not among them: only the owner changes it, in your composer or in Settings › Vecdo Bot.']
        : []),
    ].join('\n')
  }
}

/** How many tasks that stay as they are the bot is told by name. */
const MOST_NAMED = 20

const tasks = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'}`
const worksWith = ({ accountId, model, effort }: WorksWith): WorksWith => ({ accountId, model, effort: effort ?? null })
const isSame = (one: WorksWith, other: WorksWith) =>
  one.accountId === other.accountId && one.model === other.model && (one.effort ?? null) === (other.effort ?? null)

/** "8 × Saya (Claude) · Opus 5.6, 2 × …": what is the same is said once. */
function counted(all: string[]): string {
  const counts = new Map<string, number>()
  for (const one of all) counts.set(one, (counts.get(one) ?? 0) + 1)
  return [...counts].map(([one, n]) => (counts.size === 1 ? one : `${n} × ${one}`)).join('; ')
}

// ---- Names in the words of the user ----

/** Words to look for names in: small letters and single spaces, also between Latin letters and Burmese ones. */
const plain = (text: string): string =>
  text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .replace(/(?<=[a-z0-9])(?=[\u1000-\u109f])|(?<=[\u1000-\u109f])(?=[a-z0-9])/g, ' ')
    .trim()

/** Finds a name as whole words. A number goes on after a dot: "Opus 5" does not stand in "Opus 5.6". */
const finds = (name: string): RegExp => {
  const words = plain(name.replace(/^claude (?=\w)/i, ''))
  return new RegExp(`(?<![a-z0-9])${words || '(?!)'}(?![a-z0-9])${/\d$/.test(words) ? '(?! \\d)' : ''}`, 'gu')
}
const modelWords = (name: string) => plain(name.replace(/^claude (?=\w)/i, ''))
const isModel = ({ id, name }: { id: string; name: string }, wanted: string) =>
  id === wanted || modelWords(name) === modelWords(wanted)

const isLogin = (login: Account, which: string) =>
  which === login.id || [login.label, loginName(login)].some((name) => plain(name) === plain(which))

/** What the user may call a login: its name, its address, or what stands before the "@" there. */
const namesOf = ({ label, info }: Account): string[] =>
  [label, info?.email ?? '', (info?.email ?? '').split('@')[0] ?? ''].filter((name) => plain(name).length > 2)

/**
 * How a login stands in the words: `to`, as where something goes; `from`, as what it comes from, like "YEC က" or "from
 * YEC"; `at`, which may be both, like "on YEC". `null`: it does not stand there.
 */
function placeOf(words: string, name: string): 'to' | 'at' | 'from' | null {
  const places = [...words.matchAll(finds(name))].map(({ index, 0: found }) => {
    const [before, after] = [words.slice(0, index), words.slice(index + found.length)]
    if (/\b(?:from|off|leaves?) $/.test(before) || FROM.test(after)) return 'from'
    return /\b(?:on|at) $/.test(before) || AT.test(after) ? 'at' : 'to'
  })
  return (['to', 'at', 'from'] as const).find((place) => places.includes(place)) ?? null
}
const AFTER = `^ ?(?:login |account |အကောင့် ?)?`
const FROM = new RegExp(`${AFTER}(?:(?:ကနေ|က|မှ|ပေါ်က)(?![\u102b-\u103e])|(?:ပေါ်)?မှာ.{0,20}?(?:တဲ့|တာ))`, 'u')
const AT = new RegExp(`${AFTER}(?:မှာ|ပေါ်)`, 'u')

const FAMILY_WORDS: [Family, RegExp][] = [
  ['claude', /\b(?:claude|anthropic)\b/],
  ['codex', /\b(?:codex|chatgpt|gpt|openai)\b/],
  ['antigravity', /\b(?:antigravity|gemini|google)\b/],
]

function effortOf(wanted: string): Effort | null {
  const known = Effort.options.find((one) => one === wanted.toLowerCase() || plain(EFFORT_NAMES[one]) === plain(wanted))
  return known && known !== 'ultracode' ? known : null
}

/** The efforts that the words name. The "high" of "extra high" is none of its own. */
function effortsIn(words: string): Set<Effort> {
  const rest = words.replace(/\b(?:extra high|x high|xhigh)\b/g, ' , ')
  const plainly = (['low', 'medium', 'high', 'max'] as const).filter((one) => new RegExp(`\\b${one}\\b`).test(rest))
  return new Set<Effort>([...plainly, ...(rest === words ? [] : (['xhigh'] as const))])
}
