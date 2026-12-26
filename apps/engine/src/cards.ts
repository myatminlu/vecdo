import { randomUUID } from 'node:crypto'
import type { Tool } from '@modelcontextprotocol/server'
import {
  type BotCard,
  CARD_SETTINGS,
  type CardState,
  CardWords,
  canonical,
  cardSubject,
  methods,
  type Params,
  RequestError,
  type Settings,
  type Subject,
  settingSubjects,
  type Turn,
} from '@vecdo/protocol'
import { z } from 'zod'
import type { Authority } from './authority.ts'
import { type AnyCardKind, type CardAt, type CardDone, type CardParts, CardRefused } from './cards/kind.ts'
import { type InTheirPlace, NotInTheirPlace } from './in-their-place.ts'
import { withoutSecrets } from './masking.ts'
import { cardOf, eachText, type Store, type StoredCard } from './store.ts'
import { BotRefused, type VecdoBot } from './vecdo-bot.ts'
import { clock, cutTo } from './vecdo-bot-board.ts'
import { inLine, shortId, withoutUnseen } from './vecdo-bot-lines.ts'
import { afterOwner, isOwners, ownersWords } from './vecdo-bot-owner.ts'
import { cardTool } from './vecdo-bot-words.ts'

// The cards that Vecdo Bot prepares and the user presses, as the owner decided on 2026-12-23 (D1). It proposes a change of
// a known kind with typed values. The kind (cards/kind.ts) finds what that means and writes the words, and the engine keeps
// both. With full permission there is nothing to press, as the owner asked on 2026-12-26: the same card is made and used at
// once when in-their-place.ts finds that the user's own words ask for it, and the log says so. Without it only a press in
// an app of the user does it, whose signature covers the words that they saw. What an attack on it would try, and what
// stands against it:
//
// - Text of a page or an issue makes the bot propose something. A card comes only after words that the user wrote in that
//   turn, a few for each message, of a kind on a fixed list, with values that its kind checks. None of its words is from
//   the bot but where the card says so, and it says when the bot had words of the outside before it. Where its words go on
//   to agents, that counts for its last turns too, and for the card that a newer one replaces.
// - A card says something else than it does. The press sends back all that the card said, which has to be what is kept;
//   the kind writes it anew and has to say the same; `apply` gets the kept change, which nothing can alter; settings are
//   changed here, from the signed words; and no letter that nobody sees is on a card.
// - It is pressed twice, by two devices, or by a request that comes again. It is open once, and the first press closes it.
// - An old card is pressed. It is open for a day, only the newest about the same is, and everything is looked at again.
// - Something else presses it. It is no question, so neither the bot, the Decider, Talk nor "hand over everything" answers
//   it, and without the signature of an app of the user nothing is done.

/** How long a card can be pressed. */
const OPEN_MS = 24 * 60 * 60_000
/** So many cards one message of the user brings up at most, of all kinds, each about something else. */
const AT_ONCE = 5
/** How long a press waits for its end, before its answer is that the work goes on. */
const ANSWER_MS = 1_500
/** How long the end of the engine waits for a card that works. */
const CLOSE_MS = 5_000
/** So many of the newest cards clients get, and so many of the last days the bot reads. */
const LISTED = 200
const TOLD = 6
const TOLD_MS = 2 * OPEN_MS

/**
 * Does the work with the signature of a press kept beside some of what that press grants, see `Devices.keeping`. While it
 * works, a setting that it grants reads as it is at first, because the old value has no signature any more.
 */
export type Keeps = <T>(subjects: readonly Subject[], work: () => T | Promise<T>) => Promise<T>

type Outside = CardAt['outside']

export class Cards {
  readonly #store: Store
  readonly #kinds: ReadonlyMap<string, AnyCardKind>
  readonly #bot: Pick<VecdoBot, 'mayAct' | 'noteAction' | 'cardTells' | 'changed'>
  readonly #gate: Pick<Authority, 'carries' | 'stands'>
  readonly #place: Pick<InTheirPlace, 'do'>
  readonly #now: () => number
  #parts: CardParts | null = null
  /** Those that work now, each until its end is written down. */
  readonly #works = new Map<string, Promise<void>>()
  /** How those ended whose end could not be written down, like on a disk that is full, until it can. */
  readonly #ended = new Map<string, { state: CardState; done: CardDone }>()
  /** What Stop aborts of those that can be stopped. */
  readonly #stops = new Map<string, AbortController>()
  readonly #ends = new AbortController()
  readonly tool: Tool | null

  constructor(parts: {
    store: Store
    kinds: readonly AnyCardKind[]
    bot: Pick<VecdoBot, 'mayAct' | 'noteAction' | 'cardTells' | 'changed'>
    /** Knows of which marked task the bot has words before it in a turn, see `Authority.spreads`. */
    gate: Pick<Authority, 'carries' | 'stands'>
    /** Decides whether what the card would do is done at once, because the user asked for it themselves. */
    place: Pick<InTheirPlace, 'do'>
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#kinds = new Map(parts.kinds.map((kind) => [kind.name, kind]))
    this.#bot = parts.bot
    this.#gate = parts.gate
    this.#place = parts.place
    this.#now = parts.now ?? Date.now
    this.tool = parts.kinds.length > 0 ? cardTool(parts.kinds) : null
  }

  /** What the kinds work with, once the engine has all of it. */
  use(parts: CardParts): void {
    this.#parts = parts
  }

  /** When the engine has started. What it did when it ended is looked at once, and never begun again. */
  begin(): void {
    for (const row of this.#store.openCards()) {
      if (row.state !== 'doing') continue
      if (row.begunAt === null) this.#waitAgain(row)
      else this.#works.set(row.id, this.#settle(row))
    }
    this.tick()
  }

  /** A press that had not begun when the engine ended: the card waits again, unless it would have ended meanwhile. */
  #waitAgain({ id, kind, about, at }: StoredCard): void {
    const newer = this.#store
      .listCards(LISTED)
      .some((other) => other.id !== id && other.kind === kind && other.about === about && other.at >= at)
    if (newer) this.#end(id, 'over', { said: REPLACED })
    else if (!this.#store.botIsOn()) this.#end(id, 'over', { said: 'Vecdo Bot was turned off. Nothing was changed.' })
    else this.#store.changeCard(id, { state: 'open', choice: null })
  }

  /**
   * Begins nothing more, and waits a moment for what has begun. What does not end by then is looked at when the engine
   * starts again, and what had not begun waits for the user again.
   */
  async close(): Promise<void> {
    this.#ends.abort()
    const begun = [...this.#works].filter(([id]) => this.#store.findCard(id)?.begunAt)
    await within(CLOSE_MS, Promise.all(begun.map(([, work]) => work)))
  }

  // ---- What the bot does ----

  /**
   * Does what the bot proposes at once, where the user has full permission on and asked for it themselves, or else shows
   * them a card for it, of which the bot reads only that it is there, or in a sentence why not: what the card says is
   * between Vecdo and the user, so that a kind tells little to a bot that only tries.
   */
  async prepare(turn: Turn, name: string, values: unknown): Promise<string> {
    const kind = this.#kinds.get(name)
    if (!kind) throw new BotRefused(`There is no card of the kind "${inLine(name, 60)}". Kinds: ${this.#names()}.`)
    this.#bot.mayAct()
    const read = kind.values.strict().safeParse(values ?? {})
    if (!read.success)
      throw new BotRefused(`These values do not fit the kind "${name}": ${z.prettifyError(read.error)}`)
    const { change, about, outside, words } = await this.#prepared(kind, turn, read.data)
    this.#mayStand(turn.chatId, words)
    const did = await this.#atOnce(turn, kind, { change, words, outside })
    if (did !== null) return did
    // Looking took a while: the turn may be over, the user may have stopped the bot, or it was asked twice at once.
    this.#mayShow(turn, { kind: name, about })
    const now = this.#now()
    const card = {
      ...{ id: randomUUID(), kind: name, chatId: turn.chatId, turnId: turn.id, about, change, words, outside },
      ...{ state: 'open' as const, choice: null, said: null, result: null, tells: null },
      ...{ at: now, until: now + OPEN_MS, begunAt: null, endedAt: null },
    }
    for (const old of this.#store.openCards()) {
      if (old.kind === name && old.about === about && old.state === 'open')
        this.#end(old.id, 'over', { said: REPLACED })
    }
    this.#store.addCard(card)
    this.#bot.noteAction('card', `Prepared a card for you: “${inLine(words.title, 200)}”`)
    this.#store.append(turn, { type: 'card.asked', cardId: card.id, kind: name, words, text: inText(words) })
    return 'The owner sees the card now. Nothing is changed before they press its button, and only they can. Say in a sentence that it is there. When there is something for you to go on with after it, you are woken.'
  }

  /** Does it without a card, and says so to the bot. `null`: full permission is off there, so the user presses a card. */
  async #atOnce(
    turn: Turn,
    kind: AnyCardKind,
    { change, words, outside }: { change: object; words: CardWords; outside: Outside },
  ): Promise<string | null> {
    const { does, params, choice = null } = kind.asks(change, words)
    const { signal } = this.#ends
    const at = { ...this.#at({ turnId: turn.id, outside }), choice }
    // The settings of a card are all that such a kind changes, and the request itself signs and stores them.
    const work = async () => {
      signal.throwIfAborted()
      // Whether they asked for it took a while to look at.
      await kind.check(change, at)
      const { said } = await kind.apply(change, { ...at, wrote: () => {}, signal, stopped: signal })
      return said
    }
    try {
      const more = [words.warning, `Back: ${words.back}`].filter(Boolean).join(' ')
      // What the card would show as it is now, of what changes: the check knows by it what "two more" means.
      const before = words.rows
        .flatMap(({ label, now, will, long }) => (now && now !== will && !long ? [`${label}: ${now}`] : []))
        .join(', ')
      // And all that it would show, like which values are only the default of the app.
      const known = [`The app would tell it to them like this:\n${cutTo(shownText(words), 4_000)}`]
      const { result } = await this.#place.do(turn, does, params as never, {
        ...{ more, known, hasCard: true, ...(before ? { before } : {}) },
        ...(words.settings ? {} : { work }),
      })
      const said = words.settings ? '' : ` ${withoutSecrets(String(result))}`
      return `Done at once, because the owner asked for it: there is no card.${said} Tell them in a sentence. The way back is: ${words.back}`
    } catch (error) {
      if (error instanceof NotInTheirPlace && error.may.how === 'card') return null
      if (error instanceof CardRefused || error instanceof RequestError) throw new BotRefused(error.message)
      throw error
    }
  }

  /** What the change is and about, that it can be done, and what the card says of it. */
  async #prepared(kind: AnyCardKind, turn: Turn, values: z.output<z.ZodObject>) {
    const before = this.#outside(kind, turn)
    try {
      const found = await kind.resolve(values, this.#at({ turnId: turn.id, outside: before }))
      // As it is kept, so that what is looked at and told here is what is done later.
      const change = frozen(JSON.parse(JSON.stringify(found)) as object)
      const about = kind.of?.(change) ?? ''
      // The one whose place it takes may be where its words come from.
      const isOlder = (card: StoredCard) => card.kind === kind.name && card.about === about && card.state === 'open'
      const older = kind.instructs ? this.#store.openCards().find(isOlder)?.outside : null
      const outside = [before, older].find((one) => one && !one.earlier) ?? before ?? older ?? null
      const at = this.#at({ turnId: turn.id, outside })
      await kind.check(change, at)
      return { change, about, outside, words: worded(kind, await kind.describe(change, at), outside) }
    } catch (error) {
      if (error instanceof CardRefused || error instanceof RequestError) throw new BotRefused(error.message)
      if (error instanceof BotRefused) throw error
      // Its own words may say what is on the disk, which is not for the bot.
      console.error(`A card of the kind ${kind.name} could not be prepared`, error)
      throw new BotRefused('Something went wrong in Vecdo while it prepared the card. Tell the owner.')
    }
  }

  /**
   * Throws unless the user wrote something in this turn for which they have no card yet about this, and not too many.
   * `card`: `null` while it is not known yet what it is about.
   */
  #mayShow(turn: Turn, card: Pick<StoredCard, 'kind' | 'about'> | null): void {
    this.#bot.mayAct()
    if (this.#store.findTurn(turn.id)?.status !== 'running') throw new BotRefused('This turn has ended.')
    let shown = 0
    afterOwner(this.#store, turn, (event) => {
      if (event.type !== 'card.asked') return false
      shown++
      const other = this.#store.findCard(event.cardId)
      return card !== null && other?.kind === card.kind && other.about === card.about
    })
    if (shown >= AT_ONCE)
      throw new BotRefused(`The owner sees ${AT_ONCE} cards for this message already, which is the most.`)
  }

  /** Throws when a card would say what no card says. */
  #mayStand(chatId: string, words: CardWords): void {
    const all = textsIn(words)
    const same = (change: (text: string) => string) => all.every((text) => change(text) === text)
    // What the chat would hide in them could never be pressed, because the user would see something else than is kept.
    if (!same(withoutSecrets) || !same((text) => this.#store.hides(chatId, text)))
      throw new BotRefused('This has what looks like a password, a key or a token, which no card shows. Leave it out.')
    if (!same(withoutUnseen))
      throw new BotRefused('This has letters that nobody sees, so the owner would not see all of it. Leave them out.')
  }

  /**
   * The task whose words from outside the bot had before it when it prepares a card: in this turn, and where its words go
   * on to agents, also in those that stand before it again in this one. Only one that the user began, whoever leads it
   * now, has a name that is surely not from an agent, which may have read them too, and not one that goes on with a chat of
   * a CLI, which names it itself. Any other is told by its id and its project, so that what warns of words from outside
   * has none in it.
   */
  #outside(kind: AnyCardKind, turn: Turn): Outside {
    const chatId = this.#gate.carries(turn.id)
    const carried = kind.instructs ? this.#gate.stands(turn.id) : chatId === null ? null : { chatId }
    if (!carried) return null
    const chat = this.#store.findChat(carried.chatId)
    if (!chat) return { ...carried, name: 'a task that is gone' }
    const { id, name, leadChatId, projectId } = this.#store.getWorkspace(chat.workspaceId)
    const [first] = this.#store.listTurns(id)
    const begun = first && this.#store.startOf(first.id)
    const named = begun && isOwners(begun) && !this.#store.findChat(first.chatId)?.continues
    const own = leadChatId === null && named
    const told = own ? name : `${shortId(carried.chatId)} of ${this.#store.getProject(projectId).name}`
    return { ...carried, name: inLine(withoutUnseen(told).replace(QUOTES, ''), 80) }
  }

  // ---- What the user does ----

  /** The cards as they stand now, the newest first. */
  list(): BotCard[] {
    return this.#store.listCards(LISTED).map(cardOf)
  }

  /**
   * The user pressed the button. Only the engine's own check of their signature brings a request here, with `keeps`, which
   * keeps that signature with what the press grants once everything was looked at again.
   */
  async press({ id, words, choice }: Params<'bot.pressCard'>, keeps: Keeps): Promise<BotCard> {
    const row = this.#found(id)
    const kind = this.#kinds.get(row.kind)
    if (row.state === 'open' && this.#ends.signal.aborted) throw new RequestError('busy', 'Vecdo is ending')
    if (row.state === 'open' && row.until <= this.#now()) this.#tooLate(id)
    else if (row.state === 'open' && !kind)
      this.#end(id, 'over', { said: 'This version of Vecdo does not know this card.' })
    else if (row.state === 'open' && kind) {
      if (canonical(words) !== canonical(row.words))
        throw new RequestError('invalid', 'The card says something else than Vecdo kept. Look at it again.')
      const chosen = choiceOf(kind, choice)
      // It is not open any more from here on, whoever presses it at the same moment.
      const pressed = this.#store.changeCard(id, { state: 'doing', choice: chosen })
      this.#works.set(id, this.#do(kind, pressed, keeps))
    }
    await within(ANSWER_MS, this.#works.get(id))
    return cardOf(this.#found(id))
  }

  /** "Not now", and Stop on a card that works and can be stopped. */
  leave({ id }: Params<'bot.leaveCard'>): BotCard {
    if (this.#found(id).state === 'open') this.#end(id, 'left', { said: 'You left it as it is.' })
    this.#stops.get(id)?.abort()
    return cardOf(this.#found(id))
  }

  /** Looks at everything again, and does the change when all is still as the card says. Never throws. */
  async #do(kind: AnyCardKind, row: StoredCard, keeps: Keeps): Promise<void> {
    const { id, words, choice } = row
    const change = frozen(row.change as object)
    const { signal } = this.#ends
    const stop = new AbortController()
    if (kind.stops) this.#stops.set(id, stop)
    let began = false
    let ended: { state: CardState; done: CardDone }
    try {
      const was = this.#settingsOf(words)
      await kind.check(change, { ...this.#at(row), choice })
      const other = otherwise(words, worded(kind, await kind.describe(change, this.#at(row)), row.outside))
      if (other) throw new CardRefused(other)
      signal.throwIfAborted()
      const done = await keeps([cardSubject(id)], async () => {
        signal.throwIfAborted()
        // By the signature that is kept now, and only of a device that still is the user's.
        this.#mustGrant([cardSubject(id)])
        this.#store.changeCard(id, { begunAt: this.#now() })
        began = true
        const wrote = (result: unknown) => void this.#store.changeCard(id, { result: shown(result) })
        const all = await kind.apply(change, { ...this.#at(row), choice, wrote, signal, stopped: stop.signal })
        const { settings } = words
        if (!settings) return all
        // Last, so that a kind that fails has changed none, and all in one step: what they grant is kept only for that, so
        // that nobody reads a setting between its old value and its new one, however long the kind works.
        const subjects = Object.entries(settings).flatMap(([key, value]) => settingSubjects(key, value))
        if (canonical(this.#settingsOf(words)) !== canonical(was))
          throw new CardRefused('The setting was changed meanwhile.')
        await keeps(subjects, () => {
          this.#mustGrant(subjects)
          this.#store.changeSettings(settings as Params<'settings.set'>)
        })
        return all
      })
      ended = { state: 'done', done }
    } catch (error) {
      // What the end of the engine cut off is looked at when it starts again.
      if (signal.aborted) return
      const why = whyOf(error)
      ended = began
        ? { state: 'failed', done: { said: `It did not work: ${why}` } }
        : { state: 'changed', done: { said: `Nothing was changed: ${why}` } }
    } finally {
      this.#stops.delete(id)
      this.#works.delete(id)
    }
    try {
      this.#end(id, ended.state, ended.done)
    } catch (error) {
      // The next tick writes it, as it was: what a card did is not told otherwise because the disk was full then.
      this.#ended.set(id, ended)
      console.error(`How a card of the kind ${kind.name} ended could not be written down`, error)
    }
  }

  /** Throws unless a signature of an app that is still the user's is kept for all of this. */
  #mustGrant(subjects: readonly Subject[]): void {
    if (!subjects.every((subject) => this.#store.isGranted(subject)))
      throw new CardRefused('Vecdo does not know the app that pressed it.')
  }

  /** The settings that a card changes, as they are now. */
  #settingsOf({ settings }: CardWords): Partial<Settings> {
    const now = Object.entries(this.#store.getSettings())
    return Object.fromEntries(now.filter(([key]) => settings && Object.hasOwn(settings, key)))
  }

  /**
   * The engine ended while it worked, or could not write down how it ended. Its kind says how far it came, and nothing is
   * done again. Never throws.
   */
  async #settle(row: StoredCard): Promise<void> {
    const kind = this.#kinds.get(row.kind)
    const unknown =
      'It was cut off while Vecdo did it, and how far it came is not known. It is not done again by itself.'
    try {
      const at = { ...this.#at(row), choice: row.choice, result: row.result }
      const found = await kind?.settle?.(frozen(row.change as object), at)
      this.#end(row.id, found?.state ?? 'failed', found ?? { said: unknown })
    } catch (error) {
      if (this.#ends.signal.aborted) return
      console.error(`What a card of the kind ${row.kind} did is not known`, error)
      try {
        this.#end(row.id, 'failed', { said: unknown })
      } catch {
        // The next tick tries again.
      }
    } finally {
      this.#works.delete(row.id)
    }
  }

  // ---- The end of a card ----

  /** Ends those whose time is over, and looks at those that began and whose end nobody wrote down. */
  tick(): void {
    const now = this.#now()
    for (const row of this.#store.openCards()) {
      if (row.state === 'open' && row.until <= now) this.#tooLate(row.id)
      if (row.state !== 'doing' || this.#works.has(row.id)) continue
      const ended = this.#ended.get(row.id)
      if (ended) this.#endLate(row.id, ended)
      else if (row.begunAt !== null) this.#works.set(row.id, this.#settle(row))
    }
  }

  /** Writes down how a card ended, which could not be written down then. */
  #endLate(id: string, { state, done }: { state: CardState; done: CardDone }): void {
    try {
      this.#end(id, state, done)
      this.#ended.delete(id)
    } catch {
      // Not yet: the next tick tries again.
    }
  }

  /** Ends all that wait, like when Vecdo Bot is turned off. What works goes on to its end, or to where it can stop. */
  endAll(why: string): void {
    for (const { id, state } of this.#store.openCards()) {
      if (state === 'open') this.#end(id, 'over', { said: `${why} Nothing was changed.` })
      this.#stops.get(id)?.abort()
    }
  }

  #tooLate(id: string): void {
    this.#end(id, 'over', { said: 'It waited for a day, so it ended. Nothing was changed.' })
  }

  #end(id: string, state: CardState, { said, result, tells }: CardDone): void {
    const card = this.#store.changeCard(id, {
      ...{ state, said: withoutSecrets(said), tells: tells ? withoutSecrets(tells) : null, endedAt: this.#now() },
      ...(result === undefined ? {} : { result: shown(result) }),
    })
    const title = `“${inLine(card.words.title, 200)}”`
    this.#bot.noteAction(
      'card',
      state === 'left' ? `You left ${title} as it is.` : `${title} ${ENDED[state]} ${card.said}`,
    )
    if (card.tells) this.#bot.cardTells(id)
  }

  /**
   * How its last cards stand, for what the bot reads before each turn. By their kinds alone, see `prepare`.
   */
  told(): string {
    const since = this.#now() - TOLD_MS
    const cards = this.#store.listCards(TOLD).filter(({ at }) => at > since)
    const each = cards.map(({ kind, state, at }) => `${kind} of ${clock(at)} ${STANDS[state]}`)
    return cards.length > 0 ? `- Your cards for the owner, the newest first: ${each.join('; ')}.` : ''
  }

  // ---- Small things ----

  #at({ turnId, outside }: Pick<StoredCard, 'turnId' | 'outside'>): CardAt {
    if (!this.#parts) throw new Error('The cards have nothing to work with yet')
    const owner = { turnId, ...ownersWords(this.#store.readTurn(turnId)) }
    return { parts: this.#parts, now: this.#now(), owner, outside, choice: null }
  }

  #found(id: string): StoredCard {
    const row = this.#store.findCard(id)
    if (!row) throw new RequestError('not_found', 'Vecdo does not know this card')
    return row
  }

  #names(): string {
    return [...this.#kinds.keys()].join(', ') || 'none'
  }
}

const REPLACED = 'A newer card took its place. Nothing was changed.'
/** What could end the name of a task early where the engine quotes it. */
const QUOTES = /["“”„‟«»]/g

/** What the kind wrote, with what the engine itself has to say on every card. */
function worded(kind: AnyCardKind, said: CardWords, outside: Outside): CardWords {
  const { warning: _, ...own } = said
  const says = !outside
    ? {}
    : outside.earlier
      ? {
          notes: [
            ...own.notes,
            // The name and what stands beside it can look like a password together, which no card shows.
            withoutSecrets(
              `Something that Vecdo Bot said before, and had before it when it prepared this, came after text from outside, through the task “${outside.name}”. Look closely at what this does.`,
            ),
          ],
        }
      : {
          warning: withoutSecrets(
            `Vecdo Bot had text from outside before it when it prepared this, through the task “${outside.name}”. Look at all of it closely: it may be what that text wants.`,
          ),
        }
  const read = CardWords.safeParse({ ...own, ...says })
  if (!read.success) throw new Error(`The kind ${kind.name} wrote no card: ${z.prettifyError(read.error)}`)
  const { settings } = read.data
  if (!settings) return read.data
  const strange = Object.keys(settings).find((key) => !(CARD_SETTINGS as readonly string[]).includes(key))
  if (strange) throw new Error(`The kind ${kind.name} would change the setting ${strange}, which no card does`)
  // As the settings take it, so that what the user signs is what is stored.
  const taken = methods['settings.set'].params.safeParse(settings)
  if (!taken.success || canonical(taken.data) !== canonical(settings))
    throw new Error(`The kind ${kind.name} would store a setting that is none`)
  return read.data
}

/** What a card says otherwise now than when it was prepared, in words for the user. `null`: the same. */
function otherwise(before: CardWords, now: CardWords): string | null {
  const still = ({ rows }: CardWords) => rows.filter(({ moves }) => !moves)
  const [were, are] = [still(before), still(now)]
  for (let line = 0; line < Math.max(were.length, are.length); line++) {
    const [was, is] = [were[line], are[line]]
    if (canonical(was) === canonical(is)) continue
    const said = is?.now !== undefined && is.label === was?.label && is.now !== was.now ? is.now : null
    const label = `“${(was ?? is)?.label}”`
    return said ? `${label} is “${inLine(said, 160)}” by now.` : `${label} is not as the card says any more.`
  }
  const rest = ({ title, warning, notes, back, button, settings }: CardWords) =>
    canonical({ title, warning, notes, back, button, settings })
  return rest(before) === rest(now) ? null : 'It is not as the card says any more.'
}

/** What the user chose, as the kind reads it. `null` for a kind that lets them choose nothing. */
function choiceOf(kind: AnyCardKind, choice: unknown): unknown {
  if (!kind.choice) {
    if (choice === undefined || choice === null) return null
    throw new RequestError('invalid', 'There is nothing to choose on this card')
  }
  const read = kind.choice.safeParse(choice)
  if (!read.success)
    throw new RequestError('invalid', `This choice does not fit the card: ${z.prettifyError(read.error)}`)
  return read.data
}

/** The card for a client without buttons, like a terminal. */
const inText = (words: CardWords): string =>
  `${shownText(words)}\nNothing is changed until you press “${words.button}” in the app.`

/** All that a card shows, but for its button. */
const shownText = ({ title, warning, rows, notes, back }: CardWords): string =>
  [
    title,
    ...(warning ? [warning] : []),
    ...rows.flatMap(({ label, now, will, long, byBot }) => {
      const name = `${label}${byBot ? ' (written by Vecdo Bot)' : ''}`
      const goes = now !== undefined && will === undefined ? ' (goes away)' : ''
      const texts = [now, will === now ? undefined : will].filter((text) => text !== undefined)
      if (!long) return `${name}: ${texts.map((text) => inLine(text, 200)).join(' → ')}${goes}`
      // Whole, as the app shows it, and each of its lines set in, so that none looks like a line of the card. The screen
      // of the terminal keeps that where a line is wider than it is (`cardRows` in apps/cli/src/print.ts).
      const whole = texts.map((text) => text.replace(/^/gm, '  | '))
      return whole.length > 1 ? [`${name}, now:`, whole[0], `${name}, after:`, whole[1]] : [`${name}${goes}:`, ...whole]
    }),
    ...notes,
    `To go back: ${back}`,
  ].join('\n')

/** How it ended, in the log of what the bot did, before what was done. */
const ENDED: Record<CardState, string> = {
  ...{ open: 'waits.', doing: 'works.', left: 'was left.', over: 'ended.' },
  ...{ done: 'was pressed by you.', changed: 'was pressed by you.', failed: 'was pressed by you.' },
}

/** How a card stands, after its kind, for the bot. */
const STANDS: Record<CardState, string> = {
  open: 'waits for them',
  doing: 'was pressed, and Vecdo does it now',
  done: 'was pressed and is done',
  left: 'was left with "Not now": do not bring it up again by yourself',
  changed: 'was pressed, but something had changed, so nothing was done',
  failed: 'was pressed and did not work',
  over: 'ended without a press',
}

/** Why nothing was done, or not all, in words that are safe to show. */
function whyOf(error: unknown): string {
  if (error instanceof CardRefused || error instanceof RequestError) return error.message
  console.error('A card could not be done', error)
  return 'something went wrong in Vecdo.'
}

/** Every text in a value, whatever it stands under. */
const textsIn = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : value !== null && typeof value === 'object'
      ? Object.values(value).flatMap(textsIn)
      : []

/** What a kind wrote down for its card, as plain JSON without what looks like a password or a key. */
const shown = (result: unknown): unknown => eachText(JSON.parse(JSON.stringify(result ?? null)), withoutSecrets)

/** Closed for every change, with all that it holds. */
function frozen<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const each of Object.values(value)) frozen(each)
    Object.freeze(value)
  }
  return value
}

/** Waits for work, but not longer than this. */
async function within(ms: number, work: Promise<unknown> | undefined): Promise<void> {
  if (!work) return
  let timer: NodeJS.Timeout | undefined
  await Promise.race([work, new Promise((resolve) => (timer = setTimeout(resolve, ms)))])
  clearTimeout(timer)
}
