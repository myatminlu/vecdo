import { describe, expect, test } from 'vitest'
import { Demo, nameOf } from '@/data/demo'
import { DEMO } from '@/data/demo-words'
import { Drawer } from '@/data/drawer'
import {
  columnOf,
  countsOf,
  filtered,
  grouped,
  ideaOfDay,
  ideasOf,
  isAllStopped,
  NO_FILTER,
  onlyColumn,
  saidLast,
  urisIn,
} from '@/data/views'
import type { Attached, Idea, Item, New, Task } from '@/data/world'
import { WORDS } from '@/words/all'
import { dayOf, daysAgo } from '@/words/time'
import { memory } from './memory'

const MINUTE = 60_000

/** What the bot answered to a message, as far as that has come. */
const answerTo = (message: string, items: readonly Item[]) =>
  items.filter((item) => item.kind === 'answer').find(({ of }) => of === message)

/** The demo with a clock and ids of its own, which begins at this time of the day. */
function begin(time = '14:30', drawer?: Drawer) {
  let now = new Date(`2026-12-31T${time}`).getTime()
  let ids = 0
  const demo = new Demo('en', { clock: () => now, id: () => `id-${++ids}`, drawer })
  return {
    demo,
    now: () => now,
    /** So many beats of its clock. */
    goOn(beats: number) {
      for (let n = 0; n < beats; n += 1) {
        now += 1000
        demo.beat()
      }
    },
    wait(ms: number) {
      now += ms
    },
    task(id: string): Task {
      const task = demo.now().tasks.find((one) => one.id === id)
      if (!task) throw new Error(`There is no task ${id}`)
      return task
    },
    counts: () => countsOf(demo.now().tasks, now),
  }
}
const make = (id: string, text: string, idea: string | null = null): New => {
  return { kind: 'task', id, text, project: 'blog', files: [], idea }
}
const note = (id: string, text: string, files: Attached[] = []): New => {
  return { kind: 'idea', id, text, project: null, files }
}

describe('what the demo begins with', () => {
  test('is the same in both languages, and nothing in it is without words', () => {
    const { demo, counts } = begin()
    const both = (['en', 'my'] as const).map((language) => {
      demo.speak(language)
      const { tasks, asks, ideas, automations, files } = demo.now()
      const words = [...tasks, ...automations].map(({ name }) => name)
      const said = tasks.flatMap((task) => [...task.said, ...task.parts].map(({ text }) => text))
      expect([...words, ...said, ...ideas.map(({ text }) => text), ...tasks.map(({ now }) => now)]).not.toContain('')
      return [tasks.length, asks.length, ideas.length, automations.length, files.length, counts()]
    })
    expect(both[0]).toEqual(both[1])
    expect(both[0]).toEqual([12, 3, 8, 3, 3, { turn: 3, working: 2, today: 5 }])
  })
  test('is of today, also right after midnight, and never of a time that is still to come', () => {
    for (const time of ['00:00', '00:07', '03:00', '23:59']) {
      const { demo, now, counts } = begin(time)
      const { tasks, bot, ideas } = demo.now()
      const today = [...tasks.filter(({ id }) => id !== 'sms'), ...bot.items, ...tasks.flatMap(({ said }) => said)]
      expect(ideas.map(({ at }) => daysAgo(at, now()))).toEqual([0, 1, 3, 5, 8, 12, 16, 23])
      expect(ideas[0]?.at, time).toBeLessThanOrEqual(now())
      for (const { at } of today) {
        expect(at, time).toBeGreaterThanOrEqual(dayOf(now()))
        expect(at, time).toBeLessThanOrEqual(now())
      }
      expect(counts().today, time).toBe(5)
    }
  })
})

describe('a task of the demo', () => {
  test('goes from block to block and ends at the one that only the Mac lets go on', () => {
    const { demo, goOn, task } = begin()
    demo.add(make('new', 'Add a page for gifts\nWith three pictures'))
    demo.add(make('new', 'Add a page for gifts\nWith three pictures'))
    expect(demo.now().tasks.filter(({ id }) => id === 'new')).toHaveLength(1)
    expect(task('new')).toMatchObject({ name: 'Add a page for gifts', state: 'working', project: 'blog' })
    const seen = new Set<string>()
    for (let n = 0; n < 60 && task('new').state === 'working'; n += 1) {
      goOn(1)
      seen.add(task('new').stages.join(' '))
    }
    expect([...seen]).toEqual([
      'now open open open open',
      'done now open open open',
      'done done now open open',
      'done done done now open',
      'done done done done asks',
    ])
    const ask = demo.now().asks.find(({ taskId }) => taskId === 'new')
    expect(ask).toMatchObject({ onMac: true, options: [], text: 'Merge “Add a page for gifts” into main?' })
    // The most that a phone does with it: it is the first one on the Mac, or it is not wanted.
    demo.putFirst(ask?.id ?? '')
    expect(demo.now().asks[0]).toMatchObject({ taskId: 'new', first: true })
    demo.answer(ask?.id ?? '', WORDS.en.ask.dont)
    expect(task('new')).toMatchObject({ state: 'paused' })
    expect(demo.now().asks.some(({ taskId }) => taskId === 'new')).toBe(false)
  })
  test('goes on with what it is answered, once', () => {
    const { demo, task } = begin()
    const before = task('pay').said.length
    demo.answer('pay-ask', 'Why it failed')
    demo.answer('pay-ask', 'Why it failed')
    expect(task('pay')).toMatchObject({ state: 'working', stages: ['done', 'now', 'open', 'open', 'open'] })
    expect(
      task('pay')
        .said.slice(before)
        .map(({ by, text }) => [by, text]),
    ).toEqual([
      ['you', 'Why it failed'],
      ['agent', DEMO.en.answered],
    ])
  })
  test('is left alone when the user says so', () => {
    const { demo, task } = begin()
    demo.answer('report-ask', DEMO.en.asks.report.options[2] ?? '')
    expect(task('report').state).toBe('paused')
  })
  test('asks first only until it is answered', () => {
    const { demo } = begin()
    const last = demo.now().asks.at(-1)
    demo.putFirst(last?.id ?? '')
    expect(demo.now().asks.filter(({ first }) => first)).toHaveLength(1)
    demo.tell(last?.taskId ?? '', 'Do it another way', [])
    expect(demo.now().asks.filter(({ first }) => first)).toEqual([])
  })
  test('reads what is written to it, stops and goes on', () => {
    const { demo, goOn, task } = begin()
    demo.tell('find', 'Also with a part of the number', [])
    expect(task('find').said.at(-1)).toMatchObject({ by: 'you', read: false })
    goOn(2)
    expect(task('find').said.at(-1)).toMatchObject({ by: 'agent', text: DEMO.en.told })
    demo.stopTask('find')
    expect(task('find').state).toBe('paused')
    demo.goOn('find')
    expect(task('find').state).toBe('working')
    // One that is done begins again with what the user asks for.
    demo.tell('logo', 'A little bigger', [])
    expect(task('logo')).toMatchObject({ state: 'working', stages: ['done', 'now', 'open', 'open', 'open'] })
  })
})

describe('the bot of the demo', () => {
  test('answers what the app offers to ask, and makes a task of what it is told to do', () => {
    const { demo, goOn, now } = begin()
    const asked = demo.say(WORDS.en.bot.quick[0] ?? '', [])
    expect(demo.now().bot.is).toBe('working')
    goOn(1)
    expect(demo.now().bot.items.at(-2)).toMatchObject({ id: asked, read: true })
    expect(demo.now().bot.items.at(-1)).toMatchObject({ kind: 'step', does: 'looks', runs: true })
    goOn(1)
    expect(demo.now().bot.items.at(-1)).toMatchObject({ kind: 'step', runs: false })
    const whole = DEMO.en.bot.what(['Test the search', 'Make the photos smaller'], 3)
    goOn(1)
    const comes = answerTo(asked, demo.now().bot.items)?.text ?? ''
    expect(comes).not.toBe('')
    expect(whole.startsWith(comes)).toBe(true)
    goOn(9)
    expect(demo.now().bot).toMatchObject({ is: 'idle', unread: true })
    expect(answerTo(asked, demo.now().bot.items)).toMatchObject({ text: whole, taskId: null })
    demo.readBot()
    expect(demo.now().bot.unread).toBe(false)

    const photo = { id: 'photo', name: 'Card.jpg', uri: 'file:///picked/1.jpg', picture: null }
    const wanted = demo.say('Add gift cards', [photo])
    goOn(10)
    const started = answerTo(wanted, demo.now().bot.items)
    expect(started?.text).toBe(DEMO.en.bot.started('Add gift cards'))
    expect(demo.now().tasks[0]).toMatchObject({ id: started?.taskId, name: 'Add gift cards', state: 'working' })
    expect(demo.now().tasks[0]?.at).toBeGreaterThan(now() - 10_000)
    expect(demo.now().tasks[0]?.said[0]?.files).toEqual([photo])
  })
  test('says something else with each word, and nothing while it only looks', () => {
    const { demo, goOn } = begin()
    const question = WORDS.en.bot.quick[0] ?? ''
    const asked = demo.say(question, [])
    const said = [saidLast(demo.now().bot.items)]
    for (let beat = 0; beat < 9; beat += 1) {
      goOn(1)
      said.push(saidLast(demo.now().bot.items))
    }
    expect(said.slice(0, 3)).toEqual([expect.stringContaining(question), undefined, undefined])
    const words = [...new Set(said.slice(3))]
    expect(words.length).toBeGreaterThan(1)
    expect(words.at(-1)).toContain(answerTo(asked, demo.now().bot.items)?.text)
    expect(saidLast([])).toBeUndefined()
  })
  test('passes on what is about a task, and never answers what one asks the user', () => {
    for (const language of ['en', 'my'] as const) {
      const { demo, goOn, task } = begin()
      demo.speak(language)
      const words = DEMO[language]
      const before = demo.now().tasks.length
      const asks = demo.now().asks
      const say = (to: 'find' | 'pay' | 'orders' | 'report', text: string) =>
        demo.say(`${WORDS[language].task.about(words.tasks[to].name)}: ${text}`, [], to)
      const how = language === 'en' ? 'How is it going?' : 'ဘယ်လိုလဲ'
      const wish = say('find', 'Faster')
      const question = say('find', how)
      // One that failed asks as well, also while it does not stand with those that wait for the user.
      const waits = (['pay', 'orders', 'report'] as const).map((to) => [to, say(to, 'Why it failed')] as const)
      const answer = (id: string) => {
        const { text, taskId } = answerTo(id, demo.now().bot.items) ?? {}
        return [text, taskId]
      }
      goOn(40)
      expect(answer(wish)).toEqual([words.bot.passedOn(words.tasks.find.name), 'find'])
      expect(answer(question)).toEqual([words.bot.stands(words.tasks.find.name), 'find'])
      for (const [to, id] of waits) expect(answer(id)).toEqual([words.bot.asks(words.tasks[to].name), to])
      const asked = say('report', how)
      goOn(6)
      expect(answer(asked)).toEqual([words.bot.stands(words.tasks.report.name), 'report'])
      expect(task('find').said).toContainEqual(expect.objectContaining({ by: 'you', text: 'Faster' }))
      expect(demo.now().asks).toEqual(asks)
      expect(demo.now().tasks).toHaveLength(before)
      goOn(300)
      const ready = { text: words.bot.ready(words.tasks.find.name), taskId: 'find' }
      expect(demo.now().bot.items.at(-1)).toMatchObject(ready)
    }
  })
  test('tells the task that is meant, also when another one is called the same', () => {
    const { demo, goOn, task } = begin()
    demo.add(make('first', 'Add gift cards'))
    demo.add(make('second', 'Add gift cards'))
    demo.say(`${WORDS.en.task.about('Add gift cards')}: In blue`, [], 'first')
    goOn(5)
    expect(task('first').said).toContainEqual(expect.objectContaining({ by: 'you', text: 'In blue' }))
    expect(task('second').said).toHaveLength(1)
  })
  test('makes no task of a question, and says what it can answer', () => {
    for (const language of ['en', 'my'] as const) {
      const { demo, goOn } = begin()
      demo.speak(language)
      const { quick } = WORDS[language].bot
      const before = demo.now().tasks.length
      const unknown = demo.say(language === 'en' ? 'How are you?' : 'နေကောင်းလား။', [])
      // As it is often written: without its sign, and with other spaces.
      const known = demo.say(` ${(quick[0] ?? '').replace('?', '').toUpperCase()}  `, [])
      goOn(40)
      const { items } = demo.now().bot
      expect(answerTo(unknown, items)).toMatchObject({ text: DEMO[language].bot.knows(quick), taskId: null })
      expect(answerTo(known, items)?.text).not.toBe(DEMO[language].bot.knows(quick))
      expect(answerTo(known, items)?.taskId).toBeNull()
      expect(demo.now().tasks).toHaveLength(before)
    }
  })
  test('answers one message after the other, each with what belongs to it', () => {
    const { demo, goOn } = begin()
    const first = demo.say('Add gift cards', [])
    const second = demo.say(WORDS.en.bot.quick[2] ?? '', [])
    goOn(3)
    expect(demo.now().bot.items.find(({ id }) => id === second)).toMatchObject({ read: false })
    expect(answerTo(second, demo.now().bot.items)).toBeUndefined()
    goOn(20)
    const { items } = demo.now().bot
    expect(answerTo(first, items)?.text).toBe(DEMO.en.bot.started('Add gift cards'))
    expect(answerTo(second, items)?.text).toBe(DEMO.en.bot.wrong(DEMO.en.tasks.report.name))
    expect(new Set(items.map(({ id }) => id)).size).toBe(items.length)
  })
  test('stops with all that works, and goes on when it is written to', () => {
    const { demo, goOn, counts } = begin()
    const asked = demo.say('Add gift cards', [])
    goOn(1)
    demo.stopAll()
    expect(demo.now().bot.is).toBe('stopped')
    // Nothing says of a step that it runs, or that it ended well.
    expect(demo.now().bot.items.some(({ kind }) => kind === 'step')).toBe(false)
    expect(counts().working).toBe(0)
    goOn(20)
    expect(counts().working).toBe(0)
    expect(answerTo(asked, demo.now().bot.items)).toBeUndefined()
    demo.say('Go on', [])
    expect(demo.now().bot.is).toBe('working')
  })
})

describe('what the bot started', () => {
  test('is told of once it is ready, below the message that asked for it', () => {
    const { demo, goOn, task } = begin()
    const wanted = demo.say('Add gift cards', [])
    goOn(10)
    demo.readBot()
    const started = answerTo(wanted, demo.now().bot.items)
    goOn(30)
    expect(task(started?.taskId ?? '').state).toBe('you')
    const { items, unread } = demo.now().bot
    expect(items.at(-1)).toMatchObject({
      kind: 'answer',
      of: wanted,
      taskId: started?.taskId,
      text: DEMO.en.bot.ready('Add gift cards'),
    })
    expect(unread).toBe(true)
    // What it said first is still the answer to that message.
    expect(answerTo(wanted, items)?.text).toBe(DEMO.en.bot.started('Add gift cards'))
    // A task that the user made themselves is not the bot's.
    const before = items.length
    demo.add(make('new', 'Add a page for gifts'))
    goOn(60)
    expect(task('new').state).toBe('you')
    expect(demo.now().bot.items).toHaveLength(before)
  })
  test('goes on without a word of the bot when that was stopped', () => {
    const { demo, goOn, task } = begin()
    const wanted = demo.say('Add gift cards', [])
    goOn(10)
    const id = answerTo(wanted, demo.now().bot.items)?.taskId ?? ''
    demo.stopAll()
    expect(isAllStopped(demo.now())).toBe(true)
    demo.goOn(id)
    // The bot is still stopped, but not everything is, so there is something to stop again.
    expect(demo.now().bot.is).toBe('stopped')
    expect(isAllStopped(demo.now())).toBe(false)
    goOn(60)
    expect(task(id).state).toBe('you')
    expect(demo.now().bot.items.at(-1)).toMatchObject({ kind: 'note' })
  })
})

describe('while the pretended Mac sleeps', () => {
  test('nothing moves, nothing is taken, and what was written goes once it is back', () => {
    const { demo, goOn, wait, task } = begin()
    demo.sleep(true)
    const before = JSON.stringify(demo.now().tasks)
    demo.add(make('new', 'x'))
    demo.stopTask('find')
    demo.answer('pay-ask', 'Why it failed')
    goOn(60)
    expect(JSON.stringify(demo.now().tasks)).toBe(before)
    expect(demo.now().computer.is).toBe('gone')
    demo.stopAll()
    expect(demo.now().bot.is).toBe('idle')

    demo.say('Soon', [])
    wait(60_000)
    demo.sleep(false)
    expect(demo.now().bot.drafts).toEqual([])
    expect(demo.now().bot.items.at(-1)).toMatchObject({ kind: 'said', text: 'Soon' })
    expect(task('find').state).toBe('working')
  })
  test('what waited too long is asked about, before and after the Mac is back', () => {
    const { demo, goOn, wait } = begin()
    demo.sleep(true)
    demo.say('First', [])
    demo.say('Second', [])
    demo.say('Third', [])
    wait(2 * MINUTE)
    goOn(1)
    expect(demo.now().bot.drafts.map(({ text, late }) => [text, late])).toEqual([
      ['First', true],
      ['Second', true],
      ['Third', true],
    ])
    const [first, second, third] = demo.now().bot.drafts
    // Sent again while the Mac still sleeps: it waits for it once more.
    demo.sayAgain(first?.id ?? '')
    demo.sleep(false)
    expect(demo.now().bot.drafts.map(({ text }) => text)).toEqual(['Second', 'Third'])
    demo.sayAgain(second?.id ?? '')
    demo.takeBack(third?.id ?? '')
    expect(demo.now().bot.drafts).toEqual([])
    expect(demo.now().bot.items.flatMap((item) => (item.kind === 'said' ? [item.text] : []))).toEqual([
      DEMO.en.bot.ask,
      'First',
      'Second',
    ])
  })
})

describe('an idea', () => {
  const texts = (ideas: readonly Idea[]) => ideas.map(({ text }) => text)
  const ideaIn = (demo: Demo, id: string) => demo.now().ideas.find((one) => one.id === id)

  test('is noted once, is changed in its place, and is of no project until somebody says so', () => {
    const { demo, wait } = begin()
    demo.add(note('mine', ' Blue bags '))
    demo.add(note('mine', ' Blue bags '))
    expect(demo.now().ideas).toHaveLength(9)
    expect(demo.now().ideas[0]).toMatchObject({ text: 'Blue bags', project: null, usedAt: null, waits: false })
    const at = demo.now().ideas[0]?.at
    wait(MINUTE)
    demo.add({ kind: 'idea', id: 'mine', text: 'Green bags', project: 'blog', files: [] })
    expect(demo.now().ideas[0]).toMatchObject({ text: 'Green bags', project: 'blog', at })
    demo.dropIdea('mine')
    expect(ideaIn(demo, 'mine')).toBeUndefined()
  })
  test('becomes a task once, and is no idea to think of after that', () => {
    const { demo, now, task, wait } = begin()
    demo.add(make('new', 'Offer gift wrapping', 'idea-6'))
    wait(MINUTE)
    demo.add(make('new', 'Offer gift wrapping', 'idea-6'))
    expect(task('new')).toMatchObject({ name: 'Offer gift wrapping', state: 'working' })
    expect(ideaIn(demo, 'idea-6')).toMatchObject({ taskId: 'new', usedAt: now() - MINUTE })
    const { open, used } = ideasOf(demo.now().ideas)
    expect([open.length, texts(used)]).toEqual([7, ['Offer gift wrapping']])
  })
  test('is taken while the Mac sleeps, waits as long as that takes, and goes by itself', () => {
    const { demo, goOn, wait } = begin()
    demo.sleep(true)
    demo.add(note('mine', 'Blue bags'))
    wait(60 * MINUTE)
    goOn(1)
    expect(demo.now().ideas[0]).toMatchObject({ text: 'Blue bags', waits: true })
    demo.add(make('new', 'Blue bags', 'mine'))
    expect(demo.now().ideas[0]).toMatchObject({ usedAt: null, taskId: null })
    demo.sleep(false)
    expect(demo.now().ideas[0]).toMatchObject({ text: 'Blue bags', waits: false })
  })
  test('of the demo that was thrown away does not come back with the next demo', async () => {
    const { safe } = memory()
    const drawer = new Drawer(safe)
    const { demo } = begin('14:30', drawer)
    expect(ideaIn(demo, 'idea-2')).toMatchObject({ madeUp: true })
    demo.dropIdea('idea-2')
    await drawer.ideas()
    const next = begin('14:30', new Drawer(safe)).demo
    await expect.poll(() => next.now().ideas.length).toBe(7)
    expect(ideaIn(next, 'idea-2')).toBeUndefined()
  })
  test('of the demo whose note cannot be opened is there as it was, and only one of the user is told of', async () => {
    const { safe, held } = memory()
    held.set('idea-2', 'broken')
    held.set('mine', 'broken')
    const { demo } = begin('14:30', new Drawer(safe))
    await expect.poll(() => demo.now().unopened).toBe(1)
    expect(demo.now().ideas).toHaveLength(8)
    demo.dropUnopened()
    await new Drawer(safe).ideas()
    await expect.poll(() => [...held.keys()]).toEqual(['idea-2'])
  })
  test('outlives the demo with its files, also when it became a task there', async () => {
    const { safe } = memory()
    const photo = { id: 'photo', name: 'Bag.jpg', uri: 'file:///picked/1.jpg', picture: null }
    const drawer = new Drawer(safe)
    const first = begin('14:30', drawer)
    first.demo.add(note('mine', 'Blue bags', [photo]))
    first.demo.add(note('other', 'Red bags'))
    first.demo.add(note('gone', 'No bags'))
    first.demo.add({ kind: 'idea', id: 'idea-2', text: 'Show the sales of a day', project: 'office', files: [] })
    first.demo.add(make('new', 'Red bags', 'other'))
    first.demo.dropIdea('gone')

    // Once all of it is written down, the app may be closed.
    await drawer.ideas()
    const { demo } = begin('14:30', new Drawer(safe))
    await expect.poll(() => ideaIn(demo, 'mine')?.files[0]?.uri).toBe('opened:mine.photo')
    expect(texts(demo.now().ideas).toSorted()).toEqual(
      ['Blue bags', 'Red bags', 'Show the sales of a day', ...DEMO.en.ideas.filter((_, n) => n !== 2)].toSorted(),
    )
    expect(ideaIn(demo, 'other')).toMatchObject({ usedAt: null, taskId: null })
  })
  test('has all of its files, also when the user leaves the app while the phone opens them', async () => {
    let leave = () => {}
    const { safe, open } = memory(async () => leave())
    const drawer = new Drawer(safe)
    const photos = ['a', 'b', 'c'].map((id) => ({ id, name: `${id}.jpg`, uri: `file:///${id}`, picture: null }))
    begin('14:30', drawer).demo.add(note('mine', 'Blue bags', photos))
    await drawer.ideas()
    const { demo } = begin('14:30', drawer)
    leave = () => void drawer.tidy(() => urisIn([demo.now()]))
    await expect.poll(() => urisIn([demo.now()])).toHaveLength(3)
    // Once the last of them was tidied behind.
    await drawer.ideas()
    expect([...open]).toEqual(urisIn([demo.now()]))
  })
  test('comes back to the user on another day, one after the other', () => {
    const { demo, now } = begin()
    const day = 24 * 60 * MINUTE
    const { ideas } = demo.now()
    const shown = Array.from({ length: 7 }, (_, n) => ideaOfDay(ideas, now() + n * day)?.id)
    // Tomorrow the one of today is of another day too, so the eighth joins the others.
    expect(new Set(shown).size).toBeGreaterThan(5)
    expect(ideaOfDay(ideas, dayOf(now()))?.id).toBe(shown[0])
    expect(ideaOfDay(ideas, dayOf(now()) + day - 1)?.id).toBe(shown[0])
    expect(shown[0]).not.toBe('idea-0')
    // One that became a task today was the one of today, and no other takes its place.
    demo.add(make('new', 'x', shown[0]))
    expect(ideaOfDay(demo.now().ideas, now())).toBeNull()
    expect(ideaOfDay(demo.now().ideas, now() + day)).not.toBeNull()
    expect(ideaOfDay([], now())).toBeNull()
  })
})

test('what the user made keeps its words in another language', () => {
  const { demo, task } = begin()
  demo.add(make('new', 'Gift cards'))
  demo.add({ kind: 'idea', id: 'idea', text: 'Blue bags', project: 'blog', files: [] })
  demo.add({ kind: 'project', id: 'p', text: 'https://github.com/example/tea-house.git' })
  demo.add({ kind: 'automation', id: 'a', text: 'Count the orders', project: 'blog', when: 1, may: 0 })
  demo.speak('my')
  expect(task('new').name).toBe('Gift cards')
  expect(task('pay').name).toBe(DEMO.my.tasks.pay.name)
  expect(demo.now().ideas[0]?.text).toBe('Blue bags')
  expect(demo.now().projects.at(-1)?.name).toBe('tea-house')
  expect(demo.now().automations[0]).toMatchObject({
    ...{ name: 'Count the orders', on: true, when: WORDS.my.add.whens[1], may: WORDS.my.add.mays[0] },
  })
})

test('the board finds, sorts and counts each task once', () => {
  const { demo, now } = begin()
  const { tasks } = demo.now()
  const names = (found: readonly Task[]) => found.map(({ id }) => id)
  expect(names(filtered(tasks, { ...NO_FILTER, words: ' SHOP-WEB  page ' }))).toEqual(['pay', 'orders'])
  expect(names(filtered(tasks, { ...NO_FILTER, states: ['bad'], projects: ['office'] }))).toEqual(['report'])
  expect(names(filtered(tasks, { ...NO_FILTER, agents: ['Codex'], unread: true }))).toEqual(['report'])
  expect(onlyColumn({ ...NO_FILTER, states: ['bad', 'you'] })).toBe('you')
  expect(onlyColumn({ ...NO_FILTER, states: ['bad'] })).toBeNull()
  expect(onlyColumn(NO_FILTER)).toBeNull()
  for (const by of ['state', 'project', 'day'] as const) {
    // Also on a phone whose clock is behind that of the computer, which wrote the times.
    for (const at of [now(), dayOf(now()) - MINUTE]) {
      const groups = grouped(tasks, by, at)
      expect(names(groups.flatMap((group) => group.tasks)).toSorted()).toEqual(names(tasks).toSorted())
    }
  }
  const [mine] = grouped(tasks, 'state', now())
  // What asks comes before what has a problem, and both are the user's turn.
  expect(names(mine?.tasks ?? [])).toEqual(['pay', 'orders', 'report'])
  expect(mine?.tasks.map(({ state }) => columnOf(state))).toEqual(['you', 'you', 'you'])
  // An empty column keeps its place.
  expect(grouped([], 'state', now()).map(({ key }) => key)).toEqual(['you', 'working', 'watching', 'paused', 'done'])
})

test('the files are found wherever they are shown', () => {
  const { demo } = begin()
  const photo = (id: string) => ({ id, name: `${id}.jpg`, uri: `file:///picked/${id}`, picture: null })
  expect(urisIn([demo.now(), []])).toEqual([])
  demo.add(note('mine', 'Blue bags', [photo('a'), photo('b')]))
  demo.tell('pay', 'Like this', [photo('c')])
  expect(new Set(urisIn([undefined, demo.now(), [photo('d')]]))).toEqual(
    new Set(['a', 'b', 'c', 'd'].map((id) => `file:///picked/${id}`)),
  )
})

test('a long first line becomes a short name, and no letter is cut in two', () => {
  expect(nameOf('  Fix it\nand more')).toBe('Fix it')
  expect(nameOf('Fix it.')).toBe('Fix it')
  // One that is only a full stop would have no name at all without it.
  expect(nameOf('.')).toBe('.')
  expect(nameOf(`${'🙂'.repeat(50)}`)).toBe(`${'🙂'.repeat(40)}…`)
})
