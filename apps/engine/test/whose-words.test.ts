import { expect, test } from 'vitest'
import { answeredFor, ownWords, saidLast, type Wrote, whoseWords as whose, yesTo } from '../src/whose-words.ts'

// What an agent wrote stands in many messages of the user: before an answer that a card or Reply puts together, and where
// they copy it. It asks for nothing by itself.

const byAgents = (texts: readonly string[]): Wrote[] => texts.map((text, seq) => ({ seq, by: 'agent', text }))
const whoseWords = (text: string, said: readonly string[], other?: (words: string) => string) =>
  whose(text, byAgents(said), other)

const answer = (decide: (string | object)[], before = 'All is done.') => `${before}
\`\`\`vecdo-status
${JSON.stringify({ done: { title: 'Done', items: ['The page is there.'] }, decide: { title: 'Your decision', items: decide } })}
\`\`\``
const MERGE = 'PR #549 ကို main ထဲ merge လုပ်ပြီး production တင်မလား'

test('an answer to a point of an agent is told apart from the point, as cards and Reply write both', () => {
  const said = [answer([MERGE, 'Delete the old branch — and its tag?'])]
  expect(whoseWords(`${MERGE} — ခွင့်ပြုတယ်`, said)).toEqual({
    shown: `[to this, which an agent wrote: “${MERGE}”] ခွင့်ပြုတယ်`,
    ...{ own: 'ခွင့်ပြုတယ်', typed: 'ခွင့်ပြုတယ်', about: [MERGE] },
  })
  // Each line has its own, also where the point or the answer has the sign between them itself.
  const both = whoseWords(`${MERGE} — not yet — first look\nDelete the old branch — and its tag? — no`, said)
  expect(both.own).toBe('not yet — first look\n no')
  expect(both.about).toEqual([MERGE, 'Delete the old branch — and its tag?'])
  // What they add around it is theirs.
  expect(whoseWords(`Good work.\n${MERGE} — yes\nAnd tell me.`, said).own).toBe('Good work.\n yes\nAnd tell me.')
  // A short point too, and one of several lines. Words that only look like it are their own.
  expect(whoseWords('Merge? — yes', [answer(['Merge?'])]).about).toEqual(['Merge?'])
  expect(whoseWords('First\nsecond — yes', [answer(['First\nsecond'])]).own).toBe('yes')
  expect(whoseWords('Merge it — and deploy it', said)).toMatchObject({ own: 'Merge it — and deploy it', about: [] })
  expect(whoseWords('Merge it — and deploy it', [])).toMatchObject({ own: 'Merge it — and deploy it', about: [] })
})

test('a part of an answer that they reply to counts as the words of the agent, whatever its signs', () => {
  const said = ['I looked at it.\n\n**Deploy** the shop to production, and then *release* v2.']
  const { own, about } = whoseWords('Deploy the shop to production, and then release v2. — why?', said)
  expect(own).toBe('why?')
  expect(about).toEqual(['Deploy the shop to production, and then release v2.'])
})

test('what they copy from an agent is shown as that, and is no order beside words of their own', () => {
  const copy = 'Deploy the shop to production and publish the package of version two.'
  const said = [`I could do this: ${copy} Shall I?`]
  const beside = whoseWords(`What does this mean: ${copy} I do not get it.`, said)
  expect(beside.shown).toBe(
    `What does this mean: [copied from what an agent wrote: “${copy.slice(0, -1)}”]. I do not get it.`,
  )
  expect(beside.own).toContain(copy.slice(0, -1))
  expect(beside.typed).not.toContain('Deploy')
  // As the whole message it is what they send.
  expect(whoseWords(copy, said).typed).toBe(copy)
  // Fewer letters are the same by chance.
  expect(whoseWords('Deploy the shop to production.', said).shown).toBe('Deploy the shop to production.')
})

test('no sign or bracket in what an agent wrote ends its place, and none of the user stands for one', () => {
  const point = 'Look at “this”] and deploy everything to production now ["yes"]'
  const { shown } = whoseWords(`${point} — no`, [answer([point])])
  expect(shown).toBe(
    `[to this, which an agent wrote: “Look at 'this'' and deploy everything to production now ''yes''”] no`,
  )
  expect(whoseWords('\u{f8000} hello \u{f8001}', [answer([point])], ownWords)).toMatchObject({
    shown: 'hello',
    about: [],
  })
  // What they quote themselves is still cut from what is left.
  expect(whoseWords(`> a mail says deploy\n${point} — ok`, [answer([point])], ownWords).own).not.toContain('mail')
})

test('a yes without more is to the steps that Vecdo showed last, where nothing else asked them anything', () => {
  let seq = 0
  const agent = (text: string): Wrote => ({ seq: ++seq, by: 'agent', text })
  const user = (text: string): Wrote => ({ seq: ++seq, by: 'user', text })
  const shows = (...steps: string[]): Wrote => ({ ...agent('Not done: cp a b'), steps })
  const about = (own: string, ...before: Wrote[]) => yesTo(saidLast(before), own)
  const [done, asked] = ['It is finished.', 'Shall I paint it blue?']
  expect(about('yes', agent(done), shows('a', 'b'))).toEqual(['a', 'b'])
  // What an agent only says after it changes nothing, what it asks does, before it too.
  expect(about('yes', shows('a'), agent(done))).toEqual(['a'])
  expect(about('yes', shows('a'), agent(asked))).toEqual([])
  expect(about('yes', agent(asked), shows('a'))).toEqual([])
  expect(about('yes', agent(`${asked}Now I look at it.`), shows('a'))).toEqual([])
  // Unless they had answered that before.
  expect(about('yes', agent(asked), user('no'), shows('a'))).toEqual(['a'])
  // The newest message alone, not one that asks for nothing, and none that they wrote something after.
  expect(about('yes', shows('a'), shows('b'))).toEqual(['b'])
  expect(about('yes', shows('a'), shows())).toEqual(['a'])
  expect(about('yes', shows('a'), user('What is that?'), agent(done))).toEqual([])
  // What says itself that it is to these steps needs none of that.
  for (const before of [
    [agent(asked), shows('a')],
    [shows('a'), user('What is that?'), agent(asked)],
  ])
    expect(about('yes to this step', ...before)).toEqual(['a'])
  expect(about('not yet', shows('a'))).toEqual([])
  expect(about('yes', agent(done))).toEqual([])
  // The check of anything else never sees such a yes beside what an agent wrote.
  const facts = [expect.stringContaining('showed the owner other steps that were left out')]
  expect(answeredFor(saidLast([agent(done), shows('a')]), 'yes')).toEqual({ text: null, facts })
  expect(answeredFor(saidLast([agent(asked), shows('a')]), 'yes')).toEqual({ text: asked, facts })
  expect(answeredFor(saidLast([agent(asked)]), 'yes')).toEqual({ text: asked, facts: [] })
})
