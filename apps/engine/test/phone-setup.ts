import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import type { EngineClient } from '@vecdo/client'
import {
  PHONE_VERSION,
  PhoneMessage,
  type PhoneMethod,
  type PhoneNews,
  type PhoneParams,
  type PhoneResult,
  phoneText,
} from '@vecdo/protocol'
import { expect, onTestFinished, vi } from 'vitest'
import { WebSocket } from 'ws'
import { HUB_NAME, toolTitle } from '../src/hub.ts'
import { PATIENTLY, type Script, setup, type World } from './vecdo-bot-setup.ts'

// A phone of the user and what calls at its door (`phones.ts`), word by word as it goes over the wire, so that a test
// can also send what no client of Vecdo would.

/** A phone with a key of its own, which signs like the hardware of a phone does: P-256, 64 bytes. */
export function makePhone(name = 'Pixel') {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return {
    ...{ id: randomUUID() as string, name, privateKey },
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    sign: (text: string) =>
      sign('sha256', Buffer.from(text), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64'),
  }
}
export type TestPhone = ReturnType<typeof makePhone>

/** The user adds the phone in their app. */
export const addPhone = (app: EngineClient, { id, name, publicKey }: TestPhone) =>
  app.request('device.add', { id, kind: 'phone', name, publicKey, tied: true })

type Heard<T extends PhoneMessage['type']> = Extract<PhoneMessage, { type: T }>

/** A line to the door, on which nobody has said anything yet. */
export async function call(url: string | null, { origin }: { origin?: string } = {}) {
  if (!url) throw new Error('This engine has no door for phones')
  const socket = new WebSocket(url, origin ? { origin } : {})
  onTestFinished(() => socket.terminate())
  /** Everything that came, as it came. */
  const frames: string[] = []
  const heard: PhoneMessage[] = []
  const waiting = new Map<number, (message: Heard<'result' | 'error'>) => void>()
  let hungUp: string | null = null
  const closed = new Promise<string>((resolve) => {
    socket.on('close', (_, why) => {
      hungUp = String(why)
      resolve(hungUp)
    })
  })
  socket.on('message', (data) => {
    frames.push(String(data))
    const message = PhoneMessage.parse(JSON.parse(String(data)))
    heard.push(message)
    if (message.type === 'result' || message.type === 'error') waiting.get(message.id)?.(message)
  })
  await once(socket, 'open')
  let next = 1
  /** What the door says to any request, also one that no phone has. */
  const say = async (method: string, params: unknown = {}) => {
    const id = next++
    const said = new Promise<Heard<'result' | 'error'>>((resolve) => waiting.set(id, resolve))
    socket.send(JSON.stringify({ id, method, params }))
    const answer = await Promise.race([said, closed])
    if (typeof answer === 'string') throw new Error(`Cut off: ${answer}`)
    return answer
  }
  /** Asks what a phone can ask. An answer that is no result is an error here. */
  const ask = async <M extends PhoneMethod>(method: M, params: PhoneParams<M>): Promise<PhoneResult<M>> => {
    const answer = await say(method, params)
    if (answer.type === 'error') throw new Error(`${answer.code}: ${answer.message}`)
    return answer.result as PhoneResult<M>
  }
  const hello = () => ask('phone.hello', { version: PHONE_VERSION })
  const prove = async (phone: TestPhone) => {
    const { challenge } = await hello()
    return ask('phone.prove', { id: phone.id, signature: phone.sign(phoneText(phone.id, challenge)) })
  }
  /** What came of one kind. */
  const of = <T extends PhoneMessage['type']>(type: T) =>
    heard.filter((message): message is Heard<T> => message.type === type)
  return {
    ...{ socket, frames, heard, say, ask, hello, prove, of, closed },
    /** What it was told of the chat since the chat began last on this line. */
    news: () => {
      const from = heard.findLastIndex(({ type }) => type === 'chat')
      return heard.slice(from + 1).flatMap((message) => (message.type === 'event' ? [message.event] : []))
    },
    /** Each part of the view as this line was told it last. */
    view: () => Object.assign({}, ...of('view').map(({ type: _, ...parts }) => parts)) as Omit<Heard<'view'>, 'type'>,
    hungUp: () => hungUp,
  }
}
export type PhoneCall = Awaited<ReturnType<typeof call>>

/** What opens the door of an engine for the phones of a test. */
export const DOOR = { phones: { viewMs: 20 } }

/** Vecdo Bot with a phone of its owner, see `vecdo-bot-setup.ts`. */
export const botWithPhone = async (options: Parameters<typeof setup>[0] = {}) =>
  withPhone(await setup({ ...DOOR, ...options }))

/** The same with a world of another test, whose engine has the `DOOR`. */
export async function withPhone<W extends World>(world: W) {
  const phone = makePhone('Pixel')
  await addPhone(world.client(), phone)
  /** The phone calls, and looks from the event on that it has already. */
  const comes = async ({ chatId = null, afterSeq = 0 }: { chatId?: string | null; afterSeq?: number } = {}) => {
    const line = await call(world.engine().phoneUrl)
    await line.prove(phone)
    await line.ask('phone.watch', { chatId, afterSeq })
    return line
  }
  return { ...world, phone, comes }
}

export const kindsOf = (news: { event: PhoneNews }[]) => news.map(({ event }) => event.type)
const slashed = (text: string) => text.replace(/\\+/g, '/')
/** Whether frames name something, also a path of Windows, in which JSON writes two \ in the place of each. */
export const tells = (frames: readonly string[], what: string) => slashed(frames.join('\n')).includes(slashed(what))
/** All that the bot said on this line since the chat began. */
export const answerOf = (line: PhoneCall) =>
  line
    .news()
    .map(({ event }) => (event.type === 'text' ? event.text : ''))
    .join('')
/** Waits until so many turns of the bot have ended. */
export const ends = (line: PhoneCall, times: number) =>
  vi.waitFor(() => expect(kindsOf(line.news()).filter((kind) => kind === 'ended')).toHaveLength(times), PATIENTLY)
/** Waits until the phone sees this of the view. */
export const sees = (line: PhoneCall, view: object) =>
  vi.waitFor(() => expect(line.view()).toMatchObject(view), PATIENTLY)

/** The bot thinks, looks at a task and answers in two parts. */
export const looksAndAnswers: Script = async function* () {
  yield { type: 'thinking', text: 'What does the owner want?' }
  yield { type: 'tool.started', id: 'one', kind: 'other', title: toolTitle(HUB_NAME, 'read_task') }
  yield { type: 'tool.finished', id: 'one', ok: true }
  yield { type: 'text.delta', text: 'All is ' }
  yield { type: 'text.delta', text: 'well.' }
  yield { type: 'turn.finished' }
}
