import {
  type Account,
  type DeciderAgent,
  type DeciderDepth,
  type DeciderMode,
  type DeciderRun,
  type DeciderSettings,
  type Decision,
  FAMILY_NAMES,
} from '@vecdo/protocol'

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
  if (run.status === 'thinking') return 'Thinks…'
  if (run.status === 'failed') return 'No answer'
  if (run.status === 'skipped') return 'Did not think'
  if (run.rating === 'up') return 'You would choose it'
  if (run.rating === 'down') return run.wanted ? `You wanted “${short(run.wanted)}”` : 'Not what you wanted'
  if (run.agreed === true) return 'The same as you'
  if (run.agreed === false) return run.userAnswer ? `You: “${short(run.userAnswer)}”` : 'Not the same'
  if (run.status === 'decided') return run.kind === 'next' ? 'Went on' : 'Answered'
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
    leftToYou: week.filter(({ status, mode }) => status === 'advised' && mode === 'on').length,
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
