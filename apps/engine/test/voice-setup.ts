import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import type { VoiceEvent, VoiceHere, VoiceKind } from '@vecdo/protocol'
import { expect, onTestFinished, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import type { VoiceTimes } from '../src/voice.ts'
import { DICTATE_TIMES } from '../src/voice-dictate.ts'
import { type FakeGoogle, fakeGoogle } from './fakes/google-live.ts'
import { connect, memorySecrets, temporaryFolder, timeLeft } from './helpers.ts'

// An engine whose voice goes to a pretended Google, and a microphone on it, for the tests of the voice.

export const KEY = 'pretended-key-of-ai-studio-1234'
export const HERE: VoiceHere = { workspaceId: null, projectId: null, start: null }

/** 100 ms of sound, as loud as this from 0 to 1. */
export function sound(loud = 0): string {
  const samples = Int16Array.from({ length: 1_600 }, (_, at) => Math.round(Math.sin(at / 4) * loud * 32_767))
  return Buffer.from(samples.buffer).toString('base64')
}

const left = timeLeft()
export const until = (check: () => void | Promise<void>) => vi.waitFor(check, { timeout: left(), interval: 5 })

/** `run`: what agents do in the place of one that repeats what it gets, where it says so. */
export async function setup({
  times = {},
  now,
  run,
}: {
  times?: Partial<VoiceTimes>
  now?: () => number
  run?: (...given: Parameters<AgentAdapter['run']>) => ReturnType<AgentAdapter['run']> | null
} = {}) {
  const fake = await fakeGoogle()
  onTestFinished(() => fake.close())
  const repeats = echoAdapter({ delayMs: 0 })
  const echo: AgentAdapter = { ...repeats, run: (input) => run?.(input) ?? repeats.run(input) }
  const dataDir = join(temporaryFolder(), 'data')
  const quick = { ...DICTATE_TIMES, moreMs: 30, lateMs: 60 }
  const engine = await startEngine(
    dataDir,
    { echo, claude: echo, codex: echo, antigravity: echo },
    {
      ...{ secrets: memorySecrets(), guard: (command) => command },
      voice: { google: fake.google, times: { againMs: [10, 10], dictate: quick, ...times }, ...(now ? { now } : {}) },
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  return { fake, engine, client, dataDir }
}

/** Opens the microphone of a client, and collects what comes of it. */
export async function open(
  client: EngineClient,
  kind: VoiceKind = 'dictate',
  id: string = randomUUID(),
  here: VoiceHere = HERE,
) {
  const events: VoiceEvent[] = []
  const stop = client.onVoice((message) => {
    if (message.id === id) events.push(message.event)
  })
  onTestFinished(stop)
  await client.request('voice.start', { id, kind, here })
  const kinds = () => events.map((event) => event.kind)
  const last = <K extends VoiceEvent['kind']>(kind: K) =>
    events.filter((event): event is Extract<VoiceEvent, { kind: K }> => event.kind === kind).at(-1)
  return {
    ...{ id, events, kinds, last },
    ready: () => until(() => expect(kinds()).toContain('ready')),
    ended: async () => {
      await until(() => expect(kinds()).toContain('ended'))
      return last('ended')?.why
    },
    say: (data = sound()) => client.request('voice.sound', { id, data }),
    done: () => client.request('voice.done', { id }),
  }
}

export const giveKey = (client: EngineClient) => client.request('voice.key', { key: KEY, check: false })

export const lineOf = async (fake: FakeGoogle, count = 1) => {
  await until(() => expect(fake.lines.filter(({ setup }) => setup)).toHaveLength(count))
  return fake.line()
}
