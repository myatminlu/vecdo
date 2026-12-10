import { type ChatEvent, type LeftToYou, leftText, type TurnEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { Transcript as Printer } from '../src/print.ts'
import { Transcript as Screen } from '../src/ui/transcript.ts'

// What only the user can decide or do, in the terminal: all of it, never one folded line, with "!" like in the app.

const left: LeftToYou = {
  items: [
    {
      ...{ what: 'PR #12 ကို dev ထဲ merge လုပ်မလား', why: 'merging is yours.', leaning: 'ဟုတ်ကဲ့', sure: 90 },
      ...{ reason: 'Check တွေ အားလုံး pass ဖြစ်ပါတယ်။', point: null },
      options: [
        { label: 'ဟုတ်ကဲ့', means: 'dev ထဲ merge လုပ်ပါမယ်။', leaning: true },
        { label: 'နောက်မှ', means: 'ဖွင့်ထားပါမယ်။' },
      ],
    },
  ],
  next: 'The task waits for your reply in the chat, and the agent goes on with it.',
  decisionId: null,
}
const notices: TurnEvent[] = [
  { type: 'notice', text: leftText(left), left },
  { type: 'notice', text: 'The Decider went on 10 times in a row, so it waits for you now.', needsYou: true },
  { type: 'notice', text: 'Remembered one thing for this project:\n- It uses pnpm' },
]
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const event = (seq: number, at: TurnEvent): ChatEvent => ({ chatId: 'chat', seq, turnId: 'turn', at: seq, event: at })

test('vecdo new prints all of what is left to the user, and what only informs quietly', () => {
  const written: string[] = []
  const log = vi.spyOn(console, 'log').mockImplementation((...words: unknown[]) => {
    written.push(`${words.join(' ')}\n`)
  })
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written.push(String(chunk))
    return true
  })
  try {
    const printer = new Printer([])
    for (const [n, notice] of notices.entries()) printer.show(event(n + 1, notice))
  } finally {
    log.mockRestore()
    write.mockRestore()
  }
  const plain = written.join('').replace(ANSI, '')
  expect(plain).toContain(`! ${leftText(left)}`)
  expect(plain).toContain('! Left to you\nThe Decider went on 10 times in a row, so it waits for you now.')
  expect(plain).toContain('Remembered one thing for this project:\n- It uses pnpm')
})

test('the screen of vecdo shows all of what is left to the user, in lines added at the end', () => {
  const screen = new Screen(() => 'Parrot')
  for (const notice of notices) screen.show({ event: notice, at: 0 })
  const lines = screen.render(100).map((line) => line.replace(ANSI, '').trimEnd())
  for (const line of leftText(left).split('\n').slice(1)) expect(lines).toContain(`  ${line}`.trimEnd())
  expect(lines).toContain('  ! Left to you: PR #12 ကို dev ထဲ merge လုပ်မလား')
  expect(lines).toContain('  Next: The task waits for your reply in the chat, and the agent goes on with it.')
  expect(lines).toContain('  ! Left to you')
})

test('the screen of vecdo only adds lines at the end while what is left arrives', () => {
  const screen = new Screen(() => 'Parrot')
  const status = { decide: { title: 'Your decision', items: [{ text: 'Which runner?', options: ['Vitest', 'Jest'] }] } }
  const flow: TurnEvent[] = [
    { type: 'turn.started', accountId: 'a', model: 'm', text: 'Build it' },
    { type: 'text.delta', text: `Done.\n\n\`\`\`vecdo-status\n${JSON.stringify(status)}\n\`\`\`` },
    { type: 'turn.finished' },
    ...notices,
  ]
  let before: string[] = []
  for (const event of flow) {
    screen.show({ event, at: 0 })
    const now = screen.render(100).map((line) => line.replace(ANSI, '').trimEnd())
    // What was there stays as it was; only lines after it are new.
    expect(now.slice(0, before.length)).toEqual(before)
    before = now
  }
  expect(before.join('\n')).toContain('Vitest · Jest')
})
