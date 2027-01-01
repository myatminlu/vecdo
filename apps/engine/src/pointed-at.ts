import type { Attachment, Quote } from '@vecdo/protocol'
import { isPicture } from './attachments.ts'
import type { Pictured } from './checker.ts'
import { repositoryOf } from './github.ts'
import { BLANKS, DIGITS, endOf, folded, inOneForm, lettersOf, partsBetween } from './letters.ts'
import { withoutSecrets } from './masking.ts'
import { namesPull } from './pull-numbers.ts'
import { repositoryNamed } from './remotes.ts'
import { wholeQuote } from './replies.ts'
import { saysName } from './step-names.ts'
import type { Store } from './store.ts'
import type { NamedPull } from './their-merges.ts'
import { clock } from './vecdo-bot-board.ts'
import { answeredFor, answersTo, asShown, quotedTo, type SaidLast, type Wrote, withoutTags } from './whose-words.ts'

// "Merge these" says what is done, and not with what. That stands in what they answered or replied to, or on a picture that
// they added, as the owner asked on 2027-01-01: who has four pull requests before them does not type the number of each. So
// what an agent wrote there, and what a picture shows, may say which ones they mean, and never that anything is to be done
// with them: that only their own words say, and the independent check reads both. What stands against an attack on it:
//
// - An agent names one there that they never saw. It counts as the app showed it, without a comment or the address behind
//   a link, and only where they had the time to read it, or replied to it.
// - The number is that of another repository. Where the addresses in the text have this number, one of them has to lead to
//   this very pull request.
// - It is one of somebody else, from a fork, or of a repository that is none of the project. Only words that name it
//   themselves ask for such a one, as before (`NamedPull.ours`).

/** Whether words name a repository, like shop of me/shop. */
export const namesRepository = (text: string, repo: string): boolean => saysName(text, repo.split('/').at(-1) ?? repo)

/** What ends an address in a text: a gap, or a sign that people and Markdown put around one. */
const AROUND = lettersOf([...BLANKS, ...'<>()[]{}"\'`“”‘’«»|\\,;၊။'].join(''))

/** The pull requests to which the addresses in a text lead, also one that is written like me/shop#12. */
export function pullsIn(text: string): { number: number; repository: string }[] {
  return partsBetween(text, AROUND).flatMap((part) => {
    const address = part.slice(Math.max(0, part.indexOf('http')))
    if (!address.startsWith('http')) return shortOf(part)
    if (!URL.canParse(address)) return []
    const { host, pathname } = new URL(address)
    const [, owner = '', name = '', kind, of = ''] = pathname.split('/')
    const number = of.slice(0, endOf(of, DIGITS))
    const repository = kind === 'pull' && number !== '' ? repositoryOf(`https://${host}/${owner}/${name}`) : null
    return repository === null ? [] : [{ number: Number(number), repository: repositoryNamed(repository) }]
  })
}

/** The pull request of a part like me/shop#12. */
function shortOf(part: string): { number: number; repository: string }[] {
  const at = part.indexOf('#')
  const [owner = '', name = '', ...more] = part.slice(0, Math.max(0, at)).split('/')
  const number = part.slice(at + 1, endOf(part, DIGITS, at + 1))
  if (at < 0 || owner === '' || name === '' || more.length > 0 || number === '') return []
  const repository = repositoryOf(`https://github.com/${owner}/${name}`)
  return repository === null ? [] : [{ number: Number(number), repository: repositoryNamed(repository) }]
}

/** The words of each link of Markdown in a text, with the address behind them. */
function linksIn(text: string): { words: string; address: string }[] {
  const links: { words: string; address: string }[] = []
  for (let at = text.indexOf(']('); at >= 0; at = text.indexOf('](', at + 2)) {
    const [from, line] = [text.lastIndexOf('[', at), text.lastIndexOf('\n', at)]
    const end = text.indexOf(')', at)
    if (from > line && end > at) links.push({ words: text.slice(from + 1, at), address: text.slice(at + 2, end) })
  }
  return links
}

/** A text without its comments and tags, which the app does not show. The address behind a link is still there. */
const withoutHidden = (text: string): string =>
  withoutTags(
    text
      .split('<!--')
      .map((part, n) => (n === 0 ? part : part.includes('-->') ? part.slice(part.indexOf('-->') + 3) : ''))
      .join(' '),
  )

/**
 * Whether a text that they had read names a pull request of theirs, so that "merge these" may mean that one too. `null`: it
 * does not, or it may be another one of the same number. `isLinked`: its address stands there where they see it, or behind
 * words with its number, which says whose it is. One behind other words, or that the app does not show, says nothing to them.
 */
export function namesOurs(text: string, { number, repo, ours }: NamedPull): { isLinked: boolean } | null {
  const shown = asShown(text)
  if (ours === undefined || !namesPull(shown, number)) return null
  const all = withoutHidden(text)
  const isOne = (some: string) =>
    pullsIn(some).some((one) => one.number === number && one.repository === repositoryNamed(ours))
  const isAny = pullsIn(all).some((one) => one.number === number)
  if (isAny ? !isOne(all) : repo !== null && !namesRepository(shown, repo)) return null
  return {
    isLinked: isOne(shown) || linksIn(all).some(({ words, address }) => namesPull(words, number) && isOne(address)),
  }
}

/** A message of the user in a chat, by its place there. */
export interface Place {
  chatId: string
  seq: number
}

/** Whether a part of a text speaks of what would be done. */
export type Names = (part: string) => boolean

/** How much a check reads of what words of the user answer, and of each thing that was said before. */
const MOST = 6_000
export const MOST_BEFORE = 1_200
/** How long a part of a line is where that is a long one, and how much of it stands in the next part as well. */
const PIECE = 400
const OVERLAP = 40

/**
 * What a check reads of a text that words of the user answer: all of it, or of a long one the beginning, which says what it
 * is about, the end, where it asks, and what of the rest `names` what would be done, with "…" where something is left out.
 */
export function mostOf(text: string, names: Names = () => false, most = MOST): string {
  if (text.length <= most) return text
  const quarter = Math.floor(most / 4)
  const between = text.slice(quarter, -2 * quarter)
  let room = quarter
  const those = between.split('\n').flatMap((line) => {
    const pieces: string[] = []
    for (let at = 0; room > 0 && at < line.length; at += PIECE - OVERLAP) {
      const piece = line.slice(at, at + PIECE)
      if (!names(piece)) continue
      pieces.push(piece)
      room -= piece.length
    }
    return pieces
  })
  return [text.slice(0, quarter), ...those, text.slice(-2 * quarter)].join('\n…\n')
}

/** What the check is told where it reads only a part of that. */
const ONLY_PARTS =
  'What stands under ANSWERED is long, so only parts of it are there: “…” stands for what was left out.'

/** What a message of the user answers (`answersTo`), of what they replied to all of it. `isQuote`: with Reply. */
export function textBefore(
  store: Pick<Store, 'quoteAt' | 'wroteBefore' | 'waitedAt' | 'eventAt' | 'eventsOf' | 'quoted'>,
  message: Place & { at: number },
): (SaidLast & { chatId: string; isQuote: boolean }) | null {
  const said = answersTo(store, message)
  const quote = said?.text === undefined ? null : store.quoteAt(message.chatId, message.seq)
  if (!said || !quote) return said && { ...said, isQuote: false }
  return { ...said, text: wholeQuote(store, message.chatId, quote), isQuote: true }
}

/** What the check reads of what words of the user (`own`) answer, and what it is told of that. `all`: nothing left out. */
export function answeredBy(
  said: SaidLast | null,
  own: string,
  names: Names,
): { text: string | null; all: string | null; facts: string[] } {
  const { text, facts } = answeredFor(said, own)
  const all = text === null ? '' : withoutSecrets(text).trim()
  const read = mostOf(all, names)
  return { text: read || null, all: all || null, facts: read === all ? facts : [...facts, ONLY_PARTS] }
}

/** Who wrote what a message of the user replied to, where that was no agent. */
const WROTE: Partial<Record<Quote['who'], string>> = { user: 'they wrote before', vecdo: 'Vecdo, the app, wrote' }

/** What stands before a message of the user for a check: the text to which it is a reply, which shows what it is about. */
export function toThis({ who, text }: Pick<Quote, 'who' | 'text'>, names?: Names): string {
  const shown = withoutSecrets(who === 'user' ? text : asShown(text))
  const said = quotedTo(mostOf(shown, names, MOST_BEFORE), 2 * MOST_BEFORE)
  return said && `[to this, which ${WROTE[who] ?? 'an agent wrote'}: “${said}”] `
}

/** The same by the place of the message. Nothing where it is no reply, or one to steps that Vecdo showed (left-steps.ts). */
export function repliedTo(
  store: Pick<Store, 'quoteAt' | 'eventAt' | 'eventsOf' | 'quoted'>,
  { chatId, seq }: Place,
  names?: Names,
): string {
  const quote = store.quoteAt(chatId, seq)
  return quote && !quote.steps ? toThis({ who: quote.who, text: wholeQuote(store, chatId, quote) }, names) : ''
}

/** So many messages are told that were written last before one of theirs, and so many older ones that speak of the same. */
const LAST = 4
const OLDER = 3
/** How many of a chat are looked at for that. */
const LOOKED_AT = 60

const SPEAKERS: Record<Wrote['by'], string> = {
  agent: 'the assistant',
  user: 'the owner',
  phone: 'the owner, on their phone',
}

/** What somebody said there: no question of its own, no card, and nothing that Vecdo showed. */
const isSaid = ({ asked, steps, left, text }: Wrote): boolean => !asked && !steps && !left && text.trim() !== ''

/** What the app shows of it. */
const seenOf = ({ by, text }: Wrote): string => (by === 'agent' ? asShown(text) : text)

/**
 * What agents wrote in a chat before a message of the user, the newest first, among so many last messages as a check is
 * always told (`saidBefore`): a list may stand before a short note that came after it.
 */
export function wroteLast(store: Pick<Store, 'wroteBefore'>, { chatId, seq }: Place): Wrote[] {
  const last = store.wroteBefore(chatId, seq).slice(-LOOKED_AT).filter(isSaid).slice(-LAST)
  return last.filter(({ by }) => by === 'agent').toReversed()
}

/** In the brackets stands who wrote it, which no text of somebody says itself. */
const withoutBrackets = (text: string): string => text.replaceAll('[', '(').replaceAll(']', ')')

/**
 * What was said in a chat before a message of the user, the oldest first. Their words may point further back than to what
 * they answer, like to what was offered an hour ago, with other messages between. It asks for nothing. `elsewhere`: the
 * places of what the check reads apart from that.
 */
export function saidBefore(
  store: Pick<Store, 'wroteBefore' | 'quoted'>,
  { chatId, seq }: Place,
  { names, elsewhere }: { names: Names; elsewhere: readonly number[] },
): string {
  const wrote = store.wroteBefore(chatId, seq).slice(-LOOKED_AT)
  const all = wrote.filter((one, n) => {
    // What an agent wrote goes on until the next message, so a place of it is anywhere up to that.
    const next = wrote[n + 1]?.seq ?? seq
    return isSaid(one) && !elsewhere.some((at) => at >= one.seq && at < next)
  })
  const older = all.slice(0, -LAST).filter((one) => names(seenOf(one)))
  return [...older.slice(-OLDER), ...all.slice(-LAST)]
    .map((one) => {
      const said = withoutBrackets(withoutSecrets(store.quoted(chatId, seenOf(one))).trim())
      const when = one.at === undefined ? '' : `, ${clock(one.at)}`
      return `[${SPEAKERS[one.by]}${when}] ${mostOf(said, names, MOST_BEFORE)}`
    })
    .join('\n\n')
}

/** What Markdown and people put around words, beside which they read the same. */
const MARKS = lettersOf('*`"\'“”‘’«»')
/** What stands before a line of a list, and what may end one. */
const OF_LIST = lettersOf('-+• \t')
const ENDS = lettersOf('.။၊ ')
/** A text as it reads, for what has to be the very same: each sign counts, like the point in 1.5 or in ./build. */
const asItReads = (text: string): string =>
  partsBetween([...folded(inOneForm(text))].filter((sign) => !MARKS.has(sign)).join(''), BLANKS).join(' ')
const asLine = (line: string): string => {
  const read = asItReads(line)
  let until = read.length
  while (until > 0 && ENDS.has(read[until - 1] ?? '')) until--
  return read.slice(endOf(read, OF_LIST), until)
}

/**
 * Whether the user had read just what is written for them (`lines`), for a check, which cannot find that in long texts: who
 * agrees to one text agrees to no other. `answered`: what they said yes to, where they wrote nothing else.
 */
export function readAlready(
  store: Pick<Store, 'wroteBefore'>,
  { chatId, seq }: Place,
  { lines, answered }: { lines: readonly string[]; answered?: string | null },
): string[] {
  const all = lines.map(asLine).filter(Boolean)
  if (all.length === 0) return []
  const hasAll = (text: string) => {
    const said = asItReads(text)
    return all.every((line) => said.includes(line))
  }
  const wrote = answered === undefined ? store.wroteBefore(chatId, seq).slice(-LOOKED_AT).filter(isSaid) : []
  const found = wrote.findLast((one) => hasAll(seenOf(one)))
  const when = found?.at === undefined ? '' : ` at ${clock(found.at)}`
  if (found) return [`All that it adds stands word for word in what ${SPEAKERS[found.by]} wrote there${when}.`]
  return [
    hasAll(answered ?? '')
      ? 'All that it adds stands word for word in what they answered.'
      : 'What it adds stands word for word in nothing that they had read there, so this is another text. Where they only agreed to what the assistant had offered, this has to say the same and no more.',
  ]
}

/** The pictures that came with a message of the user, each with when that was. */
export const picturesOf = ({
  at,
  attachments = [],
}: {
  at: number
  attachments?: Attachment[] | undefined
}): Pictured[] => attachments.filter(isPicture).map((file) => ({ at, file }))
