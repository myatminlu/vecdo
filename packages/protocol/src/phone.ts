import { z } from 'zod'

// What a phone of the user says and hears, as the owner chose on 2026-12-23: the chat of Vecdo Bot, what waits for the
// user, how the tasks stand, and the button that stops the bot. It is a protocol of its own and not some requests of an
// app: those carry more than a phone may have, like logins, folders and settings, and they grow with every version of
// Vecdo, while a phone is updated later than the computer. What is not in here a phone cannot ask, and is never told.
//
// Every word that says a kind or a state is open: a phone that does not know one shows it as it is or leaves it out,
// so that a newer engine never breaks an older phone.

const Id = z.uuid()

/** Raise this when an older phone or engine would misread a message. The two are updated apart from each other. */
export const PHONE_VERSION = 1
/** A phone that was not used for so many days is forgotten, so that one in a drawer, or a lost one, ends by itself. */
export const PHONE_DAYS = 30
/** The longest message that a phone sends to Vecdo Bot, in letters. */
export const PHONE_LETTERS = 20_000
/** With how many of its newest turns the chat begins on a phone. */
export const PHONE_TURNS = 20
/** A line on which a phone says nothing for so long is cut off: it is out of reach, or sleeps. It calls again. */
export const PHONE_QUIET_MS = 90_000

/**
 * What a phone signs to prove itself: the engine made `challenge` for this line alone. No app and no terminal signs
 * words that begin like this, so none of their signatures ever counts as one of a phone, nor the other way around.
 */
export const phoneText = (phoneId: string, challenge: string) =>
  ['vecdo phone 1', 'prove', phoneId, challenge].join('\n')

// ---- What a phone asks ----

/**
 * All that a phone can ask. The first two in this order, before anything else: until then it hears nothing. Whoever
 * says something else first is cut off.
 */
export const phoneMethods = {
  'phone.hello': {
    params: z.strictObject({ version: z.int() }),
    result: z.object({ version: z.int(), challenge: z.string() }),
  },
  /**
   * Proves the phone of this line, with its signature over `phoneText`: the 64 bytes of P-256 with SHA-256, in base64.
   * One try for each line, and the same refusal for a phone that the engine does not know and for a wrong signature.
   * `name`: how the user called this phone on the computer.
   */
  'phone.prove': {
    params: z.strictObject({ id: Id, signature: z.string().min(1).max(200) }),
    result: z.object({ name: z.string() }),
  },
  /**
   * From now on sends the `view` and the chat of Vecdo Bot, each again when it changes. The chat goes on after
   * `afterSeq`, the last event of `chatId` that this phone has, or begins with its newest turns: the message `chat`
   * says which. The answer comes after what was there already.
   */
  'phone.watch': {
    params: z.strictObject({ chatId: Id.nullable(), afterSeq: z.int().min(0) }),
    result: z.object({}),
  },
  /**
   * Writes to Vecdo Bot. The same `id` is never written twice, so that a phone sends it again after a lost connection.
   * It says nothing of a login or a model, because the engine chooses those.
   */
  'phone.say': {
    params: z.strictObject({ id: Id, text: z.string().trim().min(1).max(PHONE_LETTERS) }),
    result: z.object({}),
  },
  /** The user has read the chat up to here, so that no other app of theirs shows it as new. */
  'phone.read': { params: z.strictObject({ seq: z.int().min(0) }), result: z.object({}) },
  /**
   * The one button: Vecdo Bot and all that it started stops. Going on again is said on the computer. The same `id` is
   * one press, also when it comes again after a lost connection.
   */
  'phone.stop': { params: z.strictObject({ id: Id }), result: z.object({}) },
  /**
   * Only for the answer: so a phone finds out that a line is dead, before the user trusts what stands on its screen, and
   * the engine that the phone is still there.
   */
  'phone.ping': { params: z.strictObject({}), result: z.object({}) },
} as const

export type PhoneMethod = keyof typeof phoneMethods
export type PhoneParams<M extends PhoneMethod> = z.infer<(typeof phoneMethods)[M]['params']>
export type PhoneResult<M extends PhoneMethod> = z.infer<(typeof phoneMethods)[M]['result']>

/** One message of a phone. */
export const PhoneRequest = z.strictObject({ id: z.int(), method: z.string().max(100), params: z.unknown() })
export type PhoneRequest = z.infer<typeof PhoneRequest>

// ---- What a phone hears ----

/** How Vecdo Bot stands, without its logins, its limits and its settings. */
export const PhoneBot = z.object({
  on: z.boolean(),
  working: z.boolean(),
  /** The user stopped it, with how many of its tasks are paused by that until now: each ends its step first. */
  stopped: z.object({ at: z.int(), tasks: z.int().min(0) }).nullable(),
  /** It is on, but no login of it can work now. Which and why is said on the computer. */
  stuck: z.boolean(),
  /** Up to which event of its chat the user has read, on any device. */
  readSeq: z.int().min(0),
})
export type PhoneBot = z.infer<typeof PhoneBot>

/** A question or a permission that waits for the user, whoever leads its task. A phone reads it; it answers none yet. */
export const PhoneCard = z.object({
  id: Id,
  task: z.string(),
  project: z.string(),
  /** Like "question" or "push", the category of the decision. */
  kind: z.string(),
  title: z.string(),
  /** The whole command of a permission. */
  detail: z.string().nullable(),
  /** The command is longer than a phone is told, so this is only its beginning. */
  cut: z.boolean(),
  /** What else the same command does, which its answer allows too. */
  also: z.array(z.string()),
  /** What the agent says that the command does, in its own words. */
  about: z.string().nullable(),
  /** What the answer brings about, and whether Vecdo keeps what goes, both as the engine knows it. */
  consequence: z.string().nullable(),
  backup: z.string().nullable(),
  /** What of it only the computer says, like which login it is about. */
  rest: z.string().nullable(),
  options: z.array(z.object({ label: z.string(), description: z.string().nullable() })),
  at: z.int(),
})
export type PhoneCard = z.infer<typeof PhoneCard>

/** A task in a line. */
export const PhoneTask = z.object({
  id: Id,
  name: z.string(),
  project: z.string(),
  /**
   * How it stands, like "running" or "waiting", in the words for the status of a chat. "lined": it goes on by itself at its
   * turn. "asks": it waits for Vecdo Bot, and not for the user. "looks": the Decider looks at what it asks first.
   * "watching": for something that nobody has to do. "holds": for something that does not come by itself either. "problem":
   * its turn ended well, and something else stopped it, like a check that failed.
   */
  status: z.string(),
  /** Vecdo Bot leads it. */
  led: z.boolean(),
  at: z.int(),
})
export type PhoneTask = z.infer<typeof PhoneTask>

/** What happened in the chat of Vecdo Bot, as much as a phone shows of it. */
export const PhoneNews = z.discriminatedUnion('type', [
  /**
   * The user wrote this, here or on another device. It begins a turn when `id` is the id of the turn; else the bot was
   * at work and takes it in. `files`: how many files and folders came with it. `phone`: the name of the phone it was
   * written on.
   */
  z.object({
    type: z.literal('said'),
    id: Id,
    text: z.string(),
    files: z.int().min(0),
    phone: z.string().nullable(),
  }),
  /** Vecdo woke the bot, which begins a turn: why, in a line of Vecdo. */
  z.object({ type: z.literal('woke'), line: z.string() }),
  /** Vecdo tells the user something here, like that a project which they handed to the bot is theirs again. */
  z.object({ type: z.literal('note'), line: z.string() }),
  /** The bot has taken in what the user wrote while it worked. */
  z.object({ type: z.literal('read'), id: Id }),
  /** More of what the bot answers. */
  z.object({ type: z.literal('text'), text: z.string() }),
  /** It uses one of its tools, like "new_task", and then whether that worked. */
  z.object({ type: z.literal('step'), id: z.string(), tool: z.string() }),
  z.object({ type: z.literal('stepped'), id: z.string(), ok: z.boolean() }),
  /** Something stands here that the user sees and presses only on the computer, like the card of "Hand over". */
  z.object({ type: z.literal('elsewhere'), what: z.string() }),
  /** The turn ended: `finished`, `failed`, `stopped`, `paused`. `why`: of a failure, its kind, like "limit". */
  z.object({ type: z.literal('ended'), how: z.string(), why: z.string().nullable() }),
])
export type PhoneNews = z.infer<typeof PhoneNews>

/**
 * An event of the chat of Vecdo Bot. `seq` only grows here, but with gaps: a phone is not told of every event, and
 * words that follow each other come as one, with the number of the last of them.
 */
export const PhoneEvent = z.object({
  seq: z.int().positive(),
  turnId: Id,
  at: z.int(),
  event: PhoneNews,
})
export type PhoneEvent = z.infer<typeof PhoneEvent>

/** One message to a phone. */
export const PhoneMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('result'), id: z.int(), result: z.unknown() }),
  z.object({ type: z.literal('error'), id: z.int(), code: z.string(), message: z.string() }),
  /** Each part as it is now, and only those that changed since the last time. */
  z.object({
    type: z.literal('view'),
    bot: PhoneBot.optional(),
    cards: z.array(PhoneCard).optional(),
    tasks: z.array(PhoneTask).optional(),
    /** How many more cards and tasks there are than a phone is told. */
    more: z.object({ cards: z.int().min(0), tasks: z.int().min(0) }).optional(),
  }),
  /**
   * The events that follow are of this chat and come after `after`. When a phone has others than up to there, it begins
   * anew. `null`: Vecdo Bot was never turned on.
   */
  z.object({ type: z.literal('chat'), chatId: Id.nullable(), after: z.int().min(0) }),
  z.object({ type: z.literal('event'), event: PhoneEvent }),
  /** The user removed this phone, or it is forgotten: it hears nothing more and deletes what it has. */
  z.object({ type: z.literal('removed') }),
])
export type PhoneMessage = z.infer<typeof PhoneMessage>
