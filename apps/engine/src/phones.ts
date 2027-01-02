import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import {
  type Chat,
  type ChatEvent,
  type Device,
  PHONE_QUIET_MS,
  PHONE_TURNS,
  PHONE_VERSION,
  type PhoneBot,
  type PhoneCard,
  PhoneMessage,
  type PhoneMethod,
  type PhoneParams,
  PhoneRequest,
  type PhoneResult,
  type PhoneTask,
  phoneMethods,
  RequestError,
} from '@vecdo/protocol'
import { WebSocketServer } from 'ws'
import type { Devices } from './devices.ts'
import type { McpServers } from './mcp-servers.ts'
import { type IsAway, phoneBot, phoneCards, phoneEvent, phoneEvents, phoneTasks } from './phone-view.ts'
import type { Store } from './store.ts'
import type { VecdoBot } from './vecdo-bot.ts'

// The door of the user's phones, as the owner chose on 2026-12-23. A phone is lost more easily than a computer and
// calls from anywhere, so it never becomes a client of the engine: it has no key of `engine.json`, with which every
// project could be read, and there is no way from here to a request of the apps (`server.ts`). It says and hears only
// what `phone.ts` of the protocol has. Whoever has not proved a phone hears nothing at all.
//
// The door does not know how words travel (`Wire`): on this computer over a socket, which only the tests and the
// pretended phone of `pnpm phone:try` open. The released engine has no door yet.

/** How the words of one phone travel. */
export interface Wire {
  /** Sends one message, and says when it is on its way, also when it never will be. */
  send(text: string): Promise<void>
  /** How many bytes still wait to be sent. */
  waiting(): number
  /** Ends it. `why`: in a few words, for whoever calls. */
  close(why: string): void
}

/** The end of a wire at the engine: what a phone sent, and that it hung up. */
export interface Line {
  receive(text: string): void
  left(): void
}

/** How long the door waits for what. Shorter in tests. */
export interface PhoneDelays {
  /** How long a line may take to prove a phone, on a slow network too. */
  proveMs: number
  /** How long a phone may say nothing. */
  quietMs: number
  /** How long changes of the view gather before phones are told. */
  viewMs: number
}
const DELAYS: PhoneDelays = { proveMs: 10_000, quietMs: PHONE_QUIET_MS, viewMs: 1_000 }
/** How many may be trying to prove a phone at once. */
const MOST_STRANGERS = 16
/** More than the longest message to Vecdo Bot takes. */
const MOST_BYTES = 128 * 1024
/** A phone that falls this far behind is cut off. It calls again and goes on after its last event. */
const MOST_UNSENT_BYTES = 8 * 1024 * 1024
/** How long a line that was ended may take to hang up. */
const HANG_UP_MS = 2_000
const PAGE = 500

/** A refusal in words that are written for a phone. Those of the rest of the engine can name logins, see `#refused`. */
class PhoneRefused extends RequestError {}

const NOT_KNOWN = 'Your computer does not know this phone. Add it again on the computer.'
const HAS_SECRET = 'This has a secret in it that only your computer keeps. Take it out first.'
const BOT_IS_OFF = 'Vecdo Bot is off. Turn it on on your computer, in Settings › Vecdo Bot.'

/** The parts of the view, each as it is now. */
interface View {
  bot: PhoneBot
  cards: PhoneCard[]
  tasks: PhoneTask[]
  more: { cards: number; tasks: number }
}

interface Parts {
  store: Store
  devices: Devices
  bot: Pick<VecdoBot, 'is' | 'get' | 'say' | 'stop'>
  /** Knows the client secret of Gmail and Google Calendar, which no message may bring into a chat. */
  mcp: Pick<McpServers, 'hasClientSecret'>
  isAway: IsAway
}

export class Phones {
  readonly #parts: Parts
  readonly #delays: PhoneDelays
  readonly #lines = new Set<PhoneLine>()
  #telling: NodeJS.Timeout | null = null
  #closed = false

  constructor(parts: Parts, { proveMs, quietMs, viewMs }: Partial<PhoneDelays> = {}) {
    this.#parts = parts
    this.#delays = {
      proveMs: proveMs ?? DELAYS.proveMs,
      quietMs: quietMs ?? DELAYS.quietMs,
      viewMs: viewMs ?? DELAYS.viewMs,
    }
    const { store, devices, bot } = parts
    store.onEvent((event) => {
      if (this.#lines.size > 0 && bot.is(event.chatId)) for (const line of this.#lines) line.heard(event)
    })
    store.onDecision(() => this.#touch())
    store.onChange(() => this.#touch())
    // At once: a phone that the user removed hears nothing more.
    devices.onChange(() => {
      for (const line of this.#lines) line.stillKnown()
    })
  }

  /** A phone calls, or somebody else, which is not known before it proves itself. */
  open(wire: Wire): Line {
    const strangers = [...this.#lines].filter((line) => !line.isProven)
    // The one that takes longest, because a phone needs only a moment.
    if (strangers.length >= MOST_STRANGERS) strangers[0]?.close('Too many callers')
    const line = new PhoneLine(wire, this.#parts, {
      ...this.#delays,
      view: () => this.#view(),
      closed: () => void this.#lines.delete(line),
    })
    if (this.#closed) line.close('Vecdo is closing')
    else this.#lines.add(line)
    return line
  }

  close(): void {
    this.#closed = true
    if (this.#telling) clearTimeout(this.#telling)
    for (const line of [...this.#lines]) line.close('Vecdo is closing')
  }

  #view(): View {
    const { store, bot, isAway } = this.#parts
    const now = bot.get()
    const { cards, more } = phoneCards(store, isAway)
    const board = phoneTasks(now.board, isAway)
    const chat = now.chatId ? (store.findChat(now.chatId) ?? null) : null
    return { bot: phoneBot(now, chat), cards, tasks: board.tasks, more: { cards: more, tasks: board.more } }
  }

  /** Something changed: the phones that look are told how it is then, once for all that changed in a moment. */
  #touch(): void {
    if (this.#closed || this.#telling || ![...this.#lines].some((line) => line.isWatching)) return
    this.#telling = setTimeout(() => {
      this.#telling = null
      const watching = [...this.#lines].filter((line) => line.isWatching)
      if (this.#closed || watching.length === 0) return
      let view: View
      try {
        view = this.#view()
      } catch (error) {
        // Phones see it with the next change: nothing here may stop the engine.
        console.error('What phones see could not be made', error)
        return
      }
      for (const line of watching) line.look(view)
    }, this.#delays.viewMs)
    this.#telling.unref()
  }
}

type Handlers = { [M in PhoneMethod]: (params: PhoneParams<M>) => PhoneResult<M> | Promise<PhoneResult<M>> }

class PhoneLine implements Line {
  readonly #wire: Wire
  readonly #parts: Parts
  readonly #view: () => View
  readonly #ended: () => void
  readonly #handlers: Handlers
  readonly #quietMs: number
  /** Cuts the line off: when the proof takes too long, and then when the phone says nothing any more. */
  #timer: NodeJS.Timeout | undefined
  /** What the phone of this line signs, made for its hello and good for one try. */
  #challenge: string | null = null
  #phone: Device | null = null
  #closed = false
  #watching = false
  /** The chat whose events it gets, and whether it has all that were there already. */
  #chatId: string | null = null
  #live = false
  /** The number of the newest `#follow`: one that still sends old events ends when another began. */
  #follows = 0
  /** The newest event that this line went past, and the newest that the phone was told of. */
  #passed = 0
  #told = 0
  /** Each part of the view as the phone has it. */
  readonly #has = new Map<string, string>()

  constructor(
    wire: Wire,
    parts: Parts,
    { proveMs, quietMs, view, closed }: PhoneDelays & { view: () => View; closed: () => void },
  ) {
    this.#wire = wire
    this.#parts = parts
    this.#view = view
    this.#ended = closed
    this.#quietMs = quietMs
    this.#endAfter(proveMs, 'It took too long')
    const { store, devices, bot, mcp } = parts
    this.#handlers = {
      'phone.hello': ({ version }) => {
        if (this.#challenge !== null) throw new PhoneRefused('unauthorized', NOT_KNOWN)
        if (version !== PHONE_VERSION) {
          const older = version < PHONE_VERSION ? 'the app on this phone' : 'Vecdo on your computer'
          throw new PhoneRefused('protocol_mismatch', `Update ${older}: the two do not understand each other.`)
        }
        this.#challenge = devices.challenge()
        return { version: PHONE_VERSION, challenge: this.#challenge }
      },
      'phone.prove': (params) => {
        const phone = this.#challenge === null ? null : devices.provePhone(this.#challenge, params)
        if (!phone) throw new PhoneRefused('unauthorized', NOT_KNOWN)
        this.#phone = phone
        this.#endAfter(this.#quietMs, 'The phone is gone')
        return { name: phone.name }
      },
      'phone.watch': async ({ chatId, afterSeq }) => {
        this.#watching = true
        this.#live = false
        this.#has.clear()
        this.look(this.#view())
        await this.#follow(chatId, afterSeq)
        return {}
      },
      'phone.say': ({ id, text }) => {
        const { on, chatId } = bot.get()
        if (!on || !chatId) throw new PhoneRefused('invalid', BOT_IS_OFF)
        // Without the phone that says it, it would count as written in an app.
        if (!this.#phone) throw new PhoneRefused('unauthorized', NOT_KNOWN)
        // As for an app (server.ts), which this line never goes through.
        if (mcp.hasClientSecret(text)) throw new PhoneRefused('invalid', HAS_SECRET)
        bot.say({ id, chatId, text }, this.#phone)
        return {}
      },
      'phone.read': ({ seq }) => {
        const { chatId } = store.getBot()
        // What comes after the last event that a phone hears of is nothing that it could read.
        if (chatId && chatId === this.#chatId) store.readChat(chatId, seq >= this.#told ? this.#passed : seq)
        return {}
      },
      'phone.stop': ({ id }) => {
        if (!bot.get().on) throw new PhoneRefused('invalid', BOT_IS_OFF)
        bot.stop({ id })
        return {}
      },
      'phone.ping': () => ({}),
    }
  }

  get isProven(): boolean {
    return this.#phone !== null
  }

  get isWatching(): boolean {
    return this.#watching && !this.#closed
  }

  left(): void {
    if (this.#closed) return
    this.#closed = true
    this.#watching = false
    this.#live = false
    clearTimeout(this.#timer)
    this.#ended()
  }

  close(why: string): void {
    if (this.#closed) return
    this.left()
    this.#wire.close(why)
  }

  /** Cuts off a phone that the engine does not know any more, after telling it so. */
  stillKnown(): boolean {
    if (!this.#phone || this.#closed) return false
    if (this.#parts.devices.phone(this.#phone.id)) return true
    void this.#write({ type: 'removed' })
    this.close('This phone was removed')
    return false
  }

  receive(text: string): void {
    if (this.#closed) return
    if (this.isProven) this.#endAfter(this.#quietMs, 'The phone is gone')
    void this.#answer(text)
  }

  #endAfter(ms: number, why: string): void {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => this.close(why), ms)
    this.#timer.unref()
  }

  /** An event of the chat of Vecdo Bot that was stored now. */
  heard(event: ChatEvent): void {
    if (!this.#live || event.chatId !== this.#chatId) return
    this.#passed = event.seq
    const told = this.#made(() => phoneEvent(event))
    if (!told) return
    this.#told = told.seq
    void this.#send({ type: 'event', event: told })
  }

  /** Tells the phone what changed of the view since it was told last. */
  look(view: View): void {
    // The first chat of Vecdo Bot, which it got when the user turned it on while this phone looked.
    if (this.#live && (this.#botChat()?.id ?? null) !== this.#chatId) void this.#follow(null, 0)
    const changed: Partial<View> = {}
    for (const part of ['bot', 'cards', 'tasks', 'more'] as const) {
      const now = JSON.stringify(view[part])
      if (this.#has.get(part) === now) continue
      this.#has.set(part, now)
      Object.assign(changed, { [part]: view[part] })
    }
    if (Object.keys(changed).length > 0) void this.#send({ type: 'view', ...changed })
  }

  /** The chat of Vecdo Bot, `undefined` before it has one. */
  #botChat(): Chat | undefined {
    const { chatId } = this.#parts.store.getBot()
    return chatId ? this.#parts.store.findChat(chatId) : undefined
  }

  /**
   * What `work` makes for this phone. It runs while the engine stores an event, for which a phone must never stand in
   * the way: what cannot be made ends this line, and nothing else.
   */
  #made<T>(work: () => T): T | null {
    try {
      return work()
    } catch (error) {
      console.error('A phone could not be told what happened', error)
      this.close('Something went wrong')
      return null
    }
  }

  async #answer(text: string): Promise<void> {
    let request: PhoneRequest
    try {
      // Also where the wire has no limit of its own.
      if (text.length > MOST_BYTES) throw new Error('Too long')
      request = PhoneRequest.parse(JSON.parse(text))
    } catch {
      this.close('Not a valid message')
      return
    }
    const { id, method, params } = request
    try {
      const result = await this.#do(method, params)
      await this.#send({ type: 'result', id, result })
    } catch (error) {
      void this.#send({ type: 'error', id, ...this.#refused(method, error) })
      // One try, and whoever did not prove a phone with it calls again. At once, so that no second try comes in between.
      if (!this.isProven) this.close('No phone was proven')
    }
  }

  #do(method: string, params: unknown): unknown {
    const proves = method === 'phone.hello' || method === 'phone.prove'
    // Whoever has proved nothing learns nothing, also not what there is to ask.
    if (!this.isProven && !proves) throw new PhoneRefused('unauthorized', NOT_KNOWN)
    if (!Object.hasOwn(phoneMethods, method) || (this.isProven && proves)) {
      throw new PhoneRefused('invalid', 'A phone cannot ask this')
    }
    // Also when nobody told this line, like a phone that was not used for long.
    if (this.isProven && !this.stillKnown()) throw new PhoneRefused('unauthorized', NOT_KNOWN)
    const parsed = phoneMethods[method as PhoneMethod].params.safeParse(params)
    if (!parsed.success) throw new PhoneRefused('invalid', 'This message cannot be read')
    return (this.#handlers[method as PhoneMethod] as (params: unknown) => unknown)(parsed.data)
  }

  /** Why something was not done, without the words of the engine, which can name logins. */
  #refused(method: string, error: unknown): { code: string; message: string } {
    if (error instanceof PhoneRefused) return { code: error.code, message: error.message }
    const known = error instanceof RequestError
    if (!known) console.error(`${method} of a phone failed`, error)
    return { code: known ? error.code : 'internal', message: 'Vecdo cannot do this now. Look at it on your computer.' }
  }

  /** Sends the chat of Vecdo Bot after what the phone has, or its newest turns, and then what comes. */
  async #follow(chatId: string | null, afterSeq: number): Promise<void> {
    const { store } = this.#parts
    const follow = ++this.#follows
    this.#live = false
    const chat = this.#botChat()
    this.#chatId = chat?.id ?? null
    if (!chat) {
      // Its first chat is looked for with each view.
      this.#live = true
      void this.#send({ type: 'chat', chatId: null, after: 0 })
      return
    }
    const first = store.beforeTurns(chat.id, PHONE_TURNS)
    const goesOn = chatId === chat.id && afterSeq >= first && afterSeq <= chat.lastSeq
    let seq = goesOn ? afterSeq : first
    this.#passed = seq
    this.#told = seq
    void this.#send({ type: 'chat', chatId: chat.id, after: seq })
    for (;;) {
      // Asked again while the last page was sent: that one decides now.
      if (this.#closed || this.#follows !== follow) return
      const page = store.readEvents(chat.id, seq, PAGE)
      const last = page.at(-1)
      if (!last) {
        // No event can be added between the empty read above and this line, so none is missed or told twice.
        this.#live = true
        return
      }
      seq = last.seq
      this.#passed = seq
      const told = this.#made(() => phoneEvents(page)) ?? []
      this.#told = told.at(-1)?.seq ?? this.#told
      // Waits for a slow phone, so that a long chat does not fill the memory.
      await Promise.all(told.map((event) => this.#send({ type: 'event', event })))
    }
  }

  /** Tells the phone something, when the engine knows it at this moment. */
  async #send(message: PhoneMessage): Promise<void> {
    if (this.#closed || (this.#phone && !this.stillKnown())) return
    await this.#write(message)
  }

  async #write(message: PhoneMessage): Promise<void> {
    if (this.#wire.waiting() > MOST_UNSENT_BYTES) {
      this.close('Too far behind')
      return
    }
    // Written by its schema, so that nothing travels which the protocol does not name.
    const text = this.#made(() => JSON.stringify(PhoneMessage.parse(message)))
    if (text !== null) await this.#wire.send(text)
  }
}

/** A door for phones on this computer. */
export interface PhoneDoor {
  url: string
  close(): Promise<void>
}

/**
 * Opens the door on this computer, for tests and the pretended phone. `origins`: the pages that may call here. A page of
 * any other site that is open in a browser of this computer could call too, and a browser says of each where it is from.
 */
export async function openPhoneDoor(
  phones: Phones,
  { port = 0, origins = [] }: { port?: number; origins?: readonly string[] } = {},
): Promise<PhoneDoor> {
  const wss = new WebSocketServer({
    ...{ host: '127.0.0.1', port, path: '/phone', maxPayload: MOST_BYTES },
    verifyClient: ({ origin }: { origin?: string }) => !origin || origins.includes(origin),
  })
  await once(wss, 'listening')
  wss.on('connection', (socket) => {
    const line = phones.open({
      send: (text) => new Promise((resolve) => socket.send(text, () => resolve())),
      waiting: () => socket.bufferedAmount,
      close: (why) => {
        // After what was sent already. One that does not hang up by itself is not waited for.
        socket.close(1008, why)
        setTimeout(() => socket.terminate(), HANG_UP_MS).unref()
      },
    })
    socket.on('message', (data, isBinary) => line.receive(isBinary ? '' : String(data)))
    socket.on('close', () => line.left())
    socket.on('error', (error) => {
      console.error(`The line of a phone failed: ${error.message}`)
      socket.terminate()
    })
  })
  return {
    url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/phone`,
    async close() {
      const closed = once(wss, 'close')
      wss.close()
      for (const socket of wss.clients) socket.terminate()
      await closed
    },
  }
}
