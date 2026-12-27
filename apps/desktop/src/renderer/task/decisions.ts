import { type Decision, LEAVE_IT, PERMISSION, withHiddenShown, withNote } from '@vecdo/protocol'
import type { DeciderAdviceInfo } from '../decider/plan.ts'
import { onMac, theKeychain, thisComputer } from '../where.ts'
import { withoutFolder } from './transcript.ts'

// How a decision of the engine is drawn, without React, so that tests can check it.

/** How long an allowed command stays allowed: the scopes of the engine, as the design names them. */
export const SCOPES = [
  { label: 'Just once', answer: PERMISSION.once },
  { label: 'For this task', answer: PERMISSION.forTask },
  { label: 'Always in this project', answer: PERMISSION.always },
] as const

/** How much of a long command a permission shows at first. The rest opens with "Show all". */
const START_LINES = 6
const START_CHARS = 600

/**
 * The command of a permission, without the folder of the task. A long one, like a heredoc with the text of a pull
 * request, starts with its first lines.
 */
export function commandOf(detail: string, folder: string | null) {
  const text = withHiddenShown(withoutFolder(detail, folder))
  const lines = text.split('\n')
  const start = lines.slice(0, START_LINES).join('\n').slice(0, START_CHARS)
  return { text, lines: lines.length, start: `${start}…`, cut: start.length < text.length }
}

/**
 * What a permission can bring about, under what the agent wants to do, so that the user knows what they decide. `mac`:
 * whether the computer is a Mac, which the words name.
 */
export const consequences = (mac: boolean): Partial<Record<Decision['category'], string>> => ({
  push: 'It goes to the server, where others can see it.',
  publish: 'People can get it, and it cannot be fully taken back.',
  deploy: 'It changes what runs somewhere else, which Vecdo cannot undo.',
  data: 'Vecdo cannot undo this: what it changes or deletes may be gone.',
  history: 'It changes the history of git, from which Vecdo undoes.',
  secret: `The command gets a password or key from ${theKeychain()}.`,
  tool: 'A tool of an MCP server, which may change something.',
  guard: `It runs as you, without the data guard, so it can change files anywhere on ${thisComputer(mac)}.`,
})

export const CONSEQUENCES = consequences(onMac)

/** The first line of a command, for the folded row under what the agent says it does. */
export function firstLineOf(command: string): string {
  const [first = ''] = command.split('\n')
  return first.length > 120 ? `${first.slice(0, 119)}…` : first
}

/**
 * What is sent for a question with choices: what was picked, the words of the user, or both, the words then as a note
 * after the picks, so that the agent still reads which choice it is. `null` when there is nothing to send.
 */
export function answerOf(picked: readonly string[], words: string): string | null {
  const picks = picked.join(', ')
  const note = words.trim()
  if (!picks || !note) return picks || note || null
  return withNote(picks, note)
}

/**
 * What becomes of a question that nobody answers in time, as the engine does it (`Settings.answerAfter`): its agent goes
 * on with what it recommends, or decides it itself where full permission (`full`) is on. `null` where it waits.
 */
export function unansweredNote(
  { options, multiple }: Pick<Decision, 'options' | 'multiple'>,
  { minutes, full }: { minutes: number | null | undefined; full: boolean },
): string | null {
  const recommended = options.filter((option) => option.recommended).length
  const isClear = recommended === 1 || (multiple && recommended > 1)
  if (!minutes || !(full || isClear)) return null
  const then = options.some(({ label }) => label === LEAVE_IT)
    ? 'Vecdo leaves it as it is'
    : `its agent ${isClear ? 'goes on with what it recommends' : 'decides it itself'}`
  return `Without an answer in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}, ${then}.`
}

/**
 * What the foot of a question with choices says: what Send will send, and that nothing went yet. `unanswered`: what
 * becomes of it without an answer.
 */
export function pickedNote(
  decision: Pick<Decision, 'multiple'>,
  picked: readonly string[],
  words: string,
  unanswered: string | null = null,
): string {
  const note = words.trim() !== ''
  if (picked.length === 0)
    return note
      ? 'Your own words. Not sent yet.'
      : `Pick ${decision.multiple ? 'one or more' : 'one'}, then Send. ${unanswered ?? 'Nothing goes before that.'}`
  const what = picked.length === 1 ? `“${picked[0]}”` : `${picked.length} picked`
  return `${what}${note ? ' with your note' : ''}. Not sent yet.`
}

/** What the own answer of a card asks for. With choices, the words can also go with the one picked. */
export function ownAnswerHint(decision: Decision): string {
  if (decision.category === 'question')
    return decision.options.length > 0 ? 'Add a note, or write your own answer…' : 'Write your answer…'
  if (decision.category === 'spend') return 'Or write another amount…'
  return 'Or tell it what to do instead…'
}

/**
 * How long it lasts at first: "Always in this project" when the engine suggests it, because the user has allowed the
 * same a few times, "For this task" for a script that Vecdo cannot read first, which it asks once for each task, else
 * once.
 */
export function startingScope(decision: Decision): string {
  const suggested = decision.options.find(({ label, recommended }) => recommended && LASTING.has(label))
  return suggested?.label ?? PERMISSION.once
}

/** The answers that last longer than once. */
const LASTING = new Set<string>([PERMISSION.forTask, PERMISSION.always])

/** Answers besides how long it lasts, like "Trust notes" for a tool of an MCP server that says it only reads. */
export function otherAnswers(decision: Decision): Decision['options'] {
  const known = new Set<string>([...SCOPES.map(({ answer }) => answer), PERMISSION.no])
  return decision.options.filter((option) => !known.has(option.label))
}

/** What the footer says: what "Always in this project" or "For this task" will allow, while it is chosen. */
export function scopeNote(decision: Decision, scope: string): string | null {
  if (!LASTING.has(scope)) return null
  return decision.options.find((option) => option.label === scope)?.description ?? null
}

/**
 * Which look of the design a decision has. A permission that may last longer has "How long it lasts": the engine offers
 * it, never for what can lose data, but for what it only cannot read first, and then says what that allows.
 */
export function lookOf(decision: Decision): 'question' | 'spend' | 'signIn' | 'scoped' | 'once' {
  if (decision.category === 'question') return 'question'
  if (decision.category === 'spend') return 'spend'
  // A sign-in in the browser, like to Figma, which only the user can do: its button opens the browser.
  if (decision.category === 'signIn') return 'signIn'
  const lasts = ({ label, description }: Decision['options'][number]) =>
    label === PERMISSION.always || (label === PERMISSION.forTask && description !== null)
  return decision.options.some(lasts) ? 'scoped' : 'once'
}

/** Normalizes an option label for Decider recommendation matching (strips "(Recommended)", spaces, case). */
const normalizeOptionLabel = (label: string) =>
  label
    .replace(/\(recommended\)/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/**
 * Finds the exact option labels in `decision.options` that match the Decider's advised answer or leaning options.
 */
export function deciderOptions(
  decision: Pick<Decision, 'options' | 'multiple'>,
  advice: DeciderAdviceInfo | null,
): Set<string> {
  if (advice?.status !== 'advised' || decision.options.length === 0) return new Set()
  const candidates =
    advice.leaningOptions && advice.leaningOptions.length > 0
      ? advice.leaningOptions
      : advice.answer
        ? decision.multiple
          ? advice.answer.split(',')
          : [advice.answer]
        : []
  const wanted = new Set(candidates.map(normalizeOptionLabel).filter(Boolean))
  if (wanted.size === 0) return new Set()
  return new Set(
    decision.options.filter(({ label }) => wanted.has(normalizeOptionLabel(label))).map(({ label }) => label),
  )
}
