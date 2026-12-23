import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { VoiceKeyState } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import type { Keeper } from '../src/main/device-store.ts'
import { hintOf, KeptKey, readVoiceKey, writeVoiceKey } from '../src/main/voice-key.ts'

// Where the app keeps the user's key of Google AI Studio, with a keeper that seals as the keychain would.

const KEY = 'pretended-key-of-ai-studio-1234'

function file(): string {
  const made = mkdtempSync(join(tmpdir(), 'vecdo-voice-key-'))
  onTestFinished(() => rmSync(made, { recursive: true, force: true }))
  return join(made, 'device-keys', 'Vecdo voice.key')
}

/** Seals by turning the text around, so that a test sees whether the key itself is in the file. */
const keeper = (available = true, secret = 'a'): Keeper => ({
  available: () => available,
  seal: (text) => Buffer.from(`${secret}:${[...text].reverse().join('')}`),
  open: (sealed) => {
    const [by, text = ''] = sealed.toString().split(':')
    if (by !== secret) throw new Error('Not sealed for this app')
    return [...text].reverse().join('')
  },
})

test('the key is only sealed on the disk, for the user alone, and goes away when it is removed', () => {
  const at = file()
  expect(readVoiceKey(at, keeper())).toBeNull()
  expect(writeVoiceKey(at, KEY, keeper())).toBe(true)
  expect(readFileSync(at, 'utf8')).not.toContain(KEY)
  if (process.platform !== 'win32') expect(statSync(at).mode & 0o777).toBe(0o600)
  expect(readVoiceKey(at, keeper())).toBe(KEY)
  expect(hintOf(KEY)).toBe('1234')
  // Another one takes its place.
  expect(writeVoiceKey(at, `${KEY}-new`, keeper())).toBe(true)
  expect(readVoiceKey(at, keeper())).toBe(`${KEY}-new`)
  expect(writeVoiceKey(at, null, keeper())).toBe(false)
  expect(existsSync(at)).toBe(false)
  expect(writeVoiceKey(at, null, keeper())).toBe(false)
})

test('where the system seals nothing, the key is never written, and one of before is gone', () => {
  const at = file()
  expect(writeVoiceKey(at, KEY, keeper())).toBe(true)
  expect(writeVoiceKey(at, KEY, keeper(false))).toBe(false)
  expect(existsSync(at)).toBe(false)
})

test('a key that can no longer be opened is none', () => {
  const at = file()
  writeVoiceKey(at, KEY, keeper())
  expect(readVoiceKey(at, keeper(true, 'b'))).toBeNull()
  expect(readVoiceKey(at, keeper(false))).toBeNull()
  for (const words of ['', '{}', '{"key":7}', 'no json']) {
    writeFileSync(at, words)
    expect(readVoiceKey(at, keeper())).toBeNull()
  }
})

test('what Google says of a key counts only until the user gave another one or took it away', async () => {
  const at = file()
  const kept = new KeptKey(() => at, keeper())
  expect(kept.shown()).toEqual({ hint: null, sealed: false })
  /** Google, which answers when the test lets it. */
  const slow = (state: VoiceKeyState['state']) => {
    let answer = () => {}
    const answered = new Promise<VoiceKeyState>((resolve) => (answer = () => resolve({ state, why: null })))
    return { ask: () => answered, answer: () => answer() }
  }
  const first = slow('works')
  const given = kept.give(KEY, first.ask)
  kept.remove()
  first.answer()
  expect((await given).state).toBe('works')
  expect(kept.read()).toBeNull()
  expect(existsSync(at)).toBe(false)

  const [before, after] = [slow('works'), slow('unknown')]
  const both = [kept.give(KEY, before.ask), kept.give(`${KEY}-new`, after.ask)]
  after.answer()
  await both[1]
  before.answer()
  await both[0]
  expect(kept.read()).toBe(`${KEY}-new`)
  expect(kept.shown()).toEqual({ hint: '-new', sealed: true })
  // One that Google refuses leaves the one that is there, also for the next start of the app.
  const refused = slow('refused')
  refused.answer()
  await kept.give(KEY, refused.ask)
  expect(new KeptKey(() => at, keeper()).read()).toBe(`${KEY}-new`)
})
