import {
  type Account,
  type Chat,
  EFFORT_NAMES,
  leftNow,
  leftOfBudget,
  leftWithAge,
  loginChanged,
  type Params,
  type Result,
  type Turn,
  type TurnEvent,
  tightestLimit,
  type WorksWith,
} from '@vecdo/protocol'
import { APART_MS, type GoingOn, isSameWork } from './going-on.ts'
import { loginName } from './references.ts'
import type { Runner } from './runner.ts'
import type { Store } from './store.ts'
import { personTime } from './vecdo-bot-board.ts'
import { inLine } from './vecdo-bot-lines.ts'

// Tasks go on with another account, model or effort, many at once: because the user wrote it to Vecdo Bot
// (vecdo-bot-switch.ts), or because they chose the tasks in the app themselves (`chat.switchMany`). What becomes of each is
// the same: a step that runs ends first, one that waited for a limit goes on, and nothing that rests is started.

export type Switched = Extract<TurnEvent, { type: 'tasks.switched' }>

/** A task that has worked, with what it goes on with now and what it is to go on with. */
export interface Move {
  chat: Chat & { lastTurn: Turn }
  from: WorksWith
  to: WorksWith
}

export class Switching {
  readonly #store: Store
  readonly #runner: Pick<Runner, 'switch'>
  readonly #goingOn: Pick<GoingOn, 'goesOn' | 'chosen'>
  readonly #now: () => number

  constructor(parts: {
    store: Store
    runner: Pick<Runner, 'switch'>
    goingOn: Pick<GoingOn, 'goesOn' | 'chosen'>
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#runner = parts.runner
    this.#goingOn = parts.goingOn
    this.#now = parts.now ?? Date.now
  }

  /** Does it, and says of each when it goes on with that. Those that work make way one after the other. */
  move(moves: readonly Move[], by: 'user' | 'bot'): Switched['moved'] {
    let running = 0
    const moved = moves.map(({ chat, from, to }): Switched['moved'][number] => {
      const { id: chatId, lastTurn } = chat
      if (lastTurn.status === 'running') {
        try {
          // What the user used last stays theirs: this says nothing of what new tasks start with.
          this.#runner.switch({ id: lastTurn.id, ...to }, { by, after: running * APART_MS, isLastUsed: false })
          if (isSameWork(lastTurn, to)) return { chatId, from, to, when: 'kept' }
          running++
          return { chatId, from, to, when: 'step' }
        } catch {
          // Its answer has ended in this moment: then it is for what comes next there, like for the others.
        }
      }
      this.#store.choose(chatId, isSameWork(lastTurn, to) ? null : { ...to, by })
      const rests = this.#store.held(chatId) || this.#goingOn.goesOn(chatId) === 'no'
      return { chatId, from, to, when: rests ? 'next' : 'soon' }
    })
    this.#goingOn.chosen(moved.flatMap(({ chatId, when }) => (when === 'soon' ? [chatId] : [])))
    return moved
  }

  /** What many tasks on one account mean for it, as far as Vecdo knows. */
  warning(moved: Switched['moved']): string | null {
    const came = moved.filter(
      ({ from, to, when }) => from.accountId !== to.accountId && (when === 'step' || when === 'soon'),
    )
    const { chatId: botId } = this.#store.getBot()
    const chats = came.length > 0 ? this.#store.listChats().filter(({ id }) => id !== botId) : []
    const lines = [...new Set(came.map(({ to }) => to.accountId))].map((id) => {
      const account = this.#store.getAccount(id)
      const model = came.find(({ to }) => to.accountId === id)?.to.model ?? null
      const has = leftWithAge(leftNow(account, model, this.#now()), this.#now())
      const resets = tightestLimit(account.info?.limits ?? [], model, this.#now())?.resetsAt
      const budget = leftOfBudget(account)
      const works = chats.filter(({ id: chatId, status, lastTurn }) => {
        const goesOn = status === 'running' || status === 'waiting' || this.#goingOn.goesOn(chatId) !== 'no'
        return goesOn && lastTurn && this.#store.goesOnAs(lastTurn).accountId === id
      }).length
      const left = budget
        ? `${budget} is left there of its budget for this month`
        : has === null
          ? 'nobody knows how much is left there'
          : `${has.replace('% left', '% is left there')}`
      const until = resets ? `, and its limit resets at ${personTime(resets)}` : ''
      const together = works > 1 ? ' Together they may use it up at the same time.' : ''
      return `With this, ${tasks(works)} ${works === 1 ? 'works' : 'work'} on ${loginName(account)}: ${left}${until}.${together}`
    })
    if (lines.length === 0) return null
    return `${lines.join(' ')} The first step on another account uses more, because it reads the conversation from the beginning.`
  }

  /**
   * The same for tasks that the user chose in the app, see `chat.switchMany`. Each is looked at as it is now: what has
   * something else by now than the user saw stays, because what they chose was made of that.
   */
  many({ chats }: Params<'chat.switchMany'>): Result<'chat.switchMany'> {
    const moves: Move[] = []
    const same: string[] = []
    const left: Result<'chat.switchMany'>['left'] = []
    for (const { chatId, from, to } of new Map(chats.map((one) => [one.chatId, one])).values()) {
      const chat = this.#store.findChat(chatId) ?? null
      const lastTurn = chat?.lastTurn
      const why = this.#whyNot(chat, { from, to })
      if (lastTurn && isSameWork(this.#store.goesOnAs(lastTurn), to)) same.push(chatId)
      else if (why) left.push({ chatId, why })
      else if (lastTurn) moves.push({ chat: { ...chat, lastTurn }, from, to })
    }
    const moved = this.move(moves, 'user')
    const switched = moved.map(({ chatId, when }) => ({ chatId, when }))
    return { switched, same, left, warning: this.warning(moved) }
  }

  /** Why a task stays with what it has, as a sentence for the user. `null`: nothing is against it. */
  #whyNot(chat: Chat | null, { from, to }: Pick<Move, 'from' | 'to'>): string | null {
    if (!chat) return 'It was deleted meanwhile.'
    if (chat.id === this.#store.getBot().chatId)
      return 'This is the chat of Vecdo Bot. Its account is chosen in its own chat or in Settings › Vecdo Bot.'
    if (this.#store.getWorkspace(chat.workspaceId).archivedAt !== null) return 'It is archived. Restore it first.'
    if (!chat.lastTurn) return 'It has not worked yet. Choose it with its first message.'
    if (!isSameWork(this.#store.goesOnAs(chat.lastTurn), from)) return 'It was given something else meanwhile.'
    // Who works there already goes on, also when nobody could choose that any more: then it is only taken back.
    return isSameWork(chat.lastTurn, to) ? null : this.#notToHave(to)
  }

  /** Why nobody can work with this now, by what the CLI of the account says. A key may not have said its models yet. */
  #notToHave({ accountId, model, effort }: WorksWith): string | null {
    const account = this.#store.listAccounts({ removed: true }).find(({ id }) => id === accountId)
    if (!account || account.removedAt !== null) return 'That account was removed.'
    const name = loginName(account)
    const broken = brokenFor(account)
    if (broken) return `${name} ${broken}.`
    const models = account.info?.models
    const known = models?.find(({ id }) => id === model)
    if (!known && (models || account.kind !== 'key')) return `${name} does not have the model ${inLine(model, 60)}.`
    if (known && effort && !known.efforts.includes(effort))
      return `${known.name} has no effort ${EFFORT_NAMES[effort]}.`
    return null
  }
}

/** Why the user cannot choose an account by hand, after its name. One that they paused they can. */
function brokenFor(account: Account): string | null {
  if (account.kind === 'key') return null
  if (!account.info?.signedIn) return 'is not signed in'
  return loginChanged(account) ? 'is signed in as someone else now' : null
}

const tasks = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'}`
