import type { EngineClient } from '@vecdo/client'
import { type Account, type ChatEvent, goesOnAt, type TurnEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { follow } from '../src/print.ts'
import { Transcript } from '../src/ui/transcript.ts'

// A chat that a limit stopped, in the terminal: it says for which login it waits and when it goes on by itself, or why it
// does not, and what the user can do now.

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const until = Date.now() + 3 * 60 * 60_000
const started: TurnEvent = { type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Go' }
const failed: TurnEvent = { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' }
const waits: TurnEvent = { type: 'turn.waits', accountId: 'a1', until }

test('the screen says when a chat at its limit goes on by itself, and how the user goes on now', () => {
  const screen = new Transcript(() => 'Parrot')
  for (const event of [started, failed, waits]) screen.show({ event, at: Date.now() })
  const lines = screen.render(200).map((line) => line.replace(ANSI, '').trim())
  expect(lines.filter(Boolean).slice(-3)).toEqual([
    'Failed: You have hit your limit',
    'To go on now, choose another account or agent with /account, then /continue',
    `Parrot is at its limit. ${goesOnAt(until)}`,
  ])
})

test('a command that follows a task to its end also says whether it goes on by itself after a limit', async () => {
  const printed: string[] = []
  vi.spyOn(console, 'log').mockImplementation((line: string) => void printed.push(String(line)))
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => printed.push(String(chunk)) > 0)
  /** What it prints of a task whose engine says `last` a moment after the limit has stopped it. */
  const following = async (last: TurnEvent) => {
    printed.length = 0
    let seq = 0
    let show = (_: ChatEvent) => {}
    const say = (event: TurnEvent) => show({ chatId: 'c', turnId: 't', seq: ++seq, at: Date.now(), event })
    const client = {
      closed: new Promise(() => {}),
      watch: async (_chat: string, _from: number, listener: typeof show) => {
        show = listener
        say(started)
        setTimeout(() => say(failed), 5)
        setTimeout(() => say(last), 40)
      },
    }
    const accounts = [{ id: 'a1', family: 'claude', label: 'Saya' } as Account]
    expect(await follow(client as unknown as EngineClient, 'c', 0, accounts, 'fix-login')).toBe(false)
    return printed.join('\n').replace(ANSI, '')
  }
  const goesOn = await following(waits)
  expect(goesOn).toContain('Failed: You have hit your limit')
  expect(goesOn).toContain('Go on now with another account or agent: vecdo continue <task> -a <account>')
  expect(goesOn).toContain(`claude Saya is at its limit. ${goesOnAt(until)}`)
  const why = 'Going on after a limit is turned off in Settings'
  expect(await following({ type: 'notice', text: why, needsYou: true, stays: true })).toContain(why)
})
