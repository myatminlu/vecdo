// @vitest-environment jsdom
import { type BotGoal, type BotMemory, type NoteKind, taskLink, type VecdoBot } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { beginsAnew, keepView, START, type Where } from '../src/renderer/bot/memory/steps.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import {
  ANOTHER,
  DAY,
  entry,
  goal,
  kind,
  known,
  knownStep,
  lately,
  memory,
  NOW,
  notesEngine,
  said,
  stands,
} from './bot-memory-of.ts'
import { fillPage, reads, stopsClock } from './chat-window.ts'

// What Vecdo Bot remembers, as the user reads and changes it: the kinds, a list, one of it, and the way back with the keys,
// over an engine that does with the notes what the real one does. The steps without a window are in
// bot-memory-steps.test.ts, and where it stands in the window in bot-memory-window.test.ts.

let MemoryPane: typeof import('../src/renderer/bot/memory/MemoryPane.tsx').MemoryPane
beforeAll(async () => {
  fillPage()
  ;({ MemoryPane } = await import('../src/renderer/bot/memory/MemoryPane.tsx'))
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

const QR = said('QR first, the card next week', 'qr first. card next week')
const PORT = entry('The test server is on port 4010')
const ALL = memory({
  kinds: [
    kind('orders', []),
    kind('decided', [entry('Blue buttons'), QR, said('The guide is in Burmese', 'the guide in burmese please')]),
    kind('facts', [PORT, entry('Node 26 is needed'), entry('The form is in the folder web')]),
    kind('project', [entry('Its prices are in kyat')]),
  ],
  todo: [
    goal('Shop', [
      ['Form', true],
      ['Cart', false],
    ]),
    goal('Docs', [['Guide', false]]),
  ],
  plans: [
    { name: 'plans/shop', text: '# Shop\n\n1. The form', changed: NOW - DAY },
    { name: 'plans/docs', text: 'Two pages', changed: null },
  ],
})

interface Opened {
  where?: Where
  up?: string | null
  goals?: BotGoal[]
  /** `false`: nobody closes it from here. */
  closes?: boolean
  /** One that a test has prepared, like to answer later. */
  engine?: ReturnType<typeof notesEngine>
}

/** The pane as its line beside the chat opens it, and what the user sees and does in it. */
async function open(all: BotMemory = ALL, more: Opened = {}) {
  const { where = 'panel', up = null, goals = [], closes = true, engine = notesEngine(all) } = more
  keepView(where, START)
  beginsAnew(where)
  const [onClose, onShow] = [vi.fn(), vi.fn()]
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  /** Draws it with what the engine says of its notes by now. */
  const hears = () =>
    act(async () =>
      root.render(
        createElement(MemoryPane, {
          ...{ client: engine.client, where, up, onShow, onClose: closes ? onClose : undefined },
          bot: { notes: { count: 0, rev: engine.now().rev }, board: { goals } } as unknown as VecdoBot,
        }),
      ),
    )
  await hears()
  const all$ = (selector: string) => [...holder.querySelectorAll<HTMLElement>(selector)]
  const text = (selector: string) => holder.querySelector(selector)?.textContent ?? null
  const row = (words: string) => {
    const found = all$('[data-row]').find((one) => one.textContent?.startsWith(words))
    if (!found) throw new Error(`There is no row "${words}"`)
    return found
  }
  const button = (name: string) => {
    const found = all$('button').find((one) => [one.textContent?.trim(), one.getAttribute('aria-label')].includes(name))
    if (!found) throw new Error(`There is no button "${name}"`)
    return found
  }
  /** A press with the pointer. `nth`: the second one of a double click is the other half of the first. */
  const press = (element: HTMLElement, nth = 1) =>
    act(async () => {
      if (nth === 1) reads()
      const on = { bubbles: true, cancelable: true, detail: nth }
      element.dispatchEvent(new MouseEvent('pointerdown', on))
      element.focus()
      element.dispatchEvent(new MouseEvent('click', on))
    })
  /** Whether the window hears of the key too, after the pane. */
  const key = async (name: string, more: KeyboardEventInit = {}) => {
    const on = document.activeElement
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more })
    await act(async () => {
      on?.dispatchEvent(event)
      if (name === 'Enter' && !event.defaultPrevented && on instanceof HTMLButtonElement) {
        reads()
        on.click()
      }
    })
    return !event.defaultPrevented
  }
  const type = (words: string) =>
    act(async () => {
      const field = document.activeElement as HTMLTextAreaElement | HTMLInputElement
      const { prototype } = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
      Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, words)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  return {
    ...{ engine, holder, hears, onClose, onShow, all$, row, button, press, key, type },
    has: (name: string) => all$('button').some((one) => one.textContent?.trim() === name),
    /** The bot wrote something meanwhile, of which the window hears. */
    meanwhile: async (next: Partial<BotMemory>) => {
      engine.writes(next)
      await hears()
    },
    /** The name of what shows, as who hears the screen has it. */
    shows: () => holder.querySelector('[data-keys="all"]')?.getAttribute('aria-label'),
    /** The entries of a list, or of what was found, by their words. */
    rows: () => all$('[data-row] > [class*="what"]').map((one) => one.textContent),
    back: () => holder.querySelector('[aria-label^="Back to"]')?.getAttribute('aria-label') ?? null,
    nth: () => holder.querySelector('[aria-live="polite"]')?.textContent?.split(':')[0] ?? null,
    /** The words of the line at the foot, with its button. */
    foot: () => text('[data-keys="bar"]') && holder.querySelector('[data-keys="bar"]')?.parentElement?.textContent,
    problem: () => text('[role="alert"]'),
    field: () => holder.querySelector('textarea'),
    /** What has the keys: the words of a row or a button, or the name of a part. */
    keys: () => {
      const on = document.activeElement as HTMLElement
      if (on === document.body) return 'nothing'
      return on.dataset.keys ?? (on.dataset.row !== undefined ? on.textContent : on.getAttribute('aria-label'))
    },
  }
}

// ---- Step by step ----

test('it goes from the kinds to a list and to one of it, and Esc leads back the same way with the keys', async () => {
  const { all$, row, rows, press, key, keys, shows, back, nth, onClose } = await open()
  // It opens with the keys in it, at its beginning.
  expect([shows(), keys(), back()]).toEqual(['Memory', 'all', null])
  const groups = all$('section[aria-label="Memory"] section section, [data-keys="all"] section')
  expect(groups.map((one) => [one.getAttribute('aria-label'), one.querySelectorAll('[data-row]').length])).toEqual([
    ['Yours', 1],
    ['What it noted', 3],
    ['What it works with', 2],
    [null, 1],
  ])
  expect(all$('[data-row]').map((one) => one.textContent)).toEqual([
    'Your ordersOnly you change these0',
    'You decidedFrom your own words3',
    'FactsWhat it found out itself3',
    'ShopOnly for this project1',
    'Todo listGoals and their steps2',
    'PlansOne for each large goal2',
    'Changed latelyNothing in the last 30 days',
  ])

  await press(row('You decided'))
  expect([shows(), keys(), back()]).toEqual(['You decided', 'all', 'Back to Memory'])
  expect(all$('h2').map((one) => one.textContent)).toEqual(['You decided3'])
  // What goes back to their own words is first, and the rest is told apart from it.
  expect(rows()).toEqual(['QR first, the card next week', 'The guide is in Burmese', 'Blue buttons'])
  expect(all$('h3').map((one) => one.textContent)).toEqual(['No words of yours found for these'])

  await press(row('The guide'))
  expect([shows(), keys(), back(), nth()]).toEqual(['You decided', 'all', 'Back to You decided', '2 of 3'])
  expect(all$('article p')[0]?.textContent).toBe('The guide is in Burmese')

  expect(await key('Escape')).toBe(false)
  expect([shows(), keys()]).toEqual(['You decided', row('The guide').textContent])
  expect(await key('Escape')).toBe(false)
  expect([shows(), keys()]).toEqual(['Memory', row('You decided').textContent])
  expect(onClose).not.toHaveBeenCalled()
  expect(await key('Escape')).toBe(false)
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('a key that is not for it goes on to the window', async () => {
  const { key, row, press } = await open(ALL, { closes: false })
  // It is at its beginning and nobody closes it here, so the window does what Esc means there.
  expect(await key('Escape')).toBe(true)
  await press(row('Facts'))
  for (const more of [{ shiftKey: true }, { metaKey: true }, { altKey: true }, { ctrlKey: true }])
    expect(await key('Escape', more)).toBe(true)
  expect(await key('ArrowDown')).toBe(true)
  expect(await key('Escape')).toBe(false)
})

test('the way back with the pointer is the same, and a list is as far as it was scrolled', async () => {
  const { holder, row, press, button, shows } = await open()
  await press(row('Facts'))
  const list = holder.querySelector('[data-keys="all"]') as HTMLElement
  await act(async () => {
    list.scrollTop = 120
    list.dispatchEvent(new Event('scroll'))
  })
  await press(row('Node 26'))
  const one = holder.querySelector('[data-keys="all"]') as HTMLElement
  expect([one === list, one.scrollTop]).toEqual([false, 0])
  await press(button('Back to Facts'))
  expect([shows(), holder.querySelector('[data-keys="all"]')?.scrollTop]).toEqual(['Facts', 120])
  await press(button('Back to Memory'))
  expect(shows()).toBe('Memory')
})

test('"The next one" turns to it with the keys where they are, and goes round', async () => {
  const { holder, all$, row, press, button, key, keys, nth } = await open()
  const words = () => all$('article p')[0]?.textContent
  await press(row('Facts'))
  await press(row('The test server'))
  button('The next one').focus()
  for (const [count, is] of [
    ['2 of 3', 'Node 26 is needed'],
    ['3 of 3', 'The form is in the folder web'],
    ['1 of 3', 'The test server is on port 4010'],
  ]) {
    await key('Enter')
    expect([nth(), words(), keys()]).toEqual([count, is, 'The next one'])
    // Who hears the screen hears what stands there now.
    expect(holder.querySelector('[aria-live="polite"]')?.textContent).toBe(`${count}: ${is}`)
  }
  // A key that is held down runs through nothing.
  await key('Enter', { repeat: true })
  expect(nth()).toBe('1 of 3')
  await press(button('The one before'))
  expect(words()).toBe('The form is in the folder web')
})

test('a second press of a double click opens nothing that only came into that place with the first', async () => {
  const { row, press, shows } = await open()
  await press(row('Facts'))
  await press(row('Node 26'), 2)
  // In a list of things that can be forgotten it is meant for what it was pressed on (`useMeant`), and else left out.
  expect(shows()).toBe('Facts')
  const { row: kindRow, press: again, shows: showsKinds } = await open()
  await again(kindRow('Todo list'), 2)
  expect(showsKinds()).toBe('Memory')
})

// ---- What an entry says ----

test('behind an entry stand the words of the user that the engine has, and a press shows them in the chat', async () => {
  const { all$, holder, row, press, button, has, onShow } = await open()
  await press(row('You decided'))
  await press(row('QR first'))
  expect(holder.querySelector('blockquote')?.textContent).toBe('qr first. card next week')
  expect(all$('article p').some((one) => one.textContent?.startsWith('You wrote · '))).toBe(true)
  await press(button('Show it in the chat'))
  expect(onShow).toHaveBeenCalledExactlyOnceWith(QR.said)
  // What the bot noted itself says that, and is never told as words of theirs.
  await press(button('Back to You decided'))
  await press(row('Blue buttons'))
  expect(holder.querySelector('blockquote')).toBeNull()
  expect(has('Show it in the chat')).toBe(false)
  expect(all$('article p').at(-1)?.textContent).toBe('Vecdo Bot noted this itself. It is no order of yours.')
})

test('nothing that the bot wrote can be pressed, neither in an entry nor in a plan', async () => {
  const link = taskLink('Prices', '240e1a2b-0000-4000-8000-000000000000')
  const text = [
    `# Shop\n\nSee [the page](https://example.com/x), ${link} and <b>this</b>.`,
    '![a picture](https://example.com/p.png)\n\n- [ ] One\n- [x] Two\n\n```vecdo-status\n{ "done": {} }\n```',
  ].join('\n\n')
  const { holder, row, press } = await open(
    memory({
      kinds: [kind('facts', [entry(`[Press here](https://example.com) for ${link}`)])],
      plans: [{ name: 'plans/shop', text, changed: null }],
    }),
  )
  // What stands at a piece of code is Vecdo's own: it only copies it.
  const mine = ['Back to Plans', 'Copy', 'Edit', 'Forget']
  await press(row('Plans'))
  await press(row('shop'))
  const names = () =>
    [...holder.querySelectorAll('button')].map((one) => one.getAttribute('aria-label') ?? one.textContent)
  expect(names()).toEqual(mine)
  expect(holder.querySelectorAll('a, img, iframe, input:not([readonly]), [href], [src]')).toHaveLength(0)
  expect(holder.querySelector('article')?.textContent).toContain('See the page')
  expect(holder.querySelector('article')?.textContent).toContain('"done"')

  await press(holder.querySelector('[aria-label="Back to Plans"]') as HTMLElement)
  await press(holder.querySelector('[aria-label="Back to Memory"]') as HTMLElement)
  await press(row('Facts'))
  // A name of a task is only its name there.
  expect(row('[Press').textContent).toContain('[Press here](https://example.com) for Prices')
  await press(row('[Press'))
  expect(names()).toEqual(['Back to Facts', 'Edit', 'Forget'])
  expect(holder.querySelectorAll('a, [href]')).toHaveLength(0)
})

// ---- Changing it ----

test('an entry gets other words in its place, and Undo gives it the old ones back', async () => {
  const { engine, all$, row, press, button, key, keys, type, field, foot, has } = await open()
  const words = () => all$('article p')[0]?.textContent
  await press(row('Facts'))
  await press(row('The test server'))
  await press(button('Edit'))
  // The keys are in the field, behind the last word.
  expect([keys(), field()?.value, field()?.selectionStart]).toEqual(['words', PORT.words, PORT.words.length])
  await type('The test server is on port 4020')
  await key('Enter', { metaKey: true })
  expect(engine.asked).toEqual([
    {
      method: 'bot.changeNote',
      params: { note: 'memory', under: 'Facts', was: PORT.text, now: 'The test server is on port 4020' },
    },
  ])
  expect([words(), keys(), field()]).toEqual(['The test server is on port 4020', 'edit', null])
  expect(foot()).toBe('Saved. Vecdo Bot reads it in its next answer.Undo')
  expect(all$('article p').at(-1)?.textContent).toBe('You wrote this yourself.')

  await press(button('Undo'))
  expect(engine.asked[1]).toEqual({ method: 'bot.undoNote', params: { ids: ['1'] } })
  expect([words(), keys(), foot()]).toEqual([PORT.words, 'edit', null])
  expect(has('Undo')).toBe(false)
})

test('a new one is written in its list, shows once it is saved, and Undo takes it out again', async () => {
  const { engine, all$, row, press, button, keys, type, field, rows, shows, foot } = await open()
  await press(row('Facts'))
  await press(button('Add'))
  expect([keys(), field()?.value, field()?.placeholder]).toEqual([
    ...['words', '', 'Like: the test server starts anew every night at 3 AM'],
  ])
  // Without words there is nothing to save.
  expect((button('Save') as HTMLButtonElement).disabled).toBe(true)
  await type('Pictures are in the folder art')
  await press(button('Save'))
  expect(engine.asked[0]?.params).toEqual({
    ...{ note: 'memory', under: 'Facts', was: null, now: 'Pictures are in the folder art' },
  })
  expect(all$('article p')[0]?.textContent).toBe('Pictures are in the folder art')
  await press(button('Undo'))
  expect([shows(), foot()]).toEqual(['Facts', null])
  expect(rows()).toHaveLength(ALL.kinds.find(({ id }) => id === 'facts')?.entries.length ?? 0)
})

test('a new one for a project goes to that project, also where its list went while they wrote', async () => {
  const { engine, row, press, button, type, field, meanwhile } = await open()
  await press(row('Shop'))
  await press(button('Add'))
  await type('Its pictures are in the folder art')
  await meanwhile({ kinds: ALL.kinds.filter(({ is }) => is !== 'project') })
  expect(field()?.value).toBe('Its pictures are in the folder art')
  await press(button('Save'))
  expect(engine.asked[0]?.params).toMatchObject({ note: 'memory', under: 'Shop (p1)', was: null })
})

test('an Enter that is still held down goes into no field that it only opened', async () => {
  const { row, press, button, key, keys } = await open()
  await press(row('Facts'))
  for (const opens of ['Add', 'Edit']) {
    if (opens === 'Edit') await press(row('Node 26'))
    button(opens).focus()
    await key('Enter')
    expect(keys()).toBe('words')
    expect([await key('Enter', { repeat: true }), await key('Enter', { repeat: true })]).toEqual([false, false])
    // Pressed anew it is meant for the field, however long they hold it.
    expect([await key('Enter'), await key('Enter', { repeat: true })]).toEqual([true, true])
    await press(button('Cancel'))
  }
})

test('what the user wants the bot to go by is theirs alone, and says that it allows nothing', async () => {
  const { engine, holder, row, press, button, type, field, foot, has } = await open()
  await press(row('Your orders'))
  expect(holder.textContent).toContain('Nothing yet.')
  await press(button('Write an order'))
  expect(field()?.getAttribute('aria-label')).toBe('Your order')
  expect(holder.textContent).toContain('It gives no permission, like for a merge or a release.')
  await type('Say the result first')
  await press(button('Save'))
  expect(engine.asked).toEqual([{ method: 'bot.order', params: { was: null, now: 'Say the result first' } }])
  expect(foot()).toContain('Vecdo Bot goes by it from its next answer on.')
  expect(holder.textContent).toContain('It cannot change it, and it gives no permission.')
  expect(has('Forget')).toBe(true)
})

test('what was forgotten is gone at once, and one press brings it back to its place with the keys on it', async () => {
  const { engine, all$, row, rows, press, key, keys, foot, shows } = await open()
  await press(row('Facts'))
  const was = rows()
  await press(all$('[aria-label="Forget “Node 26 is needed”"]')[0] as HTMLElement)
  expect(engine.asked[0]?.params).toEqual({ note: 'memory', under: 'Facts', was: '- Node 26 is needed', now: null })
  expect(rows()).toEqual(was.filter((one) => one !== 'Node 26 is needed'))
  expect([foot(), keys()]).toEqual(['Forgotten. It is not in its notes any more.Undo', 'bar'])
  await key('Enter')
  expect([rows(), foot(), keys(), shows()]).toEqual([was, null, row('Node 26').textContent, 'Facts'])
})

test('a double click on Forget takes one and not the one that comes into its place', async () => {
  const passes = stopsClock()
  const { engine, all$, row, press } = await open()
  await press(row('Facts'))
  const first = () => all$('[aria-label^="Forget “"]')[0] as HTMLElement
  passes(MEANT_MS + 1)
  await press(first())
  expect(first().getAttribute('aria-label')).toBe('Forget “Node 26 is needed”')
  await press(first(), 2)
  expect(engine.asked).toHaveLength(1)
  // Nor does a press that comes before they could read what stands there now.
  passes(MEANT_MS - 1)
  await act(async () => first().click())
  expect(engine.asked).toHaveLength(1)
  passes(2)
  await press(first())
  expect(engine.asked).toHaveLength(2)
})

test('from its own view it is forgotten too, and its list shows, or what they looked for', async () => {
  const { row, press, button, shows, foot, holder, type, rows } = await open()
  await press(row('Plans'))
  await press(row('docs'))
  await press(button('Forget'))
  expect([shows(), foot()]).toEqual(['Plans', 'Forgotten.Undo'])
  await press(button('Back to Memory'))
  holder.querySelector<HTMLElement>('[data-keys="find"]')?.focus()
  await type('form')
  const found = rows().length
  await press(row('The form is'))
  await press(button('Forget'))
  expect([shows(), rows().length]).toEqual(['Memory', found - 1])
  await press(button('Undo'))
  expect(rows()).toHaveLength(found)
})

test('the list of a project goes with the last of it, and comes back with that', async () => {
  const { all$, row, press, button, shows, foot, keys } = await open()
  await press(row('Shop'))
  await press(button('Forget “Its prices are in kyat”'))
  expect([shows(), keys(), foot()]).toEqual(['Memory', 'bar', 'Forgotten. It is not in its notes any more.Undo'])
  expect(all$('[data-row]').some((one) => one.textContent?.startsWith('Shop'))).toBe(false)
  await press(button('Undo'))
  expect([shows(), keys()]).toEqual(['Shop', row('Its prices').textContent])
})

// ---- What is not saved, refused or another one ----

test('what was typed and not saved is never lost: one press brings it back, also from elsewhere', async () => {
  const { engine, all$, row, press, button, key, keys, type, field, foot, shows } = await open()
  await press(row('Facts'))
  await press(row('Node 26'))
  await press(button('Edit'))
  await type('Node 27 is needed')
  await key('Escape')
  expect([foot(), keys(), field()]).toEqual(['What you wrote is not saved.Bring it back', 'bar', null])
  expect(all$('article p')[0]?.textContent).toBe('Node 26 is needed')
  // The way back leads on past it, and it is there all the way, also in another list.
  await key('Escape')
  expect([shows(), foot()]).toEqual(['Facts', 'What you wrote is not saved.Bring it back'])
  await key('Escape')
  await press(row('You decided'))
  expect([shows(), foot()]).toEqual(['You decided', 'What you wrote is not saved.Bring it back'])
  await press(button('Bring it back'))
  expect([field()?.value, keys(), foot()]).toEqual(['Node 27 is needed', 'words', null])
  await press(button('Cancel'))
  await press(button('Bring it back'))
  // As it was it is no change, so it is not asked for and nothing is there to bring back.
  await type('Node 26 is needed')
  await press(button('Save'))
  expect([engine.asked, foot(), field()]).toEqual([[], null, null])
})

test('what they do not need any more they let go, and the line goes with it', async () => {
  const { row, press, button, key, keys, type, foot, shows } = await open()
  await press(row('Facts'))
  await press(button('Add'))
  await type('Something half')
  await key('Escape')
  expect([shows(), foot()]).toEqual(['Facts', 'What you wrote is not saved.Bring it back'])
  await press(button('Let it go'))
  expect([shows(), foot(), keys()]).toEqual(['Facts', null, 'all'])
  await press(row('Node 26'))
  expect(foot()).toBeNull()
})

test('a letter that is still being put together is not done with Esc or saved with Enter', async () => {
  const { engine, row, press, button, key, type, field } = await open()
  await press(row('Facts'))
  await press(button('Add'))
  await type('မှတ်စု')
  for (const name of ['Escape', 'Enter']) await key(name, { isComposing: true, metaKey: name === 'Enter' })
  expect([field()?.value, engine.asked]).toEqual(['မှတ်စု', []])
})

test('one that the bot took out meanwhile still shows as they read it, says so, and the keys stay in there', async () => {
  const { row, press, button, key, keys, has, meanwhile, all$, holder, shows } = await open()
  await press(row('Facts'))
  await press(row('The test server'))
  button('Edit').focus()
  const facts = [entry('Node 26 is needed')]
  await meanwhile({
    kinds: ALL.kinds.map((one): NoteKind => (one.id === 'facts' ? kind('facts', facts) : one)),
    lately: [lately({ ids: ['x'], was: PORT.words })],
  })
  expect(all$('article p')[0]?.textContent).toBe(PORT.words)
  expect(holder.querySelector('article [role="status"]')?.textContent).toBe(
    'This was taken out or worded anew since you saw it.Changed lately',
  )
  expect([has('Edit'), has('Forget')]).toEqual([false, false])
  // Edit had the keys and is gone, so nobody would hear Esc.
  expect(keys()).toBe('all')
  await key('Escape')
  expect(shows()).toBe('Facts')
  expect(holder.querySelectorAll('[data-row]')).toHaveLength(2)
})

test('while they write, Save puts theirs beside what stands there now, and never over it', async () => {
  const { engine, holder, row, press, button, type, meanwhile, field, foot } = await open()
  await press(row('Facts'))
  await press(row('The test server'))
  await press(button('Edit'))
  await type('The test server is on port 4020')
  const facts = kind('facts', [entry('The test server is on port 4011')])
  await meanwhile({ kinds: ALL.kinds.map((one) => (one.id === 'facts' ? facts : one)) })
  // What they typed stays, and above it stands what Save does now.
  expect(field()?.value).toBe('The test server is on port 4020')
  expect(holder.querySelector('textarea')?.previousElementSibling?.textContent).toBe(
    'This was taken out or worded anew meanwhile. Save puts yours beside what stands there now.',
  )
  await press(button('Save'))
  expect(engine.asked[0]?.params).toMatchObject({ was: null, under: 'Facts' })
  const now = engine
    .now()
    .kinds.find(({ id }) => id === 'facts')
    ?.entries.map(({ words }) => words)
  expect(now).toEqual(['The test server is on port 4020', 'The test server is on port 4011'])
  expect(foot()).toContain('Saved.')
})

test('what the engine refuses says why, keeps what they typed, and shows what stands there now', async () => {
  const { engine, row, press, button, type, field, problem, has, rows } = await open()
  await press(row('Facts'))
  await press(row('The test server'))
  await press(button('Edit'))
  await type('Port 4020')
  // Another window was faster, and this one has not heard of it yet.
  engine.writes({ kinds: ALL.kinds.map((one) => (one.id === 'facts' ? kind('facts', []) : one)) })
  await press(button('Save'))
  expect([problem(), field()?.value]).toEqual([ANOTHER, 'Port 4020'])
  // It read all of it once more, so now Save adds it.
  await press(button('Save'))
  expect([problem(), field()]).toEqual([null, null])
  await press(button('Back to Facts'))
  expect(rows()).toEqual(['Port 4020'])
  engine.refuses('The disk is full')
  await press(button('Forget “Port 4020”'))
  expect([problem(), has('Undo'), rows()]).toEqual(['The disk is full', false, ['Port 4020']])
})

test('one thing is asked for at a time, and who went on meanwhile stays where they are', async () => {
  const { engine, row, press, button, type, field, shows, foot, holder } = await open()
  await press(row('Facts'))
  await press(button('Add'))
  await type('A new one')
  const answers = engine.holds()
  await press(button('Save'))
  expect([button('Saving…').getAttribute('aria-disabled'), field()?.readOnly]).toEqual(['true', true])
  await press(button('Saving…'))
  expect(engine.asked).toHaveLength(1)
  await press(button('Back to Facts'))
  await press(button('Back to Memory'))
  await press(row('Plans'))
  await act(async () => answers())
  expect([shows(), foot()]).toEqual(['Plans', 'Saved. Vecdo Bot reads it in its next answer.Undo'])
  await press(button('Undo'))
  expect([shows(), holder.querySelectorAll('[data-row]').length]).toEqual(['Facts', 4])
})

test('nothing is asked for twice while the engine has not answered yet, neither with a press nor with the keys', async () => {
  const { engine, row, rows, press, button, type, key } = await open()
  await press(row('Facts'))
  let answers = engine.holds()
  const forget = button('Forget “The test server is on port 4010”')
  await press(forget)
  await press(forget)
  await act(async () => answers())
  expect([engine.asked.length, rows()]).toEqual([1, ['Node 26 is needed', 'The form is in the folder web']])
  await press(button('Add'))
  await type('Only once')
  answers = engine.holds()
  await key('Enter', { metaKey: true })
  await key('Enter', { metaKey: true })
  await act(async () => answers())
  const facts = engine
    .now()
    .kinds.find(({ id }) => id === 'facts')
    ?.entries.map(({ words }) => words)
  expect([engine.asked.length, facts]).toEqual([2, ['Only once', 'Node 26 is needed', 'The form is in the folder web']])
})

test('before the first answer it says that it reads, and where it cannot be read why, with a way to try again', async () => {
  const engine = notesEngine(ALL)
  const answers = engine.holds()
  engine.refuses('The notes cannot be read')
  const { all$, holder, problem, press, button, key, onClose } = await open(ALL, { engine })
  expect([holder.textContent, problem()]).toEqual(['Reading…', null])
  await act(async () => answers())
  expect(problem()).toBe('The notes cannot be read')
  // The way out is there all the same.
  await key('Escape')
  expect(onClose).toHaveBeenCalledTimes(1)
  engine.refuses(null)
  await press(button('Try again'))
  expect([problem(), all$('[data-row]').length]).toEqual([null, 7])
})

test('what was read before stays when it cannot be read anew, and that is said', async () => {
  const { engine, all$, problem, meanwhile } = await open()
  engine.refuses('The notes cannot be read')
  await meanwhile({ plans: [] })
  expect([problem(), all$('[data-row]').length]).toEqual(['The notes cannot be read', 7])
  engine.refuses(null)
  await meanwhile({})
  expect([problem(), all$('[data-row]')[5]?.textContent]).toEqual([null, 'PlansOne for each large goal0'])
})

// ---- Looking for something ----

test('what they look for is found in every kind and marked, and the way back from one leads there', async () => {
  const { all$, holder, row, rows, press, key, keys, type, nth, back, button } = await open()
  holder.querySelector<HTMLElement>('input[type="search"]')?.focus()
  await type('form')
  const found = all$('[data-keys="all"] section').map((one) => [
    one.querySelector('h2')?.textContent,
    one.querySelectorAll('mark').length,
  ])
  expect(found).toEqual([
    ['Notes1', 1],
    ['Todo list1', 1],
    ['Plans1', 1],
  ])
  expect(rows()).toEqual(['The form is in the folder web', 'Form'])
  expect(row('Form').textContent).toContain('A step of “Shop”')
  // Words of the user are looked through too, and then it shows that it was in these.
  await type('card next')
  expect(rows()).toEqual(['QR first, the card next week'])
  await type('first. card')
  expect(row('QR first').textContent).toContain('qr first. card next week')
  await press(row('QR first'))
  expect([back(), nth()]).toEqual(['Back to Search', null])
  await key('Escape')
  expect(keys()).toBe(row('QR first').textContent)
  await key('Escape')
  expect([keys(), holder.querySelector('input')?.value, all$('[data-row]').length]).toEqual(['find', '', 7])

  await type('nowhere')
  expect(holder.textContent).toContain('Nothing with “nowhere”.')
  await press(button('Clear the search'))
  expect([keys(), all$('[data-row]').length]).toEqual(['find', 7])
})

// ---- The todo list, the plans and what changed ----

test('the todo list says of each goal and step how it stands, and what was ticked is behind one line that stays open', async () => {
  const goals = [
    known(
      'Shop',
      [
        knownStep('Form', true, { what: '' }),
        knownStep('Cart', false, { ...stands('needs', 'Choose a colour') } as never),
      ],
      stands('needs'),
    ),
    known('Docs', [knownStep('Guide')], stands('works')),
  ]
  const { all$, holder, row, press, button, shows, has } = await open(ALL, { goals })
  expect(row('Todo list').textContent).toBe('Todo list1 goal needs you2')
  await press(row('Todo list'))
  const names = () => all$('[data-keys="all"] section').map((one) => one.getAttribute('aria-label'))
  expect(names()).toEqual(['Shop', 'Docs'])
  const marks = all$('[data-row] [role="img"]').map((one) => one.getAttribute('aria-label'))
  expect(marks).toHaveLength(4)
  expect(has('1 done')).toBe(true)
  expect(holder.textContent).not.toContain('Form')
  await press(button('1 done'))
  await press(row('Form'))
  expect(holder.textContent).toContain('A step of “Shop”')
  await press(button('Back to Todo list'))
  // It is open as they left it.
  expect([shows(), row('Form').textContent]).toEqual(['Todo list', 'Form'])
})

test('a goal is forgotten with its steps, which it says before and after', async () => {
  const { engine, holder, row, press, button, foot } = await open()
  await press(row('Todo list'))
  await press(row('Shop'))
  expect(holder.textContent).toContain('With 2 steps')
  await press(button('Forget'))
  expect(engine.asked[0]?.params).toEqual({ note: 'todo', under: '', was: '# Shop', now: null })
  expect(foot()).toBe('Forgotten, with its 2 steps. Its tasks go on as they are.Undo')
  expect(engine.now().todo).toHaveLength(1)
  await press(button('Undo'))
  expect(engine.now().todo).toEqual(ALL.todo)
})

test('a whole plan is read and changed, and one that the bot took out meanwhile can be put back', async () => {
  const { engine, holder, row, press, button, type, field, meanwhile, foot } = await open()
  await press(row('Plans'))
  await press(row('shop'))
  expect(holder.querySelector('article ol')?.textContent).toContain('The form')
  await press(button('Edit'))
  expect(field()?.value).toBe('# Shop\n\n1. The form')
  await type('# Shop\n\n1. The cart')
  await meanwhile({ plans: [] })
  expect(holder.querySelector('textarea')?.previousElementSibling?.textContent).toBe(
    'This plan was taken out meanwhile. Save puts yours there again.',
  )
  await press(button('Save'))
  expect(engine.asked[0]?.params).toEqual({
    ...{ note: 'plans/shop', under: '', was: null, now: '# Shop\n\n1. The cart' },
  })
  expect([holder.querySelector('article ol')?.textContent?.trim(), foot()]).toEqual(['The cart', 'Saved.Undo'])
})

test('what changed lately says who did what, and each of it can be taken back', async () => {
  const all = memory({
    ...ALL,
    lately: [
      lately({ ids: ['a', 'b'], was: 'The bank is closed', byUser: true }),
      lately({ ids: ['c'], was: 'Port 4010', now: 'Port 4011' }),
      lately({ ids: ['d'], now: 'Node 26 is needed', steps: 0 }),
      lately({ ids: ['e'], note: 'todo', where: 'Todo list', was: 'Old goal', steps: 3 }),
    ],
  })
  const { engine, all$, row, press, button, foot, keys } = await open(all)
  await press(row('Changed lately'))
  const did = all$('li').map((one) => one.querySelector('[role="img"]')?.getAttribute('aria-label'))
  expect(did).toEqual(['Forgotten', 'Changed', 'New', 'Forgotten'])
  expect(all$('li')[1]?.querySelector('del')?.textContent).toBe('Port 4010')
  expect(all$('li')[0]?.textContent).toMatch(/You · .+ · Facts/)
  expect(all$('li')[3]?.textContent).toMatch(/Vecdo Bot · .+ · Todo list · with 3 steps/)
  await press(button('Undo: forgotten “The bank is closed”'))
  expect(engine.asked).toEqual([{ method: 'bot.undoNote', params: { ids: ['a', 'b'] } }])
  expect([foot(), keys()]).toEqual(['It is as it was before.Undo', 'bar'])
})

test('of a long entry it shows what became another one in it', async () => {
  const long = `${'All that belongs to the pages of the shop. '.repeat(20)}Its server is at port `
  const { all$, row, press } = await open(
    memory({ ...ALL, lately: [lately({ was: `${long}4010`, now: `${long}4200` })] }),
  )
  await press(row('Changed lately'))
  const [was, now] = all$('li del, li del + span').map(({ textContent }) => textContent)
  expect([was, now]).toEqual(['…the shop. Its server is at port 4010', '…the shop. Its server is at port 4200'])
})

// ---- In the settings ----

test('in the settings it is a page below that of the bot, to which its first view leads back', async () => {
  const { holder, back, press, button, row, key, onClose } = await open(ALL, { where: 'settings', up: 'Vecdo Bot' })
  expect([back(), holder.querySelector('h1')?.textContent]).toEqual(['Back to Vecdo Bot', 'Memory'])
  await press(row('Facts'))
  expect([back(), holder.querySelector('h1')]).toEqual(['Back to Memory', null])
  await press(button('Back to Memory'))
  await press(button('Back to Vecdo Bot'))
  expect(onClose).toHaveBeenCalledTimes(1)
  await key('Escape')
  expect(onClose).toHaveBeenCalledTimes(2)
})

test('it is where they left it when it is drawn anew, and at its beginning when it is opened anew', async () => {
  const first = await open()
  await first.press(first.row('Facts'))
  await first.press(first.row('Node 26'))
  await first.press(first.button('Edit'))
  await first.type('Half a word')
  const draws = async () => {
    for (const unmount of unmounts.splice(0)) unmount()
    document.body.replaceChildren()
    const holder = document.body.appendChild(document.createElement('div'))
    const root = createRoot(holder)
    unmounts.push(() => act(() => root.unmount()))
    await act(async () =>
      root.render(
        createElement(MemoryPane, {
          ...{ client: first.engine.client, where: 'panel', onShow: () => {} },
          bot: { notes: { count: 0, rev: 1 }, board: { goals: [] } } as unknown as VecdoBot,
        }),
      ),
    )
    return holder
  }
  // Another task had the page meanwhile. It takes no keys by itself then.
  expect((await draws()).querySelector('textarea')?.value).toBe('Half a word')
  expect(document.activeElement).toBe(document.body)
  // Opened from its line it still has what they write, and the keys are in it.
  beginsAnew('panel')
  expect((await draws()).querySelector('textarea')).toBe(document.activeElement)
})
