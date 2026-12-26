import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  type Account,
  type Automation,
  type AutomationMode,
  botEfforts,
  type CardRow,
  type CardWords,
  Effort,
  GithubEvent,
  methods,
  newTaskModel,
  newTaskStart,
  type Params,
  type Schedule,
  TIME_OF_DAY,
} from '@vecdo/protocol'
import { z } from 'zod'
import {
  AUTOMATION_FIELDS,
  type AutomationFields,
  type AutomationLines,
  automationLines,
  fieldsOf,
  INSTRUCTION_LETTERS,
  leftOf,
  nextRun,
} from '../automation-words.ts'
import { withoutSecrets } from '../masking.ts'
import { loginName } from '../references.ts'
import { type Store, sortedSchedule } from '../store.ts'
import { count, inLine, shortId, withoutUnseen } from '../vecdo-bot-lines.ts'
import { alike, automationNamed, loginNamed, modelNamed, projectNamed } from '../vecdo-bot-named.ts'
import { brokenLogin } from '../vecdo-bot-rules.ts'
import { RUNS_A_DAY } from '../watchers.ts'
import { type CardAt, CardRefused, cardKind } from './kind.ts'

// The card with which Vecdo Bot makes an automation, changes one, or turns one on or off, as the owner chose on
// 2026-12-23 (D1). Nothing of it happens before the user presses its button, because an automation runs again and again
// without them. Deleting one is not part of it. What an attack on it would try, and what stands against it:
//
// - An instruction from a page. The bot may have been fooled by what it read, so the card says that the bot wrote it, and
//   the base says when text from outside was before it, also in the answer to which the user said "yes, do that". Its
//   runs are marked with that then, like a task that the bot starts, so that the bot lets nothing of them run outside the
//   data guard, and later cards about it say so. A new one may at most what one that the user makes by hand may at first
//   ("Ask first"), and no card brings words of the bot into runs that nothing holds, as those of a project with Full
//   access that do not only report. Where the user gives that later, it counts for its runs as for all of their tasks.
// - Words that hide in a long instruction, or that do more than they say. All of it stands on the card, not longer than a
//   user reads, without letters that nobody sees, gaps that push words out of sight, and words that switch something on in
//   an agent. A branch and a label cannot read like words of Vecdo. What the bot does not get to read, it cannot replace.
// - A schedule that uses up a login. A card brings at most as many runs a day as Vecdo starts for news, and says how many
//   that are in a week, on which login, and what that has left. Never an API key.
// - A card that is not true any more. The base compares its words at the press, and this kind what they do not show, like
//   the end of a long instruction, once more in the same moment as the automation is saved.

const INSTRUCTION_LINES = 80
const NAME_LETTERS = 80
/** What joins letters, in any number. */
const JOINERS = '(?:[\\u200b-\\u200d]|\\ufe0f)*'
/** Marks of scripts whose words have three on one letter at most, and those that belong to no script. */
const FEW = ['Inherited', 'Cyrillic', 'Syriac', 'Ethiopic', 'Coptic', 'Glagolitic', 'Nko', 'Thai', 'Lao']
const FEW_MARKS = `(?!\\ufe0f)(?=\\p{M})[${FEW.map((name) => `\\p{Script=${name}}`).join('')}]`
/**
 * How many marks one letter may carry, because more of them cover the lines around, also with joiners or other marks
 * between them: eight, as scripts like Burmese may need, and three of those that need no more.
 */
const COVERS = new RegExp(
  `(?:\\p{M}${JOINERS}){9}|(?:${FEW_MARKS}(?:[\\u200b-\\u200d]|\\ufe0f|(?!${FEW_MARKS})\\p{M})*){4}`,
  'u',
)
/** Marks that are drawn through a letter, so that it looks taken out. */
const STRIKES = /[\u0334-\u0338\u20d2\u20d3\u20d8-\u20da\u20e0\u20e5\u20e6\u20ea\u20eb\u{1bc9e}]/u
/** What Claude Code takes for more than a word wherever it stands: every run would start many agents, or think longest. */
const SWITCHES = /ultra(?:code|think)/i
/** What the bot reads where Vecdo hid a password, a key or a sign-in. */
const HID = /\[hidden\b|🔑[^\n]{1,200}\(hidden\)/u
/** What git takes in no name of a branch. Without gaps, none reads like more words of Vecdo. */
const NO_BRANCH = /[\s~^:?*[\\]|\.\.|@\{|^[-/.]|[/.]$/
/** What reads as a quote of two strokes, and of one, of which only two in a row do. */
const DOUBLE =
  '"\\u02ba\\u02dd\\u02ee\\u02f5\\u02f6\\u05f4\\u201c-\\u201f\\u2033\\u2034\\u2036\\u2037\\u2057\\u275d\\u275e\\u3003\\u301d-\\u301f\\uff02\\u{1f676}-\\u{1f678}«»'
const SINGLE = "'`´\\u02b9-\\u02bd\\u05f3\\u2018-\\u201b\\u2032\\u2035\\u275b\\u275c\\ua78b\\ua78c\\uff07"
/** Two letters of Cree look like one too, and are letters only beside others of it. */
const CREE = '(?![\\u1425\\u1426])\\p{Script=Canadian_Aboriginal}'
const QUOTE = `[${DOUBLE}]|(?<!${CREE})[\\u1425\\u1426](?!${CREE})`
/** What would end a name that stands in quotes: a whole run of them, also with joiners between, or over a gap. */
const QUOTES = new RegExp(
  `(?:${QUOTE}|\\s[\\u030b\\u030e])(?:${JOINERS}(?:${QUOTE}|[${SINGLE}]))*|[${SINGLE}](?:${JOINERS}(?:${QUOTE}|[${SINGLE}]))+`,
  'gu',
)
/**
 * All that a branch or a label is made of. They stand in quotes among the words of Vecdo, so it is a list of what they may
 * have, and not of what would end those: letters with their marks, digits, emoji, and the signs of a keyboard without
 * quotes, but for an apostrophe and the dots and dashes of other scripts within a word. No sign fits two of these, so
 * that a long one is looked at only once.
 */
const PLAIN = new RegExp(
  `^(?:${[
    /[ !#-&(-@[-_{-~](?:(?<=[\d#*])\ufe0f?\u20e3)?/,
    /(?:(?![\p{Lm}\p{Script=Canadian_Aboriginal}\ua78b\ua78c])\p{L}|[\u30fc\u3005\u309d\u309e\u30fd\u30fe\u17d7\u0e46\u0ec6\u0640])(?:\p{M}|[\u200b-\u200d])*/u,
    /(?<=[\p{L}\p{M}])['\u00b7\u05be\u0f0b\u30fb](?=\p{L})/u,
    /(?!\p{ASCII})\p{N}/u,
    /\p{RI}/u,
    /(?![\p{L}\p{N}])\p{Extended_Pictographic}(?:\ufe0f|\u200d|[\u{1f3fb}-\u{1f3ff}])*/u,
  ]
    .map(({ source }) => source)
    .join('|')})+$`,
  'u',
)
/** GitHub takes no longer one. */
const LABEL_LETTERS = 50
/** The days as the bot says them, each at its number in a schedule. */
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const
/** The times of one that waits for something in GitHub, as the editor gives it: they start nothing there. */
const UNUSED: Schedule = { days: [1, 2, 3, 4, 5], times: ['09:00'] }
/** How much each mode allows. */
const RIGHTS: Record<AutomationMode, number> = { report: 0, ask: 1, code: 2 }

const Named = z.string().trim().min(1).max(200)

/** What the bot says. What it leaves out stays as it is. */
const values = z.object({
  automation: Named.optional().describe(
    'The one to change, or to turn on or off: its id or its name, as list_automations shows it. Without it: a new one',
  ),
  on: z.boolean().optional().describe('true turns it on, false turns it off'),
  project: Named.optional().describe('Only for a new one: the project in which it runs'),
  name: z.string().trim().min(1).max(NAME_LETTERS).optional().describe('A short name'),
  instruction: z
    .string()
    .max(INSTRUCTION_LETTERS)
    .optional()
    .describe(
      `All that each run is told, in the language of the owner: what it looks at or does, and what it reports. They read all of it on the card, so only what counts, in at most ${INSTRUCTION_LINES} lines`,
    ),
  days: z.array(z.enum(DAYS)).min(1).max(7).optional().describe('On which days it runs'),
  times: z
    .array(z.string().regex(TIME_OF_DAY, 'A time like 09:00'))
    .min(1)
    .max(RUNS_A_DAY)
    .optional()
    .describe('At which times, like 09:00, by the clock of this computer'),
  event: GithubEvent.optional().describe('What starts it in GitHub, instead of days and times'),
  branch: Named.optional().describe('With checkFailed: on which branch. Without it: the main one'),
  label: z.string().trim().min(1).max(LABEL_LETTERS).optional().describe('With issueLabeled: which label'),
  login: Named.optional().describe('Its login. Without it: the one with which the owner begins new tasks'),
  model: Named.optional().describe('The id or the name of a model of this login'),
  effort: Effort.exclude(['ultracode']).optional().describe('How much it thinks'),
  may: z
    .enum(['report', 'ask'])
    .optional()
    .describe(
      'What its runs may do, always for a new one. report: only read, and tell what they found. ask: work like a task, and ask before they change something elsewhere. Take report when that is enough',
    ),
})
type Values = z.output<typeof values>

export interface AutomationChange {
  id: string
  /** What the press sets: all of it for a new one, else only what changes. */
  sets: Partial<AutomationFields>
  /** What it was when the card was prepared, as a hash: the user may have written a password there. `null`: it is new. */
  was: string | null
  /** How many letters that nobody sees were taken out of the instruction. */
  unseen: number
}

export const automation = cardKind<typeof values, AutomationChange>({
  name: 'automation',
  instructs: true,
  about:
    'The owner wants something done again and again, at times or on news from GitHub, or one of their automations changed, turned on or turned off. Of one that is there, say only what is to be otherwise. More rights than to ask first, news from elsewhere, like a folder, and deleting are theirs, on the page Automations.',
  values,

  resolve(given, { parts: { store } }) {
    const before = given.automation === undefined ? null : automationNamed(store, given.automation)
    if (before && given.project !== undefined)
      throw new CardRefused('An automation stays in its project. Make a new one there, and turn this one off.')
    const projectId = before?.projectId ?? projectNamed(store, needed(given.project, 'project')).id
    const { text: prompt, unseen } = instructionOf(given, before)
    const after: AutomationFields = {
      ...{ projectId, name: nameOf(given, before), prompt, ...startsOf(given, before), mode: modeOf(given, before) },
      ...{ from: before?.from ?? null, repositories: before?.repositories ?? [] },
      ...worksWith(store, given, before),
      on: given.on ?? before?.on ?? true,
    }
    const changed = AUTOMATION_FIELDS.filter((field) => !before || !isDeepStrictEqual(before[field], after[field]))
    if (changed.length === 0)
      throw new CardRefused(`${quoted(after.name)} is like that already, so there is nothing to change.`)
    const sets: Partial<AutomationFields> = Object.fromEntries(changed.map((field) => [field, after[field]]))
    return { id: before?.id ?? randomUUID(), sets, was: before && hashOf(before), unseen }
  },

  // Said anew for the same new one, it takes the place of the card before.
  of: ({ id, sets, was }) => (was === null ? `new ${sets.projectId} ${alike(sets.name ?? '')}` : id),

  async check({ id, sets, was }, { parts: { store, automations }, now }) {
    const before = store.findAutomation(id) ?? null
    if (was !== null && !before) throw new CardRefused('This automation is deleted.')
    const wanted = wantedOf(before, sets)
    // One that is only turned off needs nothing to be right, so that it works also when its login is gone.
    if (onlySwitches(sets) && !wanted.on) return
    if (!store.listProjects().some((project) => project.id === wanted.projectId))
      throw new CardRefused('Its project is not in Vecdo any more.')
    judge(store, id, before, sets, now)
    await automations.check(paramsOf(id, wanted))
  },

  describe,

  // As it is after it, because the user may ask for one part of it. What was not changed the card shows too.
  asks({ id, sets }) {
    return onlySwitches(sets)
      ? { does: 'automation.switch', params: { id, on: sets.on } }
      : { does: 'automation.save', params: { id, ...sets } }
  },

  async apply(change, { parts: { store, automations }, now, outside }) {
    const { id, sets, was } = change
    // These words were compared with the card right before this, and once more when it is saved.
    const words = () => JSON.stringify(lasting(describe(change, { parts: { store }, now })))
    const read = words()
    const still = () => {
      const is = store.findAutomation(id)
      if ((is ? hashOf(is) : null) !== was || words() !== read)
        throw new CardRefused('Something of it was changed at the same moment, so nothing was done.')
    }
    still()
    const wanted = wantedOf(store.findAutomation(id) ?? null, sets)
    if (onlySwitches(sets)) automations.switch(id, wanted.on)
    else {
      const from = writes(sets) ? outside?.chatId : null
      await automations.save(paramsOf(id, wanted), { still, outside: from, on: wanted.on })
    }
    return { said: doneWords(change, wanted, now) }
  },

  settle(change, { parts: { store }, now }) {
    const before = store.findAutomation(change.id) ?? null
    const wanted = wantedOf(before, change.sets)
    if (before && isDeepStrictEqual(fieldsOf(before), fieldsOf(wanted)))
      return { state: 'done', said: doneWords(change, wanted, now) }
    return {
      state: 'failed',
      said: 'Vecdo ended before this was done. Ask for it again, or do it on the page Automations.',
    }
  },
})

// ---- The words of the card ----

/** What each line is about, in its order: what is short first, and the instruction right above the button. */
const LINES = [
  ['project', 'Project'],
  ['name', 'Name'],
  ['on', 'On or off'],
  ['when', 'It runs'],
  ['login', 'Login'],
  ['may', 'It may'],
  ['from', 'Starts from'],
  ['others', 'May change too'],
  ['instruction', 'Instruction'],
] as const

/** The button of each card, and how the user goes back after it. */
const ENDS = {
  Make: { button: 'Make it', back: 'Turn it off or delete it on the page Automations.' },
  Change: { button: 'Change it', back: 'Change it back on the page Automations. What it is now stays written here.' },
  'Turn on': { button: 'Turn it on', back: 'Turn it off again on the page Automations.' },
  'Turn off': { button: 'Turn it off', back: 'Turn it on again on the page Automations.' },
}

function describe(change: AutomationChange, { parts: { store }, now }: Told): CardWords {
  const { id, sets, was } = change
  const before = store.findAutomation(id) ?? null
  const after = wantedOf(before, sets)
  const is = before && automationLines(store, before)
  const will = automationLines(store, after)
  const isSwitch = onlySwitches(sets)
  const rows = LINES.flatMap(([key, label]): CardRow[] => {
    const [old, next] = [is?.[key] ?? undefined, will[key]]
    if (next === null) return []
    const changes = is === null || old !== next
    // Its name stands in the title, and that it is on needs no words.
    if (key === 'name' && !changes) return []
    if (key === 'on' && after.on && (is === null || !changes)) return []
    // One that is only turned off runs nothing, so what its runs were like has no place here.
    if (isSwitch && !after.on && !['project', 'on', 'when'].includes(key)) return []
    const byBot = (key === 'name' && 'name' in sets) || (key === 'instruction' && 'prompt' in sets)
    const row = {
      ...{ label, ...(old === undefined ? {} : { now: old }), will: next },
      ...(key === 'instruction' ? { long: true } : {}),
      ...(byBot ? { byBot } : {}),
    }
    return [row, ...moving(key, { store, before, after, now })]
  })
  const does = was === null ? 'Make' : !isSwitch ? 'Change' : after.on ? 'Turn on' : 'Turn off'
  return {
    ...{ title: `${does} the automation ${quoted(before?.name ?? after.name)}?`, rows, ...ENDS[does] },
    notes: notesOf(change, before, after, {
      outside: before !== null && store.outsideIn(id) !== null,
      waits: before !== null && catchesUp(before, store.getWatch(id)),
    }),
  }
}
type Told = { parts: { store: Store }; now: CardAt['now'] }

/**
 * Whether one that is turned on again finds what came meanwhile: only when it had a first look, from which it counts. Which
 * files changed while it was off nobody knows, so there only what waits already.
 */
const catchesUp = ({ trigger }: Automation, watch: ReturnType<Store['getWatch']>) =>
  watch !== null && (trigger.kind !== 'folder' || watch.waiting.length > 0)

/** What belongs below a line, and changes with the time by itself. */
function moving(
  below: keyof AutomationLines,
  { store, before, after, now }: { store: Store; before: Automation | null; after: AutomationFields; now: number },
): CardRow[] {
  const row = (label: string, is: string | null, will: string) => [
    { label, ...(is === null ? {} : { now: is }), will, moves: true },
  ]
  if (below === 'when') {
    const [is, next] = [before && nextRun(before, now), nextRun(after, now)]
    const will = after.on && after.trigger.kind === 'schedule' ? `${next}, by the clock of this computer` : next
    return row('Next run', is === next ? will : is, will)
  }
  if (below === 'login') {
    const left = leftOf(store, after, now)
    return row('Left of it now', before && left, left)
  }
  if (below !== 'may' || after.mode === 'report' || !store.leadsProject(store.getProject(after.projectId))) return []
  const who = 'Vecdo Bot, which leads this project now, as far as it may answer'
  return row('Who it asks', before && who, who)
}

/** All that a card says but for the lines that move. */
const lasting = ({ rows, ...words }: CardWords) => ({ ...words, rows: rows.filter(({ moves }) => !moves) })

/**
 * `outside`: words of it are from the bot, which had text from outside before it then. `waits`: see `catchesUp`.
 */
function notesOf(
  { sets, was, unseen }: AutomationChange,
  before: Automation | null,
  after: AutomationFields,
  { outside, waits }: { outside: boolean; waits: boolean },
): string[] {
  const notes: string[] = []
  // Only at the press: where the lines do not show what changed, like in the end of a long instruction, this does.
  if (before && was !== null && hashOf(before) !== was) notes.push('It was changed after this card was prepared.')
  if (onlySwitches(sets) && !after.on) return [...notes, 'A run that works now goes on to its end.']
  if ('prompt' in sets) notes.push('Every run does what the instruction says. Read all of it before you press.')
  if (outside)
    notes.push(
      'Vecdo Bot had text from outside before it, like a page or an issue, when it wrote words of this one. Look closely at what it does.',
    )
  if (unseen > 0)
    notes.push(`${count(unseen, 'letter')} that nobody sees ${unseen === 1 ? 'was' : 'were'} taken out of it.`)
  const hidden = [...after.prompt].length - [...withoutUnseen(after.prompt)].length
  if (hidden > 0) notes.push(`Its instruction has ${count(hidden, 'letter')} that nobody sees, but its agent reads.`)
  if (before && RIGHTS[after.mode] > RIGHTS[before.mode]) notes.push('Its runs may do more than now.')
  if (before?.stopped) {
    notes.push(`Vecdo turned it off itself: ${inLine(withoutUnseen(before.stopped), 300)}`)
    // As the store keeps it then (`switchAutomation`): what the user turned off themselves counts from now.
    if (after.on && waits && !('trigger' in sets)) notes.push('What came since then starts a run soon after you press.')
  }
  return notes
}

/** What was done, in words that follow the title of the card, which has its name. */
function doneWords({ sets, was }: AutomationChange, after: AutomationFields, now: number): string {
  const did = was === null ? 'made, and ' : onlySwitches(sets) ? '' : 'changed, and '
  if (!after.on) return `It is ${did}off.`
  const next = after.trigger.kind === 'schedule' ? `Next run: ${nextRun(after, now)}.` : 'It waits for what starts it.'
  return `It is ${did}on. ${next}`
}

const quoted = (name: string) => `“${inLine(withoutUnseen(name), NAME_LETTERS)}”`

// ---- What is in the way ----

/** Throws where it is more than a card may bring, or where its runs would not start. */
function judge(
  store: Store,
  id: string,
  before: Automation | null,
  sets: Partial<AutomationFields>,
  now: number,
): void {
  const after = wantedOf(before, sets)
  const project = store.getProject(after.projectId)
  const more = !before || RIGHTS[after.mode] > RIGHTS[before.mode]
  if (more && RIGHTS[after.mode] > RIGHTS.ask)
    throw new CardRefused('No card lets an automation change code. That is set by hand, on the page Automations.')
  if (project.access === 'full' && after.mode !== 'report' && (more || writes(sets))) {
    const may = before
      ? 'a card changes when it runs, its login and whether it is on, or lets it only report'
      : 'a card makes only one that reports'
    throw new CardRefused(
      `${quoted(project.name)} has Full access, so nothing would hold the runs of this automation: there ${may}. The rest is set by hand, on the page Automations.`,
    )
  }
  const byTimes = after.trigger.kind === 'schedule' && ('schedule' in sets || 'trigger' in sets)
  if (byTimes && after.schedule.times.length > RUNS_A_DAY)
    throw new CardRefused(`At most ${RUNS_A_DAY} times a day. More often is set by hand, on the page Automations.`)
  // Also at the press, so that two cards never make two of one name.
  const isTwin = (one: Automation) =>
    one.id !== id && one.projectId === after.projectId && alike(one.name) === alike(after.name)
  const twin = 'name' in sets ? store.listAutomations().find(isTwin) : undefined
  if (twin) {
    const there = `${quoted(project.name)} has an automation ${quoted(twin.name)} already, id ${shortId(twin.id)}`
    throw new CardRefused(`${there}. Change that one, or take another name.`)
  }
  const account = store.getAccount(after.accountId)
  const closed = closedNow(account, 'accountId' in sets, now)
  if (closed) throw new CardRefused(`${loginName(account)} ${closed}. Choose another login.`)
}

/** Why the runs of an automation cannot use an account now. One that is paused may stay, but is never `chosen`. */
function closedNow(account: Account, chosen: boolean, now: number): string | null {
  if (account.kind === 'key') return 'is an API key, which costs money with every run'
  return brokenLogin(chosen ? account : { ...account, pause: null }, now)
}

/** An automation as the engine saves it. Throws where it would not. */
function paramsOf(id: string, { on: _, ...wanted }: AutomationFields): Params<'automation.save'> {
  const read = methods['automation.save'].params.safeParse({ id, ...wanted })
  if (read.success) return read.data
  throw new CardRefused(`This does not work as an automation: ${read.error.issues[0]?.message}.`)
}

// ---- What the bot gave ----

function needed<T>(value: T | undefined, what: string): T {
  if (value === undefined || value === '') throw new CardRefused(`Say its ${what}.`)
  return value
}

function nameOf({ name }: Values, before: Automation | null): string {
  if (name === undefined && before) return before.name
  // It stands in quotes on the card, so it has none that would end them.
  const plain = withoutUnseen(needed(name, 'name')).replace(QUOTES, "'")
  return readable(needed(plain.replace(/\s+/g, ' ').trim(), 'name'))
}

/**
 * The instruction as the user sees it on the card, and as it is saved: without letters that nobody sees, and without
 * empty lines and gaps that push words out of sight.
 */
function instructionOf({ instruction }: Values, before: Automation | null): { text: string; unseen: number } {
  if (instruction === undefined && before) return { text: before.prompt, unseen: 0 }
  // The bot would write over something that it never read, and the card would not show the user what goes.
  const secret = before && withoutSecrets(before.prompt) !== before.prompt
  if (secret || (before && before.prompt.length > INSTRUCTION_LETTERS)) {
    const why = secret ? 'has what looks like a password or a key, which no card shows' : 'is longer than a card shows'
    throw new CardRefused(
      `The instruction of ${quoted(before.name)} ${why}. It is changed by hand, on the page Automations.`,
    )
  }
  const said = needed(instruction, 'instruction').replace(/\r\n?/g, '\n')
  const seen = withoutUnseen(said)
  const plain = seen
    .replace(/(\S)[^\S\n]{3,}(?=\S)/g, '$1  ')
    .replace(/^[^\S\n]{12,}/gm, ' '.repeat(12))
    .replace(/[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const text = readable(needed(plain, 'instruction'))
  if (text.split('\n').length > INSTRUCTION_LINES)
    throw new CardRefused(
      `The instruction has at most ${INSTRUCTION_LINES} lines, because all of it is read on the card.`,
    )
  return { text, unseen: [...said].length - [...seen].length }
}

/** Throws where the card would not show the words, or must not, and where they are more than words to an agent. */
function readable(text: string): string {
  if (COVERS.test(text)) throw new CardRefused('It has letters with so many marks that they cover others.')
  // Not where one is a part of a sign, like that of "not equal".
  if (STRIKES.test(text.normalize('NFC')))
    throw new CardRefused('It has letters that look crossed out, but are read like the others.')
  if (withoutSecrets(text) !== text)
    throw new CardRefused(
      'This has what looks like a password, a key or a token, which never stands in an automation. Leave it out.',
    )
  if (HID.test(text))
    throw new CardRefused('This has the mark of what Vecdo hid, like a password, and not what was there. Leave it out.')
  const [found] = SWITCHES.exec(text) ?? []
  if (!found) return text
  throw new CardRefused(
    `The word “${found}” makes every run use far more of its login than the card says. Leave it out: the owner sets that by hand, on the page Automations.`,
  )
}

/** What starts it: its times, or what happens in GitHub. */
function startsOf(given: Values, before: Automation | null): Pick<AutomationFields, 'schedule' | 'trigger'> {
  const { days, times, event, branch, label } = given
  if (event !== undefined) {
    if (days || times) throw new CardRefused('Say either days and times, or an event of GitHub.')
    if (branch && event !== 'checkFailed') throw new CardRefused('Only checkFailed has a branch.')
    if ((label !== undefined) !== (event === 'issueLabeled'))
      throw new CardRefused(label ? 'Only issueLabeled has a label.' : 'Say which label.')
    if (branch && NO_BRANCH.test(branch)) throw new CardRefused('This is no name of a branch.')
    for (const one of [branch, label])
      if (one && (withoutUnseen(one) !== one || !PLAIN.test(one) || readable(one).includes('  ')))
        throw new CardRefused(
          'A card shows only a branch or a label of letters, digits, emoji and plain signs, without quotes, wide gaps and letters that nobody sees. Another one is set by hand, on the page Automations.',
        )
    const trigger = { kind: 'github' as const, event, branch: branch ?? null, label: label ?? null }
    return { schedule: before?.schedule ?? UNUSED, trigger }
  }
  if (branch || label) throw new CardRefused('A branch and a label belong to an event of GitHub.')
  if (before && !days && !times) return { schedule: before.schedule, trigger: before.trigger }
  // One that waited for something else has no times yet.
  const now = before?.trigger.kind === 'schedule' ? before.schedule : null
  const on = days?.map((day) => DAYS.indexOf(day)) ?? now?.days
  const at = times ?? now?.times
  if (!on || !at) throw new CardRefused('Say on which days and at which times, or an event of GitHub.')
  const schedule = sortedSchedule({ days: [...new Set(on)], times: [...new Set(at)] })
  // The same in another order is no change.
  const isSame = now && isDeepStrictEqual(schedule, sortedSchedule(now))
  return { schedule: isSame ? now : schedule, trigger: { kind: 'schedule' } }
}

function modeOf({ may }: Values, before: Automation | null): AutomationMode {
  const mode = may ?? before?.mode
  if (mode) return mode
  throw new CardRefused(
    'Say in may what its runs may do: report, when they only have to look and tell, or ask, when they work like a task.',
  )
}

/** Its login, model and effort: what the bot names, else what it has, else what a new one of the user starts with. */
function worksWith(
  store: Store,
  { login, model, effort }: Values,
  before: Automation | null,
): Pick<AutomationFields, 'accountId' | 'model' | 'effort'> {
  if (before && login === undefined && model === undefined && effort === undefined)
    return { accountId: before.accountId, model: before.model, effort: before.effort }
  const settings = store.getSettings()
  const usual = before ? null : newTaskStart(store.listAccounts(), settings)
  const own = before ? store.getAccount(before.accountId) : usual?.account
  const account = login === undefined ? own : loginNamed(store, login)
  if (!account)
    throw new CardRefused(login === undefined ? 'No login can be used now.' : `There is no login ${quoted(login)}.`)
  const has = before ?? (usual?.account.id === account.id ? usual : null)
  const models = account.info?.models ?? []
  const listed = model === undefined ? models.find(({ id }) => id === has?.model) : modelNamed(account, model)
  const start = listed
    ? { model: listed.id, effort: listed.id === has?.model ? has.effort : null }
    : newTaskModel(account, settings.defaults)
  if (!start) throw new CardRefused(`The models of ${loginName(account)} are not known yet.`)
  const works = models.find(({ id }) => id === start.model)
  const efforts = works ? botEfforts(works) : []
  if (effort !== undefined && !efforts.includes(effort))
    throw new CardRefused(`The effort is one of: ${efforts.join(', ') || 'none for this model'}.`)
  // Ultracode, which starts many agents in every run, stays where the user set it, and never comes from their usual one.
  const may = before?.effort === 'ultracode' ? works?.efforts : efforts
  const usually = may?.find((one) => one === start.effort) ?? null
  return { accountId: account.id, model: start.model, effort: effort ?? usually }
}

// ---- Small things ----

const wantedOf = (before: Automation | null, sets: Partial<AutomationFields>): AutomationFields =>
  ({ ...(before && fieldsOf(before)), ...sets }) as AutomationFields

const onlySwitches = (sets: Partial<AutomationFields>) => Object.keys(sets).every((field) => field === 'on')

/** Whether words of the bot come to the agent of each run: the instruction, the name, or what it waits for. */
const writes = (sets: Partial<AutomationFields>) => 'prompt' in sets || 'name' in sets || 'trigger' in sets

const hashOf = (automation: Automation) =>
  createHash('sha256')
    .update(JSON.stringify(fieldsOf(automation)))
    .digest('hex')
