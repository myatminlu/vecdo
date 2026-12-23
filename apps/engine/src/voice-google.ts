import { get as getPlain, type IncomingMessage } from 'node:http'
import { Agent, get } from 'node:https'
import type { VoiceEnd, VoiceKeyState } from '@vecdo/protocol'
import { WebSocket } from 'ws'

// All that Vecdo knows of Google's Live API, as its docs were on 2026-12-23: no other file has its words. Only the engine
// talks to Google, and only here, with the user's own key of Google AI Studio (AGENTS.md). The key goes in a header, never
// in an address, which a proxy or a log would keep, and never into an error: what Google says of a refusal may repeat what
// it refused, so nothing of it is logged, stored or shown.

/** Where Google listens. Another place only in tests, never from the environment: the key of the user goes there. */
export interface Google {
  /** The WebSocket of the Live API. */
  live: string
  /** The list of the models, which a key can read without a cost. */
  models: string
}

export const GOOGLE: Google = {
  live: 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
  models: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
}

/** Writes down what is said, in 88 languages, also Burmese and several in one sentence. */
const TRANSCRIBES = 'models/gemini-transcribe-live-1'
/** Hears, answers with a voice, and calls tools. */
const TALKS = 'models/gemini-live-1'

const SOUND = 'audio/pcm;rate=16000'
/** What waits to be sent for longer than this many bytes never arrives in time: about 20 seconds of sound. */
const MOST_UNSENT = 1024 * 1024
/** Nothing of Google is longer: a piece of a voice has some kilobytes. */
const LARGEST = 16 * 1024 * 1024
const CHECK_MS = 10_000

/** A tool that Google may call, with its parameters as a JSON schema. */
export interface Tool {
  name: string
  description: string
  parameters: { type: 'object'; properties: Record<string, object>; required?: string[] }
  /** Google says nothing until it has the answer, which comes at once. Else it talks and listens on meanwhile. */
  waits?: boolean
}

export interface ToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}

/** What Google says in one message. */
export interface Said {
  /** What it hears now, which the next one replaces. */
  hearing: string | null
  /** What it heard, for good. */
  heard: string | null
  /** The words of its own voice. */
  words: string | null
  /** Its voice, in base64. */
  sound: string[]
  /** The user spoke while its voice did, which stops. */
  hush: boolean
  /** It has said all to what it heard. */
  over: boolean
}

/** What comes over a line. After `closed` nothing comes any more. */
export interface Ear {
  /** Google listens. */
  open(): void
  said(said: Said): void
  calls?(calls: ToolCall[]): void
  /** With this a new line goes on where this one is now. */
  mark?(handle: string): void
  /** Google closes this line soon. */
  leaving?(): void
  /** The line is gone, but not by `close`. */
  closed(why: VoiceEnd): void
}

/** What is sent to Google. All of it does nothing once the line is closed. */
export interface Line {
  /** The user begins to speak, and has said all: only where they press a button for it (`transcribing`). */
  begin(): void
  end(): void
  sound(data: string): void
  /** Words instead of a voice, like what happened meanwhile. */
  text(words: string): void
  /**
   * What came of a call. `quiet`: Google knows it, and says nothing about it. `more`: this is not all, another answer to
   * the same call comes, which only one that does not wait (`Tool.waits`) can have.
   */
  answer(answers: { call: ToolCall; result: string; quiet?: boolean; more?: boolean }[]): void
  /** Calls `then` once Google has all that was sent before: never when the line is gone, and late when it is slow. */
  reached(then: () => void): void
  close(): void
}

/** Opens a line to Google. */
export type Dial = (setup: object, ear: Ear) => Line

/**
 * One turn that begins and ends with the button. `tidy`: Google also leaves out "um" and what was taken back, and does to
 * the text what is said about it, which is then all of the text and not a piece of it. Never with a text to change
 * (`sourceText`): what is in the message box already stays as it is.
 */
export const transcribing = ({ tidy, names }: { tidy: boolean; names: string[] }): object => ({
  model: TRANSCRIBES,
  generationConfig: { responseModalities: ['TEXT'] },
  realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
  inputAudioTranscription: {
    mode: tidy ? 'SMART' : 'VERBATIM',
    languageCodes: [],
    ...(names.length > 0 ? { customVocabulary: names } : {}),
  },
})

/** A conversation, in which Google itself hears when the user begins and stops. `after`: goes on where another was. */
export const talking = ({
  instructions,
  tools,
  names,
  after,
}: {
  instructions: string
  tools: Tool[]
  names: string[]
  after: string | null
}): object => ({
  model: TALKS,
  generationConfig: { responseModalities: ['AUDIO'] },
  systemInstruction: { parts: [{ text: instructions }] },
  tools: [
    {
      functionDeclarations: tools.map(({ waits = false, ...tool }) => ({
        ...tool,
        behavior: waits ? 'BLOCKING' : 'NON_BLOCKING',
      })),
    },
  ],
  inputAudioTranscription: names.length > 0 ? { customVocabulary: names } : {},
  outputAudioTranscription: {},
  // Without it a conversation ends after 15 minutes.
  contextWindowCompression: { slidingWindow: {} },
  sessionResumption: after === null ? {} : { handle: after },
})

/**
 * The way to the web: through the proxy of the environment, which the CLIs use too and `ws` does not know by itself. One
 * that nobody can read is no reason to stop the engine: then it is the way without one.
 */
function wayOut(): Agent {
  try {
    return new Agent({ proxyEnv: process.env })
  } catch {
    return new Agent()
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown): string | null =>
  isObject(value) ? (typeof value.text === 'string' ? value.text : '') : null

function readSaid(content: Record<string, unknown>): Said {
  const turn = content.modelTurn
  const parts = isObject(turn) && Array.isArray(turn.parts) ? turn.parts : []
  return {
    hearing: textOf(content.interimInputTranscription),
    // One without a text is empty, like after "delete everything".
    heard: textOf(content.inputTranscription),
    words: textOf(content.outputTranscription),
    sound: parts.flatMap((part) =>
      isObject(part) && isObject(part.inlineData) && typeof part.inlineData.data === 'string'
        ? [part.inlineData.data]
        : [],
    ),
    hush: content.interrupted === true,
    over: content.generationComplete === true || content.turnComplete === true,
  }
}

function readCalls(call: Record<string, unknown>): ToolCall[] {
  const calls = Array.isArray(call.functionCalls) ? call.functionCalls : []
  return calls.flatMap((one) =>
    isObject(one) && typeof one.id === 'string' && typeof one.name === 'string'
      ? [{ id: one.id, name: one.name, args: isObject(one.args) ? one.args : {} }]
      : [],
  )
}

/**
 * Why Google closed a line, from the code and the reason that it gives. It has few codes for many reasons, so its words
 * decide, and a sentence that is not known is `other`, never a guess at the user's key.
 */
export function whyClosed(code: number, reason: string): VoiceEnd {
  if (/location|region|country/i.test(reason)) return 'region'
  if (/quota|exhausted|rate.?limit|billing|\b429\b/i.test(reason)) return 'quota'
  if (/api.?key|credential|unregistered caller|permission|unauthenticated|unauthorized/i.test(reason)) return 'key'
  if (/inactiv/i.test(reason)) return 'quiet'
  if (/duration|deadline|session.*(?:expired|limit|long)/i.test(reason)) return 'long'
  if (code === 1000 || code === 1001 || code === 1005) return 'other'
  return code === 1006 ? 'network' : 'other'
}

/** What an answer without a WebSocket means. */
function whyRefused(status: number): VoiceEnd {
  if (status === 401 || status === 403) return 'key'
  return status === 429 ? 'quota' : status === 502 || status === 503 || status === 504 ? 'network' : 'other'
}

/** Opens lines with this key. `openMs`: how long Google may take until it listens. */
export function dialer(key: string, google: Google, openMs: number): Dial {
  return (setup, ear) => {
    const socket = new WebSocket(google.live, {
      headers: { 'x-goog-api-key': key },
      ...(google.live.startsWith('wss:') ? { agent: wayOut() } : {}),
      ...{ handshakeTimeout: openMs, maxPayload: LARGEST, perMessageDeflate: false, followRedirects: false },
    })
    let listens = false
    let gone = false
    /** Who waits for the answer to which ping: Google has got all that was sent before one that it answers. */
    let pings = 0
    let waiting: { ping: number; then: () => void }[] = []
    const over = (why: VoiceEnd | null) => {
      if (gone) return
      gone = true
      clearTimeout(opening)
      if (socket.readyState === socket.OPEN) {
        socket.close(1000)
        // One that does not say goodbye is cut off.
        setTimeout(() => socket.terminate(), 2_000).unref()
      } else if (socket.readyState !== socket.CLOSED) socket.terminate()
      if (why) ear.closed(why)
    }
    const opening = setTimeout(() => over('network'), openMs)
    const send = (message: object) => {
      if (gone || !listens) return
      if (socket.bufferedAmount > MOST_UNSENT) return void over('network')
      socket.send(JSON.stringify(message))
    }
    socket.on('open', () => socket.send(JSON.stringify({ setup })))
    // Also before the WebSocket is there, like without the internet: `close` comes after it, with 1006.
    socket.on('error', () => {})
    socket.on('unexpected-response', (request, response) => {
      request.destroy()
      over(whyRefused(response.statusCode ?? 0))
    })
    socket.on('close', (code, reason) => over(whyClosed(code, String(reason))))
    socket.on('pong', (data) => {
      // One answer may be for several.
      const answered = Number(String(data))
      const reached = gone ? [] : waiting.filter(({ ping }) => ping <= answered)
      waiting = waiting.filter(({ ping }) => ping > answered)
      for (const { then } of reached) then()
    })
    socket.on('message', (data) => {
      if (gone) return
      let message: unknown
      try {
        message = JSON.parse(String(data))
      } catch {
        return
      }
      if (!isObject(message)) return
      if (isObject(message.setupComplete) && !listens) {
        listens = true
        clearTimeout(opening)
        ear.open()
      }
      if (isObject(message.serverContent)) ear.said(readSaid(message.serverContent))
      if (isObject(message.toolCall)) ear.calls?.(readCalls(message.toolCall))
      const mark = message.sessionResumptionUpdate
      if (isObject(mark) && mark.resumable === true && typeof mark.newHandle === 'string') ear.mark?.(mark.newHandle)
      if (isObject(message.goAway)) ear.leaving?.()
    })
    return {
      begin: () => send({ realtimeInput: { activityStart: {} } }),
      end: () => send({ realtimeInput: { activityEnd: {} } }),
      sound: (data) => send({ realtimeInput: { audio: { data, mimeType: SOUND } } }),
      text: (text) => send({ realtimeInput: { text } }),
      answer: (answers) =>
        send({
          toolResponse: {
            functionResponses: answers.map(({ call: { id, name }, result, quiet, more }) => ({
              ...{ id, name, response: { result } },
              ...(more ? { willContinue: true } : {}),
              ...(quiet ? { scheduling: 'SILENT' } : {}),
            })),
          },
        }),
      reached: (then) => {
        if (gone || !listens) return
        waiting.push({ ping: ++pings, then })
        socket.ping(String(pings))
      },
      close: () => over(null),
    }
  }
}

/** What Google answers to a request that costs nothing, or `null` when nobody answers. */
function ask(key: string, address: string): Promise<{ status: number; body: string } | null> {
  return new Promise((resolve) => {
    const headers = { 'x-goog-api-key': key }
    const options = { headers, timeout: CHECK_MS }
    const heard = (response: IncomingMessage) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (piece: string) => {
        if (body.length < 20_000) body += piece
      })
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }))
      response.on('error', () => resolve(null))
    }
    const request = address.startsWith('https:')
      ? get(address, { ...options, agent: wayOut() }, heard)
      : getPlain(address, options, heard)
    request.on('timeout', () => request.destroy())
    request.on('error', () => resolve(null))
  })
}

const REFUSED = (why: string): VoiceKeyState => ({ state: 'refused', why })
const UNKNOWN = (why: string): VoiceKeyState => ({ state: 'unknown', why })

/**
 * Asks Google whether it knows a key, with the list of its models, which costs nothing. A key that was just made may take
 * up to a minute until Google knows it, so one that it does not know is asked again after each of `again`.
 */
export async function checkKey(key: string, google: Google, again: readonly number[]): Promise<VoiceKeyState> {
  const said = await ask(key, google.models)
  if (!said) return UNKNOWN('Google cannot be reached now, so nobody knows yet whether this key works.')
  const { status, body } = said
  if (status >= 200 && status < 300) return { state: 'works', why: null }
  if (/location is not supported|FAILED_PRECONDITION/i.test(body)) {
    return UNKNOWN('Google does not offer Gemini where this computer is connected to the internet.')
  }
  if (status === 401) {
    const [wait, ...rest] = again
    if (wait === undefined) {
      return REFUSED('Google does not know this key. One that was just made can take a minute: try it again then.')
    }
    await new Promise((resolve) => setTimeout(resolve, wait))
    return checkKey(key, google, rest)
  }
  if (status === 400) return REFUSED('Google does not know this key.')
  if (status === 403) return REFUSED('This key may not use Gemini. Make a new one in Google AI Studio.')
  // It knows the key, but not how much more of it.
  if (status === 429) return { state: 'works', why: 'Its limit at Google is used up for now.' }
  return UNKNOWN(`Google could not say whether this key works (${status}).`)
}
