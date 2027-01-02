import { daysOf, type LearnedRule, learnedAction, type VecdoBot } from '@vecdo/protocol'
import { createContext } from 'react'

// What Vecdo Bot learned from the user's own answers, in words: for its chat, for the log and for its settings. The
// engine counts and decides all of it, and the app only shows it and sends what the user says.

/** What it learned as it is now, and how the user hands a rule over or takes it back. */
export const LearnedRules = createContext<{
  /** `null` while the engine did not say it, like an older one. */
  rules: readonly LearnedRule[] | null
  /** The name of a project. `null`: Vecdo does not know it any more. */
  projectName: (id: string) => string | null
  handOver: (rule: LearnedRule) => Promise<unknown>
  /** "Take back", and "Keep asking me" to an offer. */
  takeBack: (id: string) => Promise<unknown>
} | null>(null)

/** What marks an answer of the bot by a rule that the user's own answers made. */
export const LEARNED_FROM_YOU = 'learned from you'

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/** What stands for a rule: its command, or what a tool does. `code`: it is a command. */
export function ruleName({ category, title, rule }: LearnedRule): { text: string; code: boolean } {
  if (category === 'tool' || !rule) return { text: title.replace(/\?$/, ''), code: false }
  if (title === 'Push its own branch?') return { text: 'Push a task’s own branch', code: false }
  return { text: rule, code: true }
}

/** Where a rule counts: the name of its project, or every one. */
const placeOf = ({ projectId }: LearnedRule, projectName: (id: string) => string | null): string =>
  projectId === null ? 'every project' : (projectName(projectId) ?? 'a project that is not here')

/** Longer lines stand only in the row "Rule". */
const SHORT = 60

export const offerTitle = (rule: LearnedRule): string =>
  `Let Vecdo Bot ${rule.rule.length > SHORT ? 'do this' : learnedAction(rule)} by itself?`

/** What the card of an offer says: exactly what it hands over, why it is asked now, and what cannot be undone. */
export function offerRows(
  rule: LearnedRule,
  projectName: (id: string) => string | null,
): { name: string; text: string; code?: string }[] {
  const { text, code } = ruleName(rule)
  const place = rule.projectId === null ? 'in every project' : `in ${placeOf(rule, projectName)} only`
  const undo =
    rule.class === 'C'
      ? 'This cannot be undone, so an independent check looks at it first, every time, and this chat tells you the first 3 times.'
      : rule.category === 'guard'
        ? 'An independent check looks at it first, every time, and it runs in the minimum guard.'
        : rule.class === 'B'
          ? 'Vecdo keeps what goes and proves it first, every time.'
          : 'What it does can be undone.'
  return [
    { name: 'Rule', ...(code ? { code: text, text: place } : { text: `${text}, ${place}` }) },
    // What Vecdo reads in the line, like the branch that a push goes to, where its words do not say it so.
    ...(code && rule.covers && !text.includes(rule.covers) ? [{ name: 'Read as', text: rule.covers }] : []),
    { name: 'Why now', text: `You allowed it ${count(rule.allowed.length, 'time')}: ${daysOf(rule.allowed)}.` },
    { name: 'Undo', text: undo },
  ]
}

/** The quiet line under a rule in the settings: where, how often the user allowed it, since when, how often used. */
export function ruleDetail(rule: LearnedRule, projectName: (id: string) => string | null): string {
  const { status, by, allowed, since, used } = rule
  const how =
    status === 'offered'
      ? 'waits for your word'
      : status === 'kept'
        ? 'you want to be asked'
        : since === null
          ? ''
          : `${by === 'user' ? 'handed over' : 'widened by itself'} ${daysOf([since])}`
  return [
    placeOf(rule, projectName),
    allowed.length > 0 ? `you allowed it ${count(allowed.length, 'time')}` : '',
    how,
    status === 'active' ? (used > 0 ? `used ${count(used, 'time')}` : 'not used yet') : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** How often the user was asked in the last seven days, against the seven before. */
export function askedWords({ week, before }: NonNullable<VecdoBot['learned']>['asked']): string {
  if (before === 0 || week === before)
    return `you were asked ${count(week, 'time')} in 7 days${before > 0 ? ', as often as before' : ''}`
  const change = Math.round((Math.abs(week - before) / before) * 100)
  return `you were asked ${Math.max(1, change)}% ${week < before ? 'less' : 'more'} than the week before`
}

/** What stands beside the heading in the settings, like "3 rules · you were asked 41% less than the week before". */
export function learnedNote({ rules, asked }: NonNullable<VecdoBot['learned']>): string {
  const active = rules.filter(({ status }) => status === 'active').length
  return `${active === 0 ? 'No rule yet' : count(active, 'rule')} · ${askedWords(asked)}`
}

/** What waits for the user's word first, then what the bot does by itself, then what they want to be asked. */
export function inOrder(rules: readonly LearnedRule[]): LearnedRule[] {
  const order = { offered: 0, active: 1, kept: 2 }
  return rules.toSorted((a, b) => order[a.status] - order[b.status])
}
