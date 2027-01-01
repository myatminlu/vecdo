// Code of perl that only changes the text that it gets, and prints it, like perl -0pe 's/<[^>]+>/ /g'. Perl puts the
// value of a variable into a pattern and into a text, and runs what stands in the [ ] or { } after it: only $1 and the
// like are known to run nothing. What is not known here counts as code that may do anything.

import { BLANKS, endOf, lettersOf, NAME, placesWith } from './letters.ts'

/** After a $ in a pattern: it is the end of a line there, and no variable. */
const ENDS_LINE = /^(?:[)|]|$)/
/** After a $ in a text: a variable without a place in it. */
const VALUE = /^(?:\d+|[&._])(?![\w[{-])/
const NOTHING = /^(?!)/

/** Where a text of perl ends that begins at `at`, `-1` where it does not end, or where something in it may run. */
function endOfText(code: string, at: number, open: string, value: RegExp): number {
  const end = open === '{' ? '}' : open
  let depth = 0
  for (let n = at; n < code.length; n++) {
    const letter = code[n]
    if (letter === '\\') n++
    else if (letter === end && depth === 0) return n
    else if (letter === end) depth--
    else if (letter === open) depth++
    else if (letter === '$' && !value.test(code.slice(n + 1)) && code[n + 1] !== end) return -1
    else if (letter === '@' && /^[\w{$:]/.test(code[n + 1] ?? '')) return -1
  }
  return -1
}

/** The rest of the code after s/…/…/g, tr/a/b/ or y/a/b/, `null` where it is none of these. */
function afterChange(code: string): string | null {
  const [begin, kind, open = ''] = /^(s|tr|y)([/|#,:!~%{])/.exec(code) ?? []
  if (!begin) return null
  const first = endOfText(code, begin.length, open, kind === 's' ? ENDS_LINE : NOTHING)
  if (first < 0) return null
  const next = open === '{' ? /^\s*\{/.exec(code.slice(first + 1))?.[0].length : 0
  if (next === undefined) return null
  const second = endOfText(code, first + 1 + next, open, kind === 's' ? VALUE : NOTHING)
  // Not with e, which runs what it puts in.
  return second < 0 ? null : code.slice(second + 1).replace(kind === 's' ? /^[gimsx]*/ : /^[cds]*/, '')
}

/** The rest of the code after print "…", `null` where it is no such thing. */
function afterPrint(code: string): string | null {
  const [begin] = /^print\b\s*/.exec(code) ?? []
  if (begin === undefined) return null
  const rest = code.slice(begin.length)
  if (!rest.startsWith('"')) return rest
  const end = endOfText(rest, 1, '"', VALUE)
  return end < 0 ? null : rest.slice(end + 1)
}

/** The same after if /…/, unless /…/ or if $. > 3 that follow it, `null` where Vecdo does not know what is asked. */
function afterCondition(code: string): string | null {
  const [when] = /^\s*(?:if|unless|while)\s+/.exec(code) ?? []
  if (when === undefined) return code
  let rest = code.slice(when.length)
  const lines = /^\$\.\s*(?:==|[<>]=?)\s*\d+(?:\s*(?:&&|and)\s*\$\.\s*(?:==|[<>]=?)\s*\d+)?/.exec(rest)?.[0]
  if (lines !== undefined) return rest.slice(lines.length)
  // One pattern, or from one to another.
  for (let first = true; ; first = false) {
    const [begin] = (first ? /^(?:!\s*)?\// : /^\s*\.\.\.?\s*(?:!\s*)?\//).exec(rest) ?? []
    if (begin === undefined) return first ? null : rest
    const end = endOfText(rest, begin.length, '/', ENDS_LINE)
    if (end < 0) return null
    rest = rest.slice(end + 1).replace(/^[gimsx]*/, '')
  }
}

/** Words by which perl starts a program, opens one in the place of a file, loads a module or reaches another computer. */
const MAY_START = new Set(
  'system exec qx readpipe open pipe syscall socket connect require use no CORE goto'.split(' '),
)
/** And these two with a text or a name behind them, but not with a block, whose words stand there too. */
const TAKES_BLOCK = new Set(['do', 'eval'])
/** What perl calls by a name that the code makes, like &{"…"}(…) and $name->(…). */
const CALLS_BY_NAME = ['&{', '&$', '&"', "&'", '*{', '->(', '->$', '->&']
/** The letters that may stand behind s/…/…/: two e among them run what the change gives as code once more. */
const FLAGS = lettersOf('msixpodualngcre')

/**
 * Whether code of perl surely starts no program and loads none, whatever else it does, like while (/…/g) { print "$1\n" }.
 * It goes by the words of the code wherever these stand, also in a text or a pattern, because what stands between two
 * of its quotes may be code too.
 */
export function perlStartsNothing(code: string): boolean {
  if (code.includes('`') || CALLS_BY_NAME.some((sign) => code.includes(sign))) return false
  for (let at = 0; at < code.length; at++) {
    if (!NAME.has(code[at] ?? '')) continue
    const end = endOf(code, NAME, at)
    const word = code.slice(at, end)
    const before = code[at - 1] ?? ' '
    const next = code[endOf(code, BLANKS, end)]
    if (MAY_START.has(word) || (TAKES_BLOCK.has(word) && next !== '{')) return false
    // Files that the code names itself, where one that ends with | is a program.
    if (word === 'ARGV' && (before !== '$' || next === '[')) return false
    const isBehindPattern = !BLANKS.has(before)
    if (isBehindPattern && endOf(word, FLAGS) === word.length && [...placesWith(word, 'e')].length > 1) return false
    at = end
  }
  return true
}

export function perlShows(code: string): boolean {
  // What a pattern itself runs, like (?{ … }).
  if (/\(\?\??p?\{|\(\*\{/.test(code)) return false
  let rest = code.trim()
  while (rest !== '') {
    const done = afterChange(rest) ?? afterPrint(rest)
    const after = done === null ? null : afterCondition(done)
    if (after === null || !/^\s*(?:;|$)/.test(after)) return false
    rest = after.replace(/^[\s;]+/, '')
  }
  return true
}
