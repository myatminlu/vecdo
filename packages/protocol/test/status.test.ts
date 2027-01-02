import { expect, test } from 'vitest'
import { findStatus, readStatus, STATUS_TITLES, shownSoFar } from '../src/index.ts'

// Where a task stands, at the end of an answer: a block the agent sorts itself, which clients draw as a checklist.

const status = {
  done: { title: 'ဘာတွေပြီးသွားပြီလဲ', items: ['Login page', '  '] },
  running: { title: 'ဘာတွေလုပ်နေလဲ', items: [] },
  decide: { title: 'ဘာတွေဆုံးဖြတ်ပေးရမလဲ', items: ['PR #12 ကို merge လုပ်မလား'] },
  left: ['Password reset'],
  know: { items: ['Login ၅ ကြိမ်မှားရင် ၁၅ မိနစ် ပိတ်တယ်'] },
}

test('a status is read in the order of the kinds, without the empty ones, in the words of the agent', () => {
  expect(readStatus(JSON.stringify(status))).toEqual([
    { kind: 'done', title: 'ဘာတွေပြီးသွားပြီလဲ', items: ['Login page'] },
    { kind: 'left', title: STATUS_TITLES.left, items: ['Password reset'] },
    { kind: 'decide', title: 'ဘာတွေဆုံးဖြတ်ပေးရမလဲ', items: ['PR #12 ကို merge လုပ်မလား'] },
    { kind: 'know', title: STATUS_TITLES.know, items: ['Login ၅ ကြိမ်မှားရင် ၁၅ မိနစ် ပိတ်တယ်'] },
  ])
  expect(readStatus('{"done": {"items": [')).toBeNull() // still being written
  expect(readStatus('{"name": "something else"}')).toBeNull()
  expect(readStatus('[1, 2]')).toBeNull()
  expect(readStatus('{"done": {"items": []}}')).toEqual([])
})

test('the block is found at the end of an answer, also while it is still being written', () => {
  const block = `\`\`\`vecdo-status\n${JSON.stringify(status)}\n\`\`\``
  const answer = `It works now.\n\n${block}\n`
  expect(findStatus(answer)).toMatchObject({ start: answer.indexOf('```'), end: answer.length })
  expect(findStatus(answer)?.status?.map(({ kind }) => kind)).toEqual(['done', 'left', 'decide', 'know'])
  const half = answer.slice(0, answer.indexOf('"decide"'))
  expect(findStatus(half)).toEqual({ start: answer.indexOf('```'), end: null, status: null })
  expect(findStatus('A code block:\n```json\n{"done": []}\n```')).toBeNull()
  // A block that cannot be read is found too, to be shown as it was written.
  expect(findStatus('```vecdo-status\n{ not json\n```')).toEqual({ start: 0, end: 30, status: null })
})

test('streamed text waits where a status block begins, or may begin', () => {
  expect(shownSoFar('It works now.\n')).toBe(14)
  expect(shownSoFar('It works now.\n``')).toBe(14)
  expect(shownSoFar('It works now.\n```vec')).toBe(14)
  expect(shownSoFar('It works now.\n```vecdo-status\n{"done"')).toBe(14)
  // Another block goes on as it comes.
  expect(shownSoFar('Run:\n```bash\npnpm test')).toBe(22)
  expect(shownSoFar('Costs 3 `x`')).toBe(11)
})

test('a point the user decides may offer options, the one the agent recommends, and a sign-in Vecdo can start', () => {
  const decide = {
    title: 'ဆုံးဖြတ်ပေးရန်',
    items: [
      'PR #1 ကို ကြည့်ပြီး merge လုပ်ဖို့ ဆုံးဖြတ်ပေးပါ: https://github.com/someone/shop/pull/1',
      {
        text: 'Unit price ပေါင်းနည်းကို client ဆီ မေးပေးပါ',
        options: ['Unit price × qty', 'Total ပဲ', '  '],
        recommended: 'Unit price × qty',
      },
      { text: 'Figma ကို Vecdo ကနေ sign in လုပ်ပေးပါ', signIn: 'Figma' },
      { text: '  ' },
      { options: ['no words'] },
    ],
  }
  expect(readStatus(JSON.stringify({ decide }))).toEqual([
    {
      kind: 'decide',
      title: 'ဆုံးဖြတ်ပေးရန်',
      items: [
        'PR #1 ကို ကြည့်ပြီး merge လုပ်ဖို့ ဆုံးဖြတ်ပေးပါ: https://github.com/someone/shop/pull/1',
        'Unit price ပေါင်းနည်းကို client ဆီ မေးပေးပါ',
        'Figma ကို Vecdo ကနေ sign in လုပ်ပေးပါ',
      ],
      points: [
        null,
        { options: ['Unit price × qty', 'Total ပဲ'], recommended: 'Unit price × qty', signIn: null },
        { options: [], recommended: null, signIn: 'Figma' },
      ],
    },
  ])
  // Elsewhere a point is words alone, and a status of words only has no points.
  expect(readStatus(JSON.stringify({ done: [{ text: 'x' }, 'Login page'] }))).toEqual([
    { kind: 'done', title: STATUS_TITLES.done, items: ['Login page'] },
  ])
})

test('a point may say that the user chooses it themselves, which only true says', () => {
  const read = (more: object) => readStatus(JSON.stringify({ decide: { items: [{ text: 'Which look?', ...more }] } }))
  const look = { options: ['A', 'B'], recommended: 'A' }
  expect(read({ ...look, theirs: true })?.[0]?.points).toEqual([{ ...look, signIn: null, theirs: true }])
  for (const theirs of [false, 'true', 1, null])
    expect(read({ ...look, theirs })?.[0]?.points).toEqual([{ ...look, signIn: null }])
  // Also one without choices.
  expect(read({ theirs: true })?.[0]?.points).toEqual([{ options: [], recommended: null, signIn: null, theirs: true }])
})

test('a question names the pull request that it is about in a field of its own, as a number or with its repository', () => {
  const read = (pull: unknown) => {
    const decide = { items: [{ text: 'Shall the fix go in', pull }] }
    return readStatus(JSON.stringify({ decide }))?.[0]?.points?.[0]?.pull
  }
  expect([12, '12', '#12', ' me/shop#12 '].map(read)).toEqual(['#12', '#12', '#12', 'me/shop#12'])
  for (const none of [0, -3, 1.5, '', '#', 'me/shop', '#12a', '#0x1f', '12 and 13', true, null, [12]]) {
    expect([none, read(none)]).toEqual([none, undefined])
  }
})
