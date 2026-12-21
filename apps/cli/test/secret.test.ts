import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { ChatEvent, TurnEvent } from '@vecdo/protocol'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { Transcript as Printer, secretWords } from '../src/print.ts'
import { clearLater, copySecret, NOT_A_TERMINAL } from '../src/secret.ts'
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

test.skipIf(platform === 'win32')(
  'a copied secret leaves the clipboard only while it holds exactly that secret',
  async () => {
    // A clipboard of the test, a file, so that the one of this computer is not touched.
    const folder = mkdtempSync(join(tmpdir(), 'vecdo-clipboard-'))
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
    const clipboard = join(folder, 'clipboard')
    writeFileSync(join(folder, 'pbpaste'), `#!/bin/sh\nexec cat "${clipboard}"\n`, { mode: 0o755 })
    writeFileSync(join(folder, 'pbcopy'), `#!/bin/sh\nexec cat > "${clipboard}"\n`, { mode: 0o755 })
    const { PATH } = process.env
    process.env.PATH = `${folder}${delimiter}${PATH}`
    onTestFinished(() => {
      process.env.PATH = PATH
    })
    const after = async (copied: string, now: string) => {
      writeFileSync(clipboard, now)
      await once(clearLater(copied, 20), 'close')
      return readFileSync(clipboard, 'utf8')
    }
    for (const value of ['Xy7!pq9Z', '$(id) `id` "\'* -n', 'first line\nsecond line\n', 'စကားဝှက်-42']) {
      expect(await after(value, value)).toBe('')
      // What the user copied since stays, also what only looks like it.
      for (const other of [`${value} `, `${value}\n`, value.slice(1), 'something else']) {
        expect(await after(value, other)).toBe(other)
      }
    }
  },
)

test('where the terminal cannot read the clipboard back, a copied secret stays, and vecdo says so', async () => {
  Object.defineProperty(process, 'platform', { value: 'linux' })
  const written: string[] = []
  const said = await copySecret('Xy7!pq9Z', { isTTY: true, write: (text) => written.push(text) })
  expect(written).toEqual([`\x1b]52;c;${Buffer.from('Xy7!pq9Z').toString('base64')}\x07`])
  expect(said).toBe('It stays on the clipboard until you copy something else.')
})

test('a secret is never written for the clipboard where the output of vecdo is no terminal, like a file or a pipe', async () => {
  Object.defineProperty(process, 'platform', { value: 'linux' })
  const written: string[] = []
  const write = (text: string) => written.push(text)
  for (const out of [{ isTTY: false, write }, { write }]) {
    await expect(copySecret('Xy7!pq9Z', out)).rejects.toThrow(NOT_A_TERMINAL)
  }
  expect(written).toEqual([])
  // The output of a test is no terminal either: nothing of the secret goes to it, in any shape.
  const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  try {
    expect(process.stdout.isTTY).toBeFalsy()
    await expect(copySecret('Xy7!pq9Z')).rejects.toThrow('Run it in a terminal, or show it with: vecdo secret reveal')
    expect(output).not.toHaveBeenCalled()
  } finally {
    output.mockRestore()
  }
  // One line, which says why and what to do.
  expect(NOT_A_TERMINAL).not.toContain('\n')
})
