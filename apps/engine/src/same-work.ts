// Whether two pieces of work look like the same one, so that Vecdo Bot is told before it starts a task for what another
// task does or did already, as the owner asked on 2026-12-27. The engine compares their words itself, without a model.
//
// It only says so: the bot looks at the task that is named and decides, and says in its next call that it is something
// else. A word that stands in most tasks of a project, like the greeting with which each begins, says nothing about the
// work, so each word counts by how rare it is there.

/** How much of what a task was asked is compared: what it is about stands at its beginning. */
const LETTERS = 3_000
/**
 * From here on two texts look like the same work whatever they are called: tasks that were started together for the parts
 * of something larger share much of what they were told, and are not the same. What they are called says more, and counts
 * where what was asked has something in common too.
 */
const TEXT_ALIKE = 0.7
const NAME_ALIKE = 0.5
const TEXT_NEAR = 0.2
/**
 * Of texts with so few different words less says as much, and so does what each is called, when so much of it stands in
 * what the other one was asked. In long ones most words of a project are there somewhere.
 */
const SHORT = 60
const SHORT_ALIKE = 0.4
const CALLED = 0.75
/** So many letters together of a script that puts no space between its words, like Burmese, Thai or Chinese. */
const GRAM = 4
/** Words of so few letters say nothing by themselves, but for a number like #12. */
const SHORTEST = 3

/** One piece of work: what it is called, and what was asked. */
export interface Work {
  name: string
  text: string
}

/** The words of a text, with how often each is there. */
function wordsOf(text: string): Map<string, number> {
  const words = new Map<string, number>()
  const add = (word: string) => words.set(word, (words.get(word) ?? 0) + 1)
  // Letters with their marks, numbers, and what holds the parts of a path or a name together.
  for (const [run] of text
    .slice(0, LETTERS)
    .toLowerCase()
    .matchAll(/#\d+|[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}_./-]*/gu)) {
    for (const [part] of run.matchAll(
      /#\d+|[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}_./-]+|[\p{L}\p{M}]+/gu,
    )) {
      if (/^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}_./#-]/u.test(part)) {
        const word = part.replace(/^[_./-]+|[_./-]+$/g, '')
        if (word.length >= SHORTEST || word.startsWith('#')) add(word)
        const parts = word.split(/[_./-]+/)
        if (parts.length > 1) for (const each of parts) if (each.length >= SHORTEST) add(each)
        continue
      }
      const letters = [...part]
      if (letters.length <= GRAM) add(part)
      for (let at = 0; at + GRAM < letters.length + 1 && letters.length > GRAM; at++)
        add(letters.slice(at, at + GRAM).join(''))
    }
  }
  return words
}

/** The numbers in what a task is called, like of a part, a pull request or a version. */
const numbersIn = (name: string): string[] => name.normalize('NFKC').match(/\p{N}+(?:[.]\p{N}+)*/gu) ?? []

/** Whether two names give other numbers: "Part 1" and "Part 2" are two pieces of work, however alike they are told. */
export function numbersOther(one: string, other: string): boolean {
  const [numbers, theirs] = [numbersIn(one), numbersIn(other)]
  return numbers.length > 0 && theirs.length > 0 && !numbers.some((number) => theirs.includes(number))
}

/** How alike two texts are, from 0 to 1, where a word counts by its `weight`. */
function alike(one: Map<string, number>, other: Map<string, number>, weight: (word: string) => number): number {
  const size = (words: Map<string, number>) =>
    Math.sqrt([...words].reduce((sum, [word, times]) => sum + ((1 + Math.log(times)) * weight(word)) ** 2, 0))
  let both = 0
  for (const [word, times] of one) {
    const there = other.get(word)
    if (there) both += (1 + Math.log(times)) * (1 + Math.log(there)) * weight(word) ** 2
  }
  return both === 0 ? 0 : both / (size(one) * size(other))
}

/** How much of some words stands in others, from 0 to 1. */
function standsIn(words: Map<string, number>, other: Map<string, number>, weight: (word: string) => number): number {
  let all = 0
  let there = 0
  for (const word of words.keys()) {
    all += weight(word)
    if (other.has(word)) there += weight(word)
  }
  return all === 0 ? 0 : there / all
}

/**
 * Those of `others` that look like the same work as `work`, the most alike first, at most `most`. How rare a word is
 * comes from all of them together.
 */
export function sameWork<T extends Work>(work: Work, others: readonly T[], most = 3): T[] {
  const [mine, ...theirs] = [work, ...others].map(({ name, text }) => ({
    name: wordsOf(name),
    text: wordsOf(`${name}\n${text}`),
  }))
  if (!mine) return []
  const seen = new Map<string, number>()
  for (const { text } of [mine, ...theirs]) for (const word of text.keys()) seen.set(word, (seen.get(word) ?? 0) + 1)
  const all = theirs.length + 1
  // What stands in each of several, like the rules with which every task begins, is about none of them.
  const isEverywhere = (word: string) => all > 2 && seen.get(word) === all
  const weight = (word: string) => (isEverywhere(word) ? 0.1 : Math.log(1 + all / (seen.get(word) ?? 1)))
  return others
    .map((one, at) => {
      const its = theirs[at]
      if (!its || numbersOther(work.name, one.name)) return { one, is: 0 }
      const text = alike(mine.text, its.text, weight)
      const name = text >= TEXT_NEAR ? alike(mine.name, its.name, weight) : 0
      const isShort = mine.text.size <= SHORT && its.text.size <= SHORT
      if (!isShort) return { one, is: Math.max(text / TEXT_ALIKE, name / NAME_ALIKE) }
      const called = Math.min(standsIn(mine.name, its.text, weight), standsIn(its.name, mine.text, weight))
      return { one, is: Math.max(text / SHORT_ALIKE, name / NAME_ALIKE, called / CALLED) }
    })
    .filter(({ is }) => is >= 1)
    .toSorted((a, b) => b.is - a.is)
    .slice(0, most)
    .map(({ one }) => one)
}
