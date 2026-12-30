import type { Family, Tokens, Usage, UsageAmount, UsageGroup, UsageProject } from '@vecdo/protocol'

// What agents did, for Settings › Usage: put together from what the store has kept, without React or a database, so
// that tests can check it.

export interface UsageAccount {
  id: string
  label: string
  family: Family
  kind: 'login' | 'key'
}

/** Where something happened: the task and its project. */
interface Place {
  workspaceId: string
  projectId: string
}

/** A turn of a task, with what it waited for and what else ran in its time. */
export interface UsageTurn extends Place {
  accountId: string
  model: string
  createdAt: number
  /** `null` while it runs. */
  endedAt: number | null
  /** The decisions it asked, open from `from` until they were answered or the turn ended. */
  waits: { from: number; to: number | null }[]
  /** The milliseconds of the checks that the engine ran in it. */
  checks: number
  /** Its reviews, each until it answered. `to` is `null` for one that never answered. */
  reviews: { accountId: string; model: string; from: number; to: number | null }[]
}

/** A time the Decider thought about a question. `to` is `null` when it never came to an answer. */
export interface UsageDecider extends Place {
  accountId: string
  model: string
  from: number
  to: number | null
}

/** What a CLI said it used, and what an API key was charged. */
export interface UsageSaid extends Place {
  accountId: string
  model: string
  at: number
  tokens: Tokens
  /** At API prices, as the CLI estimates it. */
  usd: number | null
}

export interface UsageCharge extends Place {
  accountId: string
  model: string
  at: number
  usd: number
}

export interface UsageInput {
  edges: number[]
  now: number
  accounts: Map<string, UsageAccount>
  projects: Map<string, { name: string; git: boolean; computer: boolean }>
  /** The title of each task. */
  tasks: Map<string, string>
  turns: UsageTurn[]
  decider: UsageDecider[]
  said: UsageSaid[]
  charged: UsageCharge[]
  /** Only what this account did. */
  only: string | null
  /** Only what was done in these columns, by their places. Without them, in all. */
  columns?: readonly number[] | undefined
}

/** One thing that was done, by one account, in one column. */
interface Piece extends Place {
  at: number
  accountId: string
  model: string
  kind: 'turn' | 'review' | 'decider' | 'said' | 'charged'
  seconds: number
  turns: number
  tokens: Tokens
  /** US dollars, by the group they count for. */
  usd: number
  usdGroup: UsageGroup | null
}

const NO_TOKENS: Tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }

export const emptyAmount = (): UsageAmount => ({ seconds: {}, dollars: {}, turns: 0, tokens: { ...NO_TOKENS } })

/** The milliseconds within `[from, to]` that the intervals cover, each moment once, also where they overlap. */
export function covered(intervals: { from: number; to: number }[], from: number, to: number): number {
  const clipped = intervals
    .map((interval) => ({ from: Math.max(from, interval.from), to: Math.min(to, interval.to) }))
    .filter((interval) => interval.to > interval.from)
    .toSorted((a, b) => a.from - b.from)
  let total = 0
  let reached = from
  for (const interval of clipped) {
    const start = Math.max(reached, interval.from)
    if (interval.to > start) total += interval.to - start
    reached = Math.max(reached, interval.to)
  }
  return total
}

/**
 * How long a turn worked: from its start until it ended, or until now while it runs, without the time it waited for the
 * user, the checks that the engine ran, and its reviews, which count for their reviewer.
 */
export function workedMs(turn: UsageTurn, now: number): number {
  const end = turn.endedAt ?? now
  const waits = turn.waits.map(({ from, to }) => ({ from, to: to ?? end }))
  const waited = covered(waits, turn.createdAt, end)
  const reviewed = turn.reviews.reduce((sum, review) => sum + reviewMs(review), 0)
  return Math.max(0, end - turn.createdAt - waited - turn.checks - reviewed)
}

const reviewMs = ({ from, to }: { from: number; to: number | null }) => (to === null ? 0 : Math.max(0, to - from))

function piecesOf(input: UsageInput): Piece[] {
  const pieces: Piece[] = []
  const base = { tokens: NO_TOKENS, usd: 0, usdGroup: null, turns: 0 }
  for (const turn of input.turns) {
    const place = { workspaceId: turn.workspaceId, projectId: turn.projectId }
    pieces.push({
      ...base,
      ...place,
      ...{ at: turn.createdAt, accountId: turn.accountId, model: turn.model, kind: 'turn' },
      seconds: workedMs(turn, input.now) / 1000,
      turns: 1,
    })
    for (const review of turn.reviews) {
      pieces.push({
        ...base,
        ...place,
        ...{ at: turn.createdAt, accountId: review.accountId, model: review.model, kind: 'review' },
        seconds: reviewMs(review) / 1000,
      })
    }
  }
  for (const run of input.decider) {
    const to = run.to ?? run.from
    pieces.push({ ...base, ...run, at: run.from, kind: 'decider', seconds: Math.max(0, to - run.from) / 1000 })
  }
  for (const said of input.said) {
    const account = input.accounts.get(said.accountId)
    // What a key was charged counts once, from the costs.
    const priced = account?.kind === 'login' && said.usd !== null
    pieces.push({
      ...said,
      ...{ kind: 'said', seconds: 0, turns: 0, usd: priced ? (said.usd ?? 0) : 0 },
      usdGroup: priced && account ? account.family : null,
    })
  }
  for (const charge of input.charged) {
    pieces.push({ ...base, ...charge, kind: 'charged', seconds: 0, usdGroup: 'key' })
  }
  return pieces.filter((piece) => input.only === null || piece.accountId === input.only)
}

function add(amount: UsageAmount, piece: Piece, group: UsageGroup): void {
  if (piece.seconds > 0) amount.seconds[group] = (amount.seconds[group] ?? 0) + piece.seconds
  if (piece.usdGroup && piece.usd > 0)
    amount.dollars[piece.usdGroup] = (amount.dollars[piece.usdGroup] ?? 0) + piece.usd
  amount.turns += piece.turns
  amount.tokens.input += piece.tokens.input
  amount.tokens.cacheRead += piece.tokens.cacheRead
  amount.tokens.cacheWrite += piece.tokens.cacheWrite
  amount.tokens.output += piece.tokens.output
}

const totalOf = (record: Partial<Record<UsageGroup, number>>) =>
  Object.values(record).reduce((sum, value) => sum + (value ?? 0), 0)

/** The most first: by time, then by dollars, then by tokens. */
const most = (a: UsageAmount, b: UsageAmount) =>
  totalOf(b.seconds) - totalOf(a.seconds) ||
  totalOf(b.dollars) - totalOf(a.dollars) ||
  tokensOf(b.tokens) - tokensOf(a.tokens)

export const tokensOf = (tokens: Tokens) => tokens.input + tokens.cacheRead + tokens.cacheWrite + tokens.output

/** The column that a moment falls in, `-1` outside all of them. */
export function columnOf(edges: number[], at: number): number {
  if (edges.length < 2 || at < (edges[0] ?? 0) || at >= (edges.at(-1) ?? 0)) return -1
  let low = 0
  let high = edges.length - 2
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if ((edges[middle] ?? 0) <= at) low = middle
    else high = middle - 1
  }
  return low
}

/** Puts together what was done in the columns between the edges, by project and task, account and model. */
export function countUsage(input: UsageInput): Usage {
  const columns = Array.from({ length: input.edges.length - 1 }, emptyAmount)
  const total = emptyAmount()
  const reviews = { count: 0, seconds: 0 }
  const decider = { count: 0, seconds: 0 }
  const projects = new Map<string, { amount: UsageAmount; tasks: Map<string, TaskCount> }>()
  const accounts = new Map<string, UsageAmount>()
  const models = new Map<string, { family: Family; model: string; amount: UsageAmount }>()
  for (const piece of piecesOf(input)) {
    const place = columnOf(input.edges, piece.at)
    const column = columns[place]
    if (!column || input.columns?.includes(place) === false) continue
    const account = input.accounts.get(piece.accountId)
    const group: UsageGroup = !account ? 'echo' : account.kind === 'key' ? 'key' : account.family
    add(column, piece, group)
    add(total, piece, group)
    if (piece.kind === 'review') {
      reviews.count++
      reviews.seconds += piece.seconds
    }
    if (piece.kind === 'decider') {
      decider.count++
      decider.seconds += piece.seconds
    }
    const project = projects.get(piece.projectId) ?? { amount: emptyAmount(), tasks: new Map<string, TaskCount>() }
    projects.set(piece.projectId, project)
    add(project.amount, piece, group)
    const task = project.tasks.get(piece.workspaceId) ?? { amount: emptyAmount(), accounts: new Map() }
    project.tasks.set(piece.workspaceId, task)
    add(task.amount, piece, group)
    const own = task.accounts.get(piece.accountId) ?? emptyAmount()
    task.accounts.set(piece.accountId, own)
    add(own, piece, group)
    const byAccount = accounts.get(piece.accountId) ?? emptyAmount()
    accounts.set(piece.accountId, byAccount)
    add(byAccount, piece, group)
    const family = account?.family ?? 'echo'
    const key = `${family}:${piece.model}`
    const byModel = models.get(key) ?? { family, model: piece.model, amount: emptyAmount() }
    models.set(key, byModel)
    add(byModel.amount, piece, group)
  }
  return {
    columns,
    total,
    reviews,
    decider,
    projects: [...projects]
      .map(([projectId, { amount, tasks }]): UsageProject => {
        const project = input.projects.get(projectId)
        return {
          ...{ projectId, name: project?.name ?? 'A project', git: project?.git ?? true, amount },
          computer: project?.computer ?? false,
          tasks: [...tasks]
            .map(([workspaceId, task]) => ({
              ...{ workspaceId, title: input.tasks.get(workspaceId) ?? 'A task', amount: task.amount },
              accountIds: [...task.accounts].toSorted(([, a], [, b]) => most(a, b)).map(([id]) => id),
            }))
            .toSorted((a, b) => most(a.amount, b.amount)),
        }
      })
      .toSorted((a, b) => most(a.amount, b.amount)),
    accounts: [...accounts]
      .flatMap(([accountId, amount]) => {
        const account = input.accounts.get(accountId)
        return account ? [{ accountId, label: account.label, family: account.family, kind: account.kind, amount }] : []
      })
      .toSorted((a, b) => most(a.amount, b.amount)),
    models: [...models.values()].toSorted((a, b) => most(a.amount, b.amount)),
  }
}

interface TaskCount {
  amount: UsageAmount
  accounts: Map<string, UsageAmount>
}
