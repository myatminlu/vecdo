import {
  type BotMemory,
  MOST_QUOTED,
  type NoteEntry,
  type NoteGoal,
  type NoteKind,
  type NoteLately,
  type NoteSaid,
  type Params,
  type Project,
  RequestError,
} from '@vecdo/protocol'
import type { BotNotes, Lately, Standing, StandingEntry } from './bot-notes.ts'
import { HEADING, isNear, linesOf, pairsIn, plain, SIGN, sharedBy, UNKNOWN } from './note-entries.ts'
import { quoteFor } from './replies.ts'
import type { Store } from './store.ts'
import { readStep, timeIn } from './todo-marks.ts'
import { clock } from './vecdo-bot-board.ts'
import { inLine } from './vecdo-bot-lines.ts'

// All that Vecdo Bot remembers as the user sees it, as the owner chose on 2027-01-02: not one long text, but entry by entry
// in kinds, each with when it was noted and after which words of theirs, and each of them can be changed and forgotten.
//
// What an entry says is the bot's, and a page or a task may have had it write that down. So nothing here goes by its words
// but how it is shown: whose words stand behind it, and when, the engine knows from what it kept itself (bot-notes.ts) and
// from its database. Of an entry from before that, only the time that stands in front of it says where to look, and then
// the message of the user that was written at that minute stands there as they wrote it, for them to compare. The kinds come
// from the headings of the bot, whole and never by a part of one, and allow nothing either.

/** Under which headings the two kinds stand that every memory has. The first is the one that Vecdo makes itself. */
const DECIDED = [
  ...['The owner decided', 'What the owner decided', 'Decided by the owner', 'Decisions of the owner'],
  ...["The owner's decisions", 'Owner decisions', 'Decisions', 'What the owner likes and decided'],
  ...['ပိုင်ရှင် ဆုံးဖြတ်ထားတာ', 'ပိုင်ရှင် ဆုံးဖြတ်ထားတာတွေ', 'ပိုင်ရှင် ဆုံးဖြတ်ထားတာများ', 'ပိုင်ရှင် ဆုံးဖြတ်ချက်'],
  ...['ပိုင်ရှင် ဆုံးဖြတ်ချက်တွေ', 'ပိုင်ရှင် ဆုံးဖြတ်ချက်များ', 'ပိုင်ရှင်ရဲ့ ဆုံးဖြတ်ချက်များ', 'ဆုံးဖြတ်ချက်', 'ဆုံးဖြတ်ချက်များ'],
]
const FACTS = ['Facts', 'Known facts', 'What is so', 'အချက်အလက်', 'အချက်အလက်တွေ', 'အချက်အလက်များ']
const isOneOf = (titles: readonly string[]) => {
  const all = new Set(titles.map(plain))
  return (title: string) => all.has(plain(title))
}
const isDecided = isOneOf(DECIDED)
const isFact = isOneOf(FACTS)

const NAMES = { orders: 'Your orders', decided: 'You decided', facts: 'Facts', todo: 'Todo list', plans: 'Plans' }
/** What stands above the first heading of a memory. */
const NO_HEADING = 'Everything else'

const MINUTE = 60_000
/** The bot rounds the minute of a message, or says "about". */
const ABOUT = 3 * MINUTE

/** The project that a heading names, by all of its name or its id: alone, or in brackets behind what the bot calls it. */
function projectIn(title: string, projects: readonly Project[]): Project | null {
  for (const part of title.split(/[(),:;·]/)) {
    const name = part.trim().replace(/^project /i, '')
    if (!name) continue
    const named = projects.filter((one) => plain(one.name) === plain(name) || one.id === name)
    if (named.length === 1) return named[0] ?? null
  }
  return null
}

/** An entry in its parts. `sign`: how its first line begins. `front`: the time there. `tail`: what a step has behind it. */
interface Parts {
  sign: string
  front: { at: number; isDay: boolean } | null
  words: string
  tail: string
}

const DAY = '\\d{4}-\\d{2}-\\d{2}'
const TIME = '\\d{1,2}:\\d{2}(?: ?[ap]\\.?m\\.?)?'
/** A time at the beginning of an entry, in the few forms in which the bot writes one. Anything else stays words. */
const FRONT = new RegExp(`^(${DAY})(?: ~?(${TIME})| \\((${TIME})[^()\\n]{0,24}\\))?(?::| [–—-]) `, 'i')

function partsOf(isStep: boolean, text: string): Parts {
  const [first = '', ...further] = linesOf(text)
  const sign = SIGN.exec(first)?.[0] ?? ''
  const body = first.slice(sign.length)
  const wordsWith = (line: string) => [line, ...further.map((one) => one.replace(/^(?: {2}|\t)/, ''))].join('\n').trim()
  if (isStep) {
    const { plain: own } = readStep(body)
    // Where it has a link to its task in it, nobody can tell its words from that.
    return body.startsWith(own)
      ? { sign, front: null, words: wordsWith(own), tail: body.slice(own.length) }
      : { sign, front: null, words: wordsWith(body), tail: '' }
  }
  const [all = '', day = '', time = '', about = ''] = FRONT.exec(body) ?? []
  const said = time || about
  const found = all ? timeIn(said ? `${day} ${said.replace(/^(?=\d:)/, '0')}` : day) : null
  if (found?.is !== 'time') return { sign, front: null, words: wordsWith(body), tail: '' }
  return { sign, front: { at: found.at, isDay: found.day }, words: wordsWith(body.slice(all.length)), tail: '' }
}

/** An entry as the user typed its words, with the sign and the rest that it had, or those of a new one. */
function written(note: string, under: string, was: string | null, typed: string, now: number): string {
  const lines = linesOf(typed.replace(/\r\n?/g, '\n').trim())
    // A heading in the middle of an entry would end it.
    .map((line, at) => (at === 0 ? line : line.replace(/^\s*#{1,6}\s+/, '')))
  const [, signs] = HEADING.exec(was ?? '') ?? []
  if (signs) return `${signs} ${inLine(typed, 200)}`
  const isStep = note === 'todo'
  const { sign, front, tail } =
    was === null ? { sign: isStep ? '- [ ] ' : '- ', front: null, tail: '' } : partsOf(isStep, was)
  // The time in front says since when it is so, which for other words is now.
  const isDated = was === null ? note === 'memory' && isDecided(under) : front !== null
  const time = isDated ? `${front?.isDay ? clock(now).slice(0, 10) : clock(now)}: ` : ''
  const [first = '', ...further] = lines
  return [
    `${sign || (further.length > 0 ? '- ' : '')}${time}${first}${tail}`,
    ...further.map((line) => (line.trim() ? `  ${line}` : '')),
  ].join('\n')
}

/** What the user reads and changes of the notes of Vecdo Bot. */
export class BotMemories {
  readonly #store: Store
  readonly #notes: BotNotes
  readonly #now: () => number
  /** What was found of a message once: nobody writes it anew. */
  readonly #quotes = new Map<string, NoteSaid | null>()

  constructor(store: Store, notes: BotNotes, now: () => number) {
    this.#store = store
    this.#notes = notes
    this.#now = now
  }

  all(): BotMemory {
    const projects = this.#store.listProjects()
    const sections = this.#notes.standing('memory')
    const kinds = this.#kinds(sections, projects)
    return {
      rev: this.#notes.mark.rev,
      kinds: [this.#orders(), ...kinds],
      todo: this.#notes.standing('todo').map((one) => this.#goal(one)),
      plans: this.#plans(),
      lately: this.#notes.lately().map((one) => this.#lately(one, projects)),
    }
  }

  /** One entry of the memory, the todo list or the plans. Returns the ids that take it back. */
  change({ note, under, was, now }: Params<'bot.changeNote'>): string[] {
    if (note !== 'memory' && note !== 'todo' && !note.startsWith('plans/'))
      throw new RequestError('invalid', `There is no note "${inLine(note, 80)}"`)
    return this.#edit(note, { under, was, now })
  }

  order({ was, now }: Params<'bot.order'>): string[] {
    const has = ({ entries }: Standing) => entries.some(({ text }) => text === was)
    const under = this.#notes.standing('orders').find(has)?.title ?? ''
    return this.#edit('orders', { under, was, now })
  }

  #edit(note: string, { under, was, now }: Omit<Params<'bot.changeNote'>, 'note'>): string[] {
    if (now === null || note.startsWith('plans/')) return this.#notes.edit(note, { under, was, now })
    if (!now.trim()) throw new RequestError('invalid', 'Write something, or forget it.')
    // Nothing is new, so its time stays too.
    if (was !== null && partsOf(note === 'todo', was).words === now.trim()) return []
    return this.#notes.edit(note, { under, was, now: written(note, under, was, now, this.#now()) })
  }

  // ---- How it is shown ----

  #orders(): NoteKind {
    const entries = this.#notes
      .standing('orders')
      .flatMap((one) => one.entries.map((entry) => this.#entry(one.title, entry)))
    return { id: 'orders', is: 'orders', name: NAMES.orders, under: '', entries }
  }

  /** The kinds of the memory: what they decided, the facts, and then the rest in the order of its headings. */
  #kinds(sections: readonly Standing[], projects: readonly Project[]): NoteKind[] {
    const kinds = new Map<string, NoteKind>(
      (['decided', 'facts'] as const).map((is) => [
        is,
        { id: is, is, name: NAMES[is], under: (is === 'decided' ? DECIDED : FACTS)[0] ?? '', entries: [] },
      ]),
    )
    const made = new Set<string>()
    for (const { title, head, entries } of sections) {
      const its = kindOf(head ? title : null, projects)
      const kind = kinds.get(its.id) ?? { ...its, under: title, entries: [] }
      // The heading that stands there counts, and not the one that Vecdo would make.
      if (!made.has(its.id)) kind.under = title
      made.add(its.id)
      kind.entries.push(...entries.map((entry) => this.#entry(title, entry)))
      kinds.set(its.id, kind)
    }
    return [...kinds.values()].filter(({ is, entries }) => is === 'decided' || is === 'facts' || entries.length > 0)
  }

  #goal({ title, head, entries }: Standing): NoteGoal {
    return {
      goal: head && this.#entry('', head, true),
      steps: entries.map((entry) => {
        const box = /^\s*[-*]\s*\[([xX ])\]\s/.exec(entry.text)?.[1]
        return { ...this.#entry(title, entry, true), ticked: box === undefined ? null : box !== ' ' }
      }),
    }
  }

  #plans(): BotMemory['plans'] {
    const plans = this.#notes.list().filter(({ name }) => name.startsWith('plans/'))
    return plans
      .map(({ name, text, changedAt }) => ({ name, text, changed: changedAt }))
      .toSorted((a, b) => (b.changed ?? 0) - (a.changed ?? 0))
  }

  #entry(under: string, { text, from }: StandingEntry, isStep = false): NoteEntry {
    const { front, words } = partsOf(isStep, text)
    const { noted, changed, by, said } = from ?? UNKNOWN
    // What the bot wrote in front is the time of what it is about. It stands there once, as the time, where it is the same.
    const isSame = front !== null && [noted, changed].some((at) => at !== null && isNear(front, at))
    const isOwn = front !== null && noted === null && !isSame && front.at <= this.#now()
    return {
      ...{ under, text, changed, by },
      words: front === null || isSame || isOwn ? words : this.#allWords(text),
      noted: noted !== null ? { at: noted, isDay: false } : isOwn ? front : null,
      said: said ? this.#quote(said) : isOwn && !front.isDay ? this.#saidAt(front.at, text) : null,
    }
  }

  /** The same with the time that stands in front of it, where that says something of its own. */
  #allWords(text: string): string {
    const { sign } = partsOf(false, text)
    return linesOf(text.slice(sign.length))
      .map((line, at) => (at === 0 ? line : line.replace(/^(?: {2}|\t)/, '')))
      .join('\n')
      .trim()
  }

  #lately(one: Lately, projects: readonly Project[]): NoteLately {
    const { ids, at, byUser, note, under, steps } = one
    if (note.startsWith('plans/')) {
      const name = note.slice('plans/'.length)
      return {
        ...{ ids, at, byUser, note, steps },
        where: NAMES.plans,
        was: one.now === null ? name : null,
        now: one.now && name,
      }
    }
    const isStep = note === 'todo'
    const words = (text: string | null) => text && partsOf(isStep, text).words
    const where = isStep ? NAMES.todo : note === 'orders' ? NAMES.orders : kindOf(under || null, projects).name
    return { ...{ ids, at, byUser, note, steps, where }, was: words(one.was), now: words(one.now) }
  }

  // ---- The words of the user ----

  /** The message of theirs that the bot had before it, as the chat has it. `null`: it is gone, or none of theirs. */
  #quote({ chatId, seq }: { chatId: string; seq: number }): NoteSaid | null {
    const key = `${chatId} ${seq}`
    const known = this.#quotes.get(key)
    if (known !== undefined) return known
    const found = this.#find(chatId, seq)
    this.#quotes.set(key, found)
    return found
  }

  #find(chatId: string, seq: number): NoteSaid | null {
    try {
      const { who, at, text, cut } = quoteFor(this.#store, chatId, { seq })
      return who === 'user' ? { chatId, seq, at, text, ...(cut ? { cut } : {}) } : null
    } catch (error) {
      if (error instanceof RequestError) return null
      throw error
    }
  }

  /** What they wrote to the bot at the time that it put in front of an entry, before Vecdo kept which message it was. */
  #saidAt(at: number, entry: string): NoteSaid | null {
    const { chatId } = this.#store.getBot()
    if (!chatId) return null
    const key = `${chatId} at ${at} ${entry}`
    const known = this.#quotes.get(key)
    if (known !== undefined) return known
    const its = pairsIn(entry)
    const away = (one: { at: number }) => Math.max(0, at - one.at, one.at - (at + MINUTE - 1))
    const [best] = this.#store
      .ownerWordsBetween(chatId, at - ABOUT, at + MINUTE + ABOUT)
      .map((one) => ({ ...one, away: away(one), has: sharedBy(its, pairsIn(one.text.slice(0, MOST_QUOTED))) }))
      .toSorted((a, b) => a.away - b.away || b.has - a.has)
    const found = best ? this.#find(chatId, best.seq) : null
    this.#quotes.set(key, found)
    return found
  }
}

/** To which kind a heading of the memory belongs. `null`: there is none. */
function kindOf(title: string | null, projects: readonly Project[]): Pick<NoteKind, 'id' | 'is' | 'name'> {
  if (title === null) return { id: 'heading:', is: 'other', name: NO_HEADING }
  if (isDecided(title)) return { id: 'decided', is: 'decided', name: NAMES.decided }
  if (isFact(title)) return { id: 'facts', is: 'facts', name: NAMES.facts }
  const project = projectIn(title, projects)
  if (project) return { id: `project:${project.id}`, is: 'project', name: project.name }
  return { id: `heading:${plain(title)}`, is: 'other', name: inLine(title, 80) }
}
