import { type Ask, atTime, type Workspace } from '@vecdo/protocol'
import { asksLeft, noteSettled, standing, wordsOf } from './asks.ts'
import { type GitHub, repositoryOf } from './github.ts'
import type { KnownPull, Store } from './store.ts'
import { UNSEEN } from './vecdo-bot-lines.ts'

// A question that only asks whether a pull request goes in is settled when that one is merged or closed, by whomever, as
// the owner asked on 2026-12-30: "Merge #368?" still stood on their list long after #368 was in the main branch.
//
// The words of an agent only choose which pull request is looked at. That it is over GitHub says, and nothing that an
// agent, a page or a file writes makes a question go away. What a question asks is told by a list of the words that such
// a question has, never by a list of what it may not have: with any other word in it, it stays, and so does one about what
// comes after the merge, like a release or a branch to delete. A question that stays too long can be put away, and one
// that went away by mistake would be lost. The history of its task says why it went.

/** How many pull requests GitHub is asked for in one look, beside those that the engine knows already. */
const MOST_ASKED = 10

const listed = (words: string): string[] => words.trim().split(/\s+/)

/** The English words of a question about a merge, whole. */
const WORDS = listed(`
  pr prs pull request requests github chat branch main master dev develop
  ci check checks test tests review build conflict conflicts nothing everything
  merge merged merging squash commit close closed leave open press click button
  it this that them these both all two three the a of in into to on
  with without by hand for or and so not no yes yet now today later
  is are be has have was ready green pass passed passes clean ok okay
  i me we you your yourself shall should can could may would will do
  want like let allow approve please go put wait when how if once after
`)
/** The same in Burmese, which has no spaces between its words. */
const BURMESE = listed(`
  ကို က နဲ့ နှင့် ပါ မှာ ထဲ သို့ ဆီ ပေါ် ရဲ့ တွေ ခု လည်း တော့ ပဲ ဦး အတိုင်း ဒီ ဒါ
  ကျွန်တော် ကျွန်မ သင် ခင်ဗျား ဆရာ ကိုယ်တိုင် တစ် နှစ် သုံး လုံး စလုံး အားလုံး အကုန် အခု ယခု ဒီနေ့
  ချက်ချင်း ခါ တည်း အရင် နောက် သေး လုပ် ပေး ထည့် သွင်း ပေါင်း ဝင် ဖွင့် နှိပ် ရေး ရိုက် ပို့
  ဆုံးဖြတ် စစ် ဆေး ကြည့် ဖတ် ခွင့် ပြု အတည် သဘောတူ ထား စောင့် ပိတ် စိမ်း အောင် ရှိ ဖြစ်
  မ လား လဲ မယ် ရန် ဖို့ ပြီး မှ ရင် ဆို လို့ ဘူး ရ နိုင် သင့် ချင် တယ် ပြီ ဘယ်လို ဘယ်
  စာ ခလုတ်
`)
/** As `NFKC` writes them, the longest first. */
const any = (words: string[]) =>
  words
    .map((word) => word.normalize('NFKC'))
    .toSorted((a, b) => b.length - a.length)
    .join('|')
const pattern = (source: string, flags = 'u') => new RegExp(source.normalize('NFKC'), flags)

const KNOWN = new RegExp(`(?<![a-z0-9])(?:${any(WORDS)}|[0-9a-f]{7,40})(?![a-z0-9])`, 'gu')
const KNOWN_TOO = new RegExp(any(BURMESE), 'gu')
const TRUNK = '(?:origin/)?(?:main|master|dev|develop)'
/** The other way round: what is new on the main branch into this one. */
const INTO_THIS = pattern(`merge (?:the )?(?:newest )?${TRUNK}(?![a-z])|${TRUNK}\\s*(?:branch\\s*)?ကို`)
/** What such a question asks for: that it goes in, or is closed. */
const GOES_IN = pattern(
  `(?<![a-z])merge(?!d|r|s)(?! (?:commit|conflict))|be merged|go (?:in|into) |go in$|close|ပေါင်း|ထဲ(?:ကို|သို့)?\\s*(?:ဘယ်\\S+\\s*)?(?:ထည့်|သွင်း|ဝင်)|ပိတ်`,
)
/** Up to where a part only says when or on what condition, before what is asked. */
const WHEN_BEFORE = pattern(`^.*(?:(?<!အ)ရင်|မှ(?!ာ)|ခင်(?!ဗျား)|တာနဲ့|အခါ|နောက်|ပြီး)`)
/** The same in English, wherever it stands. */
const WHEN =
  /(?<!^)(?:once|after|before|until|when|if|as soon as) [^,:]*|^(?:once|after|before|until|if|as soon as) [^,:]*/g
/** How a part of a sentence ends that only tells something, and one that asks for something. */
const TELLS = pattern(
  `(?:တယ်|ပြီ|ဘူး|မယ်|သည်|မှာပါ|မရှိပါ|မပါပါ|မထိပါ|မလိုပါ|မဖြစ်ပါ)$|(?<![a-z])(?:is|are|was|were|has|have|passed|passes|touches|changes|adds|made|opened|pushed)(?![a-z])`,
)
const ASKS = pattern(`(?:လား|လဲ|ပေးပါ|ရန်|ဖို့|ပါ)$`)
/** What only tells something and still leaves something to do. */
const NEEDS = pattern(`(?<![a-z])(?:needs?|must|has to|have to|requires?)(?![a-z])|လိုပါ|လိုအပ်|လိုတယ်|လိုမယ်|ရပါမယ်|ရမယ်`)
/** Choices with which something is decided besides. */
const MORE = pattern(
  `(?<![a-z])(?:releas|deploy|publish|production|live|version|tag|delet|remov)|ထုတ်|ဖျက်|ဖြန့်|လွှင့်|တင်(?!း|ပြ)`,
)
const JOINS = pattern(`(?<![a-z])(?:and|then|plus)(?![a-z])|[+&]|ပြီး`)

/** Whether a text has only words that a question about a merge has. */
const isKnown = (text: string): boolean =>
  text
    .replace(/#\d+/g, ' ')
    .replace(KNOWN, ' ')
    .replace(KNOWN_TOO, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '') === ''

const numbersIn = (text: string): number[] => [...text.matchAll(/#(\d+)/g)].map(([, number]) => Number(number))

/** The parts of a question that ask for something, and those that only tell something. */
function partsOf(text: string): { asks: string[]; tells: string[] } {
  const asks: string[] = []
  const tells: string[] = []
  for (const sentence of text.split(/(?<=[?။!])|(?<=\.)(?=\s|$)|\n|;|\s[—–-]+\s/)) {
    const isQuestion = /\?\s*$/.test(sentence)
    const isBurmese = /\p{Script=Myanmar}/u.test(sentence)
    let kind: 'asks' | 'tells' = 'asks'
    // From its end, because a part without an ending of its own goes on in the next one.
    for (const part of sentence.split(/[,၊:]/).toReversed()) {
      const words = part.replace(/^[^\p{L}\p{N}#]+|[^\p{L}\p{M}\p{N}]+$/gu, '')
      if (!words) continue
      if (isBurmese)
        kind = /(?:လား|လဲ)$/.test(words) ? 'asks' : TELLS.test(words) ? 'tells' : ASKS.test(words) ? 'asks' : kind
      else kind = isQuestion || !TELLS.test(words) ? 'asks' : 'tells'
      ;(kind === 'asks' ? asks : tells).push(words)
    }
  }
  return { asks, tells }
}

/** Whether what a part asks for is that a pull request goes in or is closed, and not what comes after it. */
function asksForIt(part: string): boolean {
  const asked = part.replace(WHEN, ' ').replace(/^when /, '')
  return GOES_IN.test(asked.replace(WHEN_BEFORE, ''))
}

/**
 * The pull requests of a repository when all that a question asks is whether they go in, by their numbers: none of them for
 * "this one". `null`: it asks something else, or it cannot be told.
 */
export function pullsAskedFor(
  { text, options, signIn }: Pick<Ask, 'text' | 'options'> & Partial<Pick<Ask, 'signIn'>>,
  repository: string,
): number[] | null {
  if (signIn) return null
  const elsewhere = { is: false }
  const own = (which: string, number: string) => {
    if (which.toLowerCase() !== repository.toLowerCase()) elsewhere.is = true
    return ` #${number} `
  }
  const all = text
    .replace(UNSEEN, '')
    .replace(/[\u200b-\u200d]|\ufe0f/g, '')
    .normalize('NFKC')
    .replace(/https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:\/\w+)*/gi, (_, which, n) =>
      own(which, n),
    )
    .replace(/(?<![\w./-])([\w.-]+\/[\w.-]+)#(\d+)/g, (_, which, n) => own(which, n))
    .toLowerCase()
    .replace(/[\u1040-\u1049]/g, (digit) => String(digit.charCodeAt(0) - 0x1040))
    .replace(/(?<![a-z])(pr|pull request) ?(?=\d)/g, '$1 #')
    .replace(pattern('ဒါမှမဟုတ်|သို့မဟုတ်', 'gu'), ' or ')
    .replace(/["'“”‘’«»*_`[\]]/g, ' ')
    .replace(/ +/g, ' ')
  // What it stands for on the list of the user has its choices behind it (`wordsOf`).
  const choices = [...options, ...(/\(([^()]* · [^()]*)\)\s*$/.exec(all)?.[1]?.split(' · ') ?? [])].map((one) =>
    one.normalize('NFKC').toLowerCase(),
  )
  // The title of a pull request stands in brackets, and says nothing of what is asked.
  let words = all
  for (let before = ''; before !== words; ) {
    before = words
    words = words.replace(/\([^()]*\)/g, ' ')
  }
  if (elsewhere.is || INTO_THIS.test(words)) return null
  if (choices.some((one) => MORE.test(one) || (JOINS.test(one) && !isKnown(one)))) return null
  const { asks, tells } = partsOf(words)
  if (tells.some((part) => NEEDS.test(part)) || !asks.every(isKnown) || !asks.some(asksForIt)) return null
  const named = [asks.join(' '), words, all].map(numbersIn).find((numbers) => numbers.length > 0)
  return [...new Set(named ?? [])]
}

/** A pull request that is over, and since when. */
interface Over {
  number: number
  state: 'merged' | 'closed'
  at: number
}

export class SettledAsks {
  readonly #store: Store
  readonly #github: Pick<GitHub, 'pullRequestOf'>
  readonly #origin: (workspaceId: string) => Promise<string | null>
  readonly #pullsOf: (workspaceId: string) => readonly KnownPull[]
  /** Pull requests that are over, by their repository and number: nothing changes in them any more. */
  readonly #over = new Map<string, Over>()
  #looking: Promise<void> | null = null
  #closed = false

  constructor(parts: {
    store: Store
    github: Pick<GitHub, 'pullRequestOf'>
    origin: (workspaceId: string) => Promise<string | null>
    /** What the engine knows of the pull requests of a task itself. */
    pullsOf: (workspaceId: string) => readonly KnownPull[]
  }) {
    this.#store = parts.store
    this.#github = parts.github
    this.#origin = parts.origin
    this.#pullsOf = parts.pullsOf
  }

  /** The engine ends: what GitHub still says is asked again after the start. */
  close(): void {
    this.#closed = true
  }

  /** Looks which open questions of all tasks are settled by now. A look that still runs is the one that is meant. */
  look(now: number): Promise<void> {
    this.#looking ??= this.#round(now).finally(() => {
      this.#looking = null
    })
    return this.#looking
  }

  async #round(now: number): Promise<void> {
    const log = standing(this.#store, now)
    const room = { left: MOST_ASKED }
    for (const chat of this.#store.listChats()) {
      const workspace = this.#store.findWorkspace(chat.workspaceId)
      const left = workspace?.archivedAt === null ? asksLeft(this.#store, chat, log) : null
      if (!chat.lastTurn || !workspace || !left) continue
      const repository = await this.#repositoryOf(workspace)
      if (this.#closed) return
      if (!repository) continue
      const since = this.#store.findTurn(left.turnId ?? chat.lastTurn.id)?.createdAt ?? now
      for (const ask of left.asks) {
        const numbers = pullsAskedFor(ask, repository)
        const over = numbers && (await this.#allOver(repository, workspace, numbers, since, room))
        if (this.#closed) return
        if (over) this.#settle(chat.id, left.turnId, ask, over, now)
      }
    }
  }

  async #repositoryOf({ id }: Workspace): Promise<string | null> {
    const known = this.#pullsOf(id).find(({ repo }) => repo)?.repo
    if (known) return known
    const origin = await this.#origin(id).catch(() => null)
    return origin && repositoryOf(origin)
  }

  /** These pull requests, when all of them are over. `null`: one is open, or GitHub does not say it. */
  async #allOver(
    repository: string,
    { id }: Workspace,
    numbers: readonly number[],
    since: number,
    room: { left: number },
  ): Promise<Over[] | null> {
    const own = this.#pullsOf(id).filter(({ repo = repository }) => repo === repository)
    if (numbers.length === 0) {
      // "This one" is the one that ended last, once none of its task is open, and only when that was after the question.
      const over = own.map(overOf)
      const last = over.every((one) => one !== null) ? over.toSorted((a, b) => a.at - b.at).at(-1) : null
      return last && last.at >= since ? [last] : null
    }
    const all: Over[] = []
    for (const number of numbers) {
      const known = own.find((one) => one.number === number)
      const over = known ? overOf(known) : await this.#ask(repository, number, room)
      // A number of a repository that Vecdo does not know is another one here, which ended long ago.
      if (!over || (over.at < since && !(known && over.state === 'merged'))) return null
      all.push(over)
    }
    return all
  }

  async #ask(repository: string, number: number, room: { left: number }): Promise<Over | null> {
    const key = `${repository}#${number}`
    const known = this.#over.get(key)
    if (known) return known
    if (room.left <= 0) return null
    room.left--
    const pull = await this.#github.pullRequestOf(repository, number).catch(() => null)
    if (!pull || pull.state === 'OPEN' || pull.endedAt === undefined) return null
    const over: Over = { number, state: pull.state === 'MERGED' ? 'merged' : 'closed', at: pull.endedAt }
    this.#over.set(key, over)
    return over
  }

  /** Says in the history of the task that a question is settled, and why. Not when something else stands there by now. */
  #settle(chatId: string, turnId: string | null, ask: Pick<Ask, 'text' | 'options'>, over: Over[], now: number): void {
    const chat = this.#store.findChat(chatId)
    const still = chat && asksLeft(this.#store, chat, standing(this.#store, now, chatId))
    if (!chat?.lastTurn || !still || still.turnId !== turnId) return
    const words = wordsOf(ask)
    if (!still.asks.some((one) => wordsOf(one) === words)) return
    const each = over.map(({ number, state, at }) => {
      return `#${number} was ${state === 'merged' ? 'merged' : 'closed without being merged'} ${atTime(at, now)}`
    })
    const why = `${each.join(', and ')}, so this does not wait for you any more:`
    noteSettled(this.#store, chat.id, ask, why, now)
    this.#store.settles(chat.lastTurn, why, [words])
  }
}

/** When GitHub says that it ended, or else when Vecdo saw that first. `null`: it is open. */
const overOf = ({ number, state, endedAt, since }: KnownPull): Over | null =>
  state === 'merged' || state === 'closed' ? { number, state, at: endedAt ?? since } : null
