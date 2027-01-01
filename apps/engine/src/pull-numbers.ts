import {
  BLANKS,
  DIGITS,
  endOf,
  folded,
  inOneForm,
  lettersOf,
  PLAIN,
  setOf,
  standsBetween,
  withDigits,
} from './letters.ts'

// Which pull requests a text names by their numbers, like "#12", "PR နံပါတ် 12" or "PRs 12, 13 and 14". Where words do not
// name one, nobody is asked whether they order its merge, so a number that is overlooked here refuses what the user said
// plainly. That is why the text is read word by word, and no pattern says how a whole sentence has to look. What they mean
// is not decided here: a number that is named is one of which they may ask for something, and the independent check reads
// whether they do.

/** What says that the numbers behind it are those of pull requests. */
const CALLS = setOf('pr prs pull pulls ပီအာ')
/** What may stand between that and the first of them. Behind any other word a number is one of something else. */
const BEFORE = [
  ...setOf('request requests s number numbers no no. nr နံပါတ် နံပတ် အမှတ် တွေ များ က ထဲက ဖြစ်တဲ့ ခု ခုလုံး ခုစလုံး'),
  ...[...BLANKS, ...'-:*_`"\'“”‘’(['],
]
/** With one of these before it, # says that the number is that of something else. */
const OTHERS = setOf('issue issues ticket tickets discussion discussions')
/** What joins another one to them, and what may stand around each. */
const JOINS = [...setOf('and then also plus နဲ့ နှင့် ရော ရယ် အပြင် ပြီးရင် ပြီးတော့'), ...',&+၊']
const AROUND = [...setOf('ကို ပါ လည်း လဲ တို့'), ...[...BLANKS, ...'*_`"\'“”‘’()[]']]
/** Behind a number it says how many there are, or when, and never which. What may say either is not here. */
const AMOUNTS = setOf('days day hours hour minutes minute ခုလုံး ခုစလုံး ရက် နာရီ မိနစ်')
/** Behind this the numbers themselves may follow: "PR 3 ခု: 12, 13, 14". It also says "now", as in "PR 12 ခု merge". */
const COUNTED = 'ခု'
const SMALL = lettersOf('abcdefghijklmnopqrstuvwxyz')
/** With one of these and a digit behind it a number goes on, like a version or a time. */
const GOES_ON = lettersOf('.:')
/** Between two letters or digits these make one thing of them, like a time, a version, a day or a name. */
const ONE_THING = lettersOf('.,:/-_')

/** How long the longest of some words is that begins at a place, or nothing. */
const longest = (text: string, at: number, words: Iterable<string>): number =>
  Math.max(0, ...[...words].filter((word) => text.startsWith(word, at)).map((word) => word.length))

/** Whether the digits up to this place are all of a number. */
const isWhole = (text: string, end: number): boolean => {
  const next = text[end] ?? ''
  if (PLAIN.has(next) || next === '_' || next === '%') return false
  return !(GOES_ON.has(next) && DIGITS.has(text[end + 1] ?? ''))
}

/** Where in a row of numbers the reading is: behind what says what they are, behind one of them, or behind what joins them. */
type Place = 'before' | 'number' | 'join' | null

/** All numbers of pull requests in a text, as they stand there. Goes through it once. */
function numbersIn(said: string): Set<string> {
  const numbers = new Set<string>()
  let place: Place = null
  let last = { word: '', end: 0 }
  for (let at = 0; at < said.length; ) {
    const digits = endOf(said, DIGITS, at)
    if (digits > at) {
      if (place === 'number' || !isWhole(said, digits)) place = null
      else if (place !== null && !isAmount(said, digits)) {
        numbers.add(said.slice(at, digits))
        place = said.startsWith(COUNTED, endOf(said, BLANKS, digits)) ? 'before' : 'number'
      }
      at = digits
      continue
    }
    // A word in Latin letters counts whole, so that "sprint 12" and "april 12" name none.
    const letters = endOf(said, SMALL, at)
    const isPart = letters > at && (said[at - 1] === '_' || DIGITS.has(said[at - 1] ?? ''))
    const word = letters > at ? said.slice(at, letters) : ''
    const called = word === '' ? longest(said, at, CALLS) : CALLS.has(word) && !isPart ? word.length : 0
    if (word !== '') last = { word, end: letters }
    else if (said[at] === '#' && OTHERS.has(last.word) && endOf(said, BLANKS, last.end) === at) {
      place = null
      at++
      continue
    }
    if (called > 0 || said[at] === '#') {
      place = 'before'
      at += Math.max(called, 1)
      // Its address: pull/12
      if (called > 0 && said[at] === '/' && DIGITS.has(said[at + 1] ?? '')) at++
      continue
    }
    const has = (words: readonly string[]) =>
      word === '' ? longest(said, at, words) : words.includes(word) && !isPart ? word.length : 0
    const [join, other]: [number, number] =
      place === null
        ? [0, 0]
        : place === 'before'
          ? [0, Math.max(has(BEFORE), longest(said, at, ['no.']))]
          : [has(JOINS), has(AROUND)]
    if (join > 0) place = 'join'
    else if (other === 0) place = null
    at += Math.max(join, other, word.length, 1)
  }
  return numbers
}

const asRead = (text: string): string => folded(withDigits(inOneForm(text)))

/** Whether the word behind a number says that it is an amount or a time. */
function isAmount(text: string, end: number): boolean {
  const at = endOf(text, BLANKS, end)
  const word = text.slice(at, endOf(text, SMALL, at))
  return word === '' ? longest(text, at, AMOUNTS) > 0 : AMOUNTS.has(word)
}

/** Whether a number stands in a text by itself, and is no part of a time, a version, a share or a name. */
export function standsAlone(text: string, number: string, unless: (end: number) => boolean = () => false): boolean {
  const isJoined = (sign: string, beyond: string) => ONE_THING.has(sign) && PLAIN.has(beyond)
  const isPart = (sign = '', beyond = '') => PLAIN.has(sign) || sign === '%' || isJoined(sign, beyond)
  return standsBetween(
    text,
    number,
    (at) => !isPart(text[at - 1], text[at - 2]),
    (at) => !isPart(text[at], text[at + 1]) && !unless(at),
  )
}

/**
 * Whether words name a pull request by its number: as #12, as PR 12, in a row with others, in its address, or a long one
 * by the number alone.
 */
export function namesPull(text: string, number: number): boolean {
  const said = asRead(text)
  const own = String(number)
  if (numbersIn(said).has(own)) return true
  const isOfNumber = (at: number) => DIGITS.has(said[at] ?? '') || said[at] === '.'
  return (
    number > 99 &&
    standsBetween(
      said,
      own,
      (at) => !isOfNumber(at - 1),
      (at) => !DIGITS.has(said[at] ?? '') && !(said[at] === '.' && DIGITS.has(said[at + 1] ?? '')),
    )
  )
}

/** Whether words name any pull request by its number. */
export const namesAnyPull = (text: string): boolean => numbersIn(asRead(text)).size > 0

/**
 * Whether words that name other pull requests have this number too, and do not say what it is, like 13 in "merge PR 12, and
 * when that is done 13". It may be one of them, or anything else.
 */
export function standsBesidePulls(text: string, number: number): boolean {
  const said = asRead(text)
  return numbersIn(said).size > 0 && standsAlone(said, String(number), (end) => isAmount(said, end))
}
