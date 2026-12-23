import type { EngineClient, VoiceMessage } from '@vecdo/client'
import type { VoiceEvent } from '@vecdo/protocol'
import { vi } from 'vitest'
import { type Box, VoiceControl } from '../src/renderer/voice/control.ts'
import type { OpenMicrophone } from '../src/renderer/voice/microphone.ts'
import type { Lent, MicrophoneAccess } from '../src/shared/voice.ts'

// A window without a microphone, a loudspeaker, an engine or Google, for the tests of the voice.

/** An engine that keeps what it was asked. `refuse`: what it answers to a method instead. */
export function engine(refuse: Record<string, Error> = {}) {
  const asked: { method: string; params: Record<string, unknown> }[] = []
  const listeners = new Set<(message: VoiceMessage) => void>()
  let lose = () => {}
  const closed = new Promise<void>((resolve) => {
    lose = resolve
  })
  const client = {
    closed,
    request: async (method: string, params: Record<string, unknown>) => {
      asked.push({ method, params })
      if (refuse[method]) throw refuse[method]
      return {}
    },
    onVoice: (listener: (message: VoiceMessage) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  } as unknown as EngineClient
  const of = (method: string) => asked.filter((one) => one.method === method).map(({ params }) => params)
  return {
    ...{ client, lose, of },
    methods: () => asked.map(({ method }) => method),
    /** What the engine says of what was opened last. */
    says: (event: VoiceEvent, id = of('voice.start').at(-1)?.id as string) => {
      for (const listener of listeners) listener({ type: 'voice', id, event })
    },
  }
}

/** A microphone that hears what the test says. `opens`: when it is open. */
export function microphone(opens: Promise<void> = Promise.resolve()) {
  let parts: Parameters<OpenMicrophone>[0] | null = null
  const [mute, close] = [vi.fn(), vi.fn()]
  const open: OpenMicrophone = async (given) => {
    await opens
    parts = given
    return { mute, close }
  }
  return {
    ...{ open: vi.fn(open), mute, close },
    hears: (data: string, loud = 0.1) => parts?.heard(data, loud),
    goes: () => parts?.gone(),
  }
}

export const app = ({ hint = '1234' as string | null, access = 'granted' as MicrophoneAccess } = {}) => ({
  key: vi.fn(async () => ({ hint, sealed: true })),
  setKey: vi.fn(async () => ({ state: 'works' as const, why: null })),
  lendKey: vi.fn(async (): Promise<Lent> => (hint === null ? 'none' : 'lent')),
  microphone: vi.fn(async () => access),
  microphoneSettings: vi.fn(),
  onAway: vi.fn(() => () => {}),
  spelling: vi.fn(),
})

/** What the voice that answers does with the loudspeaker. */
export const player = () => ({ play: vi.fn(), hush: vi.fn(), close: vi.fn() })

/** The voice of a window with this app and this microphone. */
export function voice(
  bridge: ReturnType<typeof app>,
  openMicrophone: OpenMicrophone,
  { speaker = player(), openTask = vi.fn() } = {},
) {
  return new VoiceControl({ bridge, openMicrophone, openPlayer: () => speaker, openTask })
}

/** A box, and the draft that its words are kept in once it is gone. */
export function box({ kept = true } = {}) {
  const words: string[] = []
  const draft: string[] = []
  const element = document.createElement('div')
  element.append(document.createElement('textarea'))
  document.body.append(element)
  const made: Box = {
    put: (said) => void words.push(said),
    keep: kept ? (said) => void draft.push(said) : null,
    focus: () => element.querySelector('textarea')?.focus(),
    element: () => element,
  }
  return { ...{ box: made, words, draft, element } }
}
