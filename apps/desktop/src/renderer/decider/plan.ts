import {
  type Account,
  type DeciderAgent,
  type DeciderDepth,
  type DeciderMerge,
  type DeciderMode,
  type DeciderRun,
  type DeciderSettings,
  type Decision,
  FAMILY_NAMES,
  isNotNow,
  type MergeStep,
} from '@vecdo/protocol'
import type { Block } from '../task/transcript.ts'

// What the screens show of the Decider, without React, so that tests can check it.

/** The choices of "A day at most", as the owner decided: 100 at first, and no limit when the user wants. */
export const DAILY_MAX = [50, 100, 200, null] as const

export const dailyMaxLabel = (max: number | null) => (max === null ? 'Unlimited' : String(max))

export const MODE_LABELS: Record<DeciderMode, string> = { off: 'Off', learn: 'Learn', on: 'On' }

/** What a mode does, in one line under it. */
export const MODE_DETAILS: Record<DeciderMode, string> = {
  off: 'You answer the questions of agents yourself.',
  learn: 'It answers only for itself, shows its answer after yours, and learns how you decide.',
  on: 'It answers the way you would when it is as sure as you asked, and leaves production, deleting, money and access to you.',
}

export const DEPTH_LABELS: Record<DeciderDepth, string> = { quick: 'Quick', adaptive: 'Adaptive', deep: 'Deep' }

/** What a depth does, in one line under it. */
export const DEPTH_DETAILS: Record<DeciderDepth, string> = {
  quick: 'Quick: it answers alone, without a council.',
  adaptive: 'Adaptive: quickly for small things, with a council for big ones.',
  deep: 'Deep: a council questions every answer it would give itself.',
}

/** The choices of "Ask me when it is less sure than", in percent. */
export const SURE = [70, 80, 90] as const

/** An agent of the user, like "Codex Work, GPT-6.2". */
export function agentLabel({ accountId, model }: DeciderAgent, accounts: Account[]): string {
  const account = accounts.find(({ id }) => id === accountId)
  if (!account) return 'An account that was removed'
  const name = account.info?.models.find(({ id }) => id === model)?.name ?? model
  return `${FAMILY_NAMES[account.family]} ${account.label}, ${name}`
}

/** "Who thinks": the agent the user chose, or the one that asked. */
export const thinkerLabel = ({ thinker }: DeciderSettings, accounts: Account[]) =>
  thinker ? agentLabel(thinker, accounts) : 'The agent that asked'

/** "Second opinion": the agent the user chose, another family, or the one who thinks. */
export function secondLabel({ second, otherAgents }: DeciderSettings, accounts: Account[]): string {
  if (second) return agentLabel(second, accounts)
  return otherAgents ? 'Another family, with the most left' : 'The one who thinks'
}

const newestFirst = (runs: DeciderRun[]) => runs.toSorted((a, b) => b.createdAt - a.createdAt)

/** What the Decider thought about a question that an agent asked. */
export const runOfDecision = (runs: DeciderRun[], decisionId: string) =>
  newestFirst(runs).find((run) => run.decisionId === decisionId) ?? null

/** The answer of the Decider that a message of its own carries, for the end of a turn. */
export const runOfMessage = (runs: DeciderRun[], chatId: string, text: string) =>
  newestFirst(runs).find((run) => run.kind === 'next' && run.chatId === chatId && run.answer === text) ?? null

/** How sure it is, in words, since a percentage says less to most people. */
export function sureOf(confidence: number | null): string | null {
  if (confidence === null) return null
  if (confidence >= 85) return 'Sure'
  if (confidence >= 70) return 'Fairly sure'
  return 'Not sure'
}

/** Who thought: the Decider, or a council that questioned it. */
export const whoOf = (run: DeciderRun) => (run.council ? 'Council' : 'Decider')

/** What a run was about, for a list. */
export function titleOf(run: DeciderRun, decisions: Decision[]): string {
  if (run.kind === 'next') {
    const asks = run.items?.map(({ ask }) => ask) ?? []
    return asks.length > 0 ? asks.join(' · ') : 'The end of a turn'
  }
  return decisions.find(({ id }) => id === run.decisionId)?.title ?? 'A question of an agent'
}

/** What became of it, in a few words. */
export function outcomeOf(run: DeciderRun): string {
  if (run.merge) {
    const { number, state } = run.merge
    if (state === 'checking') return `Checks #${number} before merging…`
    if (state === 'merged') return `Merged #${number}`
    if (state === 'fixing') return `#${number} gets fixed first`
  }
  if (run.status === 'thinking') return 'Thinks…'
  if (run.status === 'failed') return 'No answer'
  if (run.status === 'skipped') return 'Did not think'
  if (run.rating === 'up') return 'You would choose it'
  if (run.rating === 'down') return run.wanted ? `You wanted “${short(run.wanted)}”` : 'Not what you wanted'
  if (run.agreed === true) return 'The same as you'
  if (run.agreed === false) return run.userAnswer ? `You: “${short(run.userAnswer)}”` : 'Not the same'
  if (run.status === 'decided') return run.kind === 'next' ? 'Went on' : 'Answered'
  if (isNotNow(run)) return 'Nothing to do now'
  return run.mode === 'learn' ? 'Learns' : 'Left to you'
}

const short = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 32 ? `${line.slice(0, 31)}…` : line
}

/** What the Decider did this week, for the line at the top of its tab and the settings. */
export function weekOf(runs: DeciderRun[], now = Date.now()) {
  const week = runs.filter(({ createdAt }) => now - createdAt < 7 * 24 * 60 * 60_000)
  const compared = week.filter(({ agreed }) => agreed !== null)
  return {
    answered: week.filter(({ status }) => status === 'decided').length,
    leftToYou: week.filter((run) => run.status === 'advised' && run.mode === 'on' && !isNotNow(run)).length,
    compared: compared.length,
    same: compared.filter(({ agreed }) => agreed).length,
  }
}

/** The line about this week, like "It answered 12 times · the same as you 9 of 10 times · 2 left to you". */
export function weekLine(runs: DeciderRun[], now = Date.now()): string {
  const { answered, leftToYou, compared, same } = weekOf(runs, now)
  if (answered === 0 && compared === 0 && leftToYou === 0) return 'Nothing yet this week.'
  const line = [
    answered > 0 && `It answered ${answered === 1 ? 'once' : `${answered} times`}`,
    compared > 0 && `the same as you ${same} of ${compared} ${compared === 1 ? 'time' : 'times'}`,
    leftToYou > 0 && `${leftToYou} left to you`,
  ]
    .filter(Boolean)
    .join(' · ')
  // Whatever comes first starts the sentence.
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}`
}

/** Before it suggests to turn it on: this many answers of the user to compare with, and this share the same. */
const SUGGEST = { total: 20, share: 0.9 }

/**
 * While it learns and answers like the user nearly always: how often, so that the Decision Box can suggest to turn it
 * on. `null` otherwise.
 */
export function suggestOn(runs: DeciderRun[], mode: DeciderMode): { agreed: number; total: number } | null {
  if (mode !== 'learn') return null
  const compared = runs.filter((run) => run.mode === 'learn' && run.agreed !== null)
  const agreed = compared.filter((run) => run.agreed).length
  return compared.length >= SUGGEST.total && agreed >= compared.length * SUGGEST.share
    ? { agreed, total: compared.length }
    : null
}

/** What "Merge when everything is green" allows, under its switch. */
export const MERGE_DETAIL =
  'It may merge the pull request of a task into the main branch of the repository. Vecdo merges it only when its own checks, the review and the checks on GitHub have passed on exactly what is merged, and nothing conflicts. Never a pull request of someone else.'
export const MERGE_WARNING = 'Leave it off where a merge into main goes live by itself, like a deploy on every push.'

/** The headline of the card of a merge, by how it is now: of the Decider, or of a task while the user is not asked. */
export function mergeHeadline({ state, unasked }: DeciderMerge): string {
  if (state === 'fixing') return 'Not merged yet: the agent fixes something first'
  if (state === 'merged') return unasked ? 'Merged by Vecdo, while you were not asked' : 'Merged by the Decider'
  if (state === 'left') return unasked ? 'Not merged by Vecdo' : 'The Decider would merge this, but leaves it to you'
  return `${unasked ? 'Vecdo' : 'The Decider'} merges this when everything is green`
}

/** Why it is not merged, or how one that nobody was asked about is taken back. */
export function mergeOutcome({ state, unasked, why, base, commit }: DeciderMerge): string | null {
  if (state === 'merged') {
    const where = commit ? `It is commit ${commit.slice(0, 10)} of ${base}. ` : ''
    return unasked ? `${where}To take it back, press Revert on the pull request on GitHub.` : null
  }
  if (!why || (unasked && state === 'left')) return why
  return `${state === 'left' ? 'It leaves this to you' : 'Not yet'}: ${why}`
}

/** The names of the steps of a merge, in the order of the card. */
export const MERGE_STEP_NAMES: Record<MergeStep['kind'], string> = {
  checks: "Vecdo's checks",
  review: 'Review',
  github: 'GitHub',
  local: 'CI here',
  conflicts: 'Conflicts',
  merge: 'Merge',
}

/** What a step says now. A step that has not begun waits for the ones before it. */
export function stepText({ kind, state, text }: MergeStep): string {
  if (text) return text
  if (state === 'waiting') return kind === 'merge' ? 'when everything is green' : 'waits'
  return ''
}

/**
 * Why the Decider merged, or wanted to: what it said of the merge at the end of a turn, or of the question. When GitHub
 * could not run its CI and the CI here stood in, the card says so too.
 */
export function mergeReason(run: DeciderRun | null): string | null {
  if (!run) return null
  const item = run.items?.find(({ topic }) => topic === 'merge')
  return (item ? item.reason : run.reason) || null
}

/** "GitHub's CI could not run; the CI here passed on a1b2c3d", when the CI here stood in. */
export function ciStoodIn({ steps, sha }: DeciderMerge): string | null {
  const github = steps.find(({ kind }) => kind === 'github')
  const local = steps.find(({ kind }) => kind === 'local')
  if (github?.state !== 'not-run' || local?.state !== 'ok') return null
  return `GitHub's CI could not run; the CI here passed on ${sha.slice(0, 7)}.`
}

/** How sure the Decider was of the merge: of its item at the end of a turn, or of its answer to the question. */
export const mergeSure = (run: DeciderRun | null) =>
  sureOf(run?.items?.find(({ topic }) => topic === 'merge')?.confidence ?? run?.confidence ?? null)

/** Advice from the Decider displayed inside a waiting Question Box. */
export interface DeciderAdviceInfo {
  status: 'thinking' | 'advised'
  answer: string | null
  confidence: number | null
  reason: string | null
  leftToUser: string | null
  council?: boolean
  leaningOptions?: readonly string[]
}

/** Extracts active Question Box advice from a `DeciderRun` when Decider mode is `'on'`. */
export function adviceOfRun(run: DeciderRun | null | undefined): DeciderAdviceInfo | null {
  if (run?.mode !== 'on') return null
  if (run.status === 'thinking') {
    return { status: 'thinking', answer: null, confidence: null, reason: null, leftToUser: null }
  }
  if (run.status === 'advised') {
    return {
      status: 'advised',
      answer: run.answer,
      confidence: run.confidence,
      reason: run.reason,
      leftToUser: run.leftToUser,
      council: Boolean(run.council),
    }
  }
  return null
}

/**
 * Resolves Decider advice for a waiting decision, preferring the matching `DeciderRun` and falling back to the
 * transcript's `LeftToYou` notice if newer runs pushed the old run past the `deciderRuns` window.
 */
export function adviceForDecision(
  runs: DeciderRun[],
  blocks: readonly Block[],
  decisionId: string,
): DeciderAdviceInfo | null {
  const run = runOfDecision(runs, decisionId)
  if (run) return adviceOfRun(run)
  const block = blocks.findLast((other) => other.type === 'left' && other.left?.decisionId === decisionId)
  if (block?.type !== 'left') return null
  const item = block.left?.items[0]
  if (!item) return null
  return {
    status: 'advised',
    answer: item.leaning,
    confidence: item.sure,
    reason: item.reason || null,
    leftToUser: item.why || null,
    leaningOptions: item.options.filter(({ leaning }) => Boolean(leaning)).map(({ label }) => label),
  }
}
