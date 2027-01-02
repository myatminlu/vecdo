import { randomUUID } from 'node:crypto'
import {
  type Account,
  type Chat,
  FAMILY_NAMES,
  type FollowUp,
  isPaused,
  leftNow,
  loginsByLeft,
  MOST_FOLLOW_UPS,
  type Params,
  RequestError,
  type Turn,
} from '@vecdo/protocol'
import type { SaidEnough } from './enough.ts'
import { isDue, WAITS_FOR_THEM } from './enough-words.ts'
import { dueFollowUp } from './instructions.ts'
import type { Runner } from './runner.ts'
import type { Store } from './store.ts'
import { in24Hours } from './vecdo-bot-lines.ts'
import { closedKeyIn, goesOnWith, isFull, keptFrom, ofBot } from './vecdo-bot-rules.ts'
import type { Workspaces } from './workspaces.ts'

// Follow-ups: what an agent looks at again at a time to come, like the logs a week after a release, as the owner chose on
// 2026-12-17. At its time Vecdo goes on in the same chat, where everything about it was said, so there is no inbox: the
// answer is in the chat and a notification, and a question is in the Decision Box. One that only reads is planned without
// a question and works like an automation that only reports. Any other was allowed by the user. What could not be told yet
// at such a look one more look may tell, so it can plan one itself that only reads too: one at most, so that they never
// become more, and not for a few minutes later, so that no agent works on without an end. Only logins of the same agent run
// them, or the API key of the chat as far as its budget. Times that passed while the computer was off start when it is back.

/** How often the engine looks whether a time has come. Its timers stop while a Mac sleeps, so it compares the clock. */
const TICK_MS = 30_000
const MINUTE = 60_000
/** The furthest a follow-up can be planned. */
const FURTHEST = 366 * 24 * 60 * MINUTE
/** How long after a look that only reads the next one begins at the earliest that it plans itself. */
const BETWEEN_LOOKS = 30 * MINUTE

export class FollowUps {
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #runner: Runner
  readonly #tickMs: number
  readonly #now: () => number
  #timer: NodeJS.Timeout | null = null
  /** Asks the user, once, whether work that they stopped goes on. */
  #enough: Pick<SaidEnough, 'wants' | 'holds' | 'read'> | null = null
  /** Those that start now, so that a look of the clock does not start them twice. */
  readonly #starting = new Set<string>()
  /** What a look that only reads planned itself, by the look, also where a limit cut that off in between. */
  readonly #next = new Map<string, string>()
  #closed = false

  constructor(parts: {
    store: Store
    workspaces: Workspaces
    runner: Runner
    tickMs?: number | undefined
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#runner = parts.runner
    this.#tickMs = parts.tickMs ?? TICK_MS
    this.#now = parts.now ?? Date.now
  }

  useEnough(enough: Pick<SaidEnough, 'wants' | 'holds' | 'read'>): void {
    this.#enough = enough
  }

  begin(): void {
    this.#timer = setInterval(() => void this.tick(), this.#tickMs)
    this.#timer.unref()
    void this.tick()
  }

  close(): void {
    this.#closed = true
    if (this.#timer) clearInterval(this.#timer)
  }

  /** Starts what is due. What cannot start yet, like while its chat works, waits for the next look. */
  async tick(): Promise<void> {
    for (const followUp of this.#store.listFollowUps()) {
      if (this.#closed) return
      if (followUp.status !== 'waiting' || followUp.dueAt > this.#now()) continue
      await this.#start(followUp).catch((error) => console.error(`The follow-up "${followUp.title}"`, error))
    }
  }

  waiting(chatId: string): FollowUp[] {
    return this.#store.listFollowUps().filter((one) => one.chatId === chatId && one.status === 'waiting')
  }

  /** The time of a new one, when it can be planned. */
  check(chatId: string, { when, title, prompt }: { when: string; title: string; prompt: string }): number {
    const invalid = (message: string) => new RequestError('invalid', message)
    if (!title || title.length > 120) throw invalid('Give it a short title.')
    if (!prompt || prompt.length > 8_000) throw invalid('Say what to do then, in at most 8,000 letters.')
    if (this.#store.enoughOf(chatId)) throw invalid('The user ended the work here, so nothing is planned any more.')
    const at = timeOf(when)
    if (at === null) throw invalid('Give the time like 2026-12-23 or 2026-12-23T09:00.')
    this.#inTime(at)
    if (this.waiting(chatId).length >= MOST_FOLLOW_UPS) {
      throw invalid(
        `This chat waits for ${MOST_FOLLOW_UPS} follow-ups already. Cancel one, or put this into one of them.`,
      )
    }
    // Said now, while somebody can do something about it.
    const { lastTurn } = this.#store.getChat(chatId)
    if (!this.#hasAccount(lastTurn)) {
      throw invalid(
        'Follow-ups work with an account that you sign in to, or with the API key of this chat when it has a budget for a month. This agent has neither here.',
      )
    }
    return at
  }

  /**
   * What a look that only reads may plan itself: one more, that only reads too. Gives when that begins at the earliest, and
   * how many of them went one after the other here without a word of the user.
   */
  nextLook({ id, chatId }: Turn): { earliest: number; inARow: number } {
    const planned = this.#next.get(this.#store.followUpOf(id)?.id ?? id)
    if (planned !== undefined)
      throw new RequestError(
        'invalid',
        `This look has planned "${planned}" already, and it plans one at most. Say in your answer what else there is to look at.`,
      )
    const wrote = this.#store.userWroteTo(chatId) ?? 0
    const isOne = (one: FollowUp) => one.chatId === chatId && one.onlyReads && one.status === 'started'
    const inARow = this.#store.listFollowUps().filter((one) => isOne(one) && one.createdAt > wrote).length
    return { earliest: this.#now() + BETWEEN_LOOKS, inARow }
  }

  add(turn: Turn, { dueAt, title, prompt, onlyReads }: Pick<FollowUp, 'dueAt' | 'title' | 'prompt' | 'onlyReads'>) {
    const followUp = this.#store.addFollowUp({
      ...{ id: randomUUID(), chatId: turn.chatId, title, prompt, dueAt, onlyReads, status: 'waiting', reason: null },
      ...{ turnId: randomUUID(), createdAt: this.#now() },
    })
    this.#store.append(turn, { type: 'followup', id: followUp.id, title, dueAt, onlyReads })
    const its = this.#store.followUpOf(turn.id)
    if (its?.onlyReads) this.#next.set(its.id, followUp.title)
    return followUp
  }

  change({ id, dueAt, prompt, cancelled }: Params<'followup.change'>): FollowUp {
    const followUp = this.#store.getFollowUp(id)
    if (cancelled && followUp.status === 'cancelled') return followUp
    if (followUp.status === 'started' || this.#starting.has(id)) {
      throw new RequestError('invalid', `"${followUp.title}" has started already`)
    }
    if (cancelled) return this.#store.changeFollowUp(id, { status: 'cancelled', reason: null })
    if (dueAt !== undefined) this.#inTime(dueAt)
    const changes = { ...(dueAt === undefined ? {} : { dueAt }), ...(prompt === undefined ? {} : { prompt }) }
    return this.#store.changeFollowUp(id, { ...changes, status: 'waiting', reason: null })
  }

  /**
   * The user starts it before its time, or again after it could not. What it has to wait for first, like its chat that
   * works, is no problem of the user, as they asked on 2026-12-19: it is due from now on, and starts by itself then.
   */
  async startNow(id: string): Promise<FollowUp> {
    const followUp = this.#store.getFollowUp(id)
    if (followUp.status === 'started') return followUp
    if (followUp.status === 'cancelled') throw new RequestError('invalid', `"${followUp.title}" was cancelled`)
    const after = await this.#start(followUp, true)
    if (after.status === 'waiting') return this.#store.changeFollowUp(id, { dueAt: Math.min(after.dueAt, this.#now()) })
    if (after.status !== 'started') throw new RequestError('busy', after.reason ?? 'It cannot start now')
    return after
  }

  #inTime(at: number): void {
    const now = this.#now()
    if (at < now - MINUTE) throw new RequestError('invalid', 'That time has passed already.')
    if (at > now + FURTHEST) throw new RequestError('invalid', 'That is more than a year away.')
  }

  /**
   * Goes on in the chat of a follow-up, in which somebody may work or wait: then it stays waiting, and says why. So it
   * does while its task is paused, or everything after "Pause all", unless the user starts it `byHand`. Where they stopped
   * the work by itself, they are asked once whether it goes on.
   */
  async #start(followUp: FollowUp, byHand = false): Promise<FollowUp> {
    const { id, chatId, turnId, prompt } = followUp
    if (this.#starting.has(id)) return followUp
    this.#starting.add(id)
    const waits = (reason: string) =>
      followUp.reason === reason && followUp.status === 'waiting'
        ? followUp
        : this.#store.changeFollowUp(id, { status: 'waiting', reason })
    const asksThem = () => {
      this.#enough?.wants(chatId, isDue(followUp.title), { followUp: id })
      return waits(WAITS_FOR_THEM)
    }
    try {
      // The engine ended right after the turn had started.
      if (this.#store.findTurn(turnId)) return this.#store.changeFollowUp(id, { status: 'started', reason: null })
      const chat = this.#store.getChat(chatId)
      const holdsAll = this.#store.held() || this.#store.heldWithBot(chatId)
      if (!byHand && !holdsAll && this.#store.isStopped(chatId)) return asksThem()
      if (!byHand && this.#store.held(chatId))
        return waits(chat.status === 'paused' ? 'Its task is paused.' : 'Everything is paused.')
      if (chat.status === 'running' || chat.status === 'waiting') return waits('It starts when its chat is done.')
      // What they wrote there last is still read, which says whether it may start.
      if (!byHand && chat.lastTurn && this.#enough?.read(chat.lastTurn.id))
        return waits('It starts when its chat is done.')
      // Its chat is about to go on with what a shutdown or a limit cut off, and that comes first.
      if (!byHand && chat.lined) return waits('It starts when its chat is done.')
      if (!byHand && isFull(this.#store, chatId)) return waits('As many agents of Vecdo Bot work as you allow.')
      const atLimit = chat.status === 'failed' && chat.lastTurn?.failure?.reason === 'limit'
      const by = this.#login(chat)
      // Waiting for one would never end, and nobody would hear of it.
      if (!by && chat.lastTurn && !this.#hasAccount(chat.lastTurn)) {
        const { family } = this.#store.getAccount(chat.lastTurn.accountId)
        const reason = `No account of ${FAMILY_NAMES[family]} is left that it may use. Add one, and start it again.`
        return this.#store.changeFollowUp(id, { status: 'failed', reason })
      }
      // What the budget of a key stopped does not go on by itself, so nothing comes before this.
      const goesOn = atLimit && by?.account.kind === 'login' && this.#store.getSettings().goOnAtReset
      if (!by || goesOn) return waits('It waits for an account with something left.')
      // They wrote there since they stopped it, and nobody knows whether that asks for work, like where that turn failed.
      if (!byHand && this.#enough?.holds(chatId, followUp, false)) return asksThem()
      // Often done with and put away by then: it comes back, with its branch and all it had.
      if (this.#store.getWorkspace(chat.workspaceId).archivedAt !== null)
        await this.#workspaces.restore(chat.workspaceId)
      if (this.#closed || this.#store.getFollowUp(id).status === 'cancelled') return this.#store.getFollowUp(id)
      const params = { id: turnId, chatId, accountId: by.account.id, model: by.model, effort: by.effort, text: prompt }
      const full = this.#store.fullPermissionIn(chatId)
      // What the user starts by hand does not wait until the computer has room.
      this.#runner.start(params, followUp, dueFollowUp(followUp, this.#now(), full), [], null, byHand)
      return this.#store.changeFollowUp(id, { status: 'started', reason: null })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (error instanceof RequestError && error.code === 'busy') return waits(reason)
      return this.#store.changeFollowUp(id, { status: 'failed', reason })
    } finally {
      this.#starting.delete(id)
    }
  }

  /** Whether an account is left here that the follow-ups of a chat may use: a login of its agent, or its own key with a budget. */
  #hasAccount(lastTurn: Turn | null): boolean {
    if (!lastTurn) return false
    const own = this.#store.getAccount(this.#store.goesOnAs(lastTurn).accountId)
    const works = ({ id, kind, family, budget }: Account) =>
      family === own.family && (kind === 'login' || (id === own.id && budget !== null))
    return this.#store.listAccounts().some(works)
  }

  /**
   * Who works on it: who worked in the chat last, with its model, else another login of the same agent with something
   * left. `null` when there is none now. Never another agent, nor another key, which only the user chooses: the one of
   * the chat only as far as its budget.
   */
  #login({ id: chatId, lastTurn }: Chat): { account: Account; model: string; effort: Turn['effort'] } | null {
    if (!lastTurn) return null
    const { accountId, model, effort } = this.#store.goesOnAs(lastTurn)
    const last = this.#store.getAccount(accountId)
    const works = (account: Account) => {
      if (account.removedAt !== null || isPaused(account, this.#now())) return false
      if (closedKeyIn(this.#store, chatId, account)) return false
      const { left, sure } = leftNow(account, model)
      return !sure || left !== 0
    }
    // In a task of Vecdo Bot only the logins that the user ticked for it, and none below what they keep.
    const account = ofBot(this.#store, chatId)
      ? keptFrom(this.#store, chatId, last, model) === null && works(last)
        ? last
        : goesOnWith(this.#store, chatId, last, model)[0]
      : [last, ...loginsByLeft(this.#store.listAccounts(), last.family, model)].find(works)
    return account ? { account, model, effort } : null
  }
}

/** A time of this computer as agents write it, like "2026-12-23", "2026-12-23 09:00", "2026-12-23 9:00 AM" or with its zone. */
export function timeOf(when: string): number | null {
  const given = in24Hours(when.trim()).replace(/^(\d{4}-\d{2}-\d{2}) (?=\d)/, '$1T')
  if (!/^\d{4}-\d{2}-\d{2}(T.+)?$/.test(given)) return null
  const at = new Date(given.includes('T') ? given : `${given}T09:00`).getTime()
  return Number.isNaN(at) ? null : at
}
