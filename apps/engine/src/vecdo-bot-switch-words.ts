import { type Account, EFFORT_NAMES, Effort, type Family, type Project, type TextChip } from '@vecdo/protocol'
import { loginName } from './references.ts'
import { BotRefused } from './vecdo-bot.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { EVERYTHING, wordsOf } from './vecdo-bot-owner.ts'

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
  /** Only the tasks that go on with this login now. */
  from: string
  login: string
  model: string
  effort: string
}

/** What there is to name. `tasks`: what those are called that the bot named, which is no word of the user. */
export interface Known {
  accounts: Account[]
  projects: Pick<Project, 'name'>[]
  tasks: string[]
}

/** What leaves some out of all, like "all others". */
const LESS = wordsOf('others?|rest|remaining|skip|leave|leaving|exclud(?:e|es|ed|ing)', 'ကျန်(?!း)|ကိုထား|အပြင်|ခြား')

/** More tasks than this at once need a word for "all". */
const MOST_BY_NAME = 10

/** What the bot named, as the user wrote it in this message. Throws with what is in the way. */
export function readSwitch(
  message: { text: string; chips?: TextChip[] | undefined },
  asked: Named & { tasks: string[] },
  { accounts, projects, tasks }: Known,
): { login: Account | null; from: Account | null; effort: Effort | null } {
  const { model } = asked
  const models = accounts.flatMap(({ info }) => info?.models ?? [])
  const names = [...accounts.flatMap(namesOf), ...[...models, ...projects].map(({ name }) => name)]
  const all = plain(asking(ownWords(message, names), asked.everything))
  if (!all) throw new BotRefused(`Their sentence that asks for it names nothing. ${HOW}`)
  let words = without(all, tasks)
  if (asked.tasks.length > MOST_BY_NAME && !EVERYTHING.test(all))
    throw new BotRefused(
      `Those are ${asked.tasks.length} tasks, and the owner wrote no word for all of them. Ask them which they mean.`,
    )
  if (asked.everything && LESS.test(words))
    throw new BotRefused('Their words leave some out, so not everything is meant. Give those that are meant in tasks.')

  // A project holds many tasks, so each has to stand in their words, at least with a part of its name.
  for (const { name } of asked.projects) {
    if (!partsOf(name).some((part) => finds(part).test(words)))
      throw new BotRefused(`The owner did not name the project "${inLine(name, 80)}". ${HOW}`)
  }
  const isLoginToo = (name: string) => accounts.flatMap(namesOf).some((one) => finds(name).test(plain(one)))
  const project = projects.find(({ name }) => plain(name).length > 2 && finds(name).test(words) && !isLoginToo(name))
  if (asked.everything && project)
    throw new BotRefused(
      `The owner named the project "${inLine(project.name, 80)}", so not everything is meant. Give it in projects.`,
    )
  const whole = asked.projects.map(({ name }) => name)
  const partly = whole.filter((name) => !finds(name).test(words)).flatMap(partsOf)
  // What a project is called names no login.
  words = without(words, whole)

  const named = loginsIn(words, accounts)
  const sources = named.filter(({ place }) => place === 'from')
  const from = sourceOf(asked, sources, words, accounts)
  const login = targetOf(asked, named, words, picksOf(message.chips))
  if (login && namesOf(login).some((name) => partly.includes(plain(name))))
    throw new BotRefused(
      `Their words may mean a project or the login ${loginName(login)}. Nothing was switched. Ask them which.`,
    )
  // What a login is called is no model and no effort.
  words = without(words, accounts.flatMap(namesOf))

  const found = modelsIn(words, models)
  if (found.some(({ place }) => place === 'from') && asked.tasks.length === 0)
    throw new BotRefused(
      'The owner named a model as what the tasks have now, and Vecdo does not choose tasks by that. Name each of these tasks in tasks.',
    )
  const targets = found.filter(({ place }) => place !== 'from').map(({ name }) => name)
  if (targets.length > 1)
    throw new BotRefused(`The owner named several models: ${targets.join(', ')}. Ask them which one. ${HOW}`)
  if (model) {
    const wanted = models.filter((one) => isModel(one, model))
    if (wanted.length === 0) throw new BotRefused(`No login has a model "${inLine(model, 60)}". ${HOW}`)
    const isNamed =
      targets.length > 0 ? wanted.some((one) => isModel(one, targets[0] ?? '')) : isNewest(wanted, models, words)
    if (!isNamed) throw new BotRefused(`The owner did not name the model "${inLine(model, 60)}". ${HOW}`)
  } else if (targets[0]) throw new BotRefused(`The owner named the model ${targets[0]}: give it in model.`)

  words = without(
    words,
    models.map(({ name }) => modelWords(name)),
  )
  const effort = asked.effort ? effortOf(asked.effort) : null
  if (asked.effort && !effort) throw new BotRefused('The effort is one of: low, medium, high, xhigh, max.')
  const efforts = effortsIn(words)
  if (effort && !efforts.has(effort))
    throw new BotRefused(`The owner did not name the effort ${EFFORT_NAMES[effort]}. ${HOW}`)
  if (effort && efforts.size > 1)
    throw new BotRefused(
      `The owner named several efforts: ${[...efforts].map((one) => EFFORT_NAMES[one]).join(', ')}. Ask them which one. ${HOW}`,
    )
  return { login, from, effort }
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
      return place ? [{ account, name, place }] : []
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
  const said = FAMILY_WORDS.filter(([, is]) => is.test(words)).map(([family]) => family)
  const some = logins.filter(({ family }) => said.includes(family))
  return anywhere && logins.length > 1 && some.length > 0 ? some : logins
}

/** The login that the tasks have to come from. It leaves tasks out, so what the user wrote of it may not be missed. */
function sourceOf(asked: Named & { tasks: string[] }, sources: Found[], words: string, accounts: Account[]) {
  const named = toldApart(sources, words, false)
  const [first, ...more] = named
  if (!asked.from) {
    if (first && asked.tasks.length === 0)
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

/**
 * How a name stands in the words: `to`, as where something goes; `from`, as what it comes from, like "YEC က", "from
 * YEC" or "tasks on YEC to …"; `at`, which may be both, like "on YEC". `null`: it does not stand there.
 */
function placeOf(words: string, name: string): Place | null {
  const places = [...words.matchAll(finds(name))].map(({ index, 0: found }): Place => {
    const [before, after] = [words.slice(0, index), words.slice(index + found.length)]
    if (/\b(?:from|off|leaves?) $/.test(before) || FROM.test(after)) return 'from'
    if (/\b(?:tasks?|those|ones) (?:on|at|with|using|that use) $/.test(before) && /\bto\b/.test(after)) return 'from'
    return /\b(?:on|at) $/.test(before) || AT.test(after) ? 'at' : 'to'
  })
  return (['to', 'at', 'from'] as const).find((place) => places.includes(place)) ?? null
}
const AFTER = `^ ?(?:login |account |အကောင့် ?)?`
const FROM = new RegExp(`${AFTER}(?:(?:ကနေ|က|မှ|ပေါ်က)(?![\u102b-\u103e])|(?:ပေါ်)?မှာ.{0,20}?(?:တဲ့|တာ))`, 'u')
const AT = new RegExp(`${AFTER}(?:မှာ|ပေါ်)`, 'u')

// ---- Which model and effort ----

type Model = NonNullable<Account['info']>['models'][number]

export const isModel = ({ id, name }: { id: string; name: string }, wanted: string): boolean =>
  id === wanted || modelWords(name) === modelWords(wanted)

/** The models that the words name, each once, and how. */
function modelsIn(words: string, models: { name: string }[]): { name: string; place: Place }[] {
  const names = [...new Map(models.map(({ name }) => [modelWords(name), name]))]
  const found = names.flatMap(([plainly, name]) => {
    const place = placeOf(words, plainly)
    return place ? [{ plainly, name, place }] : []
  })
  return found.filter(({ plainly: one }) => !found.some(({ plainly: other }) => other !== one && other.includes(one)))
}

/** "Opus" alone is the newest one of that name. */
function isNewest(wanted: Model[], models: Model[], words: string): boolean {
  return wanted.some(({ name }) => {
    const [kind = ''] = modelWords(name).split(' ')
    const first = models.find((one) => !one.older && modelWords(one.name).split(' ')[0] === kind)
    const alone = new RegExp(`${finds(kind).source}(?! \\d)`, 'u')
    return /^[a-z]+$/.test(kind) && first?.name === name && alone.test(words)
  })
}

function effortOf(wanted: string): Effort | null {
  const known = Effort.options.find((one) => one === wanted.toLowerCase() || plain(EFFORT_NAMES[one]) === plain(wanted))
  return known && known !== 'ultracode' ? known : null
}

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

/** The sentences that ask for a switch, as `OwnerGate` reads them. What stands in another one is not asked for. */
function asking(text: string, everything: boolean): string {
  return text
    .normalize('NFC')
    .replace(UNSEEN, '')
    .replace(/([:,၊–-])[ \t]*\n+/g, '$1 ')
    .split(/(?<=[.!?])(?=\s)|(?<=။)|\n+/)
    .filter((said) => {
      const one = said.toLowerCase().replace(/(?<=[\u1000-\u109f])\s+(?=[\u1000-\u109f])/g, '')
      return SWITCH.test(one) && (!everything || EVERYTHING.test(one))
    })
    .join(' ')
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
