import type { EngineClient } from '@vecdo/client'
import type { VoiceHere, VoiceSettings } from '@vecdo/protocol'
import { useEffect, useLayoutEffect, useMemo } from 'react'
import { bridge } from '../engine.ts'
import { useStable } from '../state/same.ts'
import type { Voice } from './context.ts'
import { VoiceControl } from './control.ts'
import { openMicrophone } from './microphone.ts'
import { openPlayer } from './player.ts'

/**
 * The voice of the window: one for as long as the window is open, also while it connects to its engine again. `null` in
 * a browser, and with an engine from before the voice, which says nothing of it in its settings.
 */
export function useVoice(
  client: EngineClient,
  settings: VoiceSettings | undefined,
  { onSettings, onOpenTask, here }: Pick<Voice, 'onSettings' | 'onOpenTask'> & { here: VoiceHere },
): Voice | null {
  const settingsOpen = useStable(onSettings)
  const taskOpens = useStable(onOpenTask)
  const control = useMemo(
    () => (bridge ? new VoiceControl({ bridge: bridge.voice, openMicrophone, openPlayer, openTask: taskOpens }) : null),
    [taskOpens],
  )
  useEffect(() => control?.use(client), [control, client])
  useEffect(() => bridge?.voice.onAway(() => control?.away()), [control])
  useEffect(() => {
    const close = () => control?.close()
    window.addEventListener('pagehide', close)
    return () => window.removeEventListener('pagehide', close)
  }, [control])
  // Before any key or click, so that "this task" is the one that the user sees.
  const { workspaceId, projectId, start } = here
  const [accountId, model, effort] = [start?.accountId, start?.model, start?.effort ?? null]
  useLayoutEffect(() => {
    const chosen = accountId && model ? { accountId, model, effort } : null
    control?.talk.at({ workspaceId, projectId, start: chosen })
  }, [control, workspaceId, projectId, accountId, model, effort])
  return useMemo(
    () =>
      control && settings
        ? {
            ...{ control, settings, onSettings: settingsOpen, onOpenTask: taskOpens },
            onSystemSettings: () => bridge?.voice.microphoneSettings(),
          }
        : null,
    [control, settings, settingsOpen, taskOpens],
  )
}
