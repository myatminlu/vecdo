import { PhoneLink, type PhoneNow, phoneAnswer, phoneChoice } from '@vecdo/client'
import { DecisionCategory } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { BOT_TOOLS, CARD_TOOL } from '../../engine/src/vecdo-bot-words.ts'
import { temporaryFolder } from '../../engine/test/helpers.ts'
import { startWorld } from '../scripts/world.ts'
import { makeKey, signerOf } from '../src/key.ts'
import { headWords, kindWords, stepWords } from '../src/words.ts'

// `pnpm phone:try` without its page: the pretended computer (`world.ts`) and the line of the phone to it, with the key
// that the page makes. It breaks when the engine, the protocol or the client change in a way that the phone does not know.

const PATIENTLY = { timeout: 30_000, interval: 20 }

test('every tool of the bot and every kind of question has words of its own on the phone', () => {
  const tools = [...BOT_TOOLS.map(({ name }) => name), CARD_TOOL]
  const words = tools.map((tool) => stepWords({ id: tool, tool, how: 'well' }))
  expect(words).not.toContain('Did something')
  expect(DecisionCategory.options.map(kindWords)).not.toContain('Asks you')
})

test('the pretended phone is added, writes, starts a task, stops all, loses its computer and is removed', async () => {
  const world = await startWorld({ page: 'http://127.0.0.1:1', folder: temporaryFolder() })
  onTestFinished(() => world.close())
  const key = await makeKey()
  // It calls before the user has added it, and is told nothing.
  const link = new PhoneLink({ url: async () => (await world.look()).url, signer: signerOf(key) })
  onTestFinished(() => link.close())
  const becomes = (is: (now: PhoneNow) => boolean) => vi.waitFor(() => expect(is(link.now)).toBe(true), PATIENTLY)
  await becomes(({ state }) => state === 'unknown')
  await world.act({ do: 'add', id: key.id, name: 'Pretended phone', publicKey: key.publicKey })
  link.wake()

  // Two tasks wait for the user from the start, and whatever asks later comes too.
  await becomes(({ screen }) => screen.cards.length === 2)
  for (const waits of [3, 4, 5, 6]) {
    await world.act({ do: 'ask' })
    await becomes(({ screen }) => screen.cards.length === waits)
  }
  const kinds = link.now.screen.cards.map(({ kind }) => kind)
  expect(kinds.toSorted()).toEqual(['publish', 'push', 'question', 'question', 'question', 'tool'])
  // With which login a task would work, only the computer says.
  expect(link.now.screen.cards.find(({ kind }) => kind === 'tool')).toMatchObject({
    ...{ title: 'Start a new task', rest: 'Your computer says with which account.' },
  })
  expect(JSON.stringify(link.now.screen.cards)).not.toContain('Pretended')
  for (const waits of [5, 4, 3, 2, 1, 0]) expect((await world.act({ do: 'answer' })).waiting).toBe(waits)
  await becomes(({ screen }) => screen.cards.length === 0)

  // The bot answers in the language that it is written to, and what the user chooses really starts a task.
  const answered = () => {
    const last = link.now.screen.items.findLast(({ kind }) => kind === 'answer')
    return last?.kind === 'answer' && !link.now.screen.bot?.working ? phoneAnswer(last.text, true) : null
  }
  link.say('ဒီနေ့ ဘာလုပ်ရမလဲ။')
  await vi.waitFor(() => expect(answered()?.text).toContain('> ဒီနေ့ ဘာလုပ်ရမလဲ။'), PATIENTLY)
  const [ask] = answered()?.asks ?? []
  expect(ask?.options).toEqual(['စပါ', 'နောက်မှ'])
  if (ask) link.say(phoneChoice(ask, 'စပါ'))
  await becomes(({ screen }) => screen.tasks.some(({ name, led }) => name === 'Try 1' && led))

  await link.stop()
  await becomes((now) => headWords(now).startsWith('Stopped'))
  expect((await world.look()).stopped).toBe(true)
  expect((await world.act({ do: 'goOn' })).stopped).toBe(false)

  await world.act({ do: 'sleep', on: true })
  await becomes(({ state }) => state === 'calling')
  link.say('While it sleeps')
  expect(link.now.outbox).toHaveLength(1)
  await world.act({ do: 'sleep', on: false })
  await becomes(({ outbox, state }) => state === 'open' && outbox.length === 0)
  expect(link.now.screen.items.filter((item) => item.kind === 'said' && item.text === 'While it sleeps')).toHaveLength(
    1,
  )

  expect((await world.act({ do: 'remove', id: key.id })).phones).toEqual([])
  await becomes(({ state, screen }) => state === 'unknown' && screen.items.length === 0)
  // Many turns one after the other: a busy computer needs more than the 60 s of a test.
}, 180_000)
