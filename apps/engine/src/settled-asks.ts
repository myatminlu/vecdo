import { type Ask, atTime, type DeciderItem, type DeciderRun, isSettled, type PullOver } from '@vecdo/protocol'
import { type AsksLeft, asksLeft, noteSettled, standing, wordsOf } from './asks.ts'
import type { GitHub } from './github.ts'
import type { KnownPull, Store } from './store.ts'
import { UNSEEN } from './vecdo-bot-lines.ts'
import { nameOf } from './vecdo-bot-pulls.ts'

// A question that only asks whether a pull request goes in is settled when that one is merged or closed, by whomever, as
// the owner asked on 2026-12-30: "Merge #368?" still stood on their list long after #368 was in the main branch.
//
// The words of an agent only choose which pull request is looked at. That it is over GitHub says, and nothing that an
// agent, a page or a file writes makes a question go away. What a question asks is told by a list of the words that such
// a question has, never by a list of what it may not have: with any other word in it, it stays, and so does one about what
// comes after the merge, like a release or a branch to delete. "Shall I close it?" is about a pull request only where
// nothing else was told of before. A question that stays too long can be put away, and one that went away by mistake would
// be lost. The history of its task says why it went.

/** How many pull requests GitHub is asked for in one look, beside those that the engine knows already. */
const MOST_ASKED = 10
/** The newest runs of the Decider that are looked at, and how old one may be. */
const MOST_CARDS = 300
const CARDS_MS = 60 * 24 * 60 * 60_000

const listed = (words: string): string[] => words.trim().split(/\s+/)

/** The English words of a question about a merge, whole. */
const WORDS = listed(`
  pr prs pull request requests github branch main master dev develop
  ci check checks test tests review build conflict conflicts nothing everything
  merge merged merging squash rebase commit create close closed leave open opened press click button
  it there this that them these both all two three the a of in into to on at as
  with without by hand for or and so not no yes yet now today tomorrow later first ahead
  is are be has have was ready green pass passed passes clean good ok okay recommended
  i me we you your yourself myself shall should can could may would will do don t s m re ve ll
  want like let look allow approve please go put wait when which way how if once after
`)
/** The same in Burmese, which has no spaces between its words. */
const BURMESE = listed(`
  ကို က နဲ့ နှင့် ပါ မှာ ထဲ သို့ ဆီ ပေါ် ရဲ့ တွေ ခု လည်း တော့ ပဲ ဦး အတိုင်း ဒီ ဒါ တဲ့
  ကျွန်တော် ကျွန်မ သင် ခင်ဗျား ဆရာ ကိုယ်တိုင် တစ် နှစ် သုံး လုံး စလုံး အားလုံး အကုန် အခု ယခု ဒီနေ့
  ချက်ချင်း ခါ တည်း အရင် နောက် သေး ထပ် အသစ် လုပ် ပေး လိုက် ထည့် သွင်း ပေါင်း ဝင် ဖွင့် နှိပ် ရေး ရိုက် ပို့ တောင်း
  ဆုံးဖြတ် စစ် ဆေး ကြည့် ဖတ် ခွင့် ပြု အတည် သဘောတူ ထား စောင့် ပိတ် စိမ်း အစိမ်း အောင် ရှိ ဖြစ်
  မ လား လဲ မယ် မည် ရန် ဖို့ ပြီး မှ ရင် လျှင် တာနဲ့ ဆို လို့ ဘူး ရ နိုင် သင့် ချင် တယ် ပြီ ဘယ်လို ဘယ် ဘယ်အချိန်
  စာ စာကြောင်း ခလုတ် များ ထက် နောက်ဆုံး အကြံပြုချက် အကြံပြု
`)
/** What it says in several words, of which one alone would say something else. */
const PHRASES = [
  // Where it is answered or done, and as whom.
  '(?<![a-z])(?:here|(?:in )?(?:this|the) chat)(?![a-z])|(?<![a-z])chat(?= ?(?:ထဲ|မှာ))|vecdo ရဲ့ စာရင်း(?= ?မှာ)',
  '(?<![a-z])(?:reply|say|write|type) (?=merge|yes|ok|here|in th)',
  '[\\w.@-]+ ?(?:account|အကောင့်)(?= ?နဲ့)',
  // Which pull request it is, like that of the website, and what is done with it once more, next or for somebody.
  '^(?=.*\\p{Script=Myanmar})[a-z][\\w-]*(?= (?:pr|pull request) #\\d)',
  'ပြန် ?(?=review|စစ်|ကြည့်)|ဆက် ?(?=merge|ပေါင်း|ထည့်)|စေ(?=ချင်)',
]
/** As `NFKC` writes them, the longest first. */
const any = (words: string[]) =>
  words
    .map((word) => word.normalize('NFKC'))
    .toSorted((a, b) => b.length - a.length)
    .join('|')
const pattern = (source: string, flags = 'u') => new RegExp(source.normalize('NFKC'), flags)

const KNOWN_AS_ONE = pattern(PHRASES.join('|'), 'gu')
const KNOWN = new RegExp(`(?<![a-z0-9])(?:${any(WORDS)}|[0-9a-f]{7,40})(?![a-z0-9])`, 'gu')
const KNOWN_TOO = new RegExp(any(BURMESE), 'gu')
const TRUNK = '(?:origin/)?(?:main|master|dev|develop)'
/** The other way round: what is new on the main branch into this one. */
const INTO_THIS = pattern(`merge (?:the )?(?:newest )?${TRUNK}(?![a-z])|${TRUNK}\\s*(?:branch\\s*)?ကို`)
/** Into which branch it goes, where a question says that. */
const INTO = pattern(
  `(?:(?<![a-z])(?:in)?to (?:the )?|→ ?)(?:origin/)?(?:(main|master)|dev|develop)(?![a-z])|(?<![a-z])(?:(main|master)|dev|develop) ?(?:branch ?)?(?:ထဲ|သို့|ဆီ|ပေါ်)`,
  'gu',
)
const MERGE = '(?<![a-z])merge(?!d|r|s)(?! (?:commit|conflict))|be merged'
const PUT = '(?:ကို|သို့)?\\s*(?:ဘယ်\\S+\\s*)?(?:ထည့်|သွင်း|ဝင်|ပေါင်း)'
/** What a question asks for that names a pull request: that it goes in, or is closed. */
const GOES_IN = pattern(`${MERGE}|go (?:in|into) |go in$|close|ပေါင်း|ထဲ${PUT}|ပိတ်`)
/** The same where it only says "it": what is closed or put together can be anything else, like an issue or two customers. */
const MERGES = pattern(`${MERGE}|${TRUNK} ?(?:branch ?)?ထဲ${PUT}`)
/** What names a pull request, by its number or as "the pull request". */
const NAMES = /#\d|(?<![a-z])(?:pr|pull request)(?![a-z])/
/** A part that only says something of the pull request itself, so that "it" is still that one after it. */
const OF_ITSELF = pattern(
  `^(?:(?:the|this|my|our|your) )?(?:(?:pr|pull request) ?)?#\\d|^(?:and |but )?(?:it|(?:the|this) (?:pr|pull request))(?![a-z])|^ဒီ ?(?:pr|pull request)`,
)
/** Several, of which a question says one number at most: Vecdo cannot tell which. */
const SEVERAL = pattern(`(?<![a-z])(?:them|these|both|all|two|three|everything)(?![a-z])|တွေ|နှစ်|သုံး|အားလုံး|အကုန်|စလုံး`)
const PULLS = pattern(`(?<![a-z])(?:prs|pull requests)(?![a-z])|(?<![a-z])(?:pr|pull request) ?(?:တွေ|နှစ်|သုံး|အားလုံး|အကုန်)`)
/** Up to where a part only says when or on what condition, before what is asked. */
const WHEN_BEFORE = pattern(`^.*(?:(?<!အ)ရင်|လျှင်|မှ(?!ာ)|ခင်(?!ဗျား)|တာနဲ့|အခါ|နောက်|ပြီး)`)
/** The same in English, wherever it stands. */
const WHEN =
  /(?<!^)(?:once|after|before|until|when|if|as soon as) [^,:]*|^(?:once|after|before|until|if|as soon as) [^,:]*/g
/** What does not happen or is not so, which tells something: a request not to do it ends otherwise. */
const NOT_SO =
  'မ(?:ရှိ|ပါ|ထိ|လို|ဖြစ်|ဟုတ်|ပြောင်း|ထွက်|ဆိုင်|ရောက်|လုပ်|စစ်|စမ်း|ကြည့်|ဖတ်|ပြင်|ဝင်|ကျ|ပေါင်း|ထည့်|တွေ့)(?:ထား|ပေး|ရ|နိုင်)*(?:သေး|တော့)?(?:ပါ)?'
/** How a part of a sentence ends that only tells something, and one that asks for something. */
const TELLS = pattern(
  `(?:တယ်|ပြီ|ဘူး|မယ်|မည်|သည်|မှာပါ|သားပါ|ချက်ပါ|ရုံပါ|လို့ပါ|သီးသန့်ပါ|${NOT_SO})$|(?<![a-z])(?:is|are|was|were|has|have|passed|passes|touches|changes|adds|made|opened|pushed)(?![a-z])`,
)
const ASKS = pattern(`(?:လား|လဲ|ပေးပါ|ရန်|ဖို့|ပါ)$`)
/** What only tells something and still leaves something to do or to decide. */
const NEEDS = pattern(
  `(?<![a-z])(?:needs?|must|has to|have to|requires?|yours|up to you|your (?:call|choice|decision|answer)|decide|choose|pick|tell me|let me know|waits? for you)(?![a-z])|(?<!မ)(?:လိုပါ|လိုအပ်|လိုတယ်|လိုမယ်)|(?<!(?:လို့|ကို) ?)(?:ရပါမယ်|ရမယ်)|သဘော(?:ပါ|ပဲ)|ဆုံးဖြတ်(?!ချက်|ပြီး|ထား)|ရွေး(?:ပါ|ပေး|ရ|ချယ်)`,
)
/** Choices with which something is decided besides. */
const MORE = pattern(
  `(?<![a-z])(?:releas|deploy|publish|production|live|version|tag|delet|remov)|ထုတ်|ဖျက်|ဖြန့်|လွှင့်|တင်(?!း|ပြ)`,
)
const JOINS = pattern(`(?<![a-z])(?:and|then|plus|also)(?![a-z])|[+&]|ပြီး`)
/** What brackets begin with that ask for something besides. */
const BESIDES = pattern(`^[^\\p{L}\\p{N}+&]*(?:(?:and|then|plus|also|or|but)(?![a-z])|[+&]|ပြီး)|(?:\\?|လား|လဲ)\\s*$`)
/** A choice with which it goes in, and one that says that it does not. */
const YES = pattern(
  `(?<![a-z])(?:yes|yeah|yep|ok|okay|sure|merge|go ahead|do it|approve|accept)(?![a-z])|ဟုတ်|ထည့်|သွင်း|ပေါင်း|သဘောတူ|ခွင့်ပြု|^(?:အခု ?)?လုပ်(?:ပါ|မယ်|လိုက်)`,
)
const NOT_YES = pattern(
  `(?<![a-z])(?:do not|don t|not|never) (?:merge|go ahead|do it)(?![a-z])|merge ?မ(?!ယ်)|မ(?:ထည့်|သွင်း|ပေါင်း)`,
  'gu',
)

/** Whether a text has only words that a question about a merge has. */
const isKnown = (text: string): boolean =>
  text
    .replace(KNOWN_AS_ONE, ' ')
    .replace(/#\d+/g, ' ')
    .replace(KNOWN, ' ')
    .replace(KNOWN_TOO, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '') === ''

const numbersIn = (text: string): number[] => [...text.matchAll(/#(\d+)/g)].map(([, number]) => Number(number))

/** A text in one form: small letters, each number of a pull request with its sign, and nothing that nobody sees. */
const oneForm = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[\u1040-\u1049]/g, (digit) => String(digit.charCodeAt(0) - 0x1040))
    .replace(/(?<![a-z])(prs?|pull requests?) ?(?=\d)/g, '$1 #')
    .replace(pattern('ဒါမှမဟုတ်|သို့မဟုတ်', 'gu'), ' or ')
    .replace(/["'“”‘’«»*_`[\]]/g, ' ')
    .replace(/ +/g, ' ')

/** Where the brackets end that begin at a place. `-1`: nowhere. */
function endOfBrackets(text: string, from: number): number {
  let depth = 0
  for (let at = from; at < text.length; at++) {
    if (text[at] === '(') depth++
    else if (text[at] === ')' && --depth === 0) return at
  }
  return -1
}

/**
 * A text without its brackets, and what these only tell (`told`). The title of a pull request, behind its number, says
 * nothing of what is asked. What a question stands for on the list of the user has its choices at the end (`wordsOf`).
 * `null`: they ask something besides.
 */
function withoutBrackets(text: string): { words: string; told: string[]; choices: string[] } | null {
  let words = ''
  const told: string[] = []
  const choices: string[] = []
  for (let at = 0; at < text.length; at++) {
    const end = text[at] === '(' ? endOfBrackets(text, at) : -1
    if (end < 0) {
      words += text[at]
      continue
    }
    const inner = text.slice(at + 1, end)
    if (inner.includes(' · ') && text.slice(end + 1).trim() === '') choices.push(...inner.split(' · '))
    else if (BESIDES.test(inner)) {
      if (!isKnown(inner)) return null
      words += `, ${inner},`
    } else if (!/#\d+\s*$/.test(words)) told.push(inner)
    words += ' '
    at = end
  }
  return { words, told, choices }
}

/**
 * Whether a choice decides nothing besides. One that is no yes is over too once the pull request is, whatever it says, and
 * so is what had to be done before.
 */
function isOnlyAboutIt(choice: string): boolean {
  const read = withoutBrackets(choice)
  if (!read) return false
  const last = read.words.replace(WHEN, ' ').replace(WHEN_BEFORE, '')
  if ([last, ...read.told].some((part) => MORE.test(part))) return false
  return isKnown(last) || !(JOINS.test(read.words) || YES.test(read.words.replace(NOT_YES, ' ')))
}

/** What each sentence of a question asks for, and what it only tells. */
function sentencesOf(text: string): { asks: string[]; tells: string[] }[] {
  return text.split(/(?<=[?။!])|(?<=\.)(?=\s|$)|\n|;|\s[—–-]+\s/).map((sentence) => {
    const asks: string[] = []
    const tells: string[] = []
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
      ;(kind === 'asks' ? asks : tells).unshift(words)
    }
    return { asks, tells }
  })
}

/** What a part asks for, without when and on what condition. */
const withoutWhen = (part: string): string =>
  part
    .replace(WHEN, ' ')
    .replace(/^when /, '')
    .replace(WHEN_BEFORE, '')

/** Whether "it" is still the pull request after a part that only tells something. */
const isStillIt = (part: string): boolean => OF_ITSELF.test(part) || isKnown(part.replace(/(?<![#\w])\d+(?!\w)/g, ' '))

/** The pull requests of which a question asks whether they go in. */
export interface AskedFor {
  /** By their numbers, with their repository where the question says which. None: "this one". */
  pulls: { number: number; repo: string | null }[]
  /** Whether what it asks names them. Else it told of them before, and one that was over by then is another one. */
  isNamed: boolean
  /** The branch into which they go, where it says so: the main branch, or that of the development. */
  into: ReadonlySet<'main' | 'dev'>
}

/** A question of a task, with the pull request that its agent names for it. */
type Asked = Pick<Ask, 'text' | 'options'> & Partial<Pick<Ask, 'signIn' | 'pull'>>

/** What a repository is called on GitHub without its owner. */
const nameIn = (repository: string): string => repository.slice(repository.indexOf('/') + 1)

/** Into which branches a text says that something goes. */
const intoOf = (text: string): AskedFor['into'] =>
  new Set([...text.matchAll(INTO)].map(([, one, other]) => (one || other ? 'main' : 'dev')))

/**
 * The pull request that a question names in a field of its own as all that it asks about (`pull` of its point). No words
 * are read for that, so it may say besides what its pull request brings. Its words only ever keep it: with another branch
 * than the one into which that went, or with what comes after a merge, like a release, it is read as any other.
 */
function pullNamed({ text, options, pull }: Asked, repositories: readonly string[]): AskedFor | null {
  if (!pull) return null
  const sign = pull.lastIndexOf('#')
  const number = Number(pull.slice(sign + 1))
  const where = pull.slice(0, Math.max(sign, 0)).toLowerCase()
  const repo = repositories.find((one) => [one, nameIn(one)].some((name) => name.toLowerCase() === where)) ?? null
  if ((where && !repo) || !Number.isSafeInteger(number) || number <= 0) return null
  const words = [text, ...options].map(oneForm)
  if (words.some((one) => MORE.test(one))) return null
  return { pulls: [{ number, repo }], isNamed: true, into: intoOf(words.join('\n')) }
}

/**
 * The pull requests of the repositories of a task, when all that a question asks is whether they go in. `null`: it asks
 * something else, or it cannot be told.
 */
export function pullsAskedFor(
  { text, options, signIn, pull }: Asked,
  repositories: readonly string[],
): AskedFor | null {
  if (signIn) return null
  const itself = pullNamed({ text, options, ...(pull ? { pull } : {}) }, repositories)
  if (itself) return itself
  const places = new Map<number, Set<string>>()
  const elsewhere = { is: false }
  const at = (which: string, number: string) => {
    const repo = repositories.find((one) => one.toLowerCase() === which.toLowerCase())
    if (repo === undefined) elsewhere.is = true
    else places.set(Number(number), new Set(places.get(Number(number))).add(repo))
    return ` #${number} `
  }
  const seen = (words: string) =>
    words
      .replace(UNSEEN, '')
      .replace(/[\u200b-\u200d]|\ufe0f/g, '')
      .normalize('NFKC')
  const read = withoutBrackets(
    oneForm(
      seen(text)
        .replace(/https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:\/\w+)*/gi, (_, which, number) =>
          at(which, number),
        )
        .replace(/(?<![\w./-])([\w.-]+\/[\w.-]+)#(\d+)/g, (_, which, number) => at(which, number)),
    ),
  )
  if (!read || elsewhere.is || [...places.values()].some(({ size }) => size > 1)) return null
  if (![...options.map((one) => oneForm(seen(one))), ...read.choices].every(isOnlyAboutIt)) return null

  const sentences = sentencesOf(read.words)
  const asks = sentences.flatMap((sentence) => sentence.asks)
  const tells = [...read.told, ...sentences.flatMap((sentence) => sentence.tells)]
  if (asks.some((part) => !isKnown(part) || INTO_THIS.test(part))) return null
  if (tells.some((part) => NEEDS.test(part) && !isKnown(part))) return null
  let isAsked = false
  // "It" is the pull request only where nothing else was told of before.
  let isClear = read.told.every(isStillIt)
  for (const sentence of sentences) {
    const isNamed = sentence.asks.some((part) => NAMES.test(part))
    isClear &&= sentence.tells.every(isStillIt)
    if (sentence.asks.length > 0 && !isNamed && !isClear) return null
    // That it goes in or is closed, and not what comes after it.
    isAsked ||= sentence.asks.some((part) => (isNamed ? GOES_IN : MERGES).test(withoutWhen(part)))
  }
  if (!isAsked) return null
  const asked = asks.join(' ')
  const named = numbersIn(asked)
  const numbers = named.length > 0 ? named : numbersIn([read.words, ...read.told].join(' '))
  if (numbers.length < 2 && asks.some((part) => SEVERAL.test(withoutWhen(part)))) return null
  if (numbers.length === 0 && PULLS.test(read.words)) return null
  return {
    pulls: [...new Set(numbers)].map((number) => ({ number, repo: [...(places.get(number) ?? [])][0] ?? null })),
    isNamed: named.length > 0,
    into: intoOf(asked),
  }
}

/** A pull request that is over, and since when. `base`: the branch into which it was to go. */
interface Over {
  name: string
  state: 'merged' | 'closed'
  at: number
  base: string | undefined
}

/** What is asked of a chat: since when, and where the pull requests of its task are. */
interface Asking {
  workspaceId: string
  repositories: readonly string[]
  /** When the turn that asks it began, and when it asked it. */
  since: number
  at: number
}

/** Whether a pull request went into the branch of which a question speaks: #12 in dev is not in the main branch yet. */
const isInto = (into: AskedFor['into'], base: string | undefined): boolean =>
  into.size === 0 ||
  (/^(?:main|master)$/.test(base ?? '') && into.has('main')) ||
  (/^(?:dev|develop)$/.test(base ?? '') && into.has('dev'))

export class SettledAsks {
  readonly #store: Store
  readonly #github: Pick<GitHub, 'pullRequestOf'>
  readonly #repositoriesOf: (workspaceId: string) => Promise<readonly string[]>
  readonly #pullsOf: (workspaceId: string) => readonly KnownPull[]
  /** Pull requests that are over, by their repository and number: nothing changes in them any more. */
  readonly #over = new Map<string, Omit<Over, 'name'>>()
  #looking: Promise<void> | null = null
  #closed = false

  constructor(parts: {
    store: Store
    github: Pick<GitHub, 'pullRequestOf'>
    /** The repositories on GitHub in which a task has a folder, its own first. */
    repositoriesOf: (workspaceId: string) => Promise<readonly string[]>
    /** What the engine knows of the pull requests of a task itself. */
    pullsOf: (workspaceId: string) => readonly KnownPull[]
  }) {
    this.#store = parts.store
    this.#github = parts.github
    this.#repositoriesOf = parts.repositoriesOf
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
    const cards = this.#cardsOfDecider(now)
    for (const chat of this.#store.listChats()) {
      const workspace = this.#store.findWorkspace(chat.workspaceId)
      if (workspace?.archivedAt !== null || !chat.lastTurn) continue
      const left = asksLeft(this.#store, chat, log)
      const runs = cards.get(chat.id) ?? []
      if (!left && runs.length === 0) continue
      const repositories = await this.#repositoriesOf(workspace.id).catch(() => [])
      if (this.#closed) return
      if (repositories.length === 0) continue
      const isOver = async (ask: Asked, turnId: string | null, at: number) => {
        const since = this.#store.findTurn(turnId ?? chat.lastTurn?.id ?? '')?.createdAt ?? now
        const asked = pullsAskedFor(ask, repositories)
        return asked && (await this.#allOver(asked, { workspaceId: workspace.id, repositories, since, at }, room))
      }
      for (const ask of left?.asks ?? []) {
        const over = await isOver(ask, left?.turnId ?? null, left?.at ?? now)
        if (this.#closed) return
        if (over && left) this.#settle(chat.id, left, ask, over, now)
      }
      for (const run of runs) {
        for (const [n, item] of (run.items ?? []).entries()) {
          if (!waitsFor(item)) continue
          const { pull } = item
          const options = (item.options ?? []).map(({ label }) => label)
          const ask = { text: item.point ?? item.ask, options, ...(pull ? { pull } : {}) }
          const over = await isOver(ask, run.turnId, run.decidedAt ?? run.createdAt)
          if (this.#closed) return
          if (over) this.#settleCard(chat.id, run.id, n, ask, over, now)
        }
      }
    }
  }

  /**
   * What the Decider left to the user at the end of turns and nobody answered, by the chats: its cards stay open in the
   * chat also when the last answer there asks something else by now, or nothing.
   */
  #cardsOfDecider(now: number): Map<string, DeciderRun[]> {
    const cards = new Map<string, DeciderRun[]>()
    for (const run of this.#store.listDeciderRuns({ limit: MOST_CARDS })) {
      const at = run.decidedAt ?? run.createdAt
      if (run.kind !== 'next' || now - at > CARDS_MS || !run.items?.some(waitsFor)) continue
      if (this.#isAnswered(run.chatId, at)) continue
      cards.set(run.chatId, [...(cards.get(run.chatId) ?? []), run])
    }
    return cards
  }

  /** Whether the user wrote in a chat since then, themselves or to Vecdo Bot, which passed it on: that closes its cards. */
  #isAnswered(chatId: string, since: number): boolean {
    return this.#store.userWroteSince(chatId, since) || this.#store.passedOn(chatId, since).length > 0
  }

  /** These pull requests, when all of them are over. `null`: one is open, or GitHub does not say it. */
  async #allOver(
    { pulls, isNamed, into }: AskedFor,
    { workspaceId, repositories, since, at }: Asking,
    room: { left: number },
  ): Promise<Over[] | null> {
    const own = this.#pullsOf(workspaceId)
    if (pulls.length === 0) {
      // "This one" is the one that ended last, once none of its task is open, and only when that was after the question.
      const over = own.map(overOf)
      const last = over.every((one) => one !== null) ? over.toSorted((a, b) => a.at - b.at).at(-1) : null
      return last && last.at >= at && isInto(into, last.base) ? [last] : null
    }
    const [first] = repositories
    const all: Over[] = []
    for (const { number, repo } of pulls) {
      const mine = own.filter((one) => one.number === number && (repo === null || (one.repo ?? first) === repo))
      // The number alone is in several repositories the one that is the task's own, and else nobody can tell.
      const where = repo ?? (repositories.length === 1 ? first : mine.length === 1 ? (mine[0]?.repo ?? first) : null)
      if (!where) return null
      const known = mine.find((one) => (one.repo ?? first) === where)
      const over = known ? overOf(known) : await this.#ask(where, number, where === first, room)
      if (!over || !isInto(into, over.base)) return null
      // A number of a repository that Vecdo does not know is another one here, which ended long ago.
      if (isNamed ? over.at < since && !(known && over.state === 'merged') : over.at < at) return null
      all.push(over)
    }
    return all
  }

  async #ask(repository: string, number: number, isOwn: boolean, room: { left: number }): Promise<Over | null> {
    const key = `${repository}#${number}`
    const name = isOwn ? `#${number}` : key.slice(key.indexOf('/') + 1)
    const known = this.#over.get(key)
    if (known) return { name, ...known }
    if (room.left <= 0) return null
    room.left--
    const pull = await this.#github.pullRequestOf(repository, number).catch(() => null)
    if (!pull || pull.state === 'OPEN' || pull.endedAt === undefined) return null
    const over = {
      state: pull.state === 'MERGED' ? 'merged' : 'closed',
      at: pull.endedAt,
      base: pull.baseRefName,
    } as const
    this.#over.set(key, over)
    return { name, ...over }
  }

  /** Says in the history of the task that a question is settled, and why. Not when something else stands there by now. */
  #settle(
    chatId: string,
    { turnId }: AsksLeft,
    ask: Pick<Ask, 'text' | 'options'>,
    over: readonly Over[],
    now: number,
  ): void {
    const chat = this.#store.findChat(chatId)
    const still = chat && asksLeft(this.#store, chat, standing(this.#store, now, chatId))
    if (!chat?.lastTurn || !still || still.turnId !== turnId) return
    const words = wordsOf(ask)
    if (!still.asks.some((one) => wordsOf(one) === words)) return
    const why = whyOver(over, now)
    noteSettled(this.#store, chat.id, [ask], why, now)
    this.#store.settles(chat.lastTurn, why, [words], over.map(asOver))
  }

  /** The same of one thing in a card of the Decider. The history says it once, also where the last answer asked it too. */
  #settleCard(
    chatId: string,
    runId: string,
    n: number,
    ask: Pick<Ask, 'text' | 'options'>,
    over: readonly Over[],
    now: number,
  ): void {
    const { lastTurn } = this.#store.findChat(chatId) ?? {}
    const { items, decidedAt, createdAt, turnId } = this.#store.getDeciderRun(runId)
    const item = items?.[n]
    if (!lastTurn || !item || !waitsFor(item) || this.#isAnswered(chatId, decidedAt ?? createdAt)) return
    this.#store.changeDeciderRun(runId, {
      items: (items ?? []).map((one, at) => (at === n ? { ...one, over: true as const } : one)),
    })
    const isSaid = [lastTurn.id, turnId]
      .flatMap((id) => this.#store.settledIn(id))
      .some(({ text }) => isSettled([text], { what: ask.text, options: ask.options.map((label) => ({ label })) }))
    if (!isSaid) this.#store.settles(lastTurn, whyOver(over, now), [wordsOf(ask)], over.map(asOver))
  }
}

/** Whether a thing that the Decider left to the user still waits for them. */
const waitsFor = ({ leftToUser, user, over }: DeciderItem): boolean => leftToUser !== null && user === null && !over

const asOver = ({ name, state, at }: Over): PullOver => ({ name, state, at })

const whyOver = (over: readonly Over[], now: number): string => {
  const each = over.map(({ name, state, at }) => {
    return `${name} was ${state === 'merged' ? 'merged' : 'closed without being merged'} ${atTime(at, now)}`
  })
  return `${each.join(', and ')}, so this does not wait for you any more:`
}

/** When GitHub says that it ended, or else when Vecdo saw that first. `null`: it is open. */
const overOf = (pull: KnownPull): Over | null => {
  const { state, endedAt, since, base } = pull
  return state === 'merged' || state === 'closed' ? { name: nameOf(pull), state, at: endedAt ?? since, base } : null
}
