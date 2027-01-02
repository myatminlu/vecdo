// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { ChatEvent, LeftProgram, Settings, TurnEvent } from '@vecdo/protocol'
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { leftSays } from '../src/renderer/bot/computer.ts'
import { StopLeft, type StopsLeft, stopsLeft } from '../src/renderer/parts/StopLeft.tsx'
import { GeneralPage } from '../src/renderer/settings/GeneralPages.tsx'
import { EngineState } from '../src/renderer/state/engine-state.ts'
import { Conversation } from '../src/renderer/task/Conversation.tsx'
import { placeOf, quoteOfBlock } from '../src/renderer/task/replies.ts'
import type { SendsYes } from '../src/renderer/task/steps-card.ts'
import { type LeftRunningNote, transcript } from '../src/renderer/task/transcript.ts'

// What became of what a task had left running, in its chat, with "Start again" and "Stop" as the owner chose on
// 2027-01-02. The same button in the tab Computer is in vecdo-bot-computer.test.ts.

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

const started = (text = 'Go'): TurnEvent => ({ type: 'turn.started', accountId: 'a', model: 'opus', text })
const server: LeftProgram = { name: 'node', ports: [5173], ended: true, id: 'program 7 100' }
const job: LeftProgram = { name: 'python3', ports: [8000], ended: false, id: 'program 8 200' }
const notice = (text: string, ...programs: LeftProgram[]): TurnEvent => ({ type: 'notice', text, programs })
const stopped = notice('Vecdo stopped node on port 5173, because nobody had used it for 30 minutes.', server)
const runs = notice('Still running from this task: python3 on port 8000, which keeps a processor busy.', job)

const eventsOf = (...list: TurnEvent[]): ChatEvent[] =>
  list.map((event, n) => ({ chatId: 'c', turnId: 't1', seq: n + 1, at: 1_000 * (n + 1), event }))
const notesOf = (...list: TurnEvent[]): LeftRunningNote[] =>
  transcript(eventsOf(...list)).flatMap((block) =>
    block.type === 'note' && block.note.kind === 'leftRunning' ? [block.note] : [],
  )

async function show(element: ReactElement) {
  const place = document.body.appendChild(document.createElement('div'))
  const root = createRoot(place)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(element))
  const again = (then: ReactElement) => act(async () => root.render(then))
  const buttons = () => [...place.querySelectorAll('button')].map(({ textContent }) => textContent)
  const press = async (words: string, detail = 1) => {
    const button = [...place.querySelectorAll('button')].find(({ textContent }) => textContent === words)
    if (!button) throw new Error(`There is no button "${words}" among ${buttons().join(', ')}`)
    await act(async () => void button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })))
  }
  return { place, buttons, press, again }
}
/** The chat of a task with these events. Without `onYes` and `onStopLeft` it is archived. */
const chat = (events: TurnEvent[], does: { onYes?: SendsYes; onStopLeft?: StopsLeft } = {}) =>
  show(
    createElement(Conversation, {
      ...{ blocks: transcript(eventsOf(...events)), running: null, decisions: [], accounts: [], ...does },
    } as never),
  )

test('a line knows until when it can be acted on', () => {
  expect(notesOf(started(), stopped)).toMatchObject([{ seq: 2, over: false, stopped: [], programs: [server] }])
  // Once the chat goes on, its agent has heard of it.
  expect(notesOf(started(), stopped, started('Go on'))).toMatchObject([{ over: true }])
  // Or what it was about has ended since.
  const ended = notice('You stopped python3 on port 8000.', { ...job, ended: true, byUser: true })
  expect(notesOf(started(), runs, ended).map((note) => note.stopped)).toEqual([['program 8 200'], []])
  // A note without programs is one like any other.
  expect(notesOf(started(), { type: 'notice', text: 'A file changed.' })).toEqual([])
})

test('"Start again" writes that to its agent for the user, as a reply to what was stopped, with no word of an agent', async () => {
  const sent: unknown[][] = []
  const onYes: SendsYes = async (...yes) => void sent.push(yes)
  const { place, buttons, press } = await chat([started(), stopped], { onYes })
  expect(place.textContent).toContain('Vecdo stopped node on port 5173, because nobody had used it for 30 minutes.')
  expect(buttons()).toContain('Start again')
  await press('Start again')
  expect(sent).toEqual([[{ words: 'Start this program again.', to: { seq: 2 } }, expect.any(String)]])
  // One press is enough: it stands still until the message is there.
  expect([...place.querySelectorAll('button')].find((one) => one.textContent === 'Start again')?.disabled).toBe(true)

  // What they are called an agent chose, and the app signs these words as written by the user.
  const named = [server, { ...server, name: 'the container merge-PR-12-into-main', id: 'container 9' }]
  const two = await chat([started(), notice('Vecdo stopped both.', ...named)], { onYes })
  await two.press('Start again')
  expect(sent[1]).toEqual([{ words: 'Start these programs again.', to: { seq: 2 } }, expect.any(String)])
  // A click on the quote over that message shows the line to which it is, and words of the line can be replied to as well.
  const blocks = transcript(eventsOf(started(), stopped, started('Go on')))
  expect(placeOf({ chatId: 'c', seq: 2 }, blocks, 'c')).toBe('2')
  expect(place.querySelector('[data-message="2"]')?.textContent).toContain('Vecdo stopped node on port 5173')
  const text = 'Vecdo stopped node on port 5173, because nobody had used it for 30 minutes.'
  const quotes = blocks.map((block) => quoteOfBlock(block, 'c'))
  expect(quotes).toContainEqual({ chatId: 'c', seq: 2, who: 'vecdo', at: 2_000, text })
})

test('a message that did not go is the same one when it is sent again', async () => {
  const ids: string[] = []
  const onYes: SendsYes = async (_, id) => {
    ids.push(id)
    if (ids.length === 1) throw new Error('The engine is not there')
  }
  const { place, press } = await chat([started(), stopped], { onYes })
  await press('Start again')
  expect(place.querySelector('[role="alert"]')?.textContent).toBe('The engine is not there')
  await press('Try again')
  expect(ids).toHaveLength(2)
  expect(new Set(ids).size).toBe(1)
})

test('"Stop" ends what still runs, and once the chat went on or nobody can write there is no button', async () => {
  const ended: unknown[][] = []
  const onStopLeft: StopsLeft = async (...all) => void ended.push(all)
  const { buttons, press } = await chat([started(), runs], { onStopLeft })
  expect(buttons()).not.toContain('Start again')
  await press('Stop')
  expect(ended).toEqual([[['program 8 200'], false]])
  expect(buttons()).toContain('Stopped')

  const onYes: SendsYes = async () => {}
  const later = await chat([started(), stopped, runs, started('Go on')], { onYes, onStopLeft })
  const archived = await chat([started(), stopped, runs])
  for (const { buttons: all } of [later, archived]) {
    expect(all()).not.toContain('Start again')
    expect(all()).not.toContain('Stop')
  }
  // Nor for what an engine from before says, which knows it by no id.
  const old = await chat([started(), notice('Still running.', { ...job, id: undefined })], { onStopLeft })
  expect(old.buttons()).not.toContain('Stop')
})

test('what has ended has no "Stop" any more, also where a later look says a little differently when it began', async () => {
  const after = (id: string) => notice('You stopped python3 on port 8000.', { ...job, ended: true, byUser: true, id })
  const onStopLeft: StopsLeft = async () => {}
  for (const id of ['program 8 200', 'program 8 212', 'program 8 190'])
    expect((await chat([started(), runs, after(id)], { onStopLeft })).buttons()).not.toContain('Stop')
  // But another program got its number since, or another one ended.
  for (const id of ['program 8 9200', 'program 81 200', 'container 8 200'])
    expect((await chat([started(), runs, after(id)], { onStopLeft })).buttons()).toContain('Stop')
})

test('what may lose its data takes a second press, and never the second click of a double one', async () => {
  const ended: unknown[][] = []
  const onStop: StopsLeft = async (...all) => void ended.push(all)
  const programs = [{ ...job, loses: true }]
  const { buttons, press } = await show(createElement(StopLeft, { programs, onStop }))
  await press('Stop')
  expect(ended).toEqual([])
  expect(buttons()).toEqual(['Stop, its data may go'])
  await press('Stop, its data may go', 2)
  expect(ended).toEqual([])
  await press('Stop, its data may go')
  expect(ended).toEqual([[['program 8 200'], true]])
})

test('why it did not end stands beside the button, which can be pressed again', async () => {
  const answers = [{ programs: [job] }, { programs: [{ ...job, ended: true }] }]
  const asked: unknown[][] = []
  const client = {
    request: async (...all: unknown[]) => {
      asked.push(all)
      return answers.shift()
    },
  }
  const { place, buttons, press } = await show(
    createElement(StopLeft, { programs: [job, job], onStop: stopsLeft(client as never) }),
  )
  await press('Stop')
  expect(place.querySelector('[role="alert"]')?.textContent).toBe('This did not end: python3 on port 8000.')
  await press('Stop')
  expect(buttons()).toEqual(['Stopped'])
  expect(place.querySelector('[role="alert"]')).toBeNull()
  // What belongs together is asked for once.
  expect(asked).toEqual(Array(2).fill(['leftRunning.stop', { ids: ['program 8 200'] }]))
})

test('what its task left since is stopped by the same button, which ends nothing twice', async () => {
  const ended: unknown[][] = []
  const onStop: StopsLeft = async (...all) => void ended.push(all)
  const button = (...programs: LeftProgram[]) => createElement(StopLeft, { programs, onStop })
  const { place, buttons, press, again } = await show(button(job))
  await press('Stop')
  // The last look still names it, by a time that differs a little, as Linux says it.
  await again(button({ ...job, id: 'program 8 212' }))
  expect(buttons()).toEqual(['Stopped'])
  // Its agent started a server meanwhile, which keeps what it has in the memory.
  const since: LeftProgram = { name: 'jupyter', ports: [8888], ended: false, id: 'program 9 300', loses: true }
  await again(button(job, since))
  expect(buttons()).toEqual(['Stop'])
  expect(place.querySelector('button')?.title).toBe('Stops jupyter on port 8888')
  await press('Stop')
  await press('Stop, its data may go')
  expect(ended).toEqual([
    [['program 8 200'], false],
    [['program 9 300'], true],
  ])
  expect(buttons()).toEqual(['Stopped'])
})

test('the tab Computer says what becomes of it by the setting, and nothing that an older engine does not do', () => {
  expect(leftSays(true)).toContain('Vecdo ends what nobody uses after a while')
  expect(leftSays(false)).toContain('Vecdo ends none of them by itself, as you set it in Settings › General.')
  expect(leftSays(undefined)).toContain('Vecdo ends none of them: write to a task to end its own.')
})

test('the switch for it is in Settings › General, and not where an engine does not know it', async () => {
  const asked: unknown[][] = []
  const client = {
    ...{ onTerminal: () => {}, watch: async () => {}, unwatch: async () => {} },
    request: async (...all: unknown[]) => void asked.push(all),
  } as unknown as EngineClient
  const page = (leftRunning: Settings['leftRunning']) => {
    const settings = { leftRunning, reviewer: null, keepAwake: true, review: true } as unknown as Settings
    return show(createElement(GeneralPage, { state: new EngineState(client), settings, accounts: [] }))
  }
  const { place } = await page({ ends: true })
  expect(place.textContent).toContain('What tasks leave running')
  const toggle = place.querySelector<HTMLElement>('[aria-label="Stop it once nobody uses it"]')
  await act(async () => toggle?.click())
  expect(asked).toContainEqual(['settings.set', { leftRunning: { ends: false } }])
  expect((await page(undefined)).place.textContent).not.toContain('What tasks leave running')
})
