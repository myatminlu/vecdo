import { type Decision, PERMISSION } from '@vecdo/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, test } from 'vitest'
import { DecisionCard } from '../src/renderer/task/DecisionCard.tsx'
import {
  cardDraft,
  escapeFolds,
  focusAfter,
  forgetCardDraft,
  isFolded,
  keepCardDraft,
  keptNote,
  type Press,
  settled,
  withFold,
} from '../src/renderer/task/fold.ts'

// The storage of this computer, where the drafts of cards are kept like those of the composer.
let stored = new Map<string, string>()
beforeEach(() => {
  stored = new Map()
  globalThis.localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  } as Storage
})

const decision = (fields: Partial<Decision>): Decision => ({
  ...{ id: crypto.randomUUID(), chatId: crypto.randomUUID(), turnId: crypto.randomUUID(), accountId: 'a' },
  ...{ category: 'question', title: 'How do we send marketing notifications?', detail: null, about: null },
  ...{ options: [], multiple: false, status: 'waiting', answer: null, createdAt: 0, answeredAt: null },
  ...{ byVecdo: false, byDecider: false, deciding: false, trash: null, also: [], consequence: null },
  ...fields,
})

const options = ['Only after they turn it on', 'On for everyone', 'Order news only', 'From the admin panel'].map(
  (label) => ({ label, description: null }),
)

const drawn = (shown: Decision, more: { folded?: boolean; onStop?: (() => void) | null; count?: number } = {}) =>
  renderToStaticMarkup(
    createElement(DecisionCard, {
      decision: shown,
      account: 'Saya',
      task: 'Push notifications',
      position: 1,
      count: more.count ?? 2,
      onMove: () => {},
      onAnswer: async () => true,
      folded: more.folded ?? false,
      onStop: more.onStop ?? null,
    }),
  )

test('folding a card keeps the decisions that wait, and opening it forgets them, chat by chat', () => {
  const folded = withFold(new Map(), 'chat', ['a', 'b'], true)
  expect(isFolded(folded, 'chat', ['a', 'b'])).toBe(true)
  expect(isFolded(folded, 'other chat', ['c'])).toBe(false)
  expect(isFolded(withFold(folded, 'chat', ['a', 'b'], false), 'chat', ['a', 'b'])).toBe(false)
  // Folding never answers or skips: the same decisions still wait, only the card is smaller.
  expect(folded.get('chat')).toEqual(['a', 'b'])
})

test('a new decision opens the folded card, and it stays open until the user folds it again', () => {
  const folded = withFold(new Map(), 'chat', ['a'], true)
  expect(isFolded(folded, 'chat', ['a', 'b'])).toBe(false)
  const after = settled(folded, 'chat', ['a', 'b'])
  expect(after.has('chat')).toBe(false)
  // When the new one is answered, the card does not fold by itself again.
  expect(isFolded(after, 'chat', ['a'])).toBe(false)
})

test('an answered decision keeps the card folded over the others; with none left the fold is forgotten', () => {
  const folded = withFold(new Map(), 'chat', ['a', 'b'], true)
  // Like an answer in the Decision Box while the card is folded.
  expect(isFolded(folded, 'chat', ['b'])).toBe(true)
  expect(settled(folded, 'chat', ['b'])).toBe(folded) // the same folds, so nothing is drawn again
  expect(isFolded(folded, 'chat', [])).toBe(false)
  expect(settled(folded, 'chat', []).has('chat')).toBe(false)
  const none = new Map()
  expect(settled(none, 'chat', ['a'])).toBe(none)
})

test('Escape folds the card only by itself, when nothing used it before and no word is being written', () => {
  const alone: Press = {
    ...{ key: 'Escape', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false },
    ...{ defaultPrevented: false, composing: false },
  }
  expect(escapeFolds(alone)).toBe(true)
  for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const) {
    expect(escapeFolds({ ...alone, [modifier]: true })).toBe(false)
  }
  // A menu or a dialog that closed with it first, and a Burmese or Japanese word that is being written.
  expect(escapeFolds({ ...alone, defaultPrevented: true })).toBe(false)
  expect(escapeFolds({ ...alone, composing: true })).toBe(false)
  // ⌘. stops the agent and never folds.
  expect(escapeFolds({ ...alone, key: '.', metaKey: true })).toBe(false)
  expect(escapeFolds({ ...alone, key: 'Enter' })).toBe(false)
})

test('the folded line says what stays in the card: what was picked and the words of an answer', () => {
  expect(keptNote(1, 'Only in Settings, but')).toBe('1 picked · draft kept')
  expect(keptNote(2, '')).toBe('2 picked')
  expect(keptNote(0, 'ဆက်တင်မှာ ဖွင့်မှ')).toBe('draft kept')
  expect(keptNote(0, '  \n')).toBeNull()
  // A move to the Trash: the items the user took out.
  expect(keptNote(1, '', 'unticked')).toBe('1 unticked')
})

test('the keys stay in the card when the user folds or opens it, and a new decision takes none from elsewhere', () => {
  const change = { byUser: true, folded: true, hadKeys: false, lost: false, draft: false }
  expect(focusAfter(change)).toBe('show')
  expect(focusAfter({ ...change, folded: false })).toBe('fold')
  expect(focusAfter({ ...change, folded: false, draft: true })).toBe('field')
  // Opened by a new decision: the terminal or another field keeps the keys.
  expect(focusAfter({ ...change, byUser: false, folded: false, draft: true })).toBeNull()
  expect(focusAfter({ ...change, byUser: false, folded: false, hadKeys: true })).toBeNull()
  // Only the keys that were on Show, which is gone then, go on to the arrow.
  expect(focusAfter({ ...change, byUser: false, folded: false, hadKeys: true, lost: true })).toBe('fold')
  expect(focusAfter({ ...change, byUser: false, folded: true, hadKeys: true, lost: true })).toBeNull()
})

test('what was picked and typed in a card stays on this computer while its decision waits, the oldest of many go', () => {
  const id = crypto.randomUUID()
  expect(cardDraft(id)).toEqual({ picked: [], words: '' })
  keepCardDraft(id, { picked: ['On for everyone'], words: 'but only in Myanmar', scope: PERMISSION.once })
  expect(cardDraft(id)).toEqual({ picked: ['On for everyone'], words: 'but only in Myanmar', scope: PERMISSION.once })
  expect(stored.get('vecdo.cardDrafts')).toContain('but only in Myanmar')
  // Answered, it goes; with nothing left, nothing is kept.
  forgetCardDraft(id)
  expect(cardDraft(id)).toEqual({ picked: [], words: '' })
  keepCardDraft(id, { picked: [], words: '' })
  expect(stored.get('vecdo.cardDrafts')).toBe('{}')
  const first = crypto.randomUUID()
  keepCardDraft(first, { picked: [], words: 'first' }, 1)
  for (let n = 0; n < 100; n++) keepCardDraft(crypto.randomUUID(), { picked: [], words: `${n}` }, 2 + n)
  expect(cardDraft(first).words).toBe('')
  // What an older Vecdo or a broken storage left is read as nothing, not as an error, also when one is kept after it.
  stored.set('vecdo.cardDrafts', JSON.stringify({ [id]: { picked: 'x', words: 3 }, other: null, list: [1] }))
  expect(cardDraft(id)).toEqual({ picked: [], words: '' })
  keepCardDraft(first, { picked: [], words: 'again' })
  expect(cardDraft(first).words).toBe('again')
  stored.set('vecdo.cardDrafts', 'not json')
  expect(cardDraft(id)).toEqual({ picked: [], words: '' })
  // Words longer than the composer keeps are not kept whole either.
  keepCardDraft(id, { picked: [], words: 'x'.repeat(200_000) })
  expect(cardDraft(id).words).toHaveLength(100_000)
})

test('a card drawn again, like after the Decision Box or another task, still has what was picked and typed', () => {
  const shown = decision({ options, multiple: true })
  keepCardDraft(shown.id, { picked: ['On for everyone'], words: 'ဆက်တင်မှာ ဖွင့်မှ' })
  const html = drawn(shown, { folded: true })
  expect(html.slice(0, html.indexOf('hidden=""'))).toContain('1 picked · draft kept')
  expect(html).toContain('ဆက်တင်မှာ ဖွင့်မှ</textarea>')
})

test('how long a permission lasts, as the user chose it, stays too: a card drawn again never widens it', () => {
  const options = [PERMISSION.once, PERMISSION.forTask, PERMISSION.always, PERMISSION.no].map((label) => ({
    label,
    description: null,
    recommended: label === PERMISSION.always,
  }))
  const push = decision({ category: 'push', title: 'Push login-copy to GitHub', detail: 'git push', options })
  expect(drawn(push)).toContain('Always in this project')
  keepCardDraft(push.id, { picked: [], words: '', scope: PERMISSION.once })
  const html = drawn(push)
  expect(html).toContain('Just once')
  expect(html).toContain(`<option value="${PERMISSION.once}" selected="">`)
})

test('an open card has the arrow that folds it, and what it asks shows', () => {
  const html = drawn(decision({ options, multiple: true }))
  expect(html).toContain('aria-label="Fold while you read"')
  expect(html).toContain('aria-expanded="true"')
  expect(html).not.toContain('hidden=""')
  expect(html).not.toContain('>Show<')
  expect(html).toContain('Pick one or more, then Send.')
})

test('a folded card is one line with the question, and keeps its answers and its field hidden in the page', () => {
  const shown = decision({ options, multiple: true, also: [{ category: 'publish', title: 'Publish a package?' }] })
  const html = drawn(shown, { folded: true })
  const line = html.slice(0, html.indexOf('hidden=""'))
  expect(line).toContain('Saya asks you')
  expect(line).toContain('How do we send marketing notifications?')
  expect(line).toContain('1 of 2')
  expect(line).toContain('aria-expanded="false"')
  expect(line).toContain('data-shortcut="⌘L"')
  expect(line).not.toContain('Fold while you read')
  // Still in the page, so that what was picked or typed stays, and ⌘L finds the field once it opens.
  const hidden = html.slice(html.indexOf('hidden=""'))
  expect(hidden).toContain('data-composer')
  for (const { label } of options) expect(hidden).toContain(label)
  // The other things of a command show only in the open card.
  expect(line).not.toContain('Also in this command')
  expect(hidden).toContain('Also in this command: Publish a package?')
})

test('while its turn still runs, the folded line can stop the task, as the bar under the open card does', () => {
  expect(drawn(decision({}), { folded: true, onStop: () => {} })).toContain('Stop the task')
  expect(drawn(decision({}), { folded: true })).not.toContain('Stop the task')
  expect(drawn(decision({}), { folded: true, count: 1 })).not.toContain(' of ')
})

test('a move to the Trash folds the same way, with its items kept', () => {
  const trash = [{ path: '/Users/me/Downloads/old.zip', bytes: 2048 }]
  const html = drawn(decision({ category: 'data', title: 'Move old.zip to the Trash', trash }), { folded: true })
  expect(html.slice(0, html.indexOf('hidden=""'))).toContain('Move old.zip to the Trash')
  expect(html.slice(html.indexOf('hidden=""'))).toContain('old.zip')
})
