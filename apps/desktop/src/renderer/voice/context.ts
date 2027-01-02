import type { VoiceSettings } from '@vecdo/protocol'
import { createContext } from 'react'
import type { VoiceControl } from './control.ts'

/** The voice of the window, for every composer. `null` where there is none, like in a browser. */
export interface Voice {
  control: VoiceControl
  settings: VoiceSettings
  /** Opens Settings › Voice and spelling. */
  onSettings: () => void
  /** Puts a task on the screen, like one that Talk has just started. */
  onOpenTask: (workspaceId: string) => void
  /** Opens the settings of the system where the user lets Vecdo use the microphone. */
  onSystemSettings: () => void
}

export const VoiceContext = createContext<Voice | null>(null)
