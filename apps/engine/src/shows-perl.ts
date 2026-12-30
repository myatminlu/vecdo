// Code of perl that only changes the text that it gets, and prints it, like perl -0pe 's/<[^>]+>/ /g'. Perl puts the
// value of a variable into a pattern and into a text, and runs what stands in the [ ] or { } after it: only $1 and the
// like are known to run nothing. What is not known here counts as code that may do anything.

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
