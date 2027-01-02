import type { ChatEvent, LeftToYou, TurnEvent } from '@vecdo/protocol'
import { leftText } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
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
/** A round of the chat: the user starts it, or the Decider goes on after the first, and it leaves a card at its end. */
const roundOf = (n: number, left: LeftToYou): TurnEvent[] => [
  { type: 'turn.started', accountId: work, model: 'm', text: `Round ${n}`, ...(n > 1 ? { byDecider: true } : {}) },
  { type: 'turn.finished' },
  { type: 'notice', text: leftText(left), left },
]
type Kept = { answers: (string | null)[]; drafts?: string[]; sent: boolean }

test('an answer given in a card of the Decider comes along through an agent card that was used for another thing', () => {
  const PA = 'PR #12 ကို dev ထဲ merge လုပ်မလား'
  const PB = 'GitHub Pro ဝယ်မလား'
  const PC = 'Login ခလုတ်က ဘယ်အရောင်လဲ'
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

test('words the user deleted in a card of the Decider that asked again do not come back from the card before it', () => {
  const c = card(thing('Buy GitHub Pro?', null), thing('Which colour?', null))
  const [d1, d2, d3] = lefts(transcript(events(...roundOf(1, c), ...roundOf(2, c), ...roundOf(3, c))))
  // d2 took on d1 itself.
  expect(d3?.carry?.map(({ id, source, took }) => [id, source, took])).toEqual([
    [d1?.id, 'decider', undefined],
    [d2?.id, 'decider', [d1?.id]],
  ])
  const kept: Record<string, Kept> = {
    // Begun in the first card, which the second had when it was first drawn, and the user deleted there.
    [d1?.id ?? '']: { answers: [null, null], drafts: ['အခုမဝယ်ပါနဲ့', ''], sent: false },
    [d2?.id ?? '']: { answers: [null, null], drafts: ['', ''], sent: false },
  }
  expect(carriedAnswers(c, d3?.carry ?? [], (id) => kept[id] ?? null)).toBeNull()
  // An answer that d2 had from d1 comes along, and what the user emptied in d2 stays empty.
  const answered: Record<string, Kept> = {
    [d1?.id ?? '']: { answers: ['ဝယ်ပါ', null], drafts: ['', 'အပြာ'], sent: false },
    [d2?.id ?? '']: { answers: ['ဝယ်ပါ', null], drafts: ['', ''], sent: false },
  }
  expect(carriedAnswers(c, d3?.carry ?? [], (id) => answered[id] ?? null)).toEqual({
    answers: ['ဝယ်ပါ', null],
    drafts: ['', ''],
  })
})

test('an answer given in one open card of the Decider comes along past another open one that asks it too', () => {
  const X = thing('Buy GitHub Pro?', null)
  const dA = card(X, thing('Which colour?', null))
  const dB = card(X, thing('Size?', null))
  const dC = card(X, thing('Which colour?', null), thing('Size?', null))
  const [a, b, c] = lefts(transcript(events(...roundOf(1, dA), ...roundOf(2, dB), ...roundOf(3, dC))))
  // dB does not ask "Which colour?", so dA stays open beside it, and dC takes on both. dB took on no card.
  expect([a?.open, b?.open, c?.open]).toEqual([false, false, true])
  expect(c?.carry?.map(({ id, took }) => [id, took])).toEqual([
    [a?.id, undefined],
    [b?.id, undefined],
  ])
  const taken = (kept: Record<string, Kept>) => carriedAnswers(dC, c?.carry ?? [], (id) => kept[id] ?? null)
  // "Buy GitHub Pro?" was answered in dA. In dB the user went past it, answered above, and answered "Size?".
  expect(
    taken({
      [a?.id ?? '']: { answers: ['ဝယ်ပါ', null], drafts: ['', ''], sent: false },
      [b?.id ?? '']: { answers: [null, 'L'], drafts: ['', ''], sent: false },
    }),
  ).toEqual({ answers: ['ဝယ်ပါ', null, 'L'], drafts: ['', '', ''] })
  // Words only begun for it in dA come along the same way.
  expect(
    taken({
      [a?.id ?? '']: { answers: [null, null], drafts: ['အခုမဝယ်ပါနဲ့', ''], sent: false },
      [b?.id ?? '']: { answers: [null, null], drafts: ['', 'L'], sent: false },
    }),
  ).toEqual({ answers: [null, null, null], drafts: ['အခုမဝယ်ပါနဲ့', '', 'L'] })
})

test('the same past a card of the Decider that took on only an agent card, which never had the thing', () => {
  const X = thing('Buy GitHub Pro?', null)
  const dA = card(X, thing('Which colour?', null))
  const dB = card(X, thing('Size?', null))
  const dC = card(X, thing('Which colour?', null), thing('Size?', null))
  const [a, agent, b, c] = lefts(
    transcript(
      events(
        ...roundOf(1, dA),
        { type: 'turn.started', accountId: work, model: 'm', text: 'Round 2', byDecider: true },
        { type: 'text.delta', text: status('Size?') },
        { type: 'turn.finished' },
        { type: 'notice', text: leftText(dB), left: dB },
        ...roundOf(3, dC),
      ),
    ),
  )
  expect([a?.source, agent?.source, b?.source, c?.open]).toEqual(['decider', 'agent', 'decider', true])
  expect(c?.carry?.map(({ id, took }) => [id, took])).toEqual([
    [a?.id, undefined],
    [agent?.id, undefined],
    [b?.id, [agent?.id]],
  ])
  const kept: Record<string, Kept> = {
    [a?.id ?? '']: { answers: ['ဝယ်ပါ', null], drafts: ['', ''], sent: false },
    [b?.id ?? '']: { answers: [null, 'L'], drafts: ['', ''], sent: false },
  }
  expect(carriedAnswers(dC, c?.carry ?? [], (id) => kept[id] ?? null)?.answers).toEqual(['ဝယ်ပါ', null, 'L'])
})

test('a card takes on the ones before it as they came in the chat, also past one between: the newest answer wins', () => {
  const A = thing('Buy GitHub Pro?', null)
  const B = thing('Which colour?', null)
  const C = thing('Size?', null)
  const D = thing('Which runner?', null)
  const r1 = card(A, B)
  const r2 = card(A, C)
  const r3 = card(A, B, D)
  const r4 = card(A, B, C, D)
  const shown = lefts(transcript(events(...roundOf(1, r1), ...roundOf(2, r2), ...roundOf(3, r3), ...roundOf(4, r4))))
  const [c1, c2, c3, c4] = shown
  // r1 gives way to r3, past r2; r2 and r3 give way to r4.
  expect(shown.map(({ open }) => open)).toEqual([false, false, false, true])
  expect(c4?.carry?.map(({ id }) => id)).toEqual([c1?.id, c2?.id, c3?.id])
  // "Buy GitHub Pro?" was answered in r1, then otherwise in r2, which was open beside it; r3 was never seen.
  const kept: Record<string, Kept> = {
    [c1?.id ?? '']: { answers: ['yes', null], sent: false },
    [c2?.id ?? '']: { answers: ['no', null], sent: false },
  }
  expect(carriedAnswers(r4, c4?.carry ?? [], (id) => kept[id] ?? null)?.answers).toEqual(['no', null, null, null])
})

test('words written to change an answer come along with it, and those to change a skip without it', () => {
  const c = card(thing('Buy GitHub Pro?', null), thing('Which colour?', null))
  const carry: Carried[] = [{ id: 'one', left: c, source: 'agent' }]
  const changing: Record<string, Kept> = { one: { answers: ['ဝယ်ပါ', null], drafts: ['မဝယ်ပါနဲ့၊ ခဏ'], sent: false } }
  expect(carriedAnswers(c, carry, (id) => changing[id] ?? null)).toEqual({
    answers: ['ဝယ်ပါ', null],
    drafts: ['မဝယ်ပါနဲ့၊ ခဏ', ''],
  })
  // A skip brings nothing, since a thing of the Decider cannot be skipped, but the words begun to change it do.
  const skipped: Record<string, Kept> = { one: { answers: [SKIPPED, 'red'], drafts: ['ခဏ', ''], sent: false } }
  expect(carriedAnswers(c, carry, (id) => skipped[id] ?? null)).toEqual({
    answers: [null, 'red'],
    drafts: ['ခဏ', ''],
  })
})

test('a chat drawn again, as it is every 16 ms while an agent writes, makes no words plain again', () => {
  const points = (round: number) =>
    Array.from({ length: 4 }, (_, n) => thing(`Thing ${n} (${round % 3})`, `Point ${n}`))
  const list = events(...Array.from({ length: 30 }, (_, r) => roundOf(r + 1, card(...points(r)))).flat())
  const normalize = vi.spyOn(String.prototype, 'normalize')
  try {
    transcript(list)
    expect(normalize).toHaveBeenCalled()
    normalize.mockClear()
    transcript(list)
    expect(normalize).not.toHaveBeenCalled()
  } finally {
    normalize.mockRestore()
  }
})

/** A card of the Decider at the end of a turn, and what came into the chat after it. */
function after(left: LeftToYou, ...more: (TurnEvent & { id?: string })[]) {
  const blocks = transcript(events(...roundOf(1, left), ...more))
  const [block] = lefts(blocks)
  if (!block) throw new Error('No card')
  const notes = blocks.flatMap((other) =>
    other.type === 'note' && 'text' in other.note ? [String(other.note.text)] : [],
  )
  return { block, notes }
}
const MERGE = 'PR #12 ကို main ထဲ ထည့်မလား?'
const COLOUR = 'ခလုတ်က ဘယ်အရောင်လဲ'
const MERGED = { name: '#12', state: 'merged', at: 90_000 } as const

test('what GitHub says to be over is over in the card that asked it, and is told there and nowhere else', () => {
  const text = `#12 was merged at 10:40 am, so this does not wait for you any more: “${MERGE} (ထည့်မယ် · မထည့်သေးဘူး)”`
  const settles = [`${MERGE} (ထည့်မယ် · မထည့်သေးဘူး)`]
  const options = ['ထည့်မယ်', 'မထည့်သေးဘူး'].map((label) => ({ label, means: '' }))
  const both = card({ ...thing('Merge the fix', MERGE), options }, thing('The colour', COLOUR))
  const { block, notes } = after(both, { type: 'notice', text, settles, over: [MERGED] })
  expect(block.open).toBe(true)
  expect(block.over).toEqual([{ is: 'merged', pulls: [MERGED], words: '#12 was merged at 10:40 am' }, null])
  expect(notes).toEqual([])

  // An older engine said it in words alone, and the user puts a question away.
  const is = (words: string, settled: string[]) => {
    const made = after(both, { type: 'notice', text: words, settles: settled })
    return [made.block.over?.map((one) => one && [one.is, one.words]), made.notes.length]
  }
  expect(is(text, settles)).toEqual([[['merged', '#12 was merged at 10:40 am'], null], 0])
  expect(is(text.replace('merged at', 'closed without being merged at'), settles)).toEqual([
    [['closed', '#12 was closed without being merged at 10:40 am'], null],
    0,
  ])
  expect(is(`You put away what this answer asked: “${COLOUR}”`, [COLOUR])).toEqual([
    [null, ['away', 'You put it away']],
    0,
  ])
  // Of another question it is told where it happened, and nothing in the card is over.
  expect(is(text, ['PR #13 ကို main ထဲ ထည့်မလား?'])).toEqual([undefined, 1])
  // So is what no card has the whole of.
  expect(is(text, [...settles, 'Another one?'])).toEqual([[['merged', '#12 was merged at 10:40 am'], null], 1])
})

test('a question for which its agent waits is never over by a pull request, only with an answer', () => {
  const asked = { ...card(thing('Merge the fix', MERGE)), decisionId: 'one' }
  const text = '#12 was merged at 10:40 am, so this does not wait for you any more:'
  const { block, notes } = after(asked, { type: 'notice', text, settles: [MERGE], over: [MERGED] })
  expect([block.over, notes.length]).toEqual([undefined, 1])
})

test('what the user wrote to Vecdo Bot and it passed on answers the card of the Decider, and no other words of the bot do', () => {
  const passes = [{ chatId: crypto.randomUUID(), seq: 4, at: 50_000, text: 'ထည့်မယ်' }]
  const told = (more: object): TurnEvent =>
    ({ type: 'turn.started', accountId: work, model: 'm', text: 'They said yes', ...more }) as TurnEvent
  const one = card(thing('Merge the fix', MERGE))
  const passed = after(one, told({ byBot: true, passes })).block
  expect([passed.open, passed.elsewhere]).toEqual([false, { at: 50_000, text: 'ထည့်မယ်' }])
  const byItself = after(one, told({ byBot: true })).block
  expect([byItself.open, byItself.elsewhere]).toEqual([true, undefined])
  // What they write there themselves is no answer from elsewhere.
  const own = after(one, told({})).block
  expect([own.open, own.elsewhere]).toEqual([false, undefined])
  // Once it is answered, what became of the pull request is told in the chat.
  const settled: TurnEvent = { type: 'notice', text: '#12 was merged', settles: [MERGE], over: [MERGED] }
  const later = after(one, told({ byBot: true, passes }), settled)
  expect([later.block.over, later.notes]).toEqual([undefined, ['#12 was merged']])
})
