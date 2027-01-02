// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatEvent, TurnEvent } from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { account, botTask, engineOf, fillPage, openWindow, type PlayedEngine, settle, taskOf } from './chat-window.ts'

// "Reply to this" over words that the user selected, pressed as a mouse presses it. Until 2027-01-01 it did nothing in the
// app: it went away as soon as the mouse was down on it, so that no click ever reached it. A test that only calls `click`
// does not see that, nor does one in which its class has one name.

// In the app it has several, because it takes some of its look from another file (`composes`).
vi.mock('../src/renderer/task/SelectionReply.module.css', () => ({ default: { reply: 'reply meta main' } }))

const WHERE = { left: 400, top: 300, right: 600, bottom: 340, width: 200, height: 40, x: 400, y: 300 }

beforeAll(async () => {
  fillPage()
  // jsdom lays nothing out, so it does not know where words are.
  Range.prototype.getBoundingClientRect = () => ({ ...WHERE, toJSON: () => WHERE })
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)

afterEach(() => {
  document.getSelection()?.removeAllRanges()
  localStorage.clear()
})

const ANSWER = [
  'ပြီးပါပြီ။',
  '- ပထမ အချက် ဖြစ်ပါတယ်။\n- နောက် task တိုင်း သိအောင် `rules.md` မှာ "UI ပြောင်းတာတိုင်း approve ယူပါ" လို့ ရေးချင်ပါတယ်။',
  'It is all in [the list](https://example.com/list) now.',
  'Nothing else is open.',
].join('\n\n')

const chatOf = (chatId: string, ...events: TurnEvent[]): ChatEvent[] =>
  events.map((event, at) => ({ chatId, seq: at + 1, turnId: 'turn', at: Date.now() - 60_000, event }))
const answered = (chatId: string, text = ANSWER) =>
  chatOf(
    chatId,
    { type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text: 'How is it?' } as TurnEvent,
    { type: 'text.delta', text },
    { type: 'turn.finished' } as TurnEvent,
  )

/** The window with this chat open, and what somebody does there who selects words with the mouse. */
async function opened(engine: PlayedEngine, title: string) {
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open(title)
  const find = (words: string, from: Node) => {
    const texts = document.createTreeWalker(from, NodeFilter.SHOW_TEXT)
    for (let node = texts.nextNode() as Text | null; node; node = texts.nextNode() as Text | null) {
      const at = node.data.indexOf(words)
      if (at >= 0) return { node, at, end: at + words.length }
    }
    throw new Error(`"${words}" is not in the chat`)
  }
  return {
    ...window,
    /** From the beginning of these words to the end of those, in the last message that has them. */
    select: async (from: string, to = from) => {
      const message = [...window.holder.querySelectorAll('[data-message]')].findLast((one) =>
        one.textContent?.includes(from),
      )
      if (!message) throw new Error(`No message has "${from}"`)
      const [start, end] = [find(from, message), find(to, message)]
      document.getSelection()?.setBaseAndExtent(start.node, start.at, end.node, end.end)
      document.dispatchEvent(new Event('selectionchange'))
      await settle()
    },
    offered: () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Reply to this') ?? null,
    /** As a browser does it: a button that is gone by the time that the mouse goes up is not clicked. */
    clicks: async (button: HTMLElement | null) => {
      if (!button) throw new Error('There is no "Reply to this"')
      const does = (on: Element, type: string) =>
        act(() => void on.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 })))
      does(button, 'pointerdown')
      if (button.isConnected) does(button, 'mousedown')
      await settle()
      const at = button.isConnected ? button : document.body
      for (const type of ['pointerup', 'mouseup', 'click']) does(at, type)
      await settle()
    },
    /** What the message box shows over the words: to whom it replies and with what. */
    quote: () =>
      window.composer()?.querySelector('[aria-label="Do not reply to it"]')?.parentElement?.textContent ?? null,
  }
}

test('a click on it in the chat of Vecdo Bot puts only the selected words over the message, which goes with them', async () => {
  const engine = engineOf({ tasks: [botTask()], events: { bot: answered('bot') } })
  const { select, offered, clicks, quote, editor, types, press } = await opened(engine, 'Vecdo Bot')
  types('ဟုတ်ကဲ့၊ ရေးပါ')
  // A point with code in it, as the user selected it.
  await select('နောက် task', 'ရေးချင်ပါတယ်။')
  await clicks(offered())
  const words = 'နောက် task တိုင်း သိအောင် rules.md မှာ "UI ပြောင်းတာတိုင်း approve ယူပါ" လို့ ရေးချင်ပါတယ်။'
  expect(quote()).toContain(words)
  expect(quote()).not.toContain('ပထမ')
  // They write on where they were: nothing of it is lost, and the keys are in the box.
  expect([editor().textContent, document.activeElement === editor()]).toEqual(['ဟုတ်ကဲ့၊ ရေးပါ', true])
  expect([offered(), document.getSelection()?.toString()]).toEqual([null, ''])
  await press('Send')
  await settle()
  expect(engine.turns().at(-1)).toMatchObject({
    chatId: 'bot',
    text: 'ဟုတ်ကဲ့၊ ရေးပါ',
    replyTo: { seq: 2, words },
  })
})

test('it works in the chat of a task while its agent works, over several paragraphs and a link', async () => {
  const task = taskOf('prices', 'Prices', { status: 'running' })
  const engine = engineOf({ tasks: [task], events: { prices: answered('prices') } })
  const { select, offered, clicks, quote, editor } = await opened(engine, 'Prices')
  engine.comes('prices', 'next', {
    ...{ type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text: 'Go on' },
  } as TurnEvent)
  engine.comes('prices', 'next', { type: 'text.delta', text: 'The next one comes' })
  await settle()
  await select('It is all in', 'else is open.')
  await clicks(offered())
  expect(quote()).toContain('the list (https://example.com/list) now.')
  expect(quote()).toContain('Nothing else is open.')
  expect(document.activeElement).toBe(editor())
})

test('no element is looked for by the class of a stylesheet, because such a class can have several names', () => {
  const from = join(import.meta.dirname, '../src/renderer')
  const sources = readdirSync(from, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name))
  expect(sources.length).toBeGreaterThan(300)
  const found = sources.filter((name) => readFileSync(join(from, name), 'utf8').includes('`.${styles.'))
  expect(found).toEqual([])
})
