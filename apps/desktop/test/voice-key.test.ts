import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import type { Keeper } from '../src/main/device-store.ts'
import { hintOf, readVoiceKey, writeVoiceKey } from '../src/main/voice-key.ts'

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
