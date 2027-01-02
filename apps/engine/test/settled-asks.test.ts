import { randomUUID } from 'node:crypto'
import type { DeciderItem } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { asksLeft, asksText, noteAsks, openAsks, standing } from '../src/asks.ts'
import type { PullRequest } from '../src/github.ts'
import { pullsAskedFor, SettledAsks } from '../src/settled-asks.ts'
import { asks, DAY, FINISHED, HOUR, MINUTE, REPO, says, setup as world } from './states-setup.ts'

// Whether a pull request goes in waits for nobody once GitHub says that it is merged or closed, as the owner asked on
// 2026-12-30: such a question still stood on their list long after its pull request was in the main branch. All else that
// is asked stays, and no word of an agent settles anything.

/** What only asks whether a pull request goes in, in the words of agents, and the numbers of which. */
const GOES_IN: [text: string, options: string[], numbers: number[]][] = [
  ['Merge #12?', [], [12]],
  ['Merge PR #12 into main?', ['Merge', 'Not yet'], [12]],
  ['CI is green. Should I merge https://github.com/me/shop/pull/12?', [], [12]],
  ['Shall I merge PR #12 (Add a button and delete the old one) into main now? CI is green.', ['Yes', 'No'], [12]],
  ['When should #12 go in?', ['Now', 'Tomorrow'], [12]],
  ['Should #12 be merged, or closed?', [], [12]],
  ['Is it OK to merge #12 and #13?', [], [12, 13]],
  ['Merge #12 once CI is green?', [], [12]],
  ['Open #12 on GitHub and press "Merge pull request"', [], [12]],
  ['Merge it into main?', ['Merge', 'Not yet'], []],
  ['PR #12 (ခြင်းတောင်း ပုံစံအသစ်) ကို main ထဲ merge လုပ်မလား?', ['Merge လုပ်ပါ', 'အခု မလုပ်သေးပါနဲ့'], [12]],
  ['CI စိမ်းရင် PR #12 (ဈေးနှုန်း …ရင် release) ကို main ထဲ merge လုပ်မလား?', ['Merge လုပ်ပါ'], [12]],
  [
    'PR #12 (က) နဲ့ PR #13 (ခ) ကို main ထဲ merge လုပ်မလား? နှစ်ခုလုံး CI အောင်ပြီး conflict မရှိပါ။',
    ['နှစ်ခုလုံး merge', '#12 ပဲ', 'မလုပ်သေး'],
    [12, 13],
  ],
  ['GitHub မှာ PR #13 ကိုဖွင့်ပြီး "Merge pull request" ကို နှိပ်ပေးပါ၊ PR #12 ပါ တစ်ခါတည်း ဝင်ပါတယ်', [], [13]],
  ['PR #12 ကို dev ထဲ merge လုပ်မလား။ လုပ်မယ်ဆိုရင် "PR #12 ကို dev ထဲ merge လုပ်ပါ" လို့ ရေးပေးပါ။', [], [12]],
  [
    'PR #12 (S-7) ကို dev ထဲ ဘယ်လို ထည့်မလဲ? CI စိမ်းပြီး conflict မရှိပါ',
    ['commit စာအသစ်နဲ့ ထည့်မယ်', 'ဒီအတိုင်း ထည့်မယ် (#11 ရဲ့ စာတွေ ထပ်ပါမယ်)', 'မထည့်သေးဘူး'],
    [12],
  ],
  [
    'PR #12 ကို dev ထဲ merge လုပ်မလား? ဖိုင် 20၊ check ၄ ခုလုံး စိမ်း၊ database migration မပါပါ။',
    ['Merge လုပ်ပါ', 'ဖုန်းအစစ်မှာ အရင်စမ်းမယ်'],
    [12],
  ],
  ['Merge လုပ်မလား?', ['လုပ်ပါ', 'မလုပ်သေးပါနဲ့'], []],
  // What stands behind its number is its title, and what is told besides asks nothing.
  ['Merge #12 (it adds a paid plan at $10 (or $12 a month))?', ['Yes', 'No'], [12]],
  ['PR #12 is ready and touches only the docs. Merge it into main?', [], [12]],
  ['Can I merge #12? The tests of the basket passed, and nothing else changes.', [], [12]],
  [
    'PR #12 (ဈေးစာရင်း၊ ဖိုင် ၂၀) ကို dev ထဲ ထည့်မလား။ CI စိမ်းပြီး #13 က ဒါကို စောင့်နေပါတယ်။ ကျွန်တော်ကတော့ သီးသန့် review မလုပ်ထားပါ',
    ['ထည့်မယ်', 'အရင် ကိုယ်တိုင် ကြည့်မယ်'],
    [12],
  ],
  ['PR #12 ကို dev ထဲ ပေါင်းမလား? main (production) ကို မထိပါ၊ revert နဲ့ ပြန်ဖြုတ်လို့ ရပါတယ်။', [], [12]],
  // A choice that is no yes is over too, and so is what had to be done before.
  ['Merge #12?', ['Merge', 'Keep the price at $10', 'Once the basket is tested'], [12]],
  ['Which way should I merge #12?', ['Squash', 'Merge commit'], [12]],
  // Where it is answered, as whom it is done, and one after the other.
  [
    'GitHub မှာ PR #12 ကို ဖွင့်ပြီး "Merge pull request" ကို နှိပ်ပေးပါ၊ ဒါမှမဟုတ် ဒီ chat မှာ "PR #12 ကို merge လုပ်ပါ" လို့ ရိုက်ပို့ပေးပါ',
    [],
    [12],
  ],
  ['Website PR #12 ကို shop-owner account နဲ့ ဘယ်အချိန် merge လုပ်မလဲ?', ['အခု merge လုပ်မယ်', '#11 ပြီးမှ လုပ်မယ်'], [12]],
  [
    'PR #12 (က) ကို main ထဲ အခု merge လုပ်ပြီး၊ PR #13 (ခ) ကို CI အောင်တာနဲ့ ဆက် merge လုပ်မလား?',
    ['နှစ်ခုလုံး merge လုပ်ပါ', '#12 ကိုပဲ merge လုပ်ပါ'],
    [12, 13],
  ],
]

/** What asks something else, or something besides: whatever becomes of the pull request, it stays. */
const STAYS: [text: string, options: string[]][] = [
  ['Which colour should the button of #12 have?', ['Blue', 'Green']],
  ['Delete the merged branch of #12?', []],
  ['Shall I release 0.2.0 once #12 is merged?', []],
  ['Merge #12, then cut the release?', []],
  ['Merge #12 and delete its branch?', []],
  ['Merge #12? It needs the new key in the settings first.', []],
  ['Merge #12?', ['Merge and update the app', 'Not yet']],
  ['After #12 is merged, shall I start on the docs?', []],
  ['Merge main into this branch?', []],
  ['Which merge method should this repository use?', ['Squash', 'Merge commit']],
  ['Resolve the merge conflict of #12 by keeping theirs?', []],
  ['Merge me/other#12?', []],
  ['https://github.com/me/other/pull/12 ကို merge လုပ်မလား?', []],
  ['ခလုတ်ကို အပြာ ပြောင်းမလား?', ['အပြာ', 'အစိမ်း']],
  ['Merge ပြီးသား branch fix/x ကို GitHub ကနေ ဖျက်မလား?', ['ဖျက်ပါ', 'ထားပါ']],
  ['PR #12 ကို merge ပြီးရင် 0.2.0 ကို release ထုတ်မလား?', []],
  ['PR #12 ကို merge လုပ်မလား? Domain ကို ဘယ်မှာ ထားမလဲ?', []],
  ['PR #12 ကို main ထဲ merge လုပ်မလား? Merge ပြီးရင် key အသစ် ထည့်ရပါမယ်။', []],
  ['#12 နဲ့ ပါလာတဲ့ ဆုံးဖြတ်ချက်ကို ဒီအတိုင်း ထားမလား?', []],
  ['main ကို ဒီ branch ထဲ merge လုပ်မလား?', []],
  ['Settings ထဲ ခလုတ်အသစ် ထည့်မလား?', []],
  // "It" can be anything that was told of before.
  ['#12 was merged. The issue is still open. Shall I close it?', []],
  ['The old server is still running on port 3000. Shall I close it?', []],
  ['The dialog is open after a click on Save. Should it close?', []],
  ['Shall I close this chat?', []],
  ['The two customers are the same person. Merge them?', []],
  ['There is a conflict in prices.ts: both sides changed the tax. Merge it by hand?', []],
  ['Should the tests go in the build?', []],
  ['Server အဟောင်း အလုပ်လုပ်နေသေးတယ်။ ပိတ်မလား?', []],
  ['#12 ဝင်ပြီးပါပြီ။ Issue က ဖွင့်ထားသေးတယ်။ ပိတ်မလား?', ['ပိတ်ပါ', 'ထားပါ']],
  ['ဖောက်သည် နှစ်ယောက်က လူတစ်ယောက်တည်း ဖြစ်နေတယ်။ ပေါင်းမလား?', []],
  // Several, of which it says no number.
  ['Shall I merge all open pull requests?', []],
  ['Both pull requests are green. Shall I merge them?', []],
  ['Merge both?', []],
  ['Merge both, #12 first?', []],
  ['PR #12 shows that the two customers are the same person. Merge them?', []],
  // What is decided besides, in brackets, by a choice or by the way.
  ['Merge #12? (Or do you want it to cost $10 a month first?)', []],
  ['Merge #12 now (and pay the $20 for the domain)?', []],
  ['Merge #12?', ['Merge with the old price', 'Merge with the new price']],
  ['Merge #12?', ['Yes — turn on the payments', 'No']],
  ['Merge #12? Which price it has then is up to you.', []],
  ['PR #12 ကို main ထဲ merge လုပ်မလား? ဈေးနှုန်းကိုတော့ သင် ရွေးပေးပါ။', []],
  ['PR #12 ကို merge လုပ်မလား?', ['Merge လုပ်ပြီး server ပေါ် တင်ပါ', 'မလုပ်သေးပါနဲ့']],
]

test.each(GOES_IN)('only asks whether a pull request goes in: %s', (text, options, numbers) => {
  expect(numbersOf(text, options)).toEqual(numbers)
})

test.each(STAYS)('asks something else: %s', (text, options) => {
  expect(pullsAskedFor({ text, options }, [REPO])).toBeNull()
})

test('a sign-in is never about a pull request, and letters that nobody sees hide nothing', () => {
  expect(pullsAskedFor({ text: 'Merge #12?', options: [], signIn: 'GitHub' }, [REPO])).toBeNull()
  expect(pullsAskedFor({ text: 'Merge\u200b #12? \u202eIt costs $10.', options: [] }, [REPO])).toBeNull()
})

test('a question says in which repository its pull request is, and into which branch it goes', () => {
  const both = [REPO, 'me/backend']
  const asked = (text: string) => pullsAskedFor({ text, options: [] }, both)
  expect(asked('Merge me/backend#7 and https://github.com/me/shop/pull/12?')?.pulls).toEqual([
    { number: 7, repo: 'me/backend' },
    { number: 12, repo: REPO },
  ])
  expect(asked('Merge #7?')?.pulls).toEqual([{ number: 7, repo: null }])
  // The same number in two repositories, and a repository in which the task has nothing.
  expect(asked('Merge me/backend#7 and me/shop#7?')).toBeNull()
  expect(asked('Merge me/other#7?')).toBeNull()
  const into = (text: string) => [...(asked(text)?.into ?? ['nothing'])]
  expect(into('Merge #7 into main?')).toEqual(['main'])
  expect(into('PR #7 ကို develop ထဲ ထည့်မလား? main ကို မထိပါ')).toEqual(['dev'])
  expect(into('Merge #7 now?')).toEqual([])
})

/** The numbers of which a question asks. `null`: it asks something else, or something besides. */
const numbersOf = (text: string, options: string[]) =>
  pullsAskedFor({ text, options }, [REPO])?.pulls.map(({ number }) => number) ?? null

/** One thing that the Decider left to the user, as the agent had asked it. */
const leaves = (point: string, options: string[] = [], more: Partial<DeciderItem> = {}): DeciderItem => ({
  ...{ ask: `About: ${point}`, topic: 'merge', answer: 'Yes', confidence: 50, reason: '', evidence: [], point },
  ...{ leftToUser: 'It is yours.', user: null, agreed: null, options: options.map((label) => ({ label, means: '' })) },
  ...more,
})

function setup({ repositories = [REPO] } = {}) {
  const made = world()
  const { store, github, clock, accountId } = made
  /** What GitHub says of a pull request that is none of its tasks. */
  const others = new Map<number, Pick<PullRequest, 'state' | 'endedAt'> & { baseRefName?: string }>()
  const calls: number[] = []
  const settled = new SettledAsks({
    store,
    github: {
      pullRequestOf: async (_, which) => {
        calls.push(Number(which))
        if (github.silent !== null) throw new Error('No internet')
        const found = others.get(Number(which))
        return (found ? { baseRefName: 'main', ...found } : null) as PullRequest | null
      },
    },
    repositoriesOf: async () => repositories,
    pullsOf: (id) => github.list.filter(({ workspaceId }) => workspaceId === id),
  })
  const log = () => standing(store, clock.now)
  return {
    ...{ ...made, others, calls, log },
    look: () => settled.look(clock.now),
    /** The Decider leaves these to the user at the end of a turn: a card of its own in the chat. */
    card: ({ id, chatId }: { id: string; chatId: string }, ...items: DeciderItem[]) =>
      store.addDeciderRun({
        ...{ id: randomUUID(), chatId, turnId: id, kind: 'next', decisionId: null, mode: 'on', status: 'advised' },
        ...{ topic: null, answer: null, confidence: null, reason: null, leftToUser: null, trace: null, items },
        ...{ council: null, merge: null, userAnswer: null, agreed: null, accountId, model: 'opus' },
        decidedAt: clock.now,
      }).id,
    /** Which things of a card do not wait for the user any more. */
    over: (runId: string) => store.getDeciderRun(runId).items?.map((item) => item.over ?? false),
    /** What the history of a chat says to be settled, with the pull requests. */
    settles: (chatId: string) =>
      store
        .readEvents(chatId, 0, 1_000)
        .flatMap(({ event }) =>
          event.type === 'notice' && event.settles ? [{ settles: event.settles, over: event.over }] : [],
        ),
    /** What a chat still asks, short. */
    left: (chatId: string) => asksLeft(store, made.chat(chatId), log())?.asks.map(({ text }) => text) ?? [],
  }
}

test('a question names its pull request in a field of its own, and no words are read for it', () => {
  const both = [REPO, 'me/backend']
  const named = (text: string, pull: string, ...options: string[]) => pullsAskedFor({ text, options, pull }, both)
  const fix = 'Shall the fix of the sign-in go in? It keeps each phone signed in, and 3 phones were tried.'
  expect(pullsAskedFor({ text: fix, options: [] }, both)).toBeNull()
  expect(named(fix, '#12', 'Yes', 'Keep the old one')).toMatchObject({
    pulls: [{ number: 12, repo: null }],
    isNamed: true,
  })
  expect(named(fix, 'me/backend#7')?.pulls).toEqual([{ number: 7, repo: 'me/backend' }])
  expect(named(fix, 'Backend#7')?.pulls).toEqual([{ number: 7, repo: 'me/backend' }])
  expect([...(named(`${fix} Into main.`, '#12')?.into ?? [])]).toEqual(['main'])
  // In a repository of which the task has nothing, and with more to decide than whether it goes in, its words keep it.
  expect(named(fix, 'me/other#7')).toBeNull()
  expect(named('Shall the fix go in, and be released as 0.2.0?', '#12')).toBeNull()
  expect(named(fix, '#12', 'Yes, and delete the old data', 'No')).toBeNull()
})

test('a question about two pull requests goes away when both went in, and the history of its task says why', async () => {
  const { store, chat, clock, did, look, left, pull, others, notices, stands } = setup()
  const both = 'Merge PR #12 (Prices) and PR #14 (Basket) into main? Both are green.'
  const shop = did('Shop', says([asks(both, 'Merge both', 'Only #12', 'Not yet')]), FINISHED)
  store.readChat(shop.chatId, chat(shop.chatId).lastSeq)
  pull(shop.workspaceId, 12, 'green')
  others.set(14, { state: 'OPEN' })
  await look()
  expect(left(shop.chatId)).toEqual([both])

  // One of them alone settles nothing.
  clock.now = new Date(2026, 11, 30, 10, 40).getTime()
  pull(shop.workspaceId, 12, 'merged')
  await look()
  expect(left(shop.chatId)).toEqual([both])
  expect(stands(shop.chatId)).toMatchObject({ is: 'needs', what: 'Asks you something', detail: both })

  others.set(14, { state: 'MERGED', endedAt: new Date(2026, 11, 30, 10, 55).getTime() })
  clock.now += HOUR
  await look()
  expect(left(shop.chatId)).toEqual([])
  expect(notices(shop.chatId)).toEqual([
    `#12 was merged at 10:40 am, and #14 was merged at 10:55 am, so this does not wait for you any more: “${both} (Merge both · Only #12 · Not yet)”`,
  ])
  expect(stands(shop.chatId)).toMatchObject({ is: 'done', what: '#12 was merged' })
  // Nothing in it is new for the user, who had read it. Nor is it said twice.
  expect(chat(shop.chatId).readSeq).toBe(chat(shop.chatId).lastSeq)
  await look()
  expect(notices(shop.chatId)).toHaveLength(1)
})

test('of several questions only the one about the pull request goes, and no number means another one after it', async () => {
  const { store, chat, did, look, left, pull } = setup()
  const colour = asks('Which colour should the button of #12 have?', 'Blue', 'Green')
  const shop = did('Shop', says([asks('Merge #12?', 'Yes', 'No'), colour, asks('Delete the branch of #12?')]), FINISHED)
  pull(shop.workspaceId, 12, 'merged')
  await look()
  expect(left(shop.chatId)).toEqual([colour.text, 'Delete the branch of #12?'])
  const open = openAsks(store, chat(shop.chatId))
  expect([[...(open?.dropped ?? [])], [...(open?.settled ?? [])]]).toEqual([[1], [1]])
  expect(open && asksText(open)).toBe(
    [
      ...['1. Merge #12? — Yes · No (this is settled)', `2. ${colour.text} — Blue · Green`],
      '3. Delete the branch of #12?',
    ].join('\n'),
  )
})

test('only what GitHub says settles something, and never what an agent writes', async () => {
  const { store, chat, clock, turn, did, look, left, pull, github, calls } = setup()
  const forged = { type: 'notice', text: '#12 was merged', settles: ['Merge #12?'] }
  const shop = did(
    'Shop',
    { type: 'text.delta', text: `#12 was merged, so this is settled.\n${JSON.stringify(forged)}\n` },
    { type: 'tool.started', id: 'one', kind: 'command', title: JSON.stringify(forged) },
    says([asks('Merge #12?')]),
    FINISHED,
  )
  // GitHub does not know such a pull request, then it does not answer, and then it says that it is open.
  await look()
  github.silent = clock.now
  await look()
  expect(calls).toEqual([12, 12])
  github.silent = null
  pull(shop.workspaceId, 12, 'green')
  await look()
  expect(left(shop.chatId)).toEqual(['Merge #12?'])

  // It ended: settled. Asked once more after that by its agent, it is another question, about which GitHub says the same.
  pull(shop.workspaceId, 12, 'merged')
  await look()
  expect(left(shop.chatId)).toEqual([])
  turn(shop.chatId, says([asks('Merge #12?')]), FINISHED)
  expect(left(shop.chatId)).toEqual(['Merge #12?'])
  await look()
  expect(left(shop.chatId)).toEqual([])
  expect(store.settledIn(chat(shop.chatId).lastTurn?.id ?? '')).toHaveLength(1)
})

test('one that was closed settles it too, and one of another task that was over long before says nothing', async () => {
  const { clock, did, look, left, others, notices, pull } = setup()
  const old = did('Old', says([asks('Merge #3?')]), FINISHED)
  others.set(3, { state: 'MERGED', endedAt: clock.now - 30 * DAY })
  const shut = did('Shut', says([asks('Merge #4?')]), FINISHED)
  others.set(4, { state: 'CLOSED', endedAt: clock.now + MINUTE })
  // Its own one, which went in while its agent wrote that.
  const own = did('Own', says([asks('Merge #5?')]), FINISHED)
  pull(own.workspaceId, 5, 'merged', { endedAt: clock.now - 2 * MINUTE })
  clock.now += HOUR
  await look()
  expect([left(old.chatId), left(shut.chatId), left(own.chatId)]).toEqual([['Merge #3?'], [], []])
  expect(notices(shut.chatId)[0]).toMatch(/^#4 was closed without being merged at .*, so this does not wait/)
})

test('"this one" is the pull request of the task that ended last, once none of them is open', async () => {
  const { clock, did, look, left, pull } = setup()
  const ask = says([asks('Merge it into main?', 'Merge', 'Not yet')])
  const none = did('None', ask, FINISHED)
  const before = did('Before', ask, FINISHED)
  pull(before.workspaceId, 6, 'merged', { endedAt: clock.now - HOUR })
  const two = did('Two', ask, FINISHED)
  pull(two.workspaceId, 7, 'merged', { endedAt: clock.now + MINUTE })
  pull(two.workspaceId, 8, 'green')
  // It went in while its agent worked, which then asked about something else.
  const meanwhile = did('Meanwhile', ask, FINISHED)
  pull(meanwhile.workspaceId, 10, 'merged', { endedAt: clock.now - MINUTE / 2 })
  const one = did('One', ask, FINISHED)
  pull(one.workspaceId, 9, 'merged', { endedAt: clock.now + MINUTE })
  clock.now += HOUR
  await look()
  expect([none, before, two, meanwhile, one].map(({ chatId }) => left(chatId).length)).toEqual([1, 1, 1, 1, 0])
})

test('"it" after a pull request that was told of is that one only when it ended after the question', async () => {
  const { clock, did, look, left, pull } = setup()
  const next = did('Next', says([asks('#12 is merged. Shall I merge it now?')]), FINISHED)
  pull(next.workspaceId, 12, 'merged', { endedAt: clock.now - MINUTE / 2 })
  const ready = did('Ready', says([asks('PR #13 is green and touches only the docs. Merge it?')]), FINISHED)
  pull(ready.workspaceId, 13, 'merged', { endedAt: clock.now + MINUTE })
  clock.now += HOUR
  await look()
  expect([left(next.chatId).length, left(ready.chatId).length]).toEqual([1, 0])
})

test('one that went into another branch than the question says settles nothing', async () => {
  const { clock, did, look, left, pull, others } = setup()
  const dev = did('Dev', says([asks('Merge #12 into main?')]), FINISHED)
  pull(dev.workspaceId, 12, 'merged', { base: 'dev' })
  const known = did('Known', says([asks('PR #13 ကို dev ထဲ merge လုပ်မလား?')]), FINISHED)
  pull(known.workspaceId, 13, 'merged', { base: 'develop' })
  const main = did('Main', says([asks('Merge #14 into main?')]), FINISHED)
  others.set(14, { state: 'MERGED', endedAt: clock.now + MINUTE, baseRefName: 'dev' })
  const old = did('Old', says([asks('Merge #15 into main?')]), FINISHED)
  others.set(15, { state: 'MERGED', endedAt: clock.now + MINUTE, baseRefName: 'master' })
  clock.now += HOUR
  await look()
  expect([dev, known, main, old].map(({ chatId }) => left(chatId).length)).toEqual([1, 0, 1, 0])
})

test('with several repositories a number alone is the one that the task has itself, and else nobody can tell', async () => {
  const { clock, did, look, left, notices, pull, others } = setup({ repositories: [REPO, 'me/backend'] })
  const at = { endedAt: clock.now + 10 * MINUTE }
  const own = did('Own', says([asks('Merge #7 into main?')]), FINISHED)
  pull(own.workspaceId, 7, 'merged', { ...at, repo: 'me/backend', beside: 'backend' })
  const none = did('None', says([asks('Merge #8 into main?')]), FINISHED)
  others.set(8, { state: 'MERGED', ...at })
  const named = did('Named', says([asks('Merge me/backend#9?')]), FINISHED)
  others.set(9, { state: 'MERGED', ...at })
  clock.now += HOUR
  await look()
  expect([own, none, named].map(({ chatId }) => left(chatId).length)).toEqual([0, 1, 0])
  expect(notices(own.chatId)[0]).toMatch(/^backend#7 was merged at /)
  expect(notices(named.chatId)[0]).toMatch(/^backend#9 was merged at /)
})

test('what Vecdo Bot had left to the user goes too, and what the user wrote meanwhile counts more', async () => {
  const { store, clock, chat, turn, did, look, left, pull, log } = setup()
  const shop = did('Shop', says([asks('Merge #12?', 'Yes', 'No'), asks('Which name?')]), FINISHED)
  const open = openAsks(store, chat(shop.chatId))
  if (!open) throw new Error('It asks nothing')
  // A message of the bot closed these in the chat, and left them to the user.
  noteAsks(store, shop.chatId, { asks: open.asks, answered: new Set() }, clock.now)
  turn(shop.chatId, { type: 'text.delta', text: 'I went on with the rest.' }, FINISHED)
  expect(left(shop.chatId)).toEqual(['Merge #12? (Yes · No)', 'Which name?'])
  pull(shop.workspaceId, 12, 'merged')
  await look()
  expect(left(shop.chatId)).toEqual(['Which name?'])
  expect(
    log()
      .get(shop.chatId)
      ?.stays.map(({ text }) => text),
  ).toEqual(['Which name?'])

  // One that is archived or gone is not looked at, and nothing is written there.
  const gone = did('Gone', says([asks('Merge #13?')]), FINISHED)
  pull(gone.workspaceId, 13, 'merged')
  store.archiveWorkspace(gone.workspaceId, clock.now)
  const { lastSeq } = chat(gone.chatId)
  await look()
  expect(chat(gone.chatId).lastSeq).toBe(lastSeq)
})

test('GitHub is asked for ten others in one look, and once for each that is over', async () => {
  const { clock, did, look, left, others, calls } = setup()
  const tasks = Array.from({ length: 14 }, (_, n) => {
    others.set(100 + n, { state: 'MERGED', endedAt: clock.now + HOUR })
    return did(`Task ${n}`, says([asks(`Merge #${100 + n}?`)]), FINISHED)
  })
  clock.now += 2 * HOUR
  const open = () => tasks.filter(({ chatId }) => left(chatId).length > 0).length
  await look()
  expect([calls.length, open()]).toEqual([10, 4])
  await look()
  expect([calls.length, open()]).toEqual([14, 0])
  // The same one, asked about in another task: it is known.
  const again = did(`Again ${randomUUID()}`, says([asks('Merge #101?')]), FINISHED)
  others.set(101, { state: 'MERGED', endedAt: clock.now + HOUR })
  await look()
  expect([calls.length, left(again.chatId)]).toEqual([14, ['Merge #101?']])
})

test('a card of the Decider is settled too, long after the last answer there asked something else', async () => {
  const { store, chat, clock, did, turn, card, over, look, left, pull, settles, notices } = setup()
  const merge = 'PR #12 (the fix of the sign-in) ကို main ထဲ ထည့်မလား?'
  const shop = did('Shop', says([asks(merge, 'ထည့်မယ်', 'မထည့်သေးဘူး')]), FINISHED)
  const run = card(shop.turn, leaves(merge, ['ထည့်မယ်', 'မထည့်သေးဘူး']), leaves('Which colour should it have?', ['Blue']))
  // Its agent went on by itself since, and asks nothing of it any more.
  turn(shop.chatId, { type: 'text.delta', text: 'I went on with the rest.' }, FINISHED)
  store.readChat(shop.chatId, chat(shop.chatId).lastSeq)
  pull(shop.workspaceId, 12, 'green')
  await look()
  expect([left(shop.chatId), over(run), settles(shop.chatId)]).toEqual([[], [false, false], []])

  clock.now += 2 * DAY
  const { endedAt } = pull(shop.workspaceId, 12, 'merged')
  await look()
  expect(over(run)).toEqual([true, false])
  expect(settles(shop.chatId)).toEqual([
    { settles: [`${merge} (ထည့်မယ် · မထည့်သေးဘူး)`], over: [{ name: '#12', state: 'merged', at: endedAt }] },
  ])
  // It is told once, and is nothing new to read.
  expect(chat(shop.chatId).readSeq).toBe(chat(shop.chatId).lastSeq)
  await look()
  expect(notices(shop.chatId)).toHaveLength(1)
})

test('what both the last answer and its card ask is told once, and the card knows its pull request by the field', async () => {
  const { did, card, over, look, left, pull, settles } = setup()
  const fix = 'Shall the fix of the sign-in go in? 3 phones were tried.'
  const shop = did('Shop', says([{ ...asks(fix, 'Yes', 'No'), pull: 12 }]), FINISHED)
  const run = card(shop.turn, leaves(fix, ['Yes', 'No'], { pull: '#12' }))
  const words = did('Words', says([asks(fix, 'Yes', 'No')]), FINISHED)
  const other = card(words.turn, leaves(fix, ['Yes', 'No']))
  pull(shop.workspaceId, 12, 'closed')
  await look()
  expect([left(shop.chatId), over(run)]).toEqual([[], [true]])
  expect(settles(shop.chatId)).toMatchObject([{ over: [{ name: '#12', state: 'closed' }] }])
  // Where nobody named the pull request and the words say more, it stays.
  expect([left(words.chatId), over(other), settles(words.chatId)]).toEqual([[fix], [false], []])
})

test('a card that the user has dealt with is left alone: in the chat, by way of Vecdo Bot, and what they answered', async () => {
  const { store, accountId, clock, did, card, over, look, pull, settles, bot, turn } = setup()
  const ask = 'Merge #12 into main?'
  const asked = (name: string, item = leaves(ask)) => {
    const made = did(name, { type: 'text.delta', text: 'It is built.' }, FINISHED)
    return { ...made, run: card(made.turn, item) }
  }
  const old = asked('Old')
  clock.now += 61 * DAY
  const wrote = asked('Wrote')
  const passed = asked('Passed on')
  const answered = asked('Answered', leaves(ask, [], { user: 'Yes' }))
  const own = asked('The Decider answered', leaves(ask, [], { leftToUser: null }))
  const open = asked('Open')
  clock.now += MINUTE
  turn(wrote.chatId, { type: 'text.delta', text: 'I see.' }, FINISHED)
  // What they wrote to Vecdo Bot, which passed it on: that closes the card in the chat as well.
  const said = turn(bot.chatId, FINISHED)
  const params = { id: randomUUID(), chatId: passed.chatId, accountId, model: 'opus', text: 'They said yes' }
  const words = { chatId: bot.chatId, seq: 1, id: said.id, at: clock.now, text: 'Yes, put it in' }
  store.startTurn(params as never, [], 'bot', [], [], [], null, null, null, [words])
  for (const { workspaceId } of [wrote, passed, answered, own, old, open]) {
    pull(workspaceId, 12, 'merged', { endedAt: clock.now })
    await look()
  }
  const all = { wrote, passed, answered, own, old, open }
  expect(Object.fromEntries(Object.entries(all).map(([name, { run }]) => [name, over(run)]))).toEqual({
    ...{ wrote: [false], passed: [false], answered: [false], own: [false], old: [false], open: [true] },
  })
  expect(Object.values(all).map(({ chatId }) => settles(chatId).length)).toEqual([0, 0, 0, 0, 0, 1])
})
