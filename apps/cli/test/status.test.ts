import type { ChatEvent, TurnEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { Transcript as Printer } from '../src/print.ts'
import { deliveredText, statusText } from '../src/status.ts'
import { Transcript as Screen } from '../src/ui/transcript.ts'

// The status at the end of an answer, in the terminal: a checklist in colour once it is whole, never its JSON, also
// while the answer comes in small pieces.

const status = {
  done: { title: 'ဘာတွေပြီးသွားပြီလဲ', items: ['Login page'] },
  running: { title: 'ဘာတွေလုပ်နေလဲ', items: [] },
  decide: { title: 'ဘာတွေဆုံးဖြတ်ပေးရမလဲ', items: ['PR #12 ကို merge လုပ်မလား'] },
}
const answer = `It works now.\n\n\`\`\`vecdo-status\n${JSON.stringify(status, null, 2)}\n\`\`\`\n`
/** The answer in pieces of a few letters, like the CLIs send it. */
const pieces = answer.match(/[\s\S]{1,7}/g) ?? []
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

const event = (seq: number, at: TurnEvent): ChatEvent => ({ chatId: 'chat', seq, turnId: 'turn', at: seq, event: at })

test('vecdo new prints the status as a checklist once it is whole', () => {
  const written: string[] = []
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written.push(String(chunk))
    return true
  })
  const log = vi.spyOn(console, 'log').mockImplementation((...words: unknown[]) => {
    written.push(`${words.join(' ')}\n`)
  })
  try {
    const printer = new Printer([])
    pieces.forEach((text, n) => {
      printer.show(event(n + 1, { type: 'text.delta', text }))
      // Nothing of the block shows before it is whole.
      expect(written.join('')).not.toContain('```')
    })
    printer.show(event(pieces.length + 1, { type: 'turn.finished' }))
  } finally {
    write.mockRestore()
    log.mockRestore()
  }
  const out = written.join('').replace(ANSI, '')
  expect(out).toContain('It works now.')
  expect(out).toContain('✓ ဘာတွေပြီးသွားပြီလဲ\n  ✓ Login page\n\n! ဘာတွေဆုံးဖြတ်ပေးရမလဲ\n  ! PR #12 ကို merge လုပ်မလား')
  expect(out).not.toContain('ဘာတွေလုပ်နေလဲ') // nothing still runs
  expect(out).not.toContain('"items"')
})

test('a block that ends without being read is printed as it was written', () => {
  const written: string[] = []
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written.push(String(chunk))
    return true
  })
  const log = vi.spyOn(console, 'log').mockImplementation((...words: unknown[]) => {
    written.push(`${words.join(' ')}\n`)
  })
  try {
    const printer = new Printer([])
    printer.show(event(1, { type: 'text.delta', text: 'Half:\n```vecdo-status\n{"done": {"items": ["Lo' }))
    printer.show(event(2, { type: 'turn.stopped', by: 'user' }))
  } finally {
    write.mockRestore()
    log.mockRestore()
  }
  expect(written.join('')).toContain('```vecdo-status\n{"done": {"items": ["Lo')
})

test('the screen of vecdo shows the answer as Markdown and its status as a checklist under it', () => {
  const screen = new Screen(() => 'Parrot')
  for (const text of pieces) screen.show({ event: { type: 'text.delta', text }, at: 0 })
  const lines = screen
    .render(80)
    .map((line) => line.replace(ANSI, '').trimEnd())
    .join('\n')
  expect(lines).toContain('It works now.')
  expect(lines).toContain('✓ ဘာတွေပြီးသွားပြီလဲ')
  expect(lines).toContain('! PR #12 ကို merge လုပ်မလား')
  expect(lines).not.toContain('vecdo-status')
})

test('what the agent handed over is printed under its status, with whole paths and addresses to click', () => {
  const file = { id: crypto.randomUUID(), name: 'guide.pdf', mediaType: 'application/pdf', size: 12 }
  const text = deliveredText('ဖိုင်နဲ့ link များ', [
    { kind: 'file', file, from: '/work/shop/docs/guide.pdf', title: 'လမ်းညွှန်' },
    { kind: 'file', file: { ...file, name: 'page.png' }, from: null, title: null },
    { kind: 'large', name: 'demo.mov', size: 80_000_000, from: '/work/shop/demo.mov', title: null },
    { kind: 'folder', from: '/work/shop/docs/shots', title: 'Screenshots' },
    { kind: 'link', url: 'https://github.com/acme/shop/pull/31', title: 'Pull request #31' },
    { kind: 'page', name: 'plan', title: 'The plan', artifactKind: 'html' },
    { kind: 'missing', named: 'docs/gone.pdf', title: null },
  ])
  expect(text.split('\n')).toEqual([
    '↧ ဖိုင်နဲ့ link များ',
    '  ↧ လမ်းညွှန်: /work/shop/docs/guide.pdf',
    '  ↧ page.png',
    '  ↧ /work/shop/demo.mov',
    '  ↧ Screenshots: /work/shop/docs/shots',
    '  ↧ Pull request #31: https://github.com/acme/shop/pull/31',
    '  ↧ The plan (a page, in the app)',
    '  ↧ docs/gone.pdf (not found)',
  ])
  expect(deliveredText(null, [])).toBe('↧ Files and links')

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
    printer.show(event(1, { type: 'text.delta', text: answer }))
    const items = [{ kind: 'link' as const, url: 'https://github.com/acme/shop/pull/31', title: null }]
    printer.show(event(2, { type: 'delivered', title: null, items }))
    printer.show(event(3, { type: 'turn.finished' }))
  } finally {
    write.mockRestore()
    log.mockRestore()
  }
  const out = written.join('').replace(ANSI, '')
  expect(out).toContain('↧ Files and links\n  ↧ https://github.com/acme/shop/pull/31')
  expect(out.indexOf('! PR #12')).toBeLessThan(out.indexOf('↧ Files and links'))
})

test('a status that only hands over prints its list, and no empty line in the place of its points', () => {
  const only = `It is ready.\n\n\`\`\`vecdo-status\n${JSON.stringify({ deliver: ['report.pdf'] })}\n\`\`\`\n`
  const items = [{ kind: 'link' as const, url: 'https://github.com/acme/shop/pull/31', title: null }]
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
    printer.show(event(1, { type: 'text.delta', text: only }))
    printer.show(event(2, { type: 'delivered', title: null, items }))
    printer.show(event(3, { type: 'turn.finished' }))
  } finally {
    write.mockRestore()
    log.mockRestore()
  }
  const out = written.join('').replace(ANSI, '')
  // The words and the list, with none of its JSON, and no line more between them than the words end with.
  expect(out).toContain('↧ Files and links\n  ↧ https://github.com/acme/shop/pull/31')
  expect(out).not.toContain('deliver')
  expect(out).not.toContain('\n\n\n\n')

  // The same on the screen: the words, and no line of a status under them.
  const screen = new Screen(() => 'Parrot')
  screen.show(event(1, { type: 'text.delta', text: only }))
  screen.show(event(2, { type: 'delivered', title: null, items }))
  screen.show(event(3, { type: 'turn.finished' }))
  const lines = screen.render(80).map((line) => line.replace(ANSI, '').trimEnd())
  const words = lines.findIndex((line) => line.includes('It is ready.'))
  const list = lines.findIndex((line) => line.includes('↧ Files and links'))
  expect(lines.slice(words + 1, list).filter((line) => line !== '')).toEqual([])
  expect(list - words).toBeLessThanOrEqual(2)
})

test('a point the user decides shows its options with the recommended one, and how to sign in', () => {
  const text = statusText(
    [
      {
        kind: 'decide',
        title: 'Your decision',
        items: ['Which runner?', 'Sign in to Figma', 'Merge PR #1?'],
        points: [
          { options: ['Vitest', 'Jest'], recommended: 'Vitest', signIn: null },
          { options: [], recommended: null, signIn: 'Figma' },
          null,
        ],
      },
    ],
    (_kind, words) => words,
  )
  expect(text).toBe(
    [
      '! Your decision',
      '  ! Which runner?',
      '    Vitest (recommended) · Jest',
      '  ! Sign in to Figma',
      '    Sign in to Figma: vecdo mcp login Figma',
      '  ! Merge PR #1?',
    ].join('\n'),
  )
})
