import { VOICE_QUIET_SECONDS, type VoiceAction, type VoiceEnd } from '@vecdo/protocol'

// What the voice shows and says, without React, so that tests can check it.

/** Why there are no words, or no more of them. Not what the user did themselves, like Cancel. */
export type Trouble =
  | Exclude<VoiceEnd, 'done' | 'cancelled'>
  /** There is no key yet. `key`: there is one, and Google refuses it. */
  | 'no key'
  /** The engine does not know this app as the user's yet. */
  | 'stranger'
  /** The system does not let Vecdo use the microphone, there is none, or it does not open. */
  | 'microphone'
  | 'missing'
  | 'stuck'
  /** Nothing was heard, although the user had finished. */
  | 'nothing'
  /** Another window of Vecdo listens. */
  | 'busy'
  /** The connection to Vecdo's own engine is gone. */
  | 'engine'

export interface Problem {
  text: string
  /** What helps, as the label of its button: the settings of Vecdo or of the system, or trying again. */
  help: { do: 'settings' | 'system' | 'again'; label: string } | null
  /** Nothing is wrong: it goes away by itself. */
  passes?: boolean
}

const SETTINGS = { do: 'settings', label: 'Open Settings' } as const
const AGAIN = { do: 'again', label: 'Try again' } as const

/** What the user is told. `kept`: words of theirs came in all the same. */
export function problemOf(trouble: Trouble, kept: boolean): Problem {
  const and = kept ? ' What you said is in the box.' : ''
  switch (trouble) {
    case 'no key':
      return { text: 'Voice needs your key of Google AI Studio.', help: SETTINGS }
    case 'key':
      return { text: `Google refuses your key.${and}`, help: SETTINGS }
    case 'microphone':
      return { text: 'The microphone is off for Vecdo.', help: { do: 'system', label: 'Open System Settings' } }
    case 'missing':
      return { text: 'No microphone was found.', help: AGAIN }
    case 'stuck':
      return { text: 'The microphone could not be opened.', help: AGAIN }
    case 'stranger':
      return { text: 'This app is not accepted as yours yet, so it may not listen.', help: null }
    case 'nothing':
      return { text: 'Nothing was heard.', help: AGAIN }
    case 'quiet':
      return kept
        ? { text: `The microphone closed after ${VOICE_QUIET_SECONDS} quiet seconds.`, help: null }
        : { text: `Nothing was heard for ${VOICE_QUIET_SECONDS} seconds.`, help: AGAIN }
    case 'long':
      return { text: `This is as long as Google listens at once.${and}`, help: null }
    case 'spent':
      return { text: `The minutes that you allow in a day are used up.${and}`, help: SETTINGS }
    case 'quota':
      return { text: `The limit of your key at Google is reached for now.${and}`, help: null }
    case 'region':
      return { text: 'Google does not offer Gemini where this computer is connected to the internet.', help: null }
    case 'network':
      return { text: kept ? `The connection was lost.${and}` : 'Google cannot be reached.', help: AGAIN }
    case 'busy':
      return { text: 'Another window of Vecdo is listening now.', help: null }
    case 'engine':
      return { text: `The connection to the engine was lost.${and}`, help: null }
    case 'other':
      return { text: `Google stopped listening.${and}`, help: AGAIN }
  }
}

const TALK_AGAIN = { do: 'again', label: 'Talk again' } as const

/** The same for Talk, where nothing that was said is in a box. `ran`: Google listened already. */
export function talkProblemOf(trouble: Trouble, ran: boolean): Problem {
  switch (trouble) {
    case 'quiet':
      return { text: `Talk ended after ${VOICE_QUIET_SECONDS} quiet seconds.`, help: TALK_AGAIN, passes: true }
    case 'long':
      return { text: 'Talk ended: this is as long as Google listens at once.', help: TALK_AGAIN }
    case 'network':
      return ran ? { text: 'The connection to Google was lost.', help: TALK_AGAIN } : problemOf(trouble, false)
    case 'other':
      return { text: 'Google ended the talk.', help: TALK_AGAIN }
    default:
      return problemOf(trouble, false)
  }
}

/** What Talk calls what it wants to do: on its button, while it happens, and what came of it. */
const DOES: Record<VoiceAction['what'], { press: string; doing: string; done: string; not: string }> = {
  new: { press: 'Start', doing: 'Starting…', done: 'Started', not: 'Not started' },
  message: { press: 'Send', doing: 'Sending…', done: 'Sent to', not: 'Not sent' },
  stop: { press: 'Stop', doing: 'Stopping…', done: 'Stopped', not: 'Not stopped' },
  answer: { press: 'Answer', doing: 'Answering…', done: 'Answered', not: 'Not answered' },
}

/** What it is about, over its words: with the project, because tasks of two projects can have the same name. */
export function aboutOf({ what, task, project }: VoiceAction): string {
  const at = project ? ` · ${project}` : ''
  if (what === 'new') return `New task “${task}”${at}`
  if (what === 'stop') return `Stop “${task}”${at}`
  return `${what === 'answer' ? 'Answer' : 'Message'} to “${task}”${at}`
}

/** The button that does it. With "now" where it is also done by itself. */
export const pressOf = ({ what, why }: VoiceAction): string => `${DOES[what].press}${why === null ? ' now' : ''}`

/** What became of it. `others`: what waited behind it and was not done either. */
export function resultOf({ what, task, state, why }: VoiceAction, others: number): string {
  const { doing, done, not } = DOES[what]
  if (state === 'doing') return doing
  const own = state === 'done' ? `${done} “${task}”` : state === 'failed' && why ? `${not}: ${why}` : not
  if (others === 0) return own
  return `${own.replace(/\.$/, '')}. ${others} more ${others === 1 ? 'was' : 'were'} not done.`
}

/** Why the seconds do not count now. */
export const waitsFor = (muted: boolean): string =>
  muted
    ? 'It waits while you are muted: nobody would hear a “no”.'
    : 'It waits while somebody speaks, or while Google does not hear you.'

/** The seconds that are left until it is done, as they show. `0`: it is about to be. */
export const secondsLeft = (seconds: number, at: number, now: number): number =>
  Math.max(0, Math.min(seconds, Math.ceil(seconds - (now - at) / 1000)))

/** Before these, and after those, words need no space. */
const CLOSES = /^[\s.,!?;:)\]}”’၊။]/
const OPENS = /[\s([{“‘]$/

/** What was said, as it goes in between the words that are there: with a space where two words would touch. */
export function spaced(before: string, said: string, after: string): string {
  const front = before === '' || OPENS.test(before) || CLOSES.test(said) ? '' : ' '
  const back = after === '' || CLOSES.test(after) ? '' : ' '
  return `${front}${said}${back}`
}

/** How long the microphone is open, like "1:07". */
export function clockOf(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** How high the bars of a sound are, from 0 to 1: people hear loudness in steps of ten, from a whisper to a loud voice. */
export function heightOf(loud: number): number {
  if (loud <= 0) return 0
  return Math.max(0, Math.min(1, (20 * Math.log10(loud) + 52) / 40))
}
