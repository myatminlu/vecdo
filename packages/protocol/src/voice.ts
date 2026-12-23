import { z } from 'zod'

// Voice, as the owner decided on 2026-12-23: the user speaks into a message box, or talks with Vecdo about the tasks.
// Only the engine talks to Google, with the user's own key of Google AI Studio, and only while the microphone is on.
// What is said there comes to the one client that opened the microphone, and no sound is ever stored.

const Id = z.uuid()

/**
 * `dictate`: what the user says becomes text in a message box, which they read and send themselves. `talk`: a
 * conversation about the tasks, in which a voice answers and does what can be undone after it showed it (`VoiceAction`).
 */
export const VoiceKind = z.enum(['dictate', 'talk'])
export type VoiceKind = z.infer<typeof VoiceKind>

/** How long Talk shows what it is about to do, in seconds. */
export const VOICE_WAITS = [5, 10] as const

/** Settings › Voice and spelling. What Talk may do by itself is part of it, so only a device of the user changes it. */
export const VoiceSettings = z.object({
  /** The button that writes what the user says. */
  dictate: z.boolean(),
  /** The button that talks about the tasks and leads them. */
  talk: z.boolean(),
  /**
   * Leaves out "um" and what was taken back while speaking. `false`: every word as it was said. Off at first: Google then
   * also does to the text what is said about it, and what is dictated here is often just that, for an agent: "make it
   * shorter" would be done to the words before it, and never reach the agent.
   */
  tidy: z.boolean(),
  /**
   * How many seconds the exact words are on the screen before Talk does something that can be undone, like sending a
   * message. `null`: it never does, and waits until the user presses Send.
   */
  wait: z.union([z.literal(5), z.literal(10)]).nullable(),
  /** Gives Google the names of the projects and tasks, so that it hears them right. */
  names: z.boolean(),
  /** How long the microphone may be open in a day, in minutes. `null`: no limit. */
  minutesADay: z.int().min(1).max(1_440).nullable(),
})
export type VoiceSettings = z.infer<typeof VoiceSettings>

export const VOICE_DEFAULTS: VoiceSettings = {
  ...{ dictate: true, talk: true, tidy: false, wait: 5, names: true, minutesADay: 60 },
}

/** The microphone closes after this long without a word. */
export const VOICE_QUIET_SECONDS = 30

/** 100 ms of sound, as it goes to the engine: 16,000 samples a second, 16 bits, one channel. */
export const VOICE_RATE = 16_000
/** The sound of the voice that answers: 24,000 samples a second, 16 bits, one channel. */
export const VOICE_ANSWER_RATE = 24_000

/**
 * What Google says of a key, asked with a request that costs nothing. `refused`: it is no key, or not for this.
 * `unknown`: Google could not be asked, like without the internet, so the key may be right.
 */
export const VoiceKeyState = z.object({
  state: z.enum(['none', 'works', 'refused', 'unknown']),
  /** Why, for the user. Never the key. */
  why: z.string().nullable(),
})
export type VoiceKeyState = z.infer<typeof VoiceKeyState>

/** Where the user is in the app, so that "this task" means the one on the screen. */
export const VoiceHere = z.object({
  /** The task on the screen. */
  workspaceId: Id.nullable(),
  /** The project of the screen. */
  projectId: Id.nullable(),
  /** With which login and model the app would start a new task now, as the user chose it. `null`: with none. */
  start: z.object({ accountId: Id, model: z.string().min(1), effort: z.string().nullable() }).nullable(),
})
export type VoiceHere = z.infer<typeof VoiceHere>

/**
 * Something that Talk wants to do. The user sees it first, with the exact words, and it is done only after that: by
 * itself after some seconds, or with a click. Never an answer of the user, but for `answer`, which only their click sends.
 */
export const VoiceAction = z.object({
  id: Id,
  /** A new task, a message to one, stopping what one does, or the answer to what an agent asks. */
  what: z.enum(['new', 'message', 'stop', 'answer']),
  /** The task that it is about, by its name, or the name of the new one. */
  task: z.string(),
  /** Where the task is, `null` for a new one that is not made yet. */
  workspaceId: Id.nullable(),
  /** The project of the task. */
  project: z.string().nullable(),
  /** What the agent asks, for an answer to it. */
  question: z.string().nullable(),
  /** Exactly what the agent gets. `null` for a stop. */
  words: z.string().nullable(),
  state: z.enum(['asks', 'doing', 'done', 'cancelled', 'failed']),
  /**
   * The seconds until it is done by itself, which count from this message on. `null`: they do not count now, because it
   * is not in front of the user, or because somebody speaks. All of them count again after that.
   */
  wait: z.int().nullable(),
  /** Why only a click does it, or why it failed. */
  why: z.string().nullable(),
})
export type VoiceAction = z.infer<typeof VoiceAction>

/** Why the microphone closed. */
export const VoiceEnd = z.enum([
  /** The user finished. */
  'done',
  /** The user threw it away. */
  'cancelled',
  /** Nothing was said for `VOICE_QUIET_SECONDS`. */
  'quiet',
  /** As long as Google takes at once. */
  'long',
  /** The minutes of the day are used up. */
  'spent',
  /** There is no key, or Google refuses it. */
  'key',
  /** The limit of the key at Google is reached. */
  'quota',
  /** Google does not offer it where the user is. */
  'region',
  /** There is no connection to Google, or it was lost. */
  'network',
  'other',
])
export type VoiceEnd = z.infer<typeof VoiceEnd>

/** What comes to the client that opened the microphone. */
export const VoiceEvent = z.discriminatedUnion('kind', [
  /** Google listens. What was said before is not lost: the engine kept it. */
  z.object({ kind: z.literal('ready') }),
  /** Dictate: what was heard so far, word for word, only to be shown. It still changes. */
  z.object({ kind: z.literal('hearing'), text: z.string() }),
  /** Dictate: the words for the message box, once, before `ended`. Also what was heard before a connection was lost. */
  z.object({ kind: z.literal('words'), text: z.string() }),
  /** Talk: what the user or the voice says. The same `n` again has more of the same words. */
  z.object({ kind: z.literal('said'), n: z.int(), who: z.enum(['user', 'voice']), text: z.string() }),
  /** Talk: a piece of the voice, in base64, at `VOICE_ANSWER_RATE`. */
  z.object({ kind: z.literal('sound'), data: z.string() }),
  /** Talk: the user spoke, so the voice stops at once, also what was not played yet. */
  z.object({ kind: z.literal('hush') }),
  z.object({ kind: z.literal('action'), action: VoiceAction }),
  /** Talk: the user wants to see this task. */
  z.object({ kind: z.literal('open'), workspaceId: Id }),
  z.object({ kind: z.literal('ended'), why: VoiceEnd }),
])
export type VoiceEvent = z.infer<typeof VoiceEvent>
