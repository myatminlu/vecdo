import type { EngineClient } from '@vecdo/client'
import type { VoiceSettings } from '@vecdo/protocol'
import { useEffect, useMemo } from 'react'
import { bridge } from '../engine.ts'
import { useStable } from '../state/same.ts'
import type { Voice } from './context.ts'
import { VoiceControl } from './control.ts'
import { openMicrophone } from './microphone.ts'

/**
 * The voice of the window: one for as long as the window is open, also while it connects to its engine again. `null` in
 * a browser, and with an engine from before the voice, which says nothing of it in its settings.
 */
export function useVoice(
  client: EngineClient,
  settings: VoiceSettings | undefined,
  { onSettings }: { onSettings: () => void },
): Voice | null {
  const control = useMemo(() => (bridge ? new VoiceControl(bridge.voice, openMicrophone) : null), [])
  useEffect(() => control?.use(client), [control, client])
  const settingsOpen = useStable(onSettings)
  return useMemo(
    () =>
      control && settings
        ? { control, settings, onSettings: settingsOpen, onSystemSettings: () => bridge?.voice.microphoneSettings() }
        : null,
    [control, settings, settingsOpen],
  )
}
