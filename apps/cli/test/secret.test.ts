import type { ChatEvent, TurnEvent } from '@vecdo/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { Transcript as Printer, secretWords } from '../src/print.ts'
import { copySecret } from '../src/secret.ts'
import { Transcript as Screen } from '../src/ui/transcript.ts'

// A secret that an agent kept shows in the terminal as its name and note, never its value, with how to show it.

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const saved: TurnEvent = { type: 'secret.saved', name: 'test-admin', note: 'the admin of the test server', by: 'agent' }
const event = (seq: number, at: TurnEvent): ChatEvent => ({ chatId: 'chat', seq, turnId: 'turn', at: seq, event: at })
const platform = process.platform

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform })
})

test('vecdo prints a kept secret by its name, with the commands that show and copy it in this task', () => {
  const written: string[] = []
  const log = vi.spyOn(console, 'log').mockImplementation((...words: unknown[]) => {
    written.push(`${words.join(' ')}\n`)
  })
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written.push(String(chunk))
    return true
  })
  try {
    new Printer([], 'login-page').show(event(1, saved))
  } finally {
    log.mockRestore()
    write.mockRestore()
  }
  const plain = written.join('').replace(ANSI, '')
  expect(plain).toContain('  🔑 test-admin (hidden) · the admin of the test server')
  expect(plain).toContain('  vecdo secret reveal login-page test-admin · vecdo secret copy login-page test-admin')
  expect(secretWords({ name: 'key', note: '' }).line).toBe('🔑 key (hidden)')
})

test('the screen of vecdo shows a kept secret in a line added at the end', () => {
  const screen = new Screen(() => 'Parrot')
  screen.show({ event: { type: 'text.delta', text: 'Saved the login.' }, at: 0 })
  const before = screen.render(100).map((line) => line.replace(ANSI, '').trimEnd())
  screen.show({ event: saved, at: 0 })
  const after = screen.render(100).map((line) => line.replace(ANSI, '').trimEnd())
  expect(after.slice(0, before.length)).toEqual(before)
  expect(after).toContain('  🔑 test-admin (hidden) · the admin of the test server')
})

test('where the terminal cannot read the clipboard back, a copied secret stays, and vecdo says so', async () => {
  Object.defineProperty(process, 'platform', { value: 'linux' })
  const written: string[] = []
  const said = await copySecret('Xy7!pq9Z', (text) => {
    written.push(text)
    return true
  })
  expect(written).toEqual([`\x1b]52;c;${Buffer.from('Xy7!pq9Z').toString('base64')}\x07`])
  expect(said).toBe('It stays on the clipboard until you copy something else.')
})
