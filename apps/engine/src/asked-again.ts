// Whether an agent asks once more what it asked before, for the Decider, which must not answer the same thing again and
// again, as the owner asked on 2026-12-27: on that day it answered three questions that only they decide five times in
// five minutes, each time with a new turn in which there was nothing to do.
//
// The engine takes for the same only what is plainly the same: the same point of the status of the agent, the same words,
// or the same names and numbers with nearly the same words around them, like "0.3 ကို main ပေါ် တင်မလား" and "0.3 ကို main ပေါ်
// တင်ခွင့်ပြုမလား". What is said in quite other words the Decider says itself (`again` in instructions.ts). To take a new
// question for an old one does less harm than the other way round: it stays with the user and is never taken as allowed.

/** What an agent asked: in the words of the Decider, and as the point of its status that it is. */
export interface Asked {
  ask: string
  point?: string | null | undefined
}

const plain = (text: string): string =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '')

/** Names, words and numbers in Latin letters, like #12, dev or 0.3. */
const NAMES = /[\p{Script=Latin}\p{N}]+(?:[._/-][\p{Script=Latin}\p{N}]+)*/gu
const namesIn = (text: string): Set<string> => new Set(text.normalize('NFKC').toLowerCase().match(NAMES) ?? [])

/** Every three letters that stand beside each other in what is not in Latin letters, as often as they do. */
function threesIn(text: string): string[] {
  const letters = [...plain(text.replace(NAMES, ' '))]
  return letters.slice(2).map((letter, n) => `${letters[n]}${letters[n + 1]}${letter}`)
}

/** How many of them two lists have in common. */
function inCommon(one: string[], other: string[]): number {
  const rest = [...other]
  return one.filter((three) => {
    const at = rest.indexOf(three)
    if (at >= 0) rest.splice(at, 1)
    return at >= 0
  }).length
}

/**
 * From here on what stands around the same names is the same: nearly all of the shorter one is in the longer one, which
 * says little more. "တင်မလား" (upload it?) and "ဖျက်မလား" (delete it?) with the same words before them are below it.
 */
const OF_SHORTER = 0.8
const OF_BOTH = 0.6

export function isSameAsk(one: Asked, other: Asked): boolean {
  const same = (a: string, b: string) => a !== '' && a === b
  if (same(plain(one.point ?? ''), plain(other.point ?? '')) || same(plain(one.ask), plain(other.ask))) return true
  const [names, others] = [namesIn(one.ask), namesIn(other.ask)]
  if (names.size !== others.size || [...names].some((name) => !others.has(name))) return false
  const [threes, theirs] = [threesIn(one.ask), threesIn(other.ask)]
  const [shorter, both] = [Math.min(threes.length, theirs.length), threes.length + theirs.length]
  if (both === 0) return names.size > 0
  const shared = inCommon(threes, theirs)
  return shared >= OF_SHORTER * shorter && 2 * shared >= OF_BOTH * both && shorter > 0
}
