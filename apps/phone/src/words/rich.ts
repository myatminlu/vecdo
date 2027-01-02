// What an agent writes, in the little of Markdown that a chat needs. It goes through a text once, so that none keeps the
// phone busy, and what it does not know it leaves as it was written. No picture is loaded and nothing in it runs.

export interface Run {
  text: string
  strong?: boolean
  code?: boolean
  /** An address of the web. Nothing else is a link here. */
  link?: string
}
type Block =
  | { kind: 'text' | 'title' | 'quote'; runs: Run[] }
  /** `mark`: what stands before it, like "•" or "2.". */
  | { kind: 'item'; mark: string; deep: number; runs: Run[] }
  | { kind: 'code'; text: string }

const WORD = /[\p{L}\p{M}\p{N}_]/u
const isWord = (letter: string | undefined) => letter !== undefined && WORD.test(letter)

/** No page that somebody means has a longer address. */
const LONGEST = 2_000
/**
 * Where an address of the web leads: always the host that the browser goes to as well. `null`: it is no link, because it
 * is none of the web, or it has signs that nobody sees, something before its host, or a host in letters that look like
 * others.
 */
export function hostOf(address: string): string | null {
  if (address.length > LONGEST || /\p{C}/u.test(address)) return null
  return /^https?:\/\/([a-z\d.-]+(?::\d+)?)(?:[/?#]|$)/i.exec(address)?.[1] ?? null
}

/** What ends a sentence and not an address. */
const AFTER = `.,;:!?'")]}။၊`
/** Without those of `signs` that stand at its end. A pattern would look at a long row of them again and again. */
function withoutEnd(text: string, signs: string): string {
  let end = text.length
  while (end > 0 && signs.includes(text[end - 1] as string)) end -= 1
  return text.slice(0, end)
}

/** For each "(" the ")" that closes it in the same line, because an address may have some of its own. */
function pairsOf(text: string): Map<number, number> {
  const pairs = new Map<number, number>()
  let open: number[] = []
  for (let at = 0; at < text.length; at += 1) {
    const letter = text[at]
    if (letter === '\n') open = []
    else if (letter === '(') open.push(at)
    else if (letter === ')') {
      const from = open.pop()
      if (from !== undefined) pairs.set(from, at)
    }
  }
  return pairs
}

export function runsOf(text: string, strong = false): Run[] {
  const runs: Run[] = []
  let pairs: Map<number, number> | null = null
  /** The signs of which none comes any more, so that none is looked for twice. */
  const over = new Set<string>()
  let plain = ''
  let at = 0

  const add = (run: Run) => {
    if (plain) runs.push({ text: plain, ...(strong && { strong }) })
    plain = ''
    if (run.text) runs.push(run)
  }
  const find = (sign: string, from: number) => {
    if (over.has(sign)) return -1
    const found = text.indexOf(sign, from)
    if (found < 0) over.add(sign)
    return found
  }

  while (at < text.length) {
    const letter = text[at] as string
    if (letter === '\\' && /[!-/:-@[-`{-~]/.test(text[at + 1] ?? '')) {
      plain += text[at + 1]
      at += 2
      continue
    }
    if (letter === '`') {
      let sign = '`'
      while (text[at + sign.length] === '`') sign += '`'
      const end = find(sign, at + sign.length)
      if (end > 0) {
        add({ text: text.slice(at + sign.length, end).trim(), code: true, ...(strong && { strong }) })
        at = end + sign.length
      } else {
        plain += sign
        at += sign.length
      }
      continue
    }
    const double = text.startsWith('**', at)
      ? '**'
      : text.startsWith('__', at)
        ? '__'
        : text.startsWith('~~', at)
          ? '~~'
          : null
    if (double) {
      const end = find(double, at + 2)
      if (end > at + 2 && text[at + 2] !== ' ') {
        const inside = runsOf(text.slice(at + 2, end), strong || double !== '~~')
        add({ text: '' })
        runs.push(...inside)
        at = end + 2
      } else {
        plain += double
        at += 2
      }
      continue
    }
    if ((letter === '*' || letter === '_') && !isWord(text[at - 1]) && (text[at + 1] ?? ' ') !== ' ') {
      const end = find(letter, at + 1)
      // Burmese has no slanted letters, so what would be slanted only loses its signs.
      if (end > at + 1 && !isWord(text[end + 1]) && text[end - 1] !== ' ') {
        const inside = runsOf(text.slice(at + 1, end), strong)
        add({ text: '' })
        runs.push(...inside)
        at = end + 1
        continue
      }
    }
    if (letter === '[' || (letter === '!' && text[at + 1] === '[')) {
      const from = letter === '!' ? at + 2 : at + 1
      const middle = find('](', from)
      if (middle > 0) pairs ??= pairsOf(text)
      const end = pairs?.get(middle + 1)
      if (end !== undefined && !text.slice(from, middle).includes('\n')) {
        const address = text.slice(middle + 2, end).split(/\s/)[0] ?? ''
        const name = text.slice(from, middle).replace(/[`*]/g, '')
        if (letter === '[' && hostOf(address) !== null)
          add({ text: name || address, link: address, ...(strong && { strong }) })
        else plain += name
        at = end + 1
        continue
      }
    }
    if (
      letter === 'h' &&
      !isWord(text[at - 1]) &&
      (text.startsWith('https://', at) || text.startsWith('http://', at))
    ) {
      let end = at
      while (end < text.length && !/[\s<>"`|\p{C}]/u.test(text[end] as string)) end += 1
      const address = withoutEnd(text.slice(at, end), AFTER)
      if (hostOf(address) !== null) add({ text: address, link: address, ...(strong && { strong }) })
      else plain += address
      at += address.length
      continue
    }
    plain += letter
    at += 1
  }
  add({ text: '' })
  return runs
}

/** A line that only draws a line, like "---". */
const isRule = (line: string) => /^([-*_])\1{2,}$/.test(line.replaceAll(' ', ''))
const isBetween = (line: string) => /^[|:\- ]+$/.test(line) && line.includes('-')

export function blocksOf(text: string): Block[] {
  const blocks: Block[] = []
  let words: string[] = []
  const flush = () => {
    if (words.length > 0) blocks.push({ kind: 'text', runs: runsOf(words.join('\n')) })
    words = []
  }
  const lines = text.replaceAll('\r\n', '\n').split('\n')
  for (let n = 0; n < lines.length; n += 1) {
    const whole = lines[n] as string
    const line = whole.trim()
    if (line.startsWith('```')) {
      flush()
      const from = n + 1
      n = from
      while (n < lines.length && !(lines[n] as string).trim().startsWith('```')) n += 1
      blocks.push({ kind: 'code', text: lines.slice(from, n).join('\n') })
      continue
    }
    const title = /^#{1,6} +(.*)$/.exec(line)
    const item = /^([-*+]|\d{1,3}[.)]) +(.*)$/.exec(line)
    if (line === '' || isRule(line)) flush()
    else if (title) {
      flush()
      blocks.push({ kind: 'title', runs: runsOf(withoutEnd(title[1] ?? '', ' #')) })
    } else if (item) {
      flush()
      const [, sign = '', rest = ''] = item
      const box = /^\[([ xX])\] +(.*)$/.exec(rest)
      const mark = box ? (box[1] === ' ' ? '○' : '✓') : /\d/.test(sign) ? `${Number.parseInt(sign, 10)}.` : '•'
      const deep = Math.min(3, Math.floor((whole.length - whole.trimStart().length) / 2))
      blocks.push({ kind: 'item', mark, deep, runs: runsOf(box?.[2] ?? rest) })
    } else if (line.startsWith('>')) {
      flush()
      blocks.push({ kind: 'quote', runs: runsOf(line.replace(/^[> ]+/, '')) })
    } else if (line.startsWith('|')) {
      // A phone is too narrow for a table, so each of its rows is a line.
      if (isBetween(line)) continue
      const cells = line.split('|').map((cell) => cell.trim())
      words.push(cells.filter(Boolean).join(' · '))
    } else words.push(line)
  }
  flush()
  return blocks
}
