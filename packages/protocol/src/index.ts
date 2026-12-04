import { z } from 'zod'

export const APP = { name: 'Vecdo', id: 'vecdo' } as const

/** Raise this when an older client or engine would misread a message. */
export const PROTOCOL_VERSION = 1

// Clients create the ids, so a request that is repeated after a lost connection is not done twice.
const Id = z.uuid()

// ---- Events ----

/** What an agent can report during a turn, the same for every agent family. */
export const AgentEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('session.started'), nativeSessionId: z.string() }),
  z.object({ type: z.literal('text.delta'), text: z.string() }),
  z.object({ type: z.literal('tool.started'), id: z.string(), kind: z.string(), title: z.string() }),
  z.object({ type: z.literal('tool.finished'), id: z.string(), ok: z.boolean() }),
  z.object({ type: z.literal('turn.finished') }),
  z.object({
    type: z.literal('turn.failed'),
    reason: z.enum(['auth', 'model_unavailable', 'crashed', 'other']),
    message: z.string(),
  }),
])
export type AgentEvent = z.infer<typeof AgentEvent>

/** Agent events plus the ones only the engine writes. */
export const TurnEvent = z.discriminatedUnion('type', [
  ...AgentEvent.options,
  z.object({ type: z.literal('turn.started'), accountId: z.string(), model: z.string(), text: z.string() }),
  // "engine" means the engine was shut down or crashed while the turn was running.
  z.object({ type: z.literal('turn.stopped'), by: z.enum(['user', 'engine']) }),
])
export type TurnEvent = z.infer<typeof TurnEvent>

/** A stored event. `seq` starts at 1 in every chat and has no gaps. */
export const ChatEvent = z.object({
  chatId: Id,
  seq: z.int().positive(),
  turnId: Id,
  at: z.int(),
  event: TurnEvent,
})
export type ChatEvent = z.infer<typeof ChatEvent>

// ---- Objects ----

export const Chat = z.object({ id: Id, title: z.string(), createdAt: z.int() })
export type Chat = z.infer<typeof Chat>

export const Turn = z.object({
  id: Id,
  chatId: Id,
  accountId: z.string(),
  model: z.string(),
  text: z.string(),
  status: z.enum(['running', 'finished', 'failed', 'stopped']),
  createdAt: z.int(),
  endedAt: z.int().nullable(),
})
export type Turn = z.infer<typeof Turn>

/** Written by the engine to `engine.json` in its data folder. Readable by the owner only. */
export const EngineInfo = z.object({ url: z.string(), token: z.string(), pid: z.int() })
export type EngineInfo = z.infer<typeof EngineInfo>

// ---- Requests ----

export const methods = {
  /** Must be the first request on a connection. */
  hello: {
    params: z.object({ protocol: z.int(), token: z.string() }),
    result: z.object({ protocol: z.int() }),
  },
  'chat.create': { params: z.object({ id: Id, title: z.string().min(1).max(200) }), result: Chat },
  'chat.list': { params: z.object({}), result: z.array(Chat) },
  /** Sends every event after `afterSeq`, then keeps sending new ones. */
  'chat.watch': { params: z.object({ chatId: Id, afterSeq: z.int().min(0) }), result: z.object({}) },
  'turn.start': {
    params: z.object({ id: Id, chatId: Id, accountId: z.string(), model: z.string(), text: z.string().min(1) }),
    result: Turn,
  },
  'turn.stop': { params: z.object({ id: Id }), result: Turn },
} as const

export type Method = keyof typeof methods
export type Params<M extends Method> = z.infer<(typeof methods)[M]['params']>
export type Result<M extends Method> = z.infer<(typeof methods)[M]['result']>

// ---- Wire format: one JSON object per WebSocket message ----

export const ErrorCode = z.enum(['invalid', 'unauthorized', 'protocol_mismatch', 'not_found', 'busy', 'internal'])
export type ErrorCode = z.infer<typeof ErrorCode>

export const ClientMessage = z.object({ id: z.int(), method: z.string(), params: z.unknown() })
export type ClientMessage = z.infer<typeof ClientMessage>

export const ServerMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('result'), id: z.int(), result: z.unknown() }),
  z.object({ type: z.literal('error'), id: z.int(), code: ErrorCode, message: z.string() }),
  z.object({ type: z.literal('event'), event: ChatEvent }),
])
export type ServerMessage = z.infer<typeof ServerMessage>

/** An error that is safe to show to a client. */
export class RequestError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode, message: string) {
    super(message)
    this.name = 'RequestError'
    this.code = code
  }
}
