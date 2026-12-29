import { z } from 'zod'

// What was left out with full permission, as Vecdo itself shows it to the user: once, with the command as it is, the real
// reason, and the one way that gets it done, as the owner asked on 2026-12-29 after they had written the same thing three
// times. The engine makes all of it (apps/engine/src/left-steps.ts), and no agent writes a word of it.

/**
 * What gets a step done that was left out. `words`: a yes of the user where Vecdo showed it. `agent`: its agent has to ask
 * for it in another way first, because nobody can tell from its line what it does, or it cannot go on as it stands, like
 * the merge of a pull request with a conflict. `terminal`: no guard would hold it, so only the user runs it. `secret`, `signIn`, `spend` and `self`: a person does it, however much they wrote.
 */
export const DoneBy = z.enum(['words', 'agent', 'terminal', 'secret', 'signIn', 'spend', 'self'])
export type DoneBy = z.infer<typeof DoneBy>

/** One step that was left out, with the names of its task and of its project as they were then. */
export const LeftStep = z.object({
  /** The permission that was not given (`Decision`), which says how it stands since. */
  id: z.uuid(),
  chatId: z.uuid(),
  workspaceId: z.uuid(),
  task: z.string(),
  project: z.string(),
  title: z.string(),
  /** The whole command, or what a tool is given: nothing of it is cut where a yes counts for it. */
  detail: z.string().nullable(),
  /** Where the command runs, from the folder of its task. Not there: in that folder itself. */
  folder: z.string().optional(),
  why: z.string(),
  by: DoneBy,
})
export type LeftStep = z.infer<typeof LeftStep>

/**
 * A step that went on because the user had asked for it, for the chat where they lead its task: one that Vecdo had shown
 * them there as left out, by the `id` that it had then, or one that went on at once, by its `log`. `ended`: how, as the
 * engine saw it itself, `null` where it cannot tell. `backupId`: what Vecdo kept of it first, which Undo puts back.
 */
export const DidStep = LeftStep.omit({ why: true, by: true, folder: true }).extend({
  ended: z.enum(['well', 'failed']).nullable(),
  /** It went on because the user had asked for it, or said yes to it. */
  byWords: z.boolean(),
  backupId: z.uuid().optional(),
  /** Its row in the log of what went on without a question (`Passed`). */
  log: z.uuid().optional(),
})
export type DidStep = z.infer<typeof DidStep>

const HOW: Record<Exclude<DoneBy, 'words'>, string> = {
  agent:
    'A yes to this line would not be enough. When you want it, tell its task here: it asks for it anew, in plain commands that say all that they do.',
  terminal:
    'Nothing that is written lets an agent do it. When you want it, run it yourself in the terminal of the task.',
  secret:
    'No agent gets to see a password, a key or a token, whatever is written. Look it up yourself when you need it, and paste it into no chat.',
  signIn: 'Only you sign in. Once you have, tell its task to go on.',
  spend: 'What it may spend you set yourself, in Settings. Once you have, tell its task to go on.',
  self: 'It would decide something as you, so no agent does it. Do it yourself there.',
}

/**
 * What says yes to steps that Vecdo shows, where an agent asks the user something right beside them, so that a “yes” alone
 * may be to that: to one step, and to more of them. The engine knows these words by themselves (plain-yes.ts).
 */
export const SAY_STEPS = { one: 'yes to this step', more: 'yes to these steps' } as const

/**
 * What gets a step done, for the user. `say`: what they answer, which is “yes” unless something else is asked there too
 * (`askedToo` of a notice).
 */
export const howDone = (by: DoneBy, say = 'yes'): string =>
  by === 'words' ? `Answer “${say}” here, and Vecdo lets exactly this run, once.` : HOW[by]

/** What the user answers to such a message, and what that is about. `askedToo`: an agent asks them something beside it. */
export function yesTo(steps: readonly LeftStep[], askedToo = false): { say: string; about: string } {
  const asks = steps.filter(({ by }) => by === 'words').length
  const say = askedToo ? (asks === 1 ? SAY_STEPS.one : SAY_STEPS.more) : 'yes'
  if (asks === 0) return { say, about: '' }
  const these = asks === 1 ? 'this one' : asks === steps.length ? `all ${asks}` : `the ${asks} that ask for it`
  const why = askedToo ? 'Something else is asked above too, so a “yes” alone is not clear. ' : ''
  return { say, about: `${why}“${say}” is for ${these}, unless something newer is asked below.` }
}

/** What stands above the steps. */
export const leftOutTitle = ({ length }: readonly LeftStep[]): string =>
  length === 1 ? 'This was not done' : `${length} steps were not done`

const ENDED = {
  well: 'It ended well.',
  failed: 'It failed, so maybe it was not done, or only in part. Its task says more.',
  unknown: 'Vecdo cannot tell from its line how it ended. Its task says more.',
} as const

/** How a step went on, in a line. */
export const didTitle = ({ ended, byWords }: DidStep): string =>
  `${ended === 'well' ? 'Done' : ended === 'failed' ? 'Tried' : 'It ran'}${byWords ? ', because you asked for it' : ''}`

/** All of them in words, as `leftOutText`. */
export const didText = (steps: readonly DidStep[]): string => steps.map(wentOn).join('\n\n')

function wentOn(step: DidStep): string {
  const { task, project, title, detail, ended, backupId } = step
  return [
    `${didTitle(step)}, in “${task}” of ${project}:`,
    `  ${indented(detail ?? title, '  ')}`,
    `${ENDED[ended ?? 'unknown']}${backupId ? ' Vecdo kept first what it wrote over or took away, and Undo puts that back.' : ''}`,
  ].join('\n')
}

const indented = (text: string, by: string) => text.replaceAll('\n', `\n${by}`)

/** All of it in words, for a terminal and for clients that do not know `steps`. */
export function leftOutText(steps: readonly LeftStep[], askedToo = false): string {
  const [first] = steps
  const isOfOne = steps.every(({ chatId }) => chatId === first?.chatId)
  const { say, about } = yesTo(steps, askedToo)
  const whose = ({ task, project }: LeftStep) => `“${task}” of ${project}`
  const each = steps.map((step, n) => {
    const { title, detail, folder, why, by } = step
    const before = steps.length === 1 ? '' : `${n + 1}. `
    const indent = ' '.repeat(before.length)
    return [
      `${before}${title.replace(/\?$/, '')}${isOfOne ? '' : `, in ${whose(step)}`}${detail === null ? '' : ':'}`,
      ...(detail === null ? [] : [`${indent}  ${indented(detail, `${indent}  `)}`]),
      ...(folder === undefined ? [] : [`${indent}It runs in the folder ${folder}.`]),
      `${indent}Why: ${why}`,
      `${indent}${howDone(by, say)}`,
    ].join('\n')
  })
  return `${leftOutTitle(steps)}${isOfOne && first ? `, in ${whose(first)}` : ''}.\n\n${each.join('\n\n')}${about && `\n\n${about}`}`
}
