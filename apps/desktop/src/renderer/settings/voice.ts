import type { VoiceKeyState, VoiceSettings } from '@vecdo/protocol'
import type { VoiceKey } from '../../shared/voice.ts'

// What Settings › Voice and spelling shows, without React, so that tests can check it.

/** Where the user makes a key, and what Google does with what comes with one. */
export const KEY_PAGE = 'https://aistudio.google.com/apikey'
export const KEY_TERMS = 'https://aistudio.google.com/docs/terms#data-use-unpaid'

const KEEPS: Record<string, string> = {
  darwin: 'macOS keeps it for this app alone.',
  win32: 'Windows keeps it sealed for your account.',
}

/** The line under "API key". `said`: what Google said of it just now, `null` when it was not asked. */
export function keyLine(key: VoiceKey, said: VoiceKeyState | null, platform: string): string {
  if (said?.state === 'refused') return said.why ?? 'Google refuses this key.'
  if (key.hint === null) return 'Get a key at aistudio.google.com/apikey and paste it here.'
  const kept = key.sealed
    ? (KEEPS[platform] ?? 'This computer keeps it sealed.')
    : 'This computer cannot seal it for the app, so Vecdo forgets it when it ends.'
  if (said?.state === 'works') return `Works. ${said.why ? `${said.why} ` : ''}${kept}`
  if (said?.state === 'unknown') return `Kept, but not tried. ${said.why ?? ''}`.trim()
  return kept
}

/** How long the microphone may be open in a day, in minutes. `null`: no limit. */
export const MINUTES_A_DAY: VoiceSettings['minutesADay'][] = [15, 30, 60, 120, 240, null]

export function minutesLabel(minutes: number | null): string {
  if (minutes === null) return 'No limit'
  if (minutes < 60 || minutes % 60 !== 0) return `${minutes} minutes`
  return minutes === 60 ? '1 hour' : `${minutes / 60} hours`
}

/** Like "12 minutes today", with what is less than a minute said so. */
export function todayLabel(seconds: number): string {
  if (seconds < 1) return 'Not used today'
  if (seconds < 60) return 'Less than a minute today'
  const minutes = Math.round(seconds / 60)
  return minutes === 1 ? '1 minute today' : `${minutes} minutes today`
}

/** What Talk does with something that can be undone, after it showed the exact words. */
export const TALK_WAITS: { wait: VoiceSettings['wait']; label: string }[] = [
  { wait: 5, label: 'Wait 5 seconds' },
  { wait: 10, label: 'Wait 10 seconds' },
  { wait: null, label: 'I press Send' },
]
