import {
  type ChatEvent,
  GO_ON_AFTER,
  type GoesOn,
  STATUS_FENCE,
  type TaskState,
  type TurnEvent,
  type WaitsYours,
} from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  cardsOf,
  firstOf,
  firstWords,
  goesWith,
  type Placed,
  placed,
  saidBefore,
  sinceWords,
} from '../src/renderer/decisions/needs-you.ts'
import { type BoxEntry, boxOf as decisionBox } from '../src/renderer/shell/lead.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { transcript } from '../src/renderer/task/transcript.ts'
import { asking, stands, stood } from './states.ts'

// What stands on the page of all that needs the user, where, and in which words. How it is answered there is in
// needs-you-page.test.ts.

const task = (name: string, state: TaskState, archivedAt: number | null = null): Task =>
  ({
    workspace: { id: name, projectId: 'shop', leadChatId: null, archivedAt, createdAt: 1 },
    chat: { id: `chat ${name}`, workspaceId: name, title: name, ...stood('finished', { state }), updatedAt: state.at },
  }) as unknown as Task
/** One that asks, at a time, and goes on by itself with all of it, or not. */
const asks = (name: string, at: number, goes = false): Task => {
  const goesOn: GoesOn = { at: at + GO_ON_AFTER * 60_000, turnId: 'turn', asks: [1] }
  return task(name, { ...asking(`${name}?`, at), ...(goes ? { goesOn } : {}) })
}
const working = (name: string): Task => task(name, stands('works'))
const boxOf = (tasks: Task[]): BoxEntry[] => decisionBox({ chats: [], waiting: [], bot: null }, tasks)
/** How they stand on the page, those that need nobody any more in brackets. */
const shown = (all: readonly Placed[]) =>
  all.map(({ entry, group, open }) => {
    const name = entry.task.workspace.id
    return `${group}: ${open ? name : `(${name})`}`
  })

test('what waits for the user is told from what goes on by itself, in the order of the Decision Box', () => {
  const tasks = [asks('Colour', 30, true), asks('Release', 20), asks('Font', 10, true)]
  expect(shown(placed([], boxOf(tasks), tasks))).toEqual(['goes: Colour', 'waits: Release', 'goes: Font'])
  // Where a part of it waits for them, the task needs them.
  const part = task('Part', {
    ...asking('Part?', 40, 2),
    goesOn: { at: 100, turnId: 'turn', asks: [1] },
    stays: { turnId: 'turn', asks: [{ ask: 2, why: 'yours' }] } as WaitsYours,
  })
  expect(shown(placed([], boxOf([part]), [part]))).toEqual(['waits: Part'])
})

test('nothing moves while they answer: what is answered stays as a line, what comes stands after it', () => {
  const [a, b, c] = [asks('A', 30), asks('B', 20), asks('C', 10, true)]
  const first = placed([], boxOf([a, b, c]), [a, b, c])
  expect(shown(first)).toEqual(['waits: A', 'waits: B', 'goes: C'])

  // A is answered, here or on the phone, and a new one asks: it is the newest, and still comes last.
  const later = [working('A'), b, c, asks('D', 90)]
  const second = placed(first, boxOf(later), later)
  expect(shown(second)).toEqual(['waits: (A)', 'waits: B', 'goes: C', 'waits: D'])

  // One that they begin to answer is held by that: it stays where they are answering it.
  const held = [working('A'), b, asks('C', 10), asks('D', 90)]
  const third = placed(second, boxOf(held), held)
  expect(shown(third)).toEqual(['waits: (A)', 'waits: B', 'goes: C', 'waits: D'])

  // It asks something else after that, and A asks again: each in its place, by what it asks now.
  const again = [asks('A', 200), b, asks('C', 210), asks('D', 90)]
  expect(shown(placed(third, boxOf(again), again))).toEqual(['waits: A', 'waits: B', 'waits: C', 'waits: D'])
})

test('a task that asks in the middle of its work and then at the end of it is looked at anew', () => {
  const now = { ...task('A', stands('needs', { waitsFor: 'answer', at: 5 })) }
  now.chat = { ...now.chat, status: 'waiting', waitingFor: { title: 'Which one?' } } as Task['chat']
  const first = placed([], boxOf([now]), [now])
  expect(shown(first)).toEqual(['waits: A'])
  const ended = asks('A', 20, true)
  expect(shown(placed(first, boxOf([ended]), [ended]))).toEqual(['goes: A'])
})

test('what they archive or put away leaves, but not one that asks something else by then', () => {
  const tasks = [asks('A', 30), asks('B', 20), asks('C', 10)]
  const first = placed([], boxOf(tasks), tasks)
  const putAway = new Map([
    ['A', 30],
    ['C', 5],
  ])
  const now = [task('A', stands('done')), task('B', stands('done'), 99), task('C', stands('done'))]
  // C was put away for what it asked before, and what it asked since somebody answered.
  expect(shown(placed(first, boxOf(now), now, putAway))).toEqual(['waits: (C)'])
  // Until the engine has it, one that is put away still stands in the Decision Box, and so it does here.
  expect(shown(placed(first, boxOf(tasks), tasks, putAway))).toEqual(['waits: A', 'waits: B', 'waits: C'])
  // One whose task is gone altogether has nothing to show.
  expect(placed(first, [], [])).toEqual([])
})

test('one that they hide meanwhile leaves, and one that was hidden before is there as any other', () => {
  const hide = (one: Task, at: number, needs: boolean): Task => ({
    ...one,
    workspace: { ...one.workspace, hiddenAt: at, hiddenNeeds: needs },
  })
  // B was hidden while it worked, and needs them since.
  const [a, b] = [asks('A', 30), hide(asks('B', 20), 10, false)]
  const first = placed([], boxOf([a, b]), [a, b])
  expect(shown(first)).toEqual(['waits: A', 'waits: B'])

  // They hide A although it asks: nobody answered it, so no line says that it goes on.
  const now = [hide(a, 40, true), b]
  const second = placed(first, boxOf(now), now)
  expect(shown(second)).toEqual(['waits: B'])

  // B stays hidden once it is answered, and has its line where they answered it, until they hide it once more.
  const answered = [now[0] as Task, hide(working('B'), 10, false)]
  const third = placed(second, boxOf(answered), answered)
  expect(shown(third)).toEqual(['waits: (B)'])
  const again = [now[0] as Task, hide(working('B'), 50, false)]
  expect(placed(third, boxOf(again), again)).toEqual([])
})

test('a long list begins with so many that need them, with the lines between', () => {
  const at = (open: boolean, n: number): Placed => ({
    ...{ entry: { task: working(`${n}`), need: '', updatedAt: 0 }, group: 'waits', open },
  })
  const all = [true, false, true, false, false, true, true].map(at)
  expect(firstOf(all, 2)).toEqual(all.slice(0, 5))
  expect(firstOf(all, 3)).toEqual(all.slice(0, 6))
  expect(firstOf(all, 4)).toBe(all)
  expect(firstOf([], 2)).toEqual([])
})

test('the line of a task says how it goes on after they answered', () => {
  expect(sinceWords(stood('running', { state: stands('works') }))).toBe('Goes on now')
  expect(
    sinceWords(stood('running', { state: stands('works'), lined: { since: 1, before: 2, waitsFor: 'turn' } })),
  ).toBe('Goes on soon')
  expect(sinceWords(stood('finished', { state: stands('done') }))).toBe('Done')
  expect(sinceWords(stood('finished', { state: stands('problem', { what: 'Checks failed on #12' }) }))).toBe(
    'Checks failed on #12',
  )
})

const COLOUR = { text: 'Which colour?', options: ['Blue', 'Green'], recommended: 'Blue' }
const RELEASE = { text: 'Release it now?', options: ['Yes', 'Not yet'], recommended: 'Not yet' }
const answer = (said: string, ...points: object[]) =>
  `${said}\n\n\`\`\`${STATUS_FENCE}\n${JSON.stringify({ done: { title: 'Done', items: ['The **page**'] }, ...(points.length > 0 ? { decide: { title: 'Yours', items: points } } : {}) })}\n\`\`\``
/** The blocks of a chat from what happens in it, one turn after the other. */
const blocksOf = (...events: TurnEvent[]) => {
  let turn = 0
  return transcript(
    events.map((event, n): ChatEvent => {
      if (event.type === 'turn.started') turn++
      return { chatId: 'chat', turnId: `turn ${turn}`, seq: n + 1, at: n, event }
    }),
  )
}
const user = (text: string) =>
  ({ type: 'turn.started', accountId: 'a', model: 'opus', effort: null, text }) as TurnEvent
const says = (text: string) => ({ type: 'text.delta', text }) as TurnEvent
const ends = { type: 'turn.finished' } as TurnEvent

test('the cards of a task are those that ask them now, and one that was open here until it goes on', () => {
  const asked = [user('Build it'), says(answer('Built.', COLOUR, RELEASE)), ends]
  const open = cardsOf(blocksOf(...asked))
  expect(open.map(({ left }) => left?.items.map(({ what }) => what))).toEqual([[COLOUR.text, RELEASE.text]])
  const [card] = open
  if (!card) throw new Error('No card')
  // They answer in the chat: the card says so for as long as this page knew it as open, and never on one opened later.
  const since = blocksOf(...asked, user('1. Blue\n2. Not yet'))
  expect(cardsOf(since)).toEqual([])
  expect(cardsOf(since, new Set([card.id])).map(({ open: still }) => still)).toEqual([false])

  // With what it goes on: only what goes, each with its answer, and nothing for a card of another turn.
  const goesOn: GoesOn = { at: 9, turnId: 'turn 1', asks: [1] }
  expect(goesWith(open, goesOn)).toEqual([{ what: COLOUR.text, answer: 'Blue' }])
  expect(goesWith(open, { ...goesOn, turnId: 'turn 7' })).toEqual([])
  expect(goesWith([], goesOn)).toEqual([])
})

test('what the agent said before it asked is of the same turn, since anybody last wrote there', () => {
  const blocks = blocksOf(user('Build it'), says(answer('Built.', COLOUR)), ends)
  const [card] = cardsOf(blocks)
  expect(firstWords(saidBefore(blocks, card) ?? '')).toBe('Built.')
  // A question in the middle of its work: what it said last, and never of the work before.
  const next = blocksOf(user('Build it'), says(answer('Built.', COLOUR)), ends, user('Blue'))
  expect(saidBefore(next, undefined)).toBeNull()
  const more = blocksOf(user('Build it'), says('Built.'), ends, user('Blue'), says('I looked at the button.'))
  expect(saidBefore(more, undefined)).toBe('I looked at the button.')
})

test('the first words read as words: no marks, no code, no table, no status', () => {
  expect(firstWords('## Done\n\n- **Two** pages with [the list](docs/list.md) and `one` button\n1. More')).toBe(
    'Done Two pages with the list and one button More',
  )
  expect(firstWords('Compared.\n\n| Shop | Price |\n|---|---:|\n| Bago | 465 |\n\n---\n\nAll need five days.')).toBe(
    'Compared. All need five days.',
  )
  expect(firstWords('Look:\n```ts\nconst a = 1\n```\nThat is all.')).toBe('Look: That is all.')
  expect(firstWords('> ဈေးနှုန်း **သုံးခု** ကို နှိုင်းယှဉ်ပြီးပါပြီ။')).toBe('ဈေးနှုန်း သုံးခု ကို နှိုင်းယှဉ်ပြီးပါပြီ။')
  expect(firstWords(answer('Built.', COLOUR))).toBe('Built.')
  // An answer that is only its status says the first thing of that, and never the question itself.
  expect(firstWords(answer('', COLOUR))).toBe('The page')
  expect(firstWords('snake_case and 2 * 3 stay as they are')).toBe('snake_case and 2 * 3 stay as they are')
  expect(firstWords('')).toBe('')
})

test('a text that is made to take long does not', () => {
  const began = performance.now()
  for (const piece of [' ', '|', '-', '[', '`', '*', '> ', '[a](', '```']) firstWords(`${piece.repeat(200_000)}x`)
  expect(performance.now() - began).toBeLessThan(2_000)
})
