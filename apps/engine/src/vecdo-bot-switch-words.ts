import {
  type Account,
  EFFORT_NAMES,
  Effort,
  FAMILY_NAMES,
  type Family,
  type Project,
  type TextChip,
} from '@vecdo/protocol'
import { loginName } from './references.ts'
import { BotRefused } from './vecdo-bot.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { asksNothing, EVERYTHING, wordsOf } from './vecdo-bot-owner.ts'

// Which login, model and effort the user named themselves, for a switch that Vecdo Bot does for them (vecdo-bot-switch.ts).
// What the bot names has to stand in the sentence that asks for it. Where that may mean several things, or something
// else, nothing is done and the bot hears what to ask: a wrong guess would put all their tasks on a wrong login.

export const SWITCH: RegExp = wordsOf('switch|change|move|use|set|put', 'ပြောင်း|ရွှေ့|သုံး|switch|change')
export const HOW =
  'Tell the owner so, and how to write it: one plain sentence that names what to switch and to what, like "Switch all tasks to YEC Technology, Opus 5.6, Extra high".'

/** What the bot says that the user named. */
export interface Named {
  projects: Pick<Project, 'name'>[]
  everything: boolean
  /** Only those that work now or go on by themselves. */
  working: boolean
  /** Only the tasks that go on with this login now. */
  from: string
  login: string
  model: string
  effort: string
}

/**
 * What there is to name. `tasks`: what those are called that the bot named, which is no word of the user. `names`: what
 * all tasks are called.
 */
export interface Known {
  accounts: Account[]
  projects: Pick<Project, 'name'>[]
  tasks: string[]
  names: string[]
}

/** More tasks than this at once need a word for "all". */
const MOST_BY_NAME = 10

/** What the bot named, as the user wrote it in this message. Throws with what is in the way. */
export function readSwitch(
  message: { text: string; chips?: TextChip[] | undefined },
  asked: Named & { tasks: string[] },
  { accounts, projects, tasks, names: taskNames }: Known,
): { login: Account | null; from: Account | null; effort: Effort | null } {
  const { model } = asked
  if (asked.everything && asked.tasks.length + asked.projects.length > 0)
    throw new BotRefused('Set everything, or give only the tasks and projects that they mean, never both.')
  // Tasks that nobody names one by one: then their words may not say that only some of them are meant.
  const takesAll = asked.everything || asked.projects.length > 0
  const models = accounts.flatMap(({ info }) => info?.models ?? [])
  const names = [...accounts.flatMap(namesOf), ...[...models, ...projects].map(({ name }) => name)]
  const all = asking(ownWords(message, names), asked.everything, taskNames).map(plain).filter(Boolean).join(' , ')
  if (!all) throw new BotRefused(`Their sentence that asks for it names nothing. ${HOW}`)
  let words = without(all, tasks)
  if (asked.tasks.length > MOST_BY_NAME && !EVERYTHING.test(all))
    throw new BotRefused(
      `Those are ${asked.tasks.length} tasks, and the owner wrote no word for all of them. Ask them which they mean.`,
    )
  // "Saya claude" is one login.
  const besides = accounts
    .flatMap(namesOf)
    .filter((name) => !new RegExp(ANY_FAMILY).test(plain(name)))
    .reduce(
      (rest, name) =>
        rest.replace(new RegExp(`(?:${ANY_FAMILY} )?${finds(name).source}(?: ${ANY_FAMILY})?`, 'gu'), ' , '),
      words,
    )
  const kind = FAMILY_WORDS.find(([, is]) => familyFrom(is).test(besides))
  if (asked.everything && kind)
    throw new BotRefused(`They mean only the tasks of ${FAMILY_NAMES[kind[0]]}. Give those in tasks.`)

  // A project holds many tasks, so each has to stand in their words, at least with a part of its name.
  for (const { name } of asked.projects) {
    if (!partsOf(name).some((part) => finds(part).test(words)))
      throw new BotRefused(`The owner did not name the project "${inLine(name, 80)}". ${HOW}`)
  }
  const isLoginToo = (name: string) => accounts.flatMap(namesOf).some((one) => finds(name).test(plain(one)))
  const project = projects.find(({ name }) => plain(name).length > 2 && finds(name).test(words) && !isLoginToo(name))
  if (asked.everything && project)
    throw new BotRefused(
      `The owner named the project "${inLine(project.name, 80)}", so not everything is meant. Give it in projects when they mean all of that one, else ask them.`,
    )
  const whole = asked.projects.map(({ name }) => name)
  const partly = whole.filter((name) => !finds(name).test(words)).flatMap(partsOf)
  // What a project is called names no login.
  words = without(words, whole)

  const named = loginsIn(words, accounts)
  const sources = named.filter(({ place }) => place === 'from')
  const from = sourceOf(asked, takesAll, sources, words, accounts)
  const login = targetOf(asked, named, words, picksOf(message.chips))
  if (login && namesOf(login).some((name) => partly.includes(plain(name))))
    throw new BotRefused(
      `Their words may mean a project or the login ${loginName(login)}. Nothing was switched. Ask them which.`,
    )
  // What a login is called is no model and no effort.
  words = without(words, [...accounts.map(({ label }) => label), ...named.map(({ name }) => name)])

  const found = modelsIn(words, models, model)
  if (found.some(({ place }) => place === 'from') && takesAll)
    throw new BotRefused(
      'The owner named a model as what the tasks have now, and Vecdo does not choose tasks by that. Name each of these tasks in tasks.',
    )
  const targets = found.filter(({ place }) => place !== 'from').map(({ name }) => name)
  if (targets.length > 1)
    throw new BotRefused(`The owner named several models: ${targets.join(', ')}. Ask them which one. ${HOW}`)
  if (model) {
    const wanted = models.filter((one) => isModel(one, model))
    if (wanted.length === 0) throw new BotRefused(`No login has a model "${inLine(model, 60)}". ${HOW}`)
    if (!wanted.some((one) => isModel(one, targets[0] ?? '')))
      throw new BotRefused(`The owner did not name the model "${inLine(model, 60)}". ${HOW}`)
  } else if (targets[0]) throw new BotRefused(`The owner named the model ${targets[0]}: give it in model.`)

  words = without(words, [...models.map(({ name }) => modelWords(name)), ...found.map(({ plainly }) => plainly)])
  // A word like "high" may only say which tasks they mean.
  const rest = words.replace(EFFORT_OF_TASKS, ' , ')
  if (takesAll) {
    const some = someOf(without(words, partly), asked)
    if (some) throw new BotRefused(some)
    if (rest !== words)
      throw new BotRefused('An effort in their words only says which tasks they mean. Give each of those in tasks.')
  }
  words = rest
  const effort = asked.effort ? effortOf(asked.effort) : null
  if (asked.effort && !effort) throw new BotRefused('The effort is one of: low, medium, high, xhigh, max.')
  const efforts = effortsIn(words)
  if (effort && !efforts.has(effort))
    throw new BotRefused(`The owner did not name the effort ${EFFORT_NAMES[effort]}. ${HOW}`)
  if (effort && efforts.size > 1)
    throw new BotRefused(
      `The owner named several efforts: ${[...efforts].map((one) => EFFORT_NAMES[one]).join(', ')}. Ask them which one. ${HOW}`,
    )
  // "High" alone may say something else, like which tasks.
  const [said] = efforts
  if (
    !effort &&
    said &&
    (said === 'xhigh' || /\b(?:effort (?:low|medium|high|max)|(?:low|medium|high|max) effort)\b/.test(words))
  )
    throw new BotRefused(`The owner named the effort ${EFFORT_NAMES[said]}: give it in effort.`)
  return { login, from, effort }
}

// ---- Which tasks ----

const NOW =
  'running|working|active|busy|ongoing|in progress|(?:that|which) (?:still )?(?:work|run)s?(?: now)?|go(?:es)? on by (?:itself|themselves)'
const DOING = '(?:(?:run|work)(?:ning|ing)? ?|(?:အလုပ်)?လုပ်(?:ဆောင်)?)နေ(?:ဆဲ|တုန်း)?(?:တဲ့|သော|သည့်|တာ(?:တွေ|များ)?)?'
const RESTS =
  'paused|stopped|finished|completed|resting|idle|failed|waiting|stuck|blocked|queued|pending|unfinished|archived'
/** What means only those that work. */
const WORKS = new RegExp(wordsOf(`(?:(?:that|which) (?:are |is )?(?:still |now |currently )?)?(?:${NOW})`, DOING), 'gu')
/** What means only those in some other state, or leaves some out, like "all others". */
const LESS = wordsOf(
  `${RESTS}|others?|rest|remaining|skip|leave|leaving|exclud(?:e|es|ed|ing)`,
  'ရပ်ထား|နားထား|စောင့်နေ|ပြီးသား|ကျန်(?!း)|ကိုထား|အပြင်|ခြား',
)
const ONLY = wordsOf('only', 'သာ(?!သာ)')
/** What says more of the tasks, like "tasks that …" and "… တဲ့ task", but not "ရှိတဲ့ task", which are all that there are. */
const WHICH = wordsOf(
  String.raw`(?<!\bso )that|which|whose|where|since|about`,
  '(?<!ရှိ|ရှိနေ|အားလုံး|အကုန်လုံး)(?:တဲ့|သော|သည့်)|တာ(?:တွေ|များ| ?အားလုံး| ?အကုန်)|(?<!(?:,|projects?) )ထဲ(?:က|မှာ)',
)
/** What says that these are meant as well: "all tasks, including the paused ones". */
const AS_WELL = new RegExp(
  wordsOf(
    `(?:including|even|also (?:the|those|what)) (?:(?:the|those|what|that|which|is|are) )*(?:${NOW}|${RESTS})`,
    '[\u1000-\u109f]+အပါအဝင်',
  ),
  'gu',
)
/** Words that say nothing of which tasks are meant. Any other one may, like "release" in "release tasks". */
const PLAIN_WORDS = new Set(
  [
    'a an the my mine our of course this it its me us i we you them they and or both all every each everything one ones',
    'task tasks project projects agent agents to onto into on in with at from off for over away back now once right',
    'immediately please thanks go also too as well just same can could would will want need here app vecdo bot',
    'login logins account accounts model models effort efforts reasoning level low medium high max extra x xhigh',
    'claude anthropic codex chatgpt gpt openai antigravity gemini google switch change move use using set put keep',
  ].flatMap((some) => some.split(' ')),
)
const isPlain = (word: string) => PLAIN_WORDS.has(word) || !/[a-z]/.test(word)
const isBurmese = (word: string) => /^[\u1000-\u109f]/.test(word)
const TASKS = /^(?:tasks?|projects?|agents?|ones)$/
const ALL_BURMESE = /အားလုံး|အကုန်/
/** Where a word may follow that says which tasks are meant. */
const LEADS = /^(?:all|everything|tasks?|projects?|agents?|ones|them|in|of|for|under)$/
/** What makes the word before it say whose or which tasks, like "release အတွက် task". */
const BELONGS = /^(?:က(?![\u102b-\u103e])|မှာ|ပေါ်|ထဲ|ရဲ့|နဲ့|အတွက်|အကြောင်း|ဆိုင်|တွေ|များ)/
/** How what stands before "task အားလုံး" ends when it says nothing of which tasks are meant. */
const BEFORE_TASKS = new RegExp(
  `(?:${[
    '^(?:တွေ|များ|က|ကနေ|ထဲက|ရဲ့|မှာ)?',
    '(?:အားလုံး|အကုန်(?:လုံး)?)(?:က|ရဲ့|မှာ|သော)?',
    '(?:အလုပ်|တာဝန်|ပရောဂျက်)(?:တွေ|များ)?',
    '(?:ကျွန်တော့်|ကျွန်တော်|ကျွန်မ|ငါ|ငါ့|တို့)(?:ရဲ့)?',
    'ကို|နဲ့|ပြီး|မို့|လို့|ကြောင့်|မယ်|ပြီ|တယ်|ပါ|ရေ|ခု|ပဲ|ချင်း|ဆို|သမျှ|ရှိတဲ့|ရှိနေတဲ့',
  ].join('|')})$`.normalize('NFC'),
  'u',
)

/** Whether a word beside "all" or "tasks" says which of them. After them it counts up to where the tasks go. */
function saysWhich(words: string): boolean {
  const said = words.split(' ')
  return said.some((word, at) => {
    const [next = '', then = ''] = said.slice(at + 1)
    if (isBurmese(word)) {
      const all = word.search(ALL_BURMESE)
      return (all > 0 && !BEFORE_TASKS.test(word.slice(0, all))) || (TASKS.test(next) && !BEFORE_TASKS.test(word))
    }
    const all = next.search(ALL_BURMESE)
    if (!isPlain(word)) {
      if (TASKS.test(next) || all === 0) return true
      if (BELONGS.test(next) && (all > 0 || TASKS.test(then))) return true
    }
    if (!LEADS.test(word)) return false
    const rest = said.slice(at + 1)
    const end = rest.findIndex(
      (one, index) =>
        isBurmese(one) ||
        /^(?:to|onto|into)$/.test(one) ||
        // A name stood here. That of where they come from is not yet where they go.
        (one === ',' && !rest.slice(0, index).some((before) => /^(?:from|off)$/.test(before))),
    )
    return !rest.slice(0, end < 0 ? rest.length : end).every(isPlain)
  })
}

/**
 * Why not all tasks are meant, or not all of the projects, although the bot says so: `null` when they are. A word that
 * is not known here says which of them, so the bot has to name those: never the other way around.
 */
function someOf(all: string, { working, from }: Named): string | null {
  // Burmese has no spaces between its words, and everybody puts some where they like.
  const closed = all.replace(/ +/g, ' ').replace(/(?<=[\u1000-\u109f]) (?=[\u1000-\u109f])/g, '')
  let words = closed.replace(AS_WELL, ' ')
  // "Working on YEC" says no more than from where they come.
  if (from) words = words.replace(new RegExp(`(?:မှာ|နဲ့)${DOING}`.normalize('NFC'), 'gu'), ' ')
  const works = words.search(WORKS) >= 0
  if (working && !works)
    return 'The owner did not write that they mean only those that work. Leave out working, or give those that they mean in tasks.'
  if (working)
    words = words
      .replace(WORKS, ' ')
      .replace(ONLY, ' ')
      .replace(/\b(?:these|those)\b/g, ' ')
  words = words.replace(/ +/g, ' ').trim()
  return (works && !working) || [LESS, ONLY, WHICH].some((is) => is.test(words)) || saysWhich(words)
    ? 'Their words say which tasks they mean, so not all of them. Give only those in tasks, without everything and projects, or set working where they mean those that work now or go on by themselves.'
    : null
}

// ---- Which login ----

type Place = 'to' | 'at' | 'from'
type Found = { account: Account; name: string; place: Place }

/** The logins that the words name, and how. Of "YEC" and "YEC Technology" the longer one is meant, where they wrote it. */
function loginsIn(words: string, accounts: Account[]): Found[] {
  const found = accounts.flatMap((account) =>
    namesOf(account).flatMap((label): Found[] => {
      const name = plain(label)
      const place = placeOf(words, name)
      if (!place) return []
      // One word before the "@" of an address, like "dev", is an ordinary word, or a part of what another one is called.
      const isWord = !name.includes(' ') && !finds(name).test(plain(account.label))
      if (!isWord) return [{ account, name, place }]
      if (!isMeant(words, name)) return []
      const alike = accounts.filter((one) => one === account || finds(name).test(plain(one.label)))
      return alike.map((one) => ({ account: one, name, place }))
    }),
  )
  const longest = found.filter(({ name }) => !found.some((other) => other.name !== name && other.name.includes(name)))
  // A login that is only called "Claude" is not meant where that word tells another one apart.
  const others = longest.filter(({ name }) => !FAMILY_WORDS.some(([, family]) => family.test(name)))
  const named = others.length > 0 ? others : longest
  // "On YEC" is where they come from when another one is where they go.
  const isTo = named.some(({ place }) => place === 'to')
  return named.map((one) => ({ ...one, place: one.place === 'at' ? (isTo ? 'from' : 'to') : one.place }))
}

/**
 * The logins that are meant with these names: "YEC codex" is none of Claude. `anywhere`: where several have one name, a
 * word like "codex" tells them apart also when it stands elsewhere.
 */
function toldApart(found: Found[], words: string, anywhere: boolean): Account[] {
  const between = '(?: login| account| အကောင့်)? '
  const beside = (name: string) =>
    FAMILY_WORDS.filter(([, { source: is }]) =>
      new RegExp(`${is}${between}${name}(?![a-z0-9])|(?<![a-z0-9])${name}${between}${is}`, 'u').test(words),
    ).map(([family]) => family)
  const meant = found.filter(({ account, name }) => {
    const families = beside(name)
    return families.length === 0 || families.includes(account.family)
  })
  const logins = [...new Set(meant.map(({ account }) => account))]
  // What they come from says nothing about where they go.
  const said = FAMILY_WORDS.filter(([, is]) => is.test(words.replace(familyFrom(is), ' , '))).map(([family]) => family)
  const some = logins.filter(({ family }) => said.includes(family))
  return anywhere && logins.length > 1 && some.length > 0 ? some : logins
}

/** The login that the tasks have to come from. It leaves tasks out, so what the user wrote of it may not be missed. */
function sourceOf(asked: Named, takesAll: boolean, sources: Found[], words: string, accounts: Account[]) {
  const named = toldApart(sources, words, false)
  const [first, ...more] = named
  if (!asked.from) {
    if (first && takesAll)
      throw new BotRefused(`The owner named ${loginName(first)} as where the tasks come from: give it in from.`)
    return null
  }
  if (!accounts.some((one) => isLogin(one, asked.from)))
    throw new BotRefused(`There is no login "${inLine(asked.from, 60)}".`)
  if (more.length > 0) throw new BotRefused(severalOf(named))
  if (!first || !isLogin(first, asked.from))
    throw new BotRefused(`The owner did not name "${inLine(asked.from, 60)}" as where the tasks come from. ${HOW}`)
  return first
}

/** The login that the words name as where the tasks go. Never the first of several, and never a guess. */
function targetOf({ login: which, model }: Named, named: Found[], words: string, picked: ReadonlySet<string>) {
  const to = named.filter(({ place }) => place === 'to')
  let logins = toldApart(to, words, to.length === named.length)
  const narrow = (is: (account: Account) => boolean) => {
    if (logins.length > 1 && logins.some(is)) logins = logins.filter(is)
  }
  narrow(({ id }) => picked.has(id))
  if (model) narrow(({ info }) => info?.models.some((one) => isModel(one, model)) === true)
  const [login, ...more] = logins
  if (more.length > 0) throw new BotRefused(severalOf(logins))
  if (!login) {
    if (!which) return null
    throw new BotRefused(`The owner did not name the login "${inLine(which, 60)}" as where tasks go. ${HOW}`)
  }
  if (!which) throw new BotRefused(`The owner named ${loginName(login)}: give it in login.`)
  if (!isLogin(login, which)) throw new BotRefused(`The owner named ${loginName(login)}, not "${inLine(which, 60)}".`)
  return login
}

const severalOf = (logins: Account[]) =>
  `Their words may mean several logins: ${logins.map(loginName).join(', ')}. Nothing was switched, and you never guess. Ask which one, with Claude, Codex or Antigravity where the names are the same.`

/** The logins that the user chose from the list of "@", by their ids. */
const picksOf = (chips: TextChip[] = []) => new Set(chips.flatMap(({ ref }) => (ref?.kind === 'login' ? [ref.id] : [])))

const isLogin = (login: Account, which: string) =>
  which === login.id || [login.label, loginName(login)].some((name) => plain(name) === plain(which))

/** What the user may call a login: its name, its address, or what stands before the "@" there. */
const namesOf = ({ label, info }: Account): string[] =>
  [label, info?.email ?? '', (info?.email ?? '').split('@')[0] ?? ''].filter((name) => plain(name).length > 2)

const FAMILY_WORDS: [Family, RegExp][] = [
  ['claude', /\b(?:claude|anthropic)\b/],
  ['codex', /\b(?:codex|chatgpt|gpt|openai)\b/],
  ['antigravity', /\b(?:antigravity|gemini|google)\b/],
]

const ANY_FAMILY = `(?:${FAMILY_WORDS.map(([, { source }]) => source).join('|')})`

/** Such a word where it only says which tasks are meant, like "Codex tasks" or "from Codex to …". */
const familyFrom = ({ source: is }: RegExp): RegExp => {
  const source = '(?:from|off|(?:tasks?|those|ones) (?:on|at|with|using|of|in|that use)) (?:the )?'
  const ends = String.raw`(?= (?:to|onto|into)\b| ?,| ?$)`
  const after = String.raw` ?(?:(?:login |account )?(?:tasks?|agents?|projects?)\b|တွေ|ကနေ|(?:က|မှ|ပေါ်က)(?![\u102b-\u103e])|(?:နဲ့|မှာ|ပေါ်မှာ).{0,20}?(?:တဲ့|တာ))`
  return new RegExp(`\\b${source}${is}${ends}|${is}${after}`, 'gu')
}

/** Whether a word is written as a login: after "to" and the like, or beside a word for an agent. */
function isMeant(words: string, name: string): boolean {
  const before = String.raw`\b(?:to|onto|on|at|with|using|use|from|off|login|account) `
  const after = String.raw` ?(?:login\b|account\b|အကောင့်|ကို|နဲ့|သို့|ပေါ်|မှာ|ကနေ|(?:က|မှ)(?![\u102b-\u103e]))`
  const is = finds(name).source
  return new RegExp(`(?:${before}|${ANY_FAMILY} )${is}|${is}(?:${after}| ${ANY_FAMILY})`, 'u').test(words)
}

/**
 * How a name stands in the words: `to`, as where something goes; `from`, as what it comes from, like "YEC က", "from
 * YEC" or "tasks on YEC to …"; `at`, which may be both, like "on YEC". `null`: it does not stand there.
 */
function placeOf(words: string, name: string): Place | null {
  const places = [...words.matchAll(finds(name))].map(({ index, 0: found }): Place => {
    const [before, after] = [words.slice(0, index), words.slice(index + found.length)]
    if (LEAVES.test(before) || FROM.test(after)) return 'from'
    // "All Saya tasks".
    if (/^ (?:login |account )?tasks?\b/.test(after)) return 'from'
    if (/\b(?:tasks?|those|ones) (?:on|at|with|using|that use) $/.test(before) && /\bto\b/.test(after)) return 'from'
    return /\b(?:on|at) $/.test(before) || AT.test(after) ? 'at' : 'to'
  })
  return (['to', 'at', 'from'] as const).find((place) => places.includes(place)) ?? null
}
const LEAVES = new RegExp(`\\b(?:from|off|leaves?) (?:${ANY_FAMILY} )?$`)
const AFTER = `^ ?(?:${ANY_FAMILY} ?)?(?:login |account |အကောင့် ?)?`
const FROM = new RegExp(`${AFTER}(?:(?:ကနေ|က|မှ|ပေါ်က)(?![\u102b-\u103e])|(?:ပေါ်)?မှာ.{0,20}?(?:တဲ့|တာ))`, 'u')
const AT = new RegExp(`${AFTER}(?:မှာ|ပေါ်)`, 'u')

// ---- Which model and effort ----

type Model = NonNullable<Account['info']>['models'][number]

export const isModel = ({ id, name }: { id: string; name: string }, wanted: string): boolean =>
  id === wanted || modelWords(name) === modelWords(wanted)

/**
 * The models that the words name, each once, and how. "Opus" alone is the newest one of that name. `asked`: what the bot
 * names, because a word like "GPT" may also say of which kind a login is.
 */
function modelsIn(words: string, models: Model[], asked: string): { plainly: string; name: string; place: Place }[] {
  const names = [...new Map(models.map(({ name }) => [modelWords(name), name]))]
  const whole = names.flatMap(([plainly, name]) => {
    const place = placeOf(words, plainly)
    return place ? [{ plainly, name, place }] : []
  })
  const found = whole.filter(
    ({ plainly: one }) => !whole.some(({ plainly: other }) => other !== one && other.includes(one)),
  )
  const rest = without(
    words,
    names.map(([plainly]) => plainly),
  )
  const kindOf = ({ name }: { name: string }) => modelWords(name).split(' ')[0] ?? ''
  for (const kind of new Set(models.map(kindOf).filter((one) => /^[a-z]{3,}$/.test(one)))) {
    const newest = models.find((one) => !one.older && kindOf(one) === kind)
    // "Opus 4" is not the newest one where that is another.
    const place = placeOf(rest.replace(new RegExp(`(?<![a-z0-9])${kind} \\d`, 'g'), ' , '), kind)
    if (!newest || !place || found.some(({ name }) => isModel(newest, name))) continue
    if (FAMILY_WORDS.some(([, is]) => is.test(kind)) && !isModel(newest, asked)) continue
    found.push({ plainly: kind, name: newest.name, place })
  }
  return found
}

function effortOf(wanted: string): Effort | null {
  const known = Effort.options.find((one) => one === wanted.toLowerCase() || plain(EFFORT_NAMES[one]) === plain(wanted))
  return known && known !== 'ultracode' ? known : null
}

const EFFORT = '(?:extra high|x high|xhigh|low|medium|high|max)'
/** An effort, or a word like one, that only says which tasks are meant, like "high priority tasks" or "from low". */
const EFFORT_OF_TASKS = new RegExp(
  [
    `\\b(?:from|off) (?:effort )?${EFFORT}\\b(?: effort)?`,
    `\\bpriority (?:is )?${EFFORT}\\b|\\b${EFFORT} priority\\b`,
    `\\b${EFFORT} (?:(?!(?:all|the|my|these|those|every|for|on|in|of|to|with|and)\\b)[a-z0-9]+ ){0,3}(?:tasks?|projects?|agents?|ones)\\b`,
    `\\b(?:tasks?|those|ones) (?:(?:that|which) (?:are |have |use )?)?(?:(?:on|at|with|using|of|in) )?(?:effort )?${EFFORT}\\b(?: effort)?(?= to\\b)`,
    `\\b${EFFORT}\\b(?: effort)? ?(?:ကနေ|(?:က|မှ)(?![\\u102b-\\u103e])|(?:နဲ့|မှာ|ဖြစ်).{0,20}?(?:တဲ့|တာ))`,
  ]
    .join('|')
    .normalize('NFC'),
  'gu',
)

/** The efforts that the words name. The "high" of "extra high" is none of its own. */
function effortsIn(words: string): Set<Effort> {
  const rest = words.replace(/\b(?:extra high|x high|xhigh)\b/g, ' , ')
  const plainly = (['low', 'medium', 'high', 'max'] as const).filter((one) => new RegExp(`\\b${one}\\b`).test(rest))
  return new Set<Effort>([...plainly, ...(rest === words ? [] : (['xhigh'] as const))])
}

// ---- The words ----

/**
 * What they wrote themselves, without what a task is called that they picked from the list, which an agent may have
 * chosen so that it names a login, and without code and quotes, but for a quote that is only one of these names.
 */
function ownWords({ text, chips = [] }: { text: string; chips?: TextChip[] | undefined }, names: string[]): string {
  const known = new Set(names.map(plain))
  return chips
    .filter(({ ref }) => ref?.kind !== 'login' && ref?.kind !== 'project')
    .toSorted((one, other) => other.at - one.at)
    .reduce((rest, { at, length }) => `${rest.slice(0, at)} ${rest.slice(at + length)}`, text)
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|^[ \t]*>.*$/gm, ' ')
    .replace(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»|「[^」\n]*」/g, (quote) => (known.has(plain(quote)) ? quote : ' '))
}

/**
 * The sentences that ask for a switch, as `OwnerGate` reads them. What stands in another one, like in "Do not switch to
 * …", is not asked for, and a name with the end of a sentence in it makes none of its own.
 */
function asking(text: string, everything: boolean, names: string[]): string[] {
  const lower = (words: string) => words.normalize('NFC').toLowerCase().replace(UNSEEN, '')
  return (
    names
      .map((name) => lower(name).trim())
      .filter((name) => /[.!?]\s|[။\n]/.test(name))
      .reduce((rest, name) => rest.replaceAll(name, ' , '), lower(text))
      // Who they write to is no project of that name.
      .replaceAll('vecdo bot', ' ')
      .replace(/(^|[.!?။\n]\s*)(?:(?:hey|hi|hello|ok|okay) )?vecdo ?(?:,|ရေ)/g, '$1 ')
      .replace(/([:,၊–-])[ \t]*\n+/g, '$1 ')
      .split(/(?<=[.!?])(?=\s)|(?<=။)|\n+/)
      .filter((said) => {
        const one = said.replace(/(?<=[\u1000-\u109f])\s+(?=[\u1000-\u109f])/g, '')
        return SWITCH.test(one) && (!everything || EVERYTHING.test(one)) && !asksNothing(said)
      })
  )
}

/** Letters that nobody sees. */
const UNSEEN = /[\u200b-\u200f\u2060\ufeff]/g

/** Words to look for names in: small letters and single spaces, also between Latin letters and Burmese ones. */
const plain = (text: string): string =>
  text
    .normalize('NFC')
    .toLowerCase()
    .replace(UNSEEN, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .replace(/(?<=[a-z0-9])(?=[\u1000-\u109f])|(?<=[\u1000-\u109f])(?=[a-z0-9])/g, ' ')
    .trim()

/** Finds a name as whole words. A number goes on after a dot: "Opus 5" does not stand in "Opus 5.6". */
const finds = (name: string): RegExp => {
  const words = plain(name)
  return new RegExp(`(?<![a-z0-9])${words || '(?!)'}(?![a-z0-9])${/\d$/.test(words) ? '(?! \\d)' : ''}`, 'gu')
}

/** The longest first, so that no part of one stays behind. A name of a few letters stands in too many other words. */
const without = (words: string, names: string[]): string =>
  names
    .filter((name) => plain(name).length > 2)
    .toSorted((one, other) => other.length - one.length)
    .reduce((rest, name) => rest.replace(finds(name), ' , '), words)

/** The words of a name by which somebody may call it, like "shop" of "shop-website". */
const partsOf = (name: string): string[] => {
  const parts = plain(name).split(' ')
  return parts.length === 1 ? parts : parts.filter((part) => part.length > 2)
}

const modelWords = (name: string) => plain(name.replace(/^claude (?=\w)/i, ''))
