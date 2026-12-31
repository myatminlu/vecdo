import { randomUUID } from 'node:crypto'
import {
  type Account,
  type Chat,
  EFFORT_NAMES,
  Effort,
  leftNow,
  leftOfBudget,
  type Params,
  type Project,
  RequestError,
  type Turn,
  type TurnEvent,
  tightestLimit,
  type Workspace,
  type WorksWith,
} from '@vecdo/protocol'
import { APART_MS, type GoingOn, isSameWork } from './going-on.ts'
import { type Because, type InTheirPlace, NotInTheirPlace } from './in-their-place.ts'
import { costsNote } from './key-budget.ts'
import { loginName } from './references.ts'
import type { Runner } from './runner.ts'
import type { Store } from './store.ts'
import { BotRefused, type VecdoBot } from './vecdo-bot.ts'
import { clock } from './vecdo-bot-board.ts'
import { inLine, shortId } from './vecdo-bot-lines.ts'
import { alike, loginNamed, modelNamed } from './vecdo-bot-named.ts'
import { isOwners, mayAsk } from './vecdo-bot-owner.ts'
import { botRules, closedFor, type LoginRules } from './vecdo-bot-rules.ts'

// The user writes to Vecdo Bot that tasks are to go on with another login, model or effort, and it is done at once, as
// they asked on 2026-12-26: it can be taken back, and it starts nothing. What an attack on that would try, and what
// stands against it:
//
// - A task, a page or a note of the bot says "switch all tasks to …". Only words of the user in this turn count, and the
//   one place that decides what the bot may do for them (in-their-place.ts) has them compared with exactly which tasks
//   would go to which login, model and effort. So it chooses nothing for them, nor more tasks than they meant.
// - It costs money, or goes around what they set. Never a login that they paused, and of the tasks that the bot leads
//   never one that they did not tick or below what is kept for them (`closedFor`). An API key only when they ticked it for
//   Vecdo Bot, whoever leads the task, and only as far as its budget. What cannot switch stays as it is and says why. No
//   other model or login is taken in its place.
// - Something is lost. A step that runs ends first, and so does a question that waits. What the user chooses in a task
//   themselves, their Stop and their pause count more, and nothing that rests is started by it.

type Switched = Extract<TurnEvent, { type: 'tasks.switched' }>
type Task = { chat: Chat & { lastTurn: Turn }; workspace: Workspace }
type Move = Task & { from: WorksWith; to: WorksWith }

/** What the user wants, as the bot understood it. */
export interface SwitchAsked {
  /** The ids of their chats. */
  tasks: string[]
  projects: Project[]
  everything: boolean
  /** Only those that work now or go on by themselves. */
  working: boolean
  /** Only the tasks that go on with this login now. */
  from: string
  login: string
  model: string
  effort: string
}
/** The same, with what the names stand for. */
interface Found extends Pick<SwitchAsked, 'tasks' | 'projects' | 'everything' | 'working' | 'model'> {
  from: Account | null
  login: Account | null
  effort: Effort | null
}

export class BotSwitches {
  readonly #store: Store
  readonly #bot: Pick<VecdoBot, 'mayAct' | 'is' | 'noteAction' | 'freshen'>
  readonly #place: Pick<InTheirPlace, 'do'>
  readonly #runner: Pick<Runner, 'switch' | 'check'>
  readonly #goingOn: Pick<GoingOn, 'goesOn' | 'chosen'>
  readonly #now: () => number

  constructor(parts: {
    store: Store
    bot: Pick<VecdoBot, 'mayAct' | 'is' | 'noteAction' | 'freshen'>
    place: Pick<InTheirPlace, 'do'>
    runner: Pick<Runner, 'switch' | 'check'>
    goingOn: Pick<GoingOn, 'goesOn' | 'chosen'>
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#bot = parts.bot
    this.#place = parts.place
    this.#runner = parts.runner
    this.#goingOn = parts.goingOn
    this.#now = parts.now ?? Date.now
  }

  /** Switches the tasks that the user named to what they named. What it did, for the bot. */
  async switch(turn: Turn, asked: SwitchAsked): Promise<string> {
    if (!asked.login && !asked.model && !asked.effort)
      throw new BotRefused('Say to which account, model or effort, as the owner named it.')
    const named = asked.tasks.length + asked.projects.length > 0
    if (asked.everything === named) throw new BotRefused('Say which tasks or projects, or everything, and never both.')
    this.#bot.mayAct()
    const effort = asked.effort ? effortNamed(asked.effort) : null
    const [login, from] = [this.#loginOf(asked.login), this.#loginOf(asked.from)]
    if (login && asked.model) modelNamed(login, asked.model)
    // What is left is asked again first, because it decides what may switch, and the chat says it.
    await Promise.all([this.#bot.freshen(), login && this.#runner.check(login.id).catch(() => null)])
    const closed = login && this.#closed(this.#store.getAccount(login.id), null, { led: false, moves: true })
    if (closed)
      throw new BotRefused(
        `${loginName(login)} ${closed}, so nothing was switched. Tell the owner, and take no other account.`,
      )
    this.#mustBeNew(turn)
    const found: Found = { ...asked, login, from, effort }
    const meant = this.#meant(found)
    if (meant.length === 0) return 'There is no such task. Nothing was changed.'
    const before = counted(meant.map((task) => this.#name(this.#chosenIn(task))))
    const work = (because: Because) => this.#switch(turn, found, because)
    const known = login?.kind === 'key' ? [costsNote(this.#store.getAccount(login.id))] : []
    return this.#asks(() => this.#place.do(turn, 'turn.switch', this.#order(found, meant), { work, before, known }))
  }

  /**
   * What would be done, for the check of whether they asked for it: which tasks, by what they meant them with, and when
   * each began, because "those of today" is not all of them. Then what they are to go on with.
   */
  #order(found: Found, meant: Task[]): Params<'turn.switch'> {
    const { everything, projects, tasks, working, from, login, model, effort } = found
    const order = {
      which: everything
        ? 'All tasks of every project'
        : {
            projects: projects.map(({ id }) => id),
            tasks: tasks.length > 0 ? meant.map((task) => this.#shown(task)) : [],
          },
      ...(working ? { only: 'Those that work now or go on by themselves' } : {}),
      ...(from ? { onlyFrom: from.id } : {}),
      ...{
        howMany: meant.length,
        to: { account: login?.id ?? 'stays', model: model || 'stays', effort: effort ?? 'stays' },
      },
    }
    return order as unknown as Params<'turn.switch'>
  }

  #shown = ({ workspace, chat }: Task) => ({
    task: workspace.id,
    begun: new Date(chat.createdAt).toString().slice(0, 21),
  })

  /** Does it, now that it is sure that they asked for it. */
  #switch(turn: Turn, asked: Found, { by, ...because }: Because): string {
    const { words, at } = { words: '', at: turn.createdAt, ...because }
    const { login, effort } = asked
    const moves: Move[] = []
    const not: Switched['not'] = []
    let same = 0
    const led = this.#store.ledChats()
    for (const task of this.#meant(asked)) {
      const now = worksWith(this.#store.goesOnAs(task.chat.lastTurn))
      const from = this.#chosenIn(task)
      const to = this.#target(now, login, asked.model, effort, led.has(task.chat.id))
      if (typeof to === 'string') not.push({ chatId: task.chat.id, why: to })
      else if (isSameWork(from, to)) {
        same++
        this.#namesKey(task.chat.id, from, login)
      } else if (this.#choseSince(task, at)) not.push({ chatId: task.chat.id, why: 'was changed by you since' })
      else {
        moves.push({ ...task, from, to })
        this.#namesKey(task.chat.id, from, login)
      }
    }
    const model = asked.model && (moves[0] ? this.#modelName(moves[0].to) : inLine(asked.model, 60))
    const what = [login && loginName(login), model, effort && EFFORT_NAMES[effort]].filter(Boolean).join(' · ')
    const already = same > 0 ? `${tasks(same)} ${same === 1 ? 'has' : 'have'} that already. ` : ''
    if (moves.length + not.length === 0) return `${already || 'There is no such task. '}Nothing was changed.`
    const event = this.#do(turn, { id: randomUUID(), said: words, moves, not, what })
    return already + this.#told(event, asked.everything)
  }

  /**
   * They named an API key for a task, so it goes on with that one while they have it ticked, also where Vecdo had taken it
   * by itself. One that they put there themselves stays theirs.
   */
  #namesKey(chatId: string, { accountId }: WorksWith, login: Account | null): void {
    if (login?.kind !== 'key') return
    if (accountId !== login.id || this.#store.keyCame(chatId, login.id))
      this.#store.setKeyCame(chatId, login.id, 'words')
  }

  /** Gives the tasks of the last switch back what they had, because the user wrote so. */
  async back(turn: Turn): Promise<string> {
    this.#bot.mayAct()
    const last = this.#switches(turn.chatId).find(({ event, undone }) => !undone && !event.back)
    if (!last) throw new BotRefused('There is no switch to take back.')
    this.#mustBeNew(turn)
    const [id, switchId] = [randomUUID(), last.event.id]
    const order = { id, switchId, ofTheSwitch: last.event.text, thatWasFor: last.event.said }
    const work = (because: Because) =>
      this.#told(this.#takeBack(turn, last.event, because.by === 'words' ? because.words : '', id), false)
    return this.#asks(() => this.#place.do(turn, 'bot.switchBack', order, { work }))
  }

  async #asks(does: () => Promise<{ result: unknown }>): Promise<string> {
    try {
      return (await does()).result as string
    } catch (error) {
      if (!(error instanceof NotInTheirPlace) || error.may.how !== 'card') throw error
      throw new BotRefused(
        'Nothing was switched. Full permission is off there, so only the owner does this: in the composer of a task, which has its account, model and effort, or with Undo of a switch in this chat.',
      )
    }
  }

  #loginOf(which: string): Account | null {
    if (!which) return null
    const found = loginNamed(this.#store, which)
    if (!found) {
      const all = this.#store.listAccounts().filter(({ removedAt }) => removedAt === null)
      throw new BotRefused(`There is no account "${inLine(which, 60)}". There are: ${all.map(loginName).join(', ')}.`)
    }
    return found
  }

  /** The button "Undo" of a switch. Pressed twice, it is still once. */
  undo({ id, switchId }: Params<'bot.switchBack'>): Record<string, never> {
    const { chatId } = this.#store.getBot()
    const turn = chatId ? this.#store.findChat(chatId)?.lastTurn : null
    const all = turn ? this.#switches(turn.chatId) : []
    const found = all.find(({ event }) => event.id === switchId && !event.back)
    if (!turn || !found) throw new RequestError('not_found', 'This switch is not there any more')
    if (!found.undone && !all.some(({ event }) => event.id === id)) this.#takeBack(turn, found.event, '', id)
    return {}
  }

  #takeBack(turn: Turn, { id: back, moved }: Switched, said: string, id: string): Switched {
    const moves: Move[] = []
    const not: Switched['not'] = []
    for (const { chatId, from: to, to: from } of moved) {
      const task = this.#find(chatId)
      if (!task) continue
      const account = this.#store.getAccount(to.accountId)
      // Where it has not begun on the other login yet, nothing begins anew on this one: also when it is at its limit.
      const has = task.chat.lastTurn.accountId === to.accountId
      const closed = has
        ? account.removedAt === null
          ? null
          : 'was removed'
        : closedFor(account, to.model, itsOwn(account), this.#now())
      const why = isSameWork(this.#chosenIn(task), from) ? this.#stays(account, closed) : 'was changed again since'
      if (why) not.push({ chatId, why })
      else moves.push({ ...task, from, to })
    }
    return this.#do(turn, { id, said, moves, not, what: '', back })
  }

  /** Throws when they took the last switch back after all that they wrote in this turn, like with the button. */
  #mustBeNew(turn: Turn): void {
    const after = this.#takenBackAt(turn)
    if (after === null) return
    if (!this.#store.eventsOf(turn.id).some(({ at, event }) => mayAsk(event) && at > after))
      throw new BotRefused(
        'The owner took the last switch back after they wrote this. Only what they write now counts.',
      )
  }

  /** When the last switch was taken back here. What was written before that does not do it once more. */
  #takenBackAt(turn: Turn): number | null {
    return this.#store.switchesOf(turn.chatId).find(({ event }) => event.back && event.moved.length > 0)?.at ?? null
  }

  /** What was chosen for a task last, also where its login may not be used now, so that nothing brings it back later. */
  #chosenIn = ({ chat: { id, lastTurn } }: Task): WorksWith => worksWith(this.#store.chosenFor(id) ?? lastTurn)

  /** Whether the user chose with what this task goes on after they wrote to the bot: that is newer, so it counts. */
  #choseSince({ chat: { id, workspaceId, lastTurn } }: Task, since: number): boolean {
    const chosen = this.#store.chosenFor(id)
    if ((chosen?.by === 'user' && chosen.at > since) || this.#store.userSwitched(lastTurn.id, since)) return true
    if (lastTurn.createdAt <= since) return false
    const [started] = this.#store.readTurn(lastTurn.id)
    const before = this.#store
      .listTurns(workspaceId)
      .filter(({ chatId }) => chatId === id)
      .at(-2)
    return !!started && isOwners(started) && !!before && !isSameWork(before, lastTurn)
  }

  /** The tasks that are meant and have worked, each once. Never the chat of the bot, and none that is archived. */
  #meant({ tasks, projects, everything, working, from }: Found): Task[] {
    const ids = new Set(tasks)
    const places = new Set(projects.map(({ id }) => id))
    return this.#store.listChats().flatMap(({ id, status }) => {
      const task = this.#find(id)
      if (!task || !(everything || ids.has(id) || places.has(task.workspace.projectId))) return []
      if (from && this.#store.goesOnAs(task.chat.lastTurn).accountId !== from.id) return []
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
  #target(from: WorksWith, login: Account | null, wanted: string, effort: Effort | null, led: boolean) {
    // As it is in this moment: the check took a while, in which they may have paused it.
    const account = this.#store.getAccount(login?.id ?? from.accountId)
    const models = account.info?.models ?? []
    const model = models.find((one) => (wanted ? isModel(one, wanted) : one.id === from.model))
    const moves = account.id !== from.accountId
    const why = this.#closed(account, model?.id ?? null, { led, moves })
    if (why) return this.#stays(account, why) ?? why
    if (!model) return `stays, because ${loginName(account)} has no model ${inLine(wanted || from.model, 60)}`
    if (effort && !model.efforts.includes(effort)) return `stays, because ${model.name} has no ${EFFORT_NAMES[effort]}`
    const keeps = from.effort && model.efforts.includes(from.effort) ? from.effort : null
    return { accountId: account.id, model: model.id, effort: effort ?? keeps }
  }

  /**
   * Why an account may not be chosen for the user. `led`: for a task that the bot leads, which gets only what they ticked
   * for it, above what is kept for them. A key costs money, so it has to be ticked for any task. One that stays on its own
   * keeps it, as when they handed it over.
   */
  #closed(account: Account, model: string | null, { led, moves }: { led: boolean; moves: boolean }): string | null {
    const ticked = moves && (led || account.kind === 'key')
    return closedFor(account, model, ticked ? botRules(this.#store) : itsOwn(account), this.#now())
  }

  #stays = (account: Account, why: string | null): string | null =>
    why && `stays, because ${loginName(account)} ${why.replace('the owner', 'you')}`

  /** Does it and shows it in the chat, with what it means for the logins. */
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
    let running = 0
    const moved = moves.map(({ chat, from, to }): Switched['moved'][number] => {
      const { id: chatId, lastTurn } = chat
      if (lastTurn.status === 'running') {
        try {
          this.#runner.switch({ id: lastTurn.id, ...to }, 'bot', running * APART_MS)
          if (isSameWork(lastTurn, to)) return { chatId, from, to, when: 'kept' }
          running++
          return { chatId, from, to, when: 'step' }
        } catch {
          // Its answer has ended in this moment: then it is for what comes next there, like for the others.
        }
      }
      this.#store.choose(chatId, isSameWork(lastTurn, to) ? null : { ...to, by: 'bot' })
      return {
        chatId,
        from,
        to,
        when: this.#store.held(chatId) || this.#goingOn.goesOn(chatId) === 'no' ? 'next' : 'soon',
      }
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
    const chats = came.length > 0 ? this.#store.listChats().filter(({ id }) => !this.#bot.is(id)) : []
    const lines = [...new Set(came.map(({ to }) => to.accountId))].map((id) => {
      const account = this.#store.getAccount(id)
      const model = came.find(({ to }) => to.accountId === id)?.to.model ?? null
      const { left } = leftNow(account, model, this.#now())
      const resets = tightestLimit(account.info?.limits ?? [], model, this.#now())?.resetsAt
      const budget = leftOfBudget(account)
      const works = chats.filter(({ id: chatId, status, lastTurn }) => {
        const goesOn = status === 'running' || status === 'waiting' || this.#goingOn.goesOn(chatId) !== 'no'
        return goesOn && lastTurn && this.#store.goesOnAs(lastTurn).accountId === id
      }).length
      const has = budget
        ? `${budget} is left there of its budget for this month`
        : left === null
          ? 'nobody knows how much is left there'
          : `${Math.floor(left)}% is left there`
      const until = resets ? `, and its limit resets at ${clock(resets)}` : ''
      const together = works > 1 ? ' Together they may use it up at the same time.' : ''
      return `With this, ${tasks(works)} ${works === 1 ? 'works' : 'work'} on ${loginName(account)}: ${has}${until}.${together}`
    })
    if (lines.length === 0) return null
    return `${lines.join(' ')} The first step on another account uses more, because it reads the conversation from the beginning.`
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
    const events = this.#store.switchesOf(chatId).map(({ event }) => event)
    // One of which nothing could be given back is not taken back.
    const undone = new Set(events.flatMap(({ back, moved }) => (back && moved.length > 0 ? [back] : [])))
    return events.map((event) => ({ event, undone: undone.has(event.id) }))
  }

  /** What was done, for the bot, which the user sees in the chat already. */
  #told({ text, warning, not }: Switched, everything: boolean): string {
    // The line in the chat says "you" to the user.
    const ofOwner = (words: string) => words.replace(/\b(for|by) you\b/g, '$1 the owner')
    const names = not.slice(0, MOST_NAMED).map(({ chatId, why }) => {
      const task = this.#find(chatId)
      return `- ${shortId(chatId)} "${inLine(task?.workspace.name ?? '', 70)}" ${ofOwner(why)}`
    })
    const more = not.length > MOST_NAMED ? [`- and ${not.length - MOST_NAMED} more`] : []
    return [
      ofOwner(text),
      ...(warning ? [warning] : []),
      ...names,
      ...more,
      'The owner sees this in the chat, with Undo. Do not ask them whether it is right. Say in a sentence or two what matters: what waits for its step, what stays and what they can do about it. They tick an account or an API key for you in Settings › Vecdo Bot, lend what is kept with ask_to_borrow, and choose anything else in the task itself.',
      ...(everything
        ? [
            'Your own account is not among them: only the owner changes it, in your composer or in Settings › Vecdo Bot.',
          ]
        : []),
    ].join('\n')
  }
}

/** By these an account may stay with who has it already, or get back who had it: nothing is chosen for the user. */
const itsOwn = ({ id }: Account): LoginRules => ({ logins: [id], keys: [id], keep: 0 })

const isModel = ({ id, name }: { id: string; name: string }, wanted: string): boolean =>
  alike(id) === alike(wanted) || alike(name) === alike(wanted)

/** "extra high" is xhigh. */
function effortNamed(which: string): Effort {
  const found = Effort.options.find((one) => alike(one) === alike(which) || alike(EFFORT_NAMES[one]) === alike(which))
  if (!found)
    throw new BotRefused(`There is no effort "${inLine(which, 60)}". There are: ${Effort.options.join(', ')}.`)
  return found
}

/** How many tasks that stay as they are the bot is told by name. */
const MOST_NAMED = 20

const tasks = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'}`
const worksWith = ({ accountId, model, effort }: WorksWith): WorksWith => ({ accountId, model, effort: effort ?? null })

/** "8 × Saya (Claude) · Opus 5.6, 2 × …": what is the same is said once. */
function counted(all: string[]): string {
  const counts = new Map<string, number>()
  for (const one of all) counts.set(one, (counts.get(one) ?? 0) + 1)
  return [...counts].map(([one, n]) => (counts.size === 1 ? one : `${n} × ${one}`)).join('; ')
}
