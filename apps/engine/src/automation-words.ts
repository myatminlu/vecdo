import {
  type Automation,
  type AutomationMode,
  type AutomationRun,
  EFFORT_NAMES,
  isPaused,
  leftNow,
  nextDue,
  timeWords,
  triggerWords,
} from '@vecdo/protocol'
import { withoutSecrets } from './masking.ts'
import type { Store } from './store.ts'
import { clock } from './vecdo-bot-board.ts'
import { begin, count, inLine, shortId, withoutUnseen } from './vecdo-bot-lines.ts'
import { loginTold, modelTold } from './vecdo-bot-named.ts'
import { RUNS_A_DAY } from './watchers.ts'

// An automation in the words of Vecdo: for the user on a card that Vecdo Bot prepared (cards/automation.ts), and for the
// bot when it looks which there are (`list_automations`). Both read the same words, without passwords and without letters
// that nobody sees.

/** All of an automation that the user sets, by hand or with a card. */
export const AUTOMATION_FIELDS = [
  ...(['projectId', 'name', 'prompt', 'schedule', 'trigger', 'mode', 'from', 'repositories'] as const),
  ...(['accountId', 'model', 'effort', 'on'] as const),
]
export type AutomationFields = Pick<Automation, (typeof AUTOMATION_FIELDS)[number]>

export const fieldsOf = (automation: AutomationFields): AutomationFields =>
  Object.fromEntries(AUTOMATION_FIELDS.map((field) => [field, automation[field]])) as unknown as AutomationFields

/** So much of an instruction stands on a card. Vecdo Bot writes none that is longer, but the user may have. */
export const INSTRUCTION_LETTERS = 4_000
/** So much of each instruction the bot reads when it looks at all of them. */
const SOME_LETTERS = 400
/** So much of what it reads at most is for whole ones when not all fit, and so much for the names of the rest. */
const [WHOLE, NAMES] = [0.7, 0.25]
/** What the lines above an instruction take at most, about. */
const LINES_LETTERS = 2_000

/** With the names of the editor, so that the user finds them there again. */
const MAY: Record<AutomationMode, string> = {
  report: 'Report: it only reads, and tells what it found. What would change something is refused',
  ask: 'Ask first: it works in a folder of its own, like any task, and asks before it changes something elsewhere',
  code: 'Change code: on its one branch, with one draft pull request, without asking. It asks before the rest',
}
const UNHELD = 'With the Full access of this project: no data guard holds it, and it asks only before what is critical'

type Reads = Pick<Store, 'getAccount' | 'getProject' | 'getSettings' | 'leadsProject' | 'listAccounts' | 'outsideIn'>

/** What an automation is and does, but for what changes with the time alone (`nextRun`, `leftOf`). */
export interface AutomationLines {
  project: string
  name: string
  on: string
  when: string
  login: string
  may: string
  /** The branch from which its runs start, where the user chose one, and the other repositories that they may change. */
  from: string | null
  others: string | null
  instruction: string
}

export function automationLines(store: Reads, fields: AutomationFields, forBot = false): AutomationLines {
  const project = store.getProject(fields.projectId)
  const account = store.getAccount(fields.accountId)
  const effort = fields.effort ? `${EFFORT_NAMES[fields.effort]} effort` : 'its usual effort'
  const isHeld = project.access !== 'full' || fields.mode === 'report'
  return {
    project: project.computer ? project.name : `${inLine(plain(project.name), 80)}, ${plain(project.path)}`,
    name: inLine(plain(fields.name), 80),
    on: fields.on ? 'On' : 'Off',
    when: whenWords(fields),
    login: `${loginTold(store, account, forBot)}, ${modelTold(account, fields.model)}, ${effort}`,
    may: isHeld ? MAY[fields.mode] : `${MAY[fields.mode]}. ${UNHELD}`,
    from: fields.from && plain(fields.from),
    others: fields.repositories.length > 0 ? plain(fields.repositories.join(', ')) : null,
    instruction: part(plain(fields.prompt), INSTRUCTION_LETTERS),
  }
}

const plain = (text: string) => withoutSecrets(withoutUnseen(text))

function part(text: string, most: number): string {
  if (text.length <= most) return text
  const some = begin(text, most)
  return `${some}…\n\n(${text.length - some.length} letters more, which are on the page Automations)`
}

function whenWords({ trigger, schedule }: AutomationFields): string {
  const words = plain(triggerWords(trigger, schedule))
  if (trigger.kind !== 'schedule')
    return `${words}. Vecdo looks every 15 minutes, and starts at most ${RUNS_A_DAY} runs a day`
  const aDay = schedule.times.length
  return `${words}: ${count(aDay * schedule.days.length, 'run')} a week${aDay > 1 ? `, ${aDay} a day` : ''}`
}

/** When it runs next. */
export function nextRun({ on, trigger, schedule }: AutomationFields, now: number): string {
  if (!on) return 'None while it is off'
  if (trigger.kind !== 'schedule') return 'When that happens'
  const next = nextDue(schedule, now)
  return next === null ? 'None' : dayWords(next)
}

function dayWords(at: number): string {
  const day = new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  return `${day}, ${timeWords(clock(at).slice(-5))}`
}

/** What its login has left for its runs, which use a plan like every task of the user. */
export function leftOf(store: Reads, { accountId, model }: AutomationFields, now: number): string {
  const account = store.getAccount(accountId)
  const { left, sure } = leftNow(account, model, now)
  const { vecdoBot } = store.getSettings()
  const kept = vecdoBot?.on && vecdoBot.logins.includes(accountId) ? vecdoBot.keep : 0
  return [
    left === null ? 'Not known' : `${Math.floor(left)}%${sure ? '' : ' when Vecdo last asked'}`,
    ...(kept > 0 ? [`Its runs also use the ${kept}% that Vecdo Bot leaves you there`] : []),
    ...(isPaused(account, now) ? ['It is paused, so nothing runs before that ends'] : []),
  ].join('. ')
}

/**
 * The automations as Vecdo Bot reads them, in at most about `most` letters, and never one of them cut without a word.
 * `one`: the only one, with all of its instruction, else each with the beginning of it, but for those into which it wrote
 * words with text from outside before it: looking at all of them does not bring their instruction before it again. Their
 * name and what starts them stand there without a mark, like the names of tasks that read something outside.
 */
export function automationsText(store: Reads, all: Automation[], now: number, most: number, one = false): string {
  if (all.length === 0) return 'There are no automations.'
  const texts = all.map((automation) => {
    const { project, name, when, login, may, from, others } = automationLines(store, automation, true)
    return [
      `${shortId(automation.id)} “${name}” in ${project}`,
      `  ${when}. Next run: ${nextRun(automation, now)}`,
      `  ${login}. ${may}`,
      ...(from ? [`  Starts from ${from}`] : []),
      ...(others ? [`  May change too: ${others}`] : []),
      ...(automation.stopped ? [`  Vecdo turned it off itself: ${inLine(automation.stopped, 300)}`] : []),
      `  Last run: ${automation.lastRun ? ranWords(automation.lastRun) : 'none yet'}`,
      `  Instruction: ${says(store, automation, one ? most - LINES_LETTERS : null)}`,
    ].join('\n')
  })
  if (one || fitting(texts, most) === texts.length) return texts.join('\n\n')
  const whole = Math.max(1, fitting(texts, most * WHOLE))
  const names = all.slice(whole).map(({ id, name }) => `${shortId(id)} “${inLine(plain(name), 80)}”`)
  const named = fitting(names, most * NAMES)
  const more = names.length > named ? `; and ${names.length - named} without their names here` : ''
  const rest = `And ${names.length} more, each of which you read when you name it: ${names.slice(0, named).join('; ')}${more}.`
  return [...texts.slice(0, whole), rest].join('\n\n')
}

/** `most`: `null` when it is one of several. */
function says(store: Reads, { id, prompt }: Automation, most: number | null): string {
  if (most === null && store.outsideIn(id) !== null)
    return 'not here, because you had text from outside before you when you wrote words of this one. You read it when you name it.'
  const all = plain(prompt)
  const isLong = most === null && all.length > SOME_LETTERS
  const said = isLong
    ? `${begin(all, SOME_LETTERS)}… (all of it when you name this one)`
    : part(all, most ?? all.length)
  return said.replaceAll('\n', '\n    ')
}

/** How many of these, the first first, fit into so many letters with the gaps between them. */
function fitting(texts: string[], most: number): number {
  let used = 0
  const over = texts.findIndex((text) => {
    used += text.length + 2
    return used > most
  })
  return over < 0 ? texts.length : over
}

function ranWords({ createdAt, status, reason, nothing }: AutomationRun): string {
  const how = { starting: 'starting', started: nothing ? 'found nothing new' : 'started' }
  const said = status === 'starting' || status === 'started' ? how[status] : status
  return `${dayWords(createdAt)}, ${said}${reason ? `: ${inLine(reason, 200)}` : ''}`
}
