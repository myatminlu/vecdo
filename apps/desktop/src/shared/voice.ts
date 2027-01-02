import type { VoiceKeyState } from '@vecdo/protocol'

// The voice of the user, between the window and the app. The window has the microphone and shows what is heard; the app
// has the key of Google AI Studio, which the window gives once and never gets back.

/** The key of the user as the window may know it. */
export interface VoiceKey {
  /** Its last letters, `null` without a key. */
  hint: string | null
  /** Whether the system keeps it sealed for this app. `false`: the app forgets it when it ends. */
  sealed: boolean
}

/** Whether the app may use the microphone. `denied`: only the settings of the system change that. */
export type MicrophoneAccess = 'granted' | 'denied'

/**
 * Whether the engine has the key for what comes now. `none`: the user gave none. `stranger`: the engine does not know
 * this app as the user's yet, and takes nothing of it.
 */
export type Lent = 'lent' | 'none' | 'stranger'

export interface VoiceBridge {
  key(): Promise<VoiceKey>
  /** Asks Google about a key, and keeps it unless Google refuses it. `null` takes it away. */
  setKey(key: string | null): Promise<VoiceKeyState>
  /** Gives the engine the key for what comes now. */
  lendKey(): Promise<Lent>
  /** Asks the user for the microphone the first time, as macOS does. */
  microphone(): Promise<MicrophoneAccess>
  /** Opens the settings of the system where the user lets Vecdo use the microphone. */
  microphoneSettings(): void
  /** Calls `listener` when the user goes away from the computer, like when they lock it. Gives what ends that. */
  onAway(listener: () => void): () => void
  /** Whether words that are not right are underlined while the user writes, with the checker of the system. */
  spelling(on: boolean): void
}
