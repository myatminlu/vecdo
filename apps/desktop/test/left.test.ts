import type { LeftToYou, McpServer, TaskPull } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  AGENT_NEXT,
  agentLeft,
  answeredCount,
  answersMessage,
  asksAll,
  cardState,
  carriedAnswers,
  choicesOf,
  dotsOf,
  linkLabel,
  MOST_DOTS,
  matchThings,
  messageIdOf,
  nextOpen,
  pullsIn,
  quietWords,
  SKIPPED,
  signInProblem,
  skippedCount,
  urlIn,
  withActions,
  withoutUrl,
} from '../src/renderer/task/left.ts'

// What the card of what is left to the user does: one thing at a time, answered in it, and the answers go together.

const thing = (what: string, point: string | null, more = {}) => ({
  ...{ what, why: 'it is yours.', leaning: 'ခဏစောင့်ပါ', reason: 'Rate limit မရှိသေးလို့ပါ။', sure: 72, point },
  options: [
    { label: 'အခု merge လုပ်ပါ', means: 'dev ထဲ ဝင်ပါမယ်။' },
    { label: 'ခဏစောင့်ပါ', means: 'Rate limit အရင်ထည့်ပါမယ်။', leaning: true },
  ],
  ...more,
})
const left: LeftToYou = {
  items: [
    thing('Merge PR #12', 'PR #12 ကို dev ထဲ merge လုပ်မလား'),
    thing('Login ခလုတ်ရဲ့ အရောင်', null),
    thing('GitHub Pro', 'GitHub Pro ဝယ်မလား'),
  ],
  next: 'The task waits for your answers, and the agent goes on with them.',
  decisionId: null,
}

test('the answers go to the agent as one message, in the words the agent used for each thing', () => {
  expect(answersMessage(left, ['ခဏစောင့်ပါ', 'မီးခိုးရောင်', ' အခုမဝယ်ပါနဲ့ '])).toBe(
    ['PR #12 ကို dev ထဲ merge လုပ်မလား — ခဏစောင့်ပါ', 'Login ခလုတ်ရဲ့ အရောင် — မီးခိုးရောင်', 'GitHub Pro ဝယ်မလား — အခုမဝယ်ပါနဲ့'].join(
      '\n',
    ),
  )
  // What has no answer is left out.
  expect(answersMessage(left, [null, 'မီးခိုးရောင်'])).toBe('Login ခလုတ်ရဲ့ အရောင် — မီးခိုးရောင်')
})

test('after an answer the card goes on to the next thing without one, round to the first', () => {
  expect(nextOpen([], 3, -1)).toBe(0)
  expect(nextOpen(['a'], 3, 0)).toBe(1)
  expect(nextOpen(['a', null, 'c'], 3, 2)).toBe(1)
  expect(nextOpen([null, 'b', 'c'], 3, 1)).toBe(0)
  expect(nextOpen(['a', 'b', 'c'], 3, 2)).toBeNull()
  expect(answeredCount(['a', null, 'c'], 3)).toBe(2)
  expect(answeredCount(['a', 'b', 'c', 'd'], 3)).toBe(3)
})

test("the Decider's own answer can always be chosen with one click, and nothing is chosen for the user", () => {
  const [first] = left.items
  if (!first) throw new Error('no thing')
  expect(choicesOf(first)).toEqual(first.options)
  // Its answer is none of the options: one more button for it, marked.
  const own = {
    ...first,
    leaning: 'Merge after the review',
    options: first.options.map(({ label, means }) => ({ label, means })),
  }
  expect(choicesOf(own).at(-1)).toEqual({ label: 'Merge after the review', means: '', leaning: true })
  // Without an answer of its own, only the options.
  expect(choicesOf({ ...own, leaning: null })).toHaveLength(2)
})

test('once dealt with, one quiet line says what became of it', () => {
  expect(quietWords(3, 3, null)).toBe('All 3 answered')
  expect(quietWords(3, 2, null)).toBe('2 of 3 answered')
  expect(quietWords(3, 0, null)).toBe('3 things · you replied in the chat')
  expect(quietWords(1, 1, null)).toBe('Answered')
  expect(quietWords(1, 0, 'Vitest')).toBe('Answered: Vitest')
})

test('a dot for each thing up to 12, past that the 12 around the one shown', () => {
  expect(dotsOf(7, 3)).toEqual({ start: 0, end: 7 })
  expect(dotsOf(12, 11)).toEqual({ start: 0, end: 12 })
  // 30 things: the row stays 12 dots long, around the one shown, and never past the ends.
  expect(dotsOf(30, 0)).toEqual({ start: 0, end: 12 })
  expect(dotsOf(30, 14)).toEqual({ start: 9, end: 21 })
  expect(dotsOf(30, 29)).toEqual({ start: 18, end: 30 })
  for (let at = 0; at < 30; at++) {
    const { start, end } = dotsOf(30, at)
    expect(end - start).toBe(MOST_DOTS)
    expect(at >= start && at < end).toBe(true)
  }
})

test("the agent's points become things of the card, with a button for a link and a sign-in Vecdo can start", () => {
  const section = {
    kind: 'decide' as const,
    title: 'ဆုံးဖြတ်ပေးရန်',
    items: [
      'PR #1 ကို ကြည့်ပြီး merge လုပ်ဖို့ ဆုံးဖြတ်ပေးပါ: https://github.com/someone/shop/pull/1',
      'Figma ကို Vecdo ကနေ sign in လုပ်ပေးပါ',
      'Unit price ပေါင်းနည်းကို client ဆီ မေးပေးပါ',
    ],
    points: [
      null,
      { options: [], recommended: null, signIn: 'Figma' },
      { options: ['Unit price × qty', 'Total ပဲ'], recommended: 'Unit price × qty', signIn: null },
    ],
  }
  const left = agentLeft(section)
  expect(left).toMatchObject({ next: AGENT_NEXT, decisionId: null })
  expect(left.items.map(({ what, url, signIn }) => [what, url, signIn])).toEqual([
    ['PR #1 ကို ကြည့်ပြီး merge လုပ်ဖို့ ဆုံးဖြတ်ပေးပါ', 'https://github.com/someone/shop/pull/1', null],
    ['Figma ကို Vecdo ကနေ sign in လုပ်ပေးပါ', null, 'Figma'],
    ['Unit price ပေါင်းနည်းကို client ဆီ မေးပေးပါ', null, null],
  ])
  // The agent's recommended option is the one marked, and the answers name the point in the agent's own words.
  expect(left.items[2]?.options).toEqual([
    { label: 'Unit price × qty', means: '', leaning: true },
    { label: 'Total ပဲ', means: '' },
  ])
  expect(answersMessage(left, ['merge လုပ်ပါ', SKIPPED, 'Unit price × qty'])).toBe(
    [
      'PR #1 ကို ကြည့်ပြီး merge လုပ်ဖို့ ဆုံးဖြတ်ပေးပါ: https://github.com/someone/shop/pull/1 — merge လုပ်ပါ',
      'Unit price ပေါင်းနည်းကို client ဆီ မေးပေးပါ — Unit price × qty',
    ].join('\n'),
  )
  expect(linkLabel('https://github.com/someone/shop/pull/1')).toBe('Open PR #1')
  expect(linkLabel('https://github.com/someone/shop/issues/7')).toBe('Open issue #7')
  expect(linkLabel('https://example.com/report')).toBe('Open link')
  // Only a link of GitHub itself is named as its pull request or issue.
  expect(linkLabel('https://example.com/github.com/someone/shop/pull/1')).toBe('Open link')
  expect(linkLabel('https://github.com.example.com/someone/shop/pull/1')).toBe('Open link')
  expect(linkLabel('https://www.github.com/someone/shop/pull/12/files')).toBe('Open PR #12')
  expect(linkLabel('not a link')).toBe('Open link')
  expect(urlIn('See https://example.com/a), then decide.')).toBe('https://example.com/a')
  expect(withoutUrl('Deploy it?', null)).toBe('Deploy it?')
})

test('the words of a point lose their link with what enclosed it alone, so that no empty brackets are left', () => {
  const pull = 'https://github.com/someone/shop/pull/31'
  const words = (text: string) => {
    const url = urlIn(text)
    return [withoutUrl(text, url), url]
  }
  // As it was found on main: "Merge pull request #31 ()?".
  expect(words(`Merge pull request #31 (${pull})?`)).toEqual(['Merge pull request #31?', pull])
  expect(words(`Merge pull request #31 ( ${pull} )?`)).toEqual(['Merge pull request #31?', pull])
  expect(words(`See the report [${pull}]`)).toEqual(['See the report', pull])
  expect(words(`See the report [${pull}], then decide`)).toEqual(['See the report, then decide', pull])
  expect(words(`Merge it <${pull}>?`)).toEqual(['Merge it?', pull])
  expect(words(`Merge it: "${pull}"?`)).toEqual(['Merge it?', pull])
  expect(words(`Merge \`${pull}\` now?`)).toEqual(['Merge now?', pull])
  expect(words(`Merge it ([${pull}])?`)).toEqual(['Merge it?', pull])
  // Brackets with more words in them stay, without a space or a colon left in front of the closing one.
  expect(words(`Merge it (see ${pull})?`)).toEqual(['Merge it (see)?', pull])
  expect(words(`Merge it (PR: ${pull})?`)).toEqual(['Merge it (PR)?', pull])
  expect(words(`Merge it (${pull} has the checks)?`)).toEqual(['Merge it (has the checks)?', pull])
  // Marks between two quoted words are theirs.
  expect(words(`Say "yes" ${pull} "no"?`)).toEqual(['Say "yes" "no"?', pull])
  // A link of Markdown leaves its words, and one with the address as its words leaves nothing.
  expect(words(`Merge [PR #31](${pull})?`)).toEqual(['Merge PR #31?', pull])
  expect(words(`Merge [](${pull}) now?`)).toEqual(['Merge now?', pull])
  expect(words(`Merge [${pull}](${pull}) now?`)).toEqual(['Merge now?', pull])
  // In the middle, at the start and at the end of the words: one space, and no colon or dash that leads nowhere.
  expect(words(`Look at ${pull} and decide`)).toEqual(['Look at and decide', pull])
  expect(words(`${pull} — merge it?`)).toEqual(['merge it?', pull])
  expect(words(`Merge it: ${pull}?`)).toEqual(['Merge it?', pull])
  expect(words(`Merge it - ${pull}`)).toEqual(['Merge it', pull])
  // Burmese, whose ။ and ၊ end a sentence or a part of it.
  expect(words(`PR #31 ကို merge လုပ်မလား (${pull})။`)).toEqual(['PR #31 ကို merge လုပ်မလား။', pull])
  expect(words(`PR #31 ကို ကြည့်ပါ [${pull}]၊ ပြီးရင် ဆုံးဖြတ်ပါ`)).toEqual(['PR #31 ကို ကြည့်ပါ၊ ပြီးရင် ဆုံးဖြတ်ပါ', pull])
  expect(words(`PR #31 (ဒီမှာ ကြည့်ပါ ${pull}) ကို merge လုပ်မလား။`)).toEqual(['PR #31 (ဒီမှာ ကြည့်ပါ) ကို merge လုပ်မလား။', pull])
  expect(words(`PR #31 ကို merge လုပ်မလား: ${pull}။`)).toEqual(['PR #31 ကို merge လုပ်မလား။', pull])
  // The wide brackets and the quotes of other writings.
  expect(words(`合并 PR #31（${pull}）？`)).toEqual(['合并 PR #31？', pull])
  expect(words(`He wrote “${pull}” there`)).toEqual(['He wrote there', pull])
  // An address keeps the brackets that it opened itself.
  const wiki = 'https://en.wikipedia.org/wiki/Rust_(programming_language)'
  expect(words(`Read (${wiki}) first`)).toEqual(['Read first', wiki])
  // A point that is only its link stays as it is, so that the card has words, and so does one without a link.
  expect(words(`(${pull})`)).toEqual([`(${pull})`, pull])
  expect(words(pull)).toEqual([pull, pull])
  expect(words('Deploy it (to staging)?')).toEqual(['Deploy it (to staging)?', null])
  expect(words('Empty brackets () of the agent stay')).toEqual(['Empty brackets () of the agent stay', null])
  // The card of the agent's points gets these words, and the answer still names the point as the agent wrote it.
  const left = agentLeft({ kind: 'decide', title: 'x', items: [`Merge pull request #31 (${pull})?`] })
  expect(left.items.map(({ what, url, point }) => [what, url, point])).toEqual([
    ['Merge pull request #31?', pull, `Merge pull request #31 (${pull})?`],
  ])
})

test('a skipped point counts as dealt with, is not sent, and the quiet line says so', () => {
  expect(nextOpen([SKIPPED, null, 'b'], 3, 0)).toBe(1)
  expect(nextOpen([SKIPPED, 'a', 'b'], 3, 0)).toBeNull()
  expect([answeredCount([SKIPPED, 'a', null], 3), skippedCount([SKIPPED, 'a', null], 3)]).toEqual([1, 1])
  expect(quietWords(3, 2, null, { skipped: 1 })).toBe('2 of 3 answered, 1 skipped')
  expect(quietWords(3, 0, null, { skipped: 3 })).toBe('All 3 skipped')
})

test('13 things still make one short row: 12 dots around the one shown, and how many more', () => {
  expect(dotsOf(1, 0)).toEqual({ start: 0, end: 1 })
  expect(dotsOf(13, 0)).toEqual({ start: 0, end: 12 })
  expect(dotsOf(13, 12)).toEqual({ start: 1, end: 13 })
  expect(dotsOf(13, 6)).toEqual({ start: 1, end: 13 })
})

test('when every point is skipped, nothing is sent', () => {
  const left = agentLeft({ kind: 'decide', title: 'x', items: ['a', 'b'] })
  expect(answersMessage(left, [SKIPPED, SKIPPED])).toBe('')
  expect(nextOpen([SKIPPED, SKIPPED], 2, 0)).toBeNull()
  expect(answeredCount([SKIPPED, SKIPPED], 2)).toBe(0)
})

test('a card whose answers are all given but did not go is ready, and goes with a button', () => {
  expect(cardState([null, 'b'], 2, false)).toBe('answering')
  expect(cardState(['a', SKIPPED], 2, false)).toBe('ready')
  expect(cardState(['a', 'b'], 2, true)).toBe('sent')
  expect(quietWords(1, 0, null, { dropped: true })).toBe('No longer asked: its turn ended')
})

test('the same words go with the same id, so that the engine keeps them once; other words are another message', () => {
  const fresh = () => 'new-id'
  expect(messageIdOf(null, 'A — yes', fresh)).toBe('new-id')
  expect(messageIdOf({ message: 'first-id', words: 'A — yes' }, 'A — yes', fresh)).toBe('first-id')
  // Changed after a send that failed: if the first one did arrive, the change must not hide behind its id.
  expect(messageIdOf({ message: 'first-id', words: 'A — yes' }, 'A — no', fresh)).toBe('new-id')
  expect(messageIdOf({ message: 'first-id' }, 'A — yes', fresh)).toBe('new-id')
})

test("what the Decider asks again, or after the agent's points, takes on the answers given there, the newest first", () => {
  const older = { id: 'older', left: { ...left, items: [left.items[0], left.items[2]] } as LeftToYou }
  const agent = { id: 'agent', left: agentLeft({ kind: 'decide', title: 'x', items: ['GitHub Pro ဝယ်မလား', 'Other'] }) }
  const kept: Record<string, { answers: (string | null)[]; drafts?: string[]; sent: boolean; at: number }> = {
    older: { answers: ['ခဏစောင့်ပါ', 'ဝယ်ပါ'], sent: false, at: 1 },
    agent: { answers: ['မဝယ်ပါနဲ့', SKIPPED], drafts: ['', 'half'], sent: false, at: 2 },
  }
  const keptOf = (id: string) => kept[id] ?? null
  // By the point of the agent's status, or by the same words; the newer answer wins, a skipped one never comes along.
  expect(carriedAnswers(left, [older, agent], keptOf)).toEqual({
    answers: ['ခဏစောင့်ပါ', null, 'မဝယ်ပါနဲ့'],
    drafts: ['', '', ''],
  })
  // What went to the agent already does not come along, nor anything when nothing was given.
  expect(carriedAnswers(left, [{ ...older, id: 'none' }], keptOf)).toBeNull()
  const went = { answers: ['ခဏစောင့်ပါ', 'ဝယ်ပါ'], sent: true, at: 1 }
  expect(carriedAnswers(left, [older], (id) => (id === 'older' ? went : null))).toBeNull()
  // Words that were started come along too.
  const started = { id: 'started', left: { ...left, items: [left.items[1]] } as LeftToYou }
  expect(carriedAnswers(left, [started], () => ({ answers: [null], drafts: ['အပြာ'], sent: false, at: 3 }))).toEqual({
    answers: [null, null, null],
    drafts: ['', 'အပြာ', ''],
  })
  expect(quietWords(2, 0, null, { again: true })).toBe('2 things · asked again below')
  expect(quietWords(1, 0, null, { again: true })).toBe('Asked again below')
})

test('a sign-in counts only when the login of the task is signed in now, else it says why', () => {
  const account = crypto.randomUUID()
  const server = (more: Partial<McpServer>): McpServer => ({
    ...{
      id: crypto.randomUUID(),
      name: 'figma',
      command: null,
      url: 'https://mcp.figma.com/mcp',
      headers: [],
      env: [],
    },
    ...{ trusted: false, folders: [], status: 'direct', error: null, tools: [], logins: [], createdAt: 0 },
    ...more,
  })
  const login = (state: 'signedIn' | 'signedOut', error: string | null = null) => ({
    ...{ accountId: account, state, checkedAt: 1, error },
  })
  expect(signInProblem(server({ logins: [login('signedIn')] }), account)).toBeNull()
  expect(signInProblem(server({ logins: [login('signedOut', 'The sign-in was cancelled')] }), account)).toBe(
    'Figma: The sign-in was cancelled',
  )
  expect(signInProblem(server({ logins: [login('signedIn')] }), crypto.randomUUID())).toMatch(
    /^The account of this task did not sign in to Figma\. /,
  )
  expect(signInProblem(server({ status: 'connected' }), account)).toBeNull()
  expect(signInProblem(server({ status: 'login' }), account)).toMatch(/^Vecdo is not signed in to Figma\. /)
  expect(signInProblem(server({ status: 'failed', error: 'It did not answer' }), account)).toBe(
    'Figma: It did not answer',
  )
})

test('things are the same by a point that each card has once, or by words that each has once, one to one', () => {
  const at = (what: string, point: string | null) => thing(what, point)
  // Two things of one point are told apart by their words, when each card has those once; otherwise by nothing.
  expect(
    matchThings([at('Use B', 'Pick one'), at('Use A', 'Pick one')], [at('Use A', 'Pick one'), at('Use B', 'Pick one')]),
  ).toEqual([1, 0])
  expect(
    matchThings([at('Use A', 'Pick one'), at('Use C', 'Pick one')], [at('Use A', 'Pick one'), at('Use B', 'Pick one')]),
  ).toEqual([0, null])
  expect(matchThings([at('Use A', 'Pick one'), at('Use A', 'Pick one')], [at('Use A', 'Pick one')])).toEqual([
    null,
    null,
  ])
  // Different points with the same words are different things, like the merge of PR #12 and of PR #13.
  expect(matchThings([at('Merge the PR into dev', 'PR #13?')], [at('Merge the PR into dev', 'PR #12?')])).toEqual([
    null,
  ])
  // The same point, once in each card, is the same thing, whatever its words; without points, the same words.
  expect(
    matchThings([at('Merge it', 'PR #12?'), at('Colour', null)], [at('Colour', null), at('Merge PR #12', 'PR #12?')]),
  ).toEqual([1, 0])
  // Never two of one card onto one of the other.
  expect(matchThings([at('Colour', null), at('Colour', null)], [at('Colour', null)])).toEqual([null, null])
  expect(asksAll({ ...left, items: [left.items[2]] } as LeftToYou, left)).toBe(true)
  expect(asksAll(left, { ...left, items: [left.items[0]] } as LeftToYou)).toBe(false)
})

test('the newest card that has a thing says what comes along, also when it was skipped or only begun there', () => {
  const older = { id: 'older', left: { ...left, items: [left.items[2]] } as LeftToYou }
  const newer = { id: 'newer', left: agentLeft({ kind: 'decide', title: 'x', items: ['GitHub Pro ဝယ်မလား'] }) }
  const answeredYes = { answers: ['ဝယ်ပါ'], sent: false }
  // Skipped in the newer card: the older answer does not come back.
  expect(
    carriedAnswers(left, [older, newer], (id) => (id === 'older' ? answeredYes : { answers: [SKIPPED], sent: false })),
  ).toBeNull()
  // Begun in the newer card: those words come along, not the older answer.
  expect(
    carriedAnswers(left, [older, newer], (id) =>
      id === 'older' ? answeredYes : { answers: [null], drafts: ['နောက်မှ'], sent: false },
    ),
  ).toEqual({ answers: [null, null, null], drafts: ['', '', 'နောက်မှ'] })
  // A newer card that nobody looked at has nothing to say: the older answer comes along.
  expect(carriedAnswers(left, [older, newer], (id) => (id === 'older' ? answeredYes : null))).toEqual({
    answers: [null, null, 'ဝယ်ပါ'],
    drafts: ['', '', ''],
  })
  // Two things of one point both answered: each answer comes along to its own thing, by its words, never to the other.
  const twice = { ...left, items: [thing('Use A', 'Pick one'), thing('Use B', 'Pick one')] } as LeftToYou
  const turned = { ...left, items: [thing('Use B', 'Pick one'), thing('Use A', 'Pick one')] } as LeftToYou
  expect(
    carriedAnswers(turned, [{ id: 'twice', left: twice }], () => ({ answers: ['No', 'Yes'], sent: false })),
  ).toEqual({ answers: ['Yes', 'No'], drafts: ['', ''] })
  // With the same words as well, nothing tells them apart: neither answer comes along.
  const same = { ...left, items: [thing('Use A', 'Pick one'), thing('Use A', 'Pick one')] } as LeftToYou
  expect(carriedAnswers(same, [{ id: 'same', left: same }], () => ({ answers: ['No', 'Yes'], sent: false }))).toBeNull()
})

test('a point of the agent that the Decider left to the user keeps its link and its sign-in', () => {
  const agent = agentLeft({
    kind: 'decide',
    title: 'x',
    items: ['PR #1 ကို merge လုပ်မလား: https://github.com/someone/shop/pull/1', 'Figma'],
    points: [null, { options: [], recommended: null, signIn: 'Figma' }],
  })
  const decider = [thing('PR #1', agent.items[0]?.point ?? null), thing('Figma', 'Figma'), thing('Other', null)]
  const items = withActions(decider, [{ id: 'agent', left: agent }])
  expect(items.map(({ url, signIn }) => [url ?? null, signIn ?? null])).toEqual([
    ['https://github.com/someone/shop/pull/1', null],
    [null, 'Figma'],
    [null, null],
  ])
  // Nothing to add: the same things, so that the memo of the card holds.
  expect(withActions(decider, [])).toBe(decider)
})

test('the pull requests that a thing names are told by the whole name, and never by a part or one that two have', () => {
  const pull = (repo: string, number: number): TaskPull => ({
    ...{ number, url: `https://github.com/${repo}/pull/${number}`, title: 'It', is: 'green', at: 1 },
  })
  const shop = [pull('me/shop', 12), pull('me/shop', 128), pull('me/backend', 7)]
  const named = (what: string, pulls = shop) =>
    pullsIn({ what, point: null }, pulls).map(({ name, pull: { url } }) => [name, url.split('/').slice(-3).join('/')])
  expect(named('Merge #12 into main?')).toEqual([['#12', 'shop/pull/12']])
  expect(named('PR #128ကို main ထဲ ထည့်မလား?')).toEqual([['#128', 'shop/pull/128']])
  expect(named('Merge #12 and me/backend#7?')).toEqual([
    ['#12', 'shop/pull/12'],
    ['me/backend#7', 'backend/pull/7'],
  ])
  expect(named('Merge backend#7?')).toEqual([['backend#7', 'backend/pull/7']])
  expect(named('See https://github.com/me/shop/pull/128.')).toEqual([['#128', 'shop/pull/128']])
  // Of another repository, a part of a number, and a word with it.
  for (const none of ['Merge shop-api#12?', 'Merge you/backend#7?', 'Merge #1284?', 'Merge 12?', 'Issue x#12', '']) {
    expect([none, named(none)]).toEqual([none, []])
  }
  // Two of the task have the same number: only one with its repository is told.
  const twins = [pull('me/shop', 7), pull('me/backend', 7)]
  expect(named('Merge #7?', twins)).toEqual([])
  expect(named('Merge backend#7?', twins)).toEqual([['backend#7', 'backend/pull/7']])
  // The thing may have its address as a link, and its point may say what its words do not.
  const link = { what: 'Merge it?', point: null, url: 'https://github.com/me/shop/pull/12' }
  expect(pullsIn(link, shop).map(({ name }) => name)).toEqual(['#12'])
  expect(pullsIn({ what: 'The fix', point: 'Merge #12?' }, shop).map(({ name }) => name)).toEqual(['#12'])
})
