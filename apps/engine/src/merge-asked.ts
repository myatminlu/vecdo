import { asksUser } from '@vecdo/protocol'
import { madeOf } from './known-words.ts'
import {
  BLANKS,
  cutEnd,
  DIGITS,
  endOf,
  folded,
  isOf,
  lettersOf,
  nextOf,
  PLAIN,
  partsWith,
  setOf,
  standsBetween,
  withDigits,
} from './letters.ts'
import { plainYes } from './plain-yes.ts'
import { type AskedThere, type Exchange, MOST_READ } from './whose-words.ts'

// A "yes" to the question whether a pull request is merged asks for that as plainly as the whole sentence with its number,
// as the owner asked on 2026-12-31: Vecdo knows what it was that they answered. What an agent asked is never a word of
// theirs, so both are read here word by word, each as a whole. Only where a question has nothing but the words of such a
// question, and the answer nothing but those of a yes or of an order to merge, it is known which pull requests they agreed
// to. With any other word in one of them, like a condition, a "not yet" or something else that is asked besides, nobody can
// tell that here, and only the independent check reads what they mean by it (their-words.ts).

/** What says that something is merged, in English and in Burmese. */
const MERGES = setOf('merge ပေါင်း')
/** The same only where it goes into a branch: anything else may be put into something too. */
const PUTS = setOf('ထည့် သွင်း')
const BRANCHES = setOf('main master dev develop development')
/** What stands before the number of a pull request. */
const NAMES = ['pr', 'prs', 'pull request', 'pull requests']
/** What stands between two of them, or leaves open which of them. */
const JOINS = setOf(', ၊ & + / and နဲ့ နှင့်')
const EITHER = setOf('or ဒါမှမဟုတ် သို့မဟုတ်')
/** Between two numbers it may mean all from the one to the other. */
const RANGES = lettersOf('-–—→…')
const SILENT = lettersOf([...BLANKS, ...'.!?？()“”‘’"\'`*_[]:;၊။'].filter((sign) => !JOINS.has(sign)).join(''))
/** Behind a number it says how many there are, and not which. */
const AMOUNTS = setOf('ခု ခုလုံး ခုစလုံး')
const TWO = setOf('both နှစ်ခုလုံး နှစ်ခုစလုံး')

/** What else may stand in the question, or in a choice that says the same. */
const ASKS = `
  shall should can could may do would i we you want like me us to into in on the of now please ok okay yes go ahead
  branch approve allow
  ကို ထဲ သို့ ဆီ မှာ တွေ အခု ခု ချက်ချင်း လုပ် ပြုလုပ် ပေး လိုက် ပါ တော့ လို့ ရ နိုင် သင့် ချင် ဖို့ ရန် မယ် မည် လား သလား မလား
  ခွင့် ခွင့်ပြု သဘောတူ ဟုတ်ကဲ့
`
/** What says who does it and where, in a point that asks nothing. In a question it may be whether they do it themselves. */
const BY_HAND = 'github chat ကိုယ်တိုင် နှိပ် ရိုက်'
const WORDS = [
  ...[...MERGES, ...PUTS, ...BRANCHES, ...NAMES, '#', ...JOINS, ...EITHER, ...RANGES, ...SILENT, ...AMOUNTS, ...TWO],
  ...setOf(ASKS),
]
const ASKING = new Set(WORDS)
const SAYING = new Set([...WORDS, ...setOf(BY_HAND)])

/** With one of these an answer may mean more than it was asked. */
const ALL = setOf('all both them everything prs တွေ အားလုံး အကုန် အကုန်လုံး နှစ်ခုလုံး နှစ်ခုစလုံး')
/** All that may stand in an answer that only agrees, or in a choice without a number. */
const AGREEING = new Set([
  ...[...MERGES, ...PUTS, ...BRANCHES, ...ALL, ...BLANKS, ...'.,!()“”‘’"\'`*_—–-၊။'],
  ...setOf(`
    yes yep yeah yup ok okay sure please now then also too and go ahead do just it this that you can may the pr
    into in to branch recommended
    ဟုတ် ဟုတ်ကဲ့ ဟုတ်တယ် အင်း အိုကေ အခု ခု ချက်ချင်း ကို လည်း လဲ ပါ ရော ပဲ တော့ လိုက် ပေး လုပ် နော် ဒါ ဒီ အဲဒါ အဲဒီ ဟာ ထဲ
    လို့ရပြီ လို့ရပါပြီ လို့ရတယ် လို့ရပါတယ် အကြံပြု အကြံပြုချက်
  `),
])

/** Pull requests, with the branches that were named with them. `isMerge`: and it says that they are merged. */
interface Merged {
  pulls: number[]
  branches: string[]
  isMerge: boolean
}

const branchesIn = (words: readonly string[]): string[] => [...new Set(words.filter((word) => BRANCHES.has(word)))]
const hasOf = (words: readonly string[], some: ReadonlySet<string>): boolean => words.some((word) => some.has(word))

/** Whether a text says that something is merged. */
export function saysMerge(text: string): boolean {
  const said = folded(text)
  const isApart = (at: number) => !(PLAIN.has(said[at - 1] ?? '') && PLAIN.has(said[at] ?? ''))
  return [...MERGES].some((word) => standsBetween(said, word, isApart, isApart))
}

/**
 * An answer that only agrees: a yes, an order to merge without a number, or both. `isAll`: maybe to more than it was
 * asked. `null`: it says something else, or something besides.
 */
export function agrees(answer: string): (Omit<Merged, 'pulls'> & { isAll: boolean }) | null {
  if (plainYes(answer) === 'yes') return { branches: [], isMerge: false, isAll: false }
  const words = madeOf(folded(answer), AGREEING)
  const isMerge = words !== null && hasOf(words, MERGES)
  if (!words || !(isMerge || hasOf(words, PUTS))) return null
  return { branches: branchesIn(words), isMerge, isAll: hasOf(words, ALL) }
}

/** Nobody answers a longer question with a word. */
const LONGEST = 4_000
/** What stands where the beginning of a long text was left out, which may have named more. */
const CUT = '…'
const ENDS = lettersOf('?？!။\n')
function sentencesOf(text: string): string[] {
  const all: string[] = []
  let from = 0
  for (let at = 0; at < text.length; at++) {
    const isDot = text[at] === '.' && BLANKS.has(text[at + 1] ?? ' ')
    if (!isDot && !ENDS.has(text[at] ?? '')) continue
    all.push(text.slice(from, at + 1))
    from = at + 1
  }
  return [...all, text.slice(from)].filter((one) => one.trim() !== '')
}

/** What stands before a word: what names a pull request, one that was named, or what comes between two of them. */
type Place = 'name' | 'pull' | 'join' | 'range'

/** The pull requests of a sentence that says nothing else but their merge, or only names them. */
function mergedIn(sentence: string, known: ReadonlySet<string>): Merged | null {
  if (sentence.trimStart().startsWith(CUT)) return null
  const all = madeOf(sentence, new Set([...known, ...partsWith(sentence, DIGITS)]))
  const words = all?.filter((word) => !SILENT.has(word)) ?? []
  const branches = branchesIn(words)
  const isMerge = hasOf(words, MERGES) || (hasOf(words, PUTS) && branches.length === 1)
  if (branches.length > 1 || (hasOf(words, PUTS) && !isMerge)) return null
  const pulls = new Set<number>()
  const amounts = words.flatMap((word) => (TWO.has(word) ? [2] : []))
  let before: Place | null = null
  for (const [n, word] of words.entries()) {
    const isNumber = isOf(word, DIGITS)
    const isName = word === '#' || NAMES.includes(word)
    if (isNumber && AMOUNTS.has(words[n + 1] ?? '')) {
      amounts.push(Number(word))
      before = null
      continue
    }
    // A number that nothing says what it is, one of a range, and "the pull request" without a number, which may be any.
    if (isNumber && before !== 'name' && before !== 'join') return null
    if (isName && before === 'range') return null
    if (before === 'name' && !isNumber && !isName) return null
    if (isNumber) pulls.add(Number(word))
    const between: Place | null = JOINS.has(word) ? 'join' : RANGES.has(word) ? 'range' : null
    before = isNumber ? 'pull' : isName ? 'name' : before === 'pull' ? between : null
  }
  if (before === 'name' || pulls.size === 0 || amounts.some((amount) => amount !== pulls.size)) return null
  return pulls.size > 1 && hasOf(words, EITHER) ? null : { pulls: [...pulls], branches, isMerge }
}

/**
 * The pull requests of which a question asks whether they are merged, and nothing else: what stands beside its sentences
 * with a question mark only tells something. Of a point without one all of it counts. It may also only name them, as a
 * card does whose answer says the rest. `null`: nobody can tell it here.
 */
export function mergesAsked(text: string): Merged | null {
  if (text.length > LONGEST) return null
  const said = withDigits(folded(text))
  const asking = sentencesOf(said).filter((sentence) => asksUser(sentence, null))
  const all = asking.length > 0 ? asking.map((one) => mergedIn(one, ASKING)) : [mergedIn(said.trim(), SAYING)]
  const merged = all.flatMap((one) => one ?? [])
  if (merged.length < all.length) return null
  return allOf(merged)
}

const allOf = (merged: readonly Merged[]): Merged => ({
  pulls: [...new Set(merged.flatMap(({ pulls }) => pulls))],
  branches: [...new Set(merged.flatMap(({ branches }) => branches))],
  isMerge: merged.every(({ isMerge }) => isMerge),
})

/** Whether nothing stands in such a question but that: what stands beside it may make less of it. */
const isAlone = (text: string): boolean => mergedIn(withDigits(folded(text)).trim(), SAYING) !== null

/** `isAll`: they maybe agreed to more. `isAlone`: nothing else stands in what they agreed to. */
type Agreed = Merged & { isAll: boolean; isAlone: boolean }

/** To whose merge they surely agreed with an answer. `null`: nobody can tell it here. */
export function mergesAgreed({ asked, typed, picks, means, after }: Exchange): Agreed | null {
  if (after) return null
  const said = [...picks, typed].filter((one) => one.trim() !== '')
  // A choice may say by itself what it merges.
  const [pick = ''] = said.length === 1 ? picks : []
  const picked = mergesAsked(pick)
  if (picked?.isMerge) return { ...picked, isAll: false, isAlone: !means && [...asked, pick].every(isAlone) }
  const how = said.flatMap((one) => agrees(one) ?? [])
  const all = asked.flatMap((one) => mergesAsked(one) ?? [])
  if (how.length === 0 || how.length < said.length || all.length === 0 || all.length < asked.length) return null
  const merged = allOf(all)
  const isMerge = merged.isMerge || how.some((one) => one.isMerge)
  // Who answers with another branch than they were asked about wants something else.
  const isElsewhere = how.some(({ branches }) => branches.some((branch) => !merged.branches.includes(branch)))
  if (!isMerge || isElsewhere) return null
  return { ...merged, isMerge, isAll: how.some((one) => one.isAll), isAlone: !means && asked.every(isAlone) }
}

/**
 * What an agent asked, with what of its answer says which pull request that is about: where neither the question nor their
 * words name one, but they speak of a merge, and all of that answer names only one.
 */
export function withPull({ asked, all }: Pick<AskedThere, 'asked' | 'all'>, own: string): string[] {
  const isNamed = asked.some((text) => pullsIn(text).length > 0)
  if (isNamed || ![own, ...asked].some(saysMerge) || pullsIn(all.join('\n')).length !== 1) return asked
  const named = all.findLast((part) => pullsIn(part).length > 0)
  return named === undefined || named.length > MOST_READ ? asked : [named, ...asked]
}

/** So far before a number stands what says that it is one of a pull request. */
const NEAR = 24

/** All pull requests that a text names, by "#", a word for one, or its address, with those in a row behind it. */
export function pullsIn(text: string): number[] {
  const said = withDigits(folded(text))
  const found = new Set<number>()
  let last = 0
  for (let from = nextOf(said, DIGITS), to = from; from < said.length; from = nextOf(said, DIGITS, to)) {
    to = endOf(said, DIGITS, from)
    const next = said.slice(endOf(said, BLANKS, to))
    const isPart = PLAIN.has(said[to] ?? '') || [...AMOUNTS].some((amount) => next.startsWith(amount))
    const before = cutEnd(said.slice(Math.max(last, from - NEAR), from), BLANKS)
    const isRow = found.size > 0 && JOINS.has(before.trim())
    const isNamed = ['#', 'pull/', ...NAMES].some((name) => {
      const at = before.length - name.length
      return before.endsWith(name) && !(PLAIN.has(name[0] ?? '') && PLAIN.has(before[at - 1] ?? ''))
    })
    if (isPart || !(isRow || isNamed)) continue
    found.add(Number(said.slice(from, to)))
    last = to
  }
  return [...found]
}
