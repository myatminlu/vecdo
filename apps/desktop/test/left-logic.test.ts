import type { ChatEvent, LeftToYou, TurnEvent } from '@vecdo/protocol'
import { leftText } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  agentLeft,
  asksAll,
  type Carried,
  carriedAnswers,
  matchThings,
  SKIPPED,
  withActions,
} from '../src/renderer/task/left.ts'
import { type Block, transcript } from '../src/renderer/task/transcript.ts'

// What the independent review of PR #166 at ba65160 found, with the cards of a chat and the answers kept for them: which
// card gives way to which, which thing of one card is which of another, and what a card takes on from the ones before.

const chatId = crypto.randomUUID()
const work = crypto.randomUUID()

/** Events numbered from 1, with a new turn id at each turn.started, like the engine. */
function events(...list: (TurnEvent & { id?: string })[]): ChatEvent[] {
  let turnId: string = crypto.randomUUID()
  return list.map((given, index) => {
    const { id, ...rest } = given
    const event = given.type === 'turn.started' ? rest : given
    if (given.type === 'turn.started') turnId = id ?? crypto.randomUUID()
    return { chatId, seq: index + 1, turnId, at: 1_000 * (index + 1), event: event as TurnEvent }
  })
}

const thing = (what: string, point: string | null): LeftToYou['items'][number] => ({
  ...{ what, why: 'yours.', leaning: null, reason: '', sure: null, options: [], point },
})
const card = (...items: LeftToYou['items']): LeftToYou => ({
  items,
  next: 'The agent goes on now with what the Decider answered, and takes your answers in when they come.',
  decisionId: null,
})
const status = (...points: string[]) =>
  `Done.\n\n\`\`\`vecdo-status\n${JSON.stringify({ decide: { title: 'Decide', items: points } })}\n\`\`\``
const lefts = (blocks: Block[]) => blocks.flatMap((block) => (block.type === 'left' ? [block] : []))

test('an answer given in a card of the Decider comes along through an agent card that was used for another thing', () => {
  const PA = 'PR #12 ကို dev ထဲ merge လုပ်မလား'
  const PB = 'GitHub Pro ဝယ်မလား'
  const PC = 'Login ခလုတ်ရဲ့ အရောင်'
  const d1 = card(thing('Merge PR #12', PA), thing('Buy GitHub Pro', PB))
  const d2 = card(thing('Merge PR #12', PA), thing('Buy GitHub Pro', PB), thing('Colour', PC))
  const blocks = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'm', text: 'Build it' },
      { type: 'text.delta', text: status(PA, PB) },
      { type: 'turn.finished' },
      { type: 'notice', text: leftText(d1), left: d1 },
      // The Decider goes on with the rest, the agent asks again in its status, and the Decider leaves all of it again.
      { type: 'turn.started', accountId: work, model: 'm', text: 'Go on', byDecider: true },
      { type: 'text.delta', text: status(PA, PC) },
      { type: 'turn.finished' },
      { type: 'notice', text: leftText(d2), left: d2 },
    ),
  )
  const [a1, c1, a2, c2] = lefts(blocks)
  expect([a1?.source, c1?.source, a2?.source, c2?.source]).toEqual(['agent', 'decider', 'agent', 'decider'])
  expect([c1?.open, c1?.again, a2?.superseded, c2?.open]).toEqual([false, true, true, true])
  expect(c2?.carry?.map(({ id }) => id)).toEqual([a1?.id, c1?.id, a2?.id])
  // The user answered "Merge PR #12" in the first card of the Decider (B still open, so nothing went), and while the
  // agent's card of round 2 showed, answered its colour there. They never touched "Merge PR #12" in it.
  const kept: Record<string, { answers: (string | null)[]; drafts?: string[]; sent: boolean }> = {
    [c1?.id ?? '']: { answers: ['ခဏစောင့်ပါ', null], drafts: ['', ''], sent: false },
    [a2?.id ?? '']: { answers: [null, 'မီးခိုးရောင်'], drafts: ['', ''], sent: false },
  }
  const taken = carriedAnswers(c2?.left as LeftToYou, c2?.carry ?? [], (id) => kept[id] ?? null)
  // The agent's card left "Merge PR #12" alone, so the answer of the Decider's first card comes along, with the colour.
  expect(taken).toEqual({ answers: ['ခဏစောင့်ပါ', null, 'မီးခိုးရောင်'], drafts: ['', '', ''] })
})

test('a card gives way to a later one that asks every thing of it, also when another card came between', () => {
  const r1 = card(thing('Buy GitHub Pro?', null), thing('Which colour?', null))
  const r2 = card(thing('Size?', null))
  const r3 = card(thing('Buy GitHub Pro?', null), thing('Which colour?', null), thing('Size?', null))
  const round = (n: number, left: LeftToYou): TurnEvent[] => [
    { type: 'turn.started', accountId: work, model: 'm', text: `Round ${n}`, ...(n > 1 ? { byDecider: true } : {}) },
    { type: 'turn.finished' },
    { type: 'notice', text: leftText(left), left },
  ]
  const shown = lefts(transcript(events(...round(1, r1), ...round(2, r2), ...round(3, r3))))
  expect(asksAll(r1, r3)).toBe(true)
  // r2 does not ask all of r1, r3 does: both give way to r3, which takes them on, the oldest first.
  expect(shown.map(({ open, again }) => [open, again ?? false])).toEqual([
    [false, true],
    [false, true],
    [true, false],
  ])
  expect(shown[2]?.carry?.map(({ id }) => id)).toEqual([shown[0]?.id, shown[1]?.id])
})

test('the same point wins over the same words that come first in the older card', () => {
  // The newer thing is the point P; the older card has P as its second thing, and an unrelated first thing whose words
  // are the same as the newer thing's words but which has no point.
  const newer = [thing('Merge it', 'P')]
  const older = [thing('Merge it', null), thing('Something else', 'P')]
  expect(matchThings(newer, older)).toEqual([1])
  expect(matchThings(newer, [older[1], older[0]] as LeftToYou['items'])).toEqual([0])
})

test('random cards: one to one, the same both ways, and when a card asks all of an earlier one, all of it carries', () => {
  const words = ['A', 'B', 'C', 'a ', ' b']
  const points = [null, null, 'P', 'Q', 'R']
  let seed = 7
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31
    return seed % n
  }
  const some = () =>
    Array.from({ length: 1 + random(4) }, () =>
      thing(words[random(words.length)] ?? 'A', points[random(points.length)] ?? null),
    )
  const problems: string[] = []
  for (let round = 0; round < 50_000; round++) {
    const earlier = some()
    const later = some()
    const forward = matchThings(earlier, later)
    const back = matchThings(later, earlier)
    const used = forward.filter((at) => at !== null)
    if (new Set(used).size !== used.length) problems.push(`not one to one: ${JSON.stringify([earlier, later])}`)
    if (forward.some((at, n) => at !== null && back[at] !== n))
      problems.push(`not the same both ways: ${JSON.stringify([earlier, later])}`)
    if (!asksAll(card(...earlier), card(...later))) continue
    // Every thing of the earlier card must be taken by some thing of the later card in carriedAnswers' direction.
    const taken = new Set(back.filter((at) => at !== null))
    if (taken.size !== earlier.length)
      problems.push(
        JSON.stringify({
          earlier: earlier.map(({ what, point }) => [what, point]),
          later: later.map(({ what, point }) => [what, point]),
          forward,
          back,
        }),
      )
    if (problems.length > 3) break
  }
  expect(problems).toEqual([])
})

test('one point split in two things: by their words, such a card gives way to the next that asks both again', () => {
  const split = card(thing('Use A', 'Pick one'), thing('Use B', 'Pick one'))
  const round = (n: number): TurnEvent[] => [
    { type: 'turn.started', accountId: work, model: 'm', text: `Round ${n}`, ...(n > 1 ? { byDecider: true } : {}) },
    { type: 'turn.finished' },
    { type: 'notice', text: leftText(split), left: split },
  ]
  const shown = lefts(transcript(events(...round(1), ...round(2), ...round(3))))
  expect(shown.map(({ open }) => open)).toEqual([false, false, true])
})

test('a point that the agent words otherwise in the next round is another thing: the older card stays open', () => {
  const r1 = card(thing('Merge PR #12', 'PR #12 ကို dev ထဲ merge လုပ်မလား'))
  const r2 = card(thing('Merge PR #12', 'PR #12 ကို dev ထဲ merge လုပ်ရမလား'))
  const round = (n: number, left: LeftToYou): TurnEvent[] => [
    { type: 'turn.started', accountId: work, model: 'm', text: `Round ${n}`, ...(n > 1 ? { byDecider: true } : {}) },
    { type: 'turn.finished' },
    { type: 'notice', text: leftText(left), left },
  ]
  const shown = lefts(transcript(events(...round(1, r1), ...round(2, r2))))
  expect(shown.map(({ open }) => open)).toEqual([true, true])
})

test('a card takes on the ones before it oldest first, and a thing skipped in the newest of them brings nothing', () => {
  const t = (what: string) => thing(what, null)
  const round = (n: number, left: LeftToYou): TurnEvent[] => [
    { type: 'turn.started', accountId: work, model: 'm', text: `Round ${n}`, ...(n > 1 ? { byDecider: true } : {}) },
    { type: 'turn.finished' },
    { type: 'notice', text: leftText(left), left },
  ]
  const c = card(t('X'), t('Y'))
  const shown = lefts(transcript(events(...round(1, c), ...round(2, c), ...round(3, c))))
  expect(shown[2]?.carry?.map(({ id }) => id)).toEqual([shown[0]?.id, shown[1]?.id])
  const kept: Record<string, { answers: (string | null)[]; drafts?: string[]; sent: boolean }> = {
    [shown[0]?.id ?? '']: { answers: ['x1', 'y1'], sent: false },
    [shown[1]?.id ?? '']: { answers: [SKIPPED, null], drafts: ['', 'y-draft'], sent: false },
  }
  expect(carriedAnswers(c, shown[2]?.carry ?? [], (id) => kept[id] ?? null)).toEqual({
    answers: [null, null],
    drafts: ['', 'y-draft'],
  })
})

test('what a card takes on is the same list while it does not change, also when other events come', () => {
  const t = (what: string) => thing(what, null)
  const c = card(t('X'))
  const base: TurnEvent[] = [
    { type: 'turn.started', accountId: work, model: 'm', text: 'Round 1' },
    { type: 'turn.finished' },
    { type: 'notice', text: leftText(c), left: c },
    { type: 'turn.started', accountId: work, model: 'm', text: 'Round 2', byDecider: true },
    { type: 'turn.finished' },
    { type: 'notice', text: leftText(c), left: c },
  ]
  const list = events(...base)
  const first = lefts(transcript(list))[1]?.carry
  const more = [...list, { chatId, seq: 7, turnId: crypto.randomUUID(), at: 7_000, event: { type: 'cost' } as never }]
  expect(lefts(transcript(more))[1]?.carry).toBe(first)
})

test('a thing of the Decider gets the sign-in of the same point of the agent, from the newest card first', () => {
  const agent1 = agentLeft({
    kind: 'decide',
    title: 'x',
    items: ['Figma ကို sign in လုပ်ပေးပါ'],
    points: [{ options: [], recommended: null, signIn: 'Figma' }],
  })
  const agent2 = agentLeft({
    kind: 'decide',
    title: 'x',
    items: ['Figma ကို sign in လုပ်ပေးပါ'],
    points: [{ options: [], recommended: null, signIn: 'figma-2' }],
  })
  const decider = [thing('Sign in to Figma', 'Figma ကို sign in လုပ်ပေးပါ')]
  const carry: Carried[] = [
    { id: 'a1', left: agent1 },
    { id: 'a2', left: agent2 },
  ]
  expect(withActions(decider, carry)[0]?.signIn).toBe('figma-2')
})

test('answers added to a running turn close the card with their own id, and a failed turn does not open it again', () => {
  const c = card(thing('Buy GitHub Pro', null))
  const message = crypto.randomUUID()
  const blocks = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'm', text: 'Build it' },
      { type: 'turn.finished' },
      { type: 'notice', text: leftText(c), left: c },
      { type: 'turn.started', accountId: work, model: 'm', text: 'Go on', byDecider: true },
      { type: 'message.added', id: message, text: 'Buy GitHub Pro — no' },
      { type: 'turn.failed', reason: 'other', message: 'It crashed' },
    ),
  )
  expect(lefts(blocks).map(({ open, replyId }) => [open, replyId])).toEqual([[false, message]])
})

test('the report of an agent card that its own answers closed gets their id', () => {
  const answers = crypto.randomUUID()
  const blocks = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'm', text: 'Build it' },
      { type: 'text.delta', text: status('Merge PR #1?') },
      { type: 'turn.finished' },
      { type: 'turn.started', accountId: work, model: 'm', text: 'Merge PR #1? — yes', id: answers },
    ),
  )
  expect(blocks.find((block) => block.type === 'text')).toMatchObject({ card: { apart: false, replyId: answers } })
})

test('points and words that differ only in what does not show, like a zero width space, case or spaces, are the same', () => {
  const newer = [thing('Merge  PR #12', 'PR #12 ကို​ dev ထဲ merge လုပ်မလား ')]
  const older = [thing('merge pr #12', 'PR #12 ကို dev ထဲ  merge လုပ်မလား')]
  expect(matchThings(newer, older)).toEqual([0])
  // Without points, by their words.
  expect(matchThings([thing('Buy​ GitHub Pro?', null)], [thing('buy github  pro?', null)])).toEqual([0])
})
