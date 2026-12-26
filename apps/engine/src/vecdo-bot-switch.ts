import { randomUUID } from 'node:crypto'
import {
  type Account,
  type Chat,
  EFFORT_NAMES,
  type Effort,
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
import { APART_MS, type GoingOn, isSameWork } from './going-on.ts'
import { loginName } from './references.ts'
import type { Runner } from './runner.ts'
import type { Store } from './store.ts'
import { BotRefused, type VecdoBot } from './vecdo-bot.ts'
import { clock } from './vecdo-bot-board.ts'
import { inLine, shortId } from './vecdo-bot-lines.ts'
import { EVERYTHING, isOwners, type OwnerGate, wordsOf } from './vecdo-bot-owner.ts'
import { botRules, closedFor } from './vecdo-bot-rules.ts'
import { HOW, isModel, type Named, readSwitch, SWITCH } from './vecdo-bot-switch-words.ts'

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

export interface SwitchAsked extends Named {
  /** The ids of their chats. */
  tasks: string[]
  projects: Project[]
  /** Only those that work now or go on by themselves. */
  working: boolean
}

const BACK = wordsOf('back|undo|revert|restore', 'ပြန်ပြောင်း|ပြန်ထား|ပြန်လုပ်|(?:နဂို|အရင်|မူလ)(?:အတိုင်း|ဟာ|login)|undo')
type Written = { at: number; event: Parameters<typeof readSwitch>[0] }

export class BotSwitches {
  readonly #store: Store
  readonly #bot: Pick<VecdoBot, 'mayAct' | 'is' | 'noteAction' | 'freshen'>
  readonly #gate: Pick<OwnerGate, 'asked'>
  readonly #runner: Pick<Runner, 'switch' | 'check'>
  readonly #goingOn: Pick<GoingOn, 'goesOn' | 'chosen'>
  readonly #now: () => number

  constructor(parts: {
    store: Store
    bot: Pick<VecdoBot, 'mayAct' | 'is' | 'noteAction' | 'freshen'>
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
    const written = () => {
      const also = asked.everything ? EVERYTHING : undefined
      return this.#written(turn, this.#words(turn, { says: SWITCH, also, after: this.#takenBackAt(turn) }))
    }
    const first = this.#named(written(), asked)
    // What is left is asked again first, because it decides what may switch, and the chat says it.
    await Promise.all([this.#bot.freshen(), first.login && this.#runner.check(first.login.id).catch(() => null)])
    // Looking took a while: the user may have stopped it or written something else meanwhile.
    const message = written()
    const { login, effort, from: source } = this.#named(message, asked)
    const closed = login && this.#closed(login, null, false)
    if (closed)
      throw new BotRefused(
        `${loginName(login)} ${closed}, so nothing was switched. Tell the owner, and take no other login.`,
      )
    const moves: Move[] = []
    const not: Switched['not'] = []
    let same = 0
    const led = this.#store.ledChats()
    for (const task of this.#meant(asked)) {
      const now = worksWith(this.#store.goesOnAs(task.chat.lastTurn))
      if (source && now.accountId !== source.id) continue
      const from = this.#chosenIn(task)
      const to = this.#target(now, login, asked.model, effort, led.has(task.chat.id))
      if (typeof to === 'string') not.push({ chatId: task.chat.id, why: to })
      else if (isSameWork(from, to)) same++
      else if (this.#choseSince(task, message.at)) not.push({ chatId: task.chat.id, why: 'was changed by you since' })
      else moves.push({ ...task, from, to })
    }
    const model = asked.model && (moves[0] ? this.#modelName(moves[0].to) : inLine(asked.model, 60))
    const what = [login && loginName(login), model, effort && EFFORT_NAMES[effort]].filter(Boolean).join(' · ')
    const already = same > 0 ? `${tasks(same)} ${same === 1 ? 'has' : 'have'} that already. ` : ''
    if (moves.length + not.length === 0) return `${already || 'There is no such task. '}Nothing was changed.`
    const event = this.#do(turn, { id: randomUUID(), said: message.event.text.trim(), moves, not, what })
    return already + this.#told(event, asked.everything)
  }

  /** Gives the tasks of the last switch back what they had, because the user wrote so. */
  back(turn: Turn): string {
    const said = this.#words(turn, { says: BACK, stops: true, after: this.#takenBackAt(turn) })
    const last = this.#switches(turn.chatId).find(({ event, undone }) => !undone && !event.back)
    if (!last) throw new BotRefused('There is no switch to take back.')
    return this.#told(this.#takeBack(turn, last.event, said, randomUUID()), false)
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
      const closed = has ? (account.removedAt === null ? null : 'was removed') : this.#closed(account, to.model, false)
      const why = isSameWork(this.#chosenIn(task), from) ? this.#stays(account, closed) : 'was changed again since'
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

  /** What the bot names, once the engine has found the same in the message of the user. */
  #named({ event }: Written, asked: SwitchAsked) {
    const called = asked.tasks.flatMap((id) => {
      const chat = this.#store.findChat(id)
      return chat ? [chat.title, this.#store.getWorkspace(chat.workspaceId).name] : []
    })
    const accounts = this.#store.listAccounts().filter(({ removedAt }) => removedAt === null)
    const names = [
      ...this.#store.listChats().map(({ title }) => title),
      ...this.#store.listWorkspaces().map(({ name }) => name),
    ]
    return readSwitch(event, asked, { accounts, projects: this.#store.listProjects(), tasks: called, names })
  }

  /** The message of the user with these words, and when they wrote it. */
  #written(turn: Turn, said: string): Written {
    const found = this.#store
      .eventsOf(turn.id)
      .flatMap(({ at, event }) => (isOwners(event) ? [{ at, event }] : []))
      .findLast(({ event }) => event.text.trim() === said)
    if (!found) throw new BotRefused(`Nothing was switched. ${HOW}`)
    return found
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
  #target(from: WorksWith, login: Account | null, wanted: string, effort: Effort | null, led: boolean) {
    const account = login ?? this.#store.getAccount(from.accountId)
    const models = account.info?.models ?? []
    const model = models.find((one) => (wanted ? isModel(one, wanted) : one.id === from.model))
    const moves = account.id !== from.accountId
    const why = this.#closed(account, model?.id ?? null, moves && led)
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
    if (account.kind === 'key') return 'is an API key, which costs money, so it is chosen only in the task itself'
    return closedFor(account, model, led ? botRules(this.#store) : { logins: [account.id], keep: 0 }, this.#now())
  }

  #stays = (account: Account, why: string | null): string | null =>
    why && `stays, because ${loginName(account)} ${why.replace('the owner', 'you')}`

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
      const works = chats.filter(({ id: chatId, status, lastTurn }) => {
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

/** "8 × Saya (Claude) · Opus 5.6, 2 × …": what is the same is said once. */
function counted(all: string[]): string {
  const counts = new Map<string, number>()
  for (const one of all) counts.set(one, (counts.get(one) ?? 0) + 1)
  return [...counts].map(([one, n]) => (counts.size === 1 ? one : `${n} × ${one}`)).join('; ')
}
