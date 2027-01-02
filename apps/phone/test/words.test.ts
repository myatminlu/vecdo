import { expect, test } from 'vitest'
import { DEMO } from '@/data/demo-words'
import { isTall, ROOM, whole } from '@/look/letters'
import { WORDS } from '@/words/all'

const ALL = { app: WORDS, demo: DEMO }

/** Where words stand, how many there are in a list, and how many values a sentence takes. */
function shapeOf(words: unknown): unknown {
  if (typeof words === 'function') return `${words.length} values`
  if (Array.isArray(words)) return words.map(shapeOf)
  if (typeof words !== 'object' || words === null) return typeof words
  return Object.fromEntries(Object.entries(words).map(([key, value]) => [key, shapeOf(value)]))
}

/** Every text, by the way to it. A sentence that takes values gets numbers. */
function textsOf(words: unknown, way: string): [way: string, text: string][] {
  if (typeof words === 'string') return [[way, words]]
  if (typeof words === 'function') {
    return [1, 3].flatMap((n) => {
      try {
        return textsOf(words(n, 5), way)
      } catch {
        // It wants a list of names. The tests of the demo read it.
        return []
      }
    })
  }
  return Object.entries(words as object).flatMap(([key, value]) => textsOf(value, `${way}.${key}`))
}

test('Burmese says all that English says', () => {
  for (const { en, my } of Object.values(ALL)) expect(shapeOf(my)).toEqual(shapeOf(en))
})

test('nothing is without words', () => {
  const empty = Object.entries(ALL).flatMap(([name, { en, my }]) =>
    [...textsOf(en, `${name}.en`), ...textsOf(my, `${name}.my`)].filter(([, text]) => text.trim() === ''),
  )
  // This task counts its photos instead of saying what it does.
  expect(empty.map(([way]) => way)).toEqual(['demo.en.tasks.images.now', 'demo.my.tasks.images.now'])
})

test('what the app says in Burmese is Burmese, but for the names that everybody says in English', () => {
  const english = textsOf(WORDS.my, '').filter(([, text]) => !/[\u1000-\u109f]/.test(text))
  expect(Object.fromEntries(english)).toMatchInlineSnapshot(`
    {
      ".add.kinds.automation": "Automation",
      ".add.kinds.idea": "Idea",
      ".add.kinds.project": "Project",
      ".add.kinds.task": "Task",
      ".board.agent": "Agent",
      ".board.filter": "Filter",
      ".board.title": "Board",
      ".bot.name": "Vecdo Bot",
      ".demo": "Demo",
      ".ideas.title": "Idea",
      ".library.automations": "Automations",
      ".library.projects": "Projects",
      ".library.settings": "Settings",
      ".library.title": "Library",
      ".lock.code": "Passcode",
      ".lock.face": "Face ID",
      ".lock.touch": "Touch ID",
      ".mac.title": "Mac",
      ".project": "Project",
      ".settings.lock": "Lock",
      ".settings.look": "Theme",
      ".settings.title": "Settings",
      ".settings.version": "Version",
      ".stages.main": "main",
      ".stages.pull": "PR",
      ".tabs.board": "Board",
      ".tabs.home": "Home",
      ".tabs.ideas": "Idea",
      ".tabs.library": "Library",
    }
  `)
})

test('the bar below has the same names in Burmese, which stand there as high as in English', () => {
  // It has one font for all four, and that of Burmese would lift them and the icons over them.
  expect(Object.values(WORDS.my.tabs).filter(isTall)).toEqual([])
})

test('no line of Burmese ends in the middle of what is read as one', () => {
  // Both systems end a line between any two words that they find, and have the same list of words for it as this one.
  const found = new Intl.Segmenter('my', { granularity: 'word' })
  const cut = Object.values(ALL).flatMap(({ my }) =>
    textsOf(my, '').flatMap(([way, text]) =>
      whole(text, ROOM / 16)
        .split(/\s/)
        // Two letters that stand on each other: the systems have to find this word whole, so nothing in it holds it together.
        .filter((phrase) => !phrase.includes('\u1039'))
        .map((phrase) => Array.from(found.segment(phrase), ({ segment }) => segment).join('|'))
        .filter((words) => /[\u1000-\u109f]\|[\u1000-\u1049]/.test(words))
        .map((words) => `${way}: ${words}`),
    ),
  )
  expect(cut).toEqual([])
})

test('Burmese is written with the digits that the numbers of Vecdo have', () => {
  const texts = Object.values(ALL).flatMap(({ my }) => textsOf(my, ''))
  expect(texts.filter(([, text]) => /[\u1040-\u1049]/.test(text))).toEqual([])
})
