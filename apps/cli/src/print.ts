import { styleText } from 'node:util'
import { wrapTextWithAnsi } from '@earendil-works/pi-tui'
import type { EngineClient } from '@vecdo/client'
import {
  type About,
  type Account,
  type Agent,
  ASK_ME_FIRST_IS,
  type Automation,
  ago,
  BACKUP_DAYS,
  type BranchList,
  type BranchSyncResult,
  budgetLeft,
  type ChatEvent,
  checksWaitFor,
  type DeciderAgent,
  type DeciderRun,
  type DeciderSettings,
  type Decision,
  doneAnyway,
  FAMILY_NAMES,
  type FoundChat,
  type FoundProject,
  FULL_PERMISSION,
  FULL_PERMISSION_IS,
  FULL_PERMISSION_RISK,
  findStatus,
  forUser,
  hasFullPermission,
  insteadLine,
  isNotNow,
  isPaused,
  isStepOver,
  isUsedUp,
  LEFT_OUT_THEN,
  LEFT_TITLE,
  type LeftToYou,
  type LimitWindow,
  LOW_LEFT,
  type LocalCi,
  lackWords,
  leftHint,
  leftNow,
  letDoLine,
  limitsProblemWords,
  loginChanged,
  type McpLogin,
  type McpServer,
  namesOf,
  nextDue,
  OLD_LEFT,
  ON_NOW,
  offeredWhy,
  type Project,
  type ProjectBranch,
  type ProjectChecks,
  pausedBy,
  pausedDetail,
  pausesAt,
  percentLeft,
  problemsIn,
  type Quote,
  questionsThen,
  quotedWho,
  quoteLine,
  retriesOf,
  retryLine,
  runsOutAt,
  type ServiceNote,
  type Settings,
  type Skill,
  STILL_GUARDED,
  type StatusKind,
  shownSoFar,
  stillAsking,
  type TriedInGuard,
  type TurnEvent,
  triedInWords,
  triggerWords,
  unguardedWords,
  WITHOUT_METRICS,
  WITHOUT_TELEMETRY,
  type Workspace,
  waitingFor,
  waitsWords,
  wentOnText,
  whoLooksFirst,
  wholeCents,
  withoutTaskLinks,
  wokeLine,
  wokeTasks,
} from '@vecdo/protocol'
import { readAnswer, readNumber } from './answer.ts'
import { DoneCount, doneTitle, notRunWords } from './done.ts'
import { Reading } from './reading.ts'
import { deliveredText, STATUS_COLOURS, statusText, trueColour } from './status.ts'
import { type AskDone, taskName } from './tasks.ts'

export const dim = (text: string) => styleText('dim', text)
export const bold = (text: string) => styleText('bold', text)
const warn = (text: string) => styleText('yellow', text)

/**
 * What became of a question of an agent, with who answered it when the user did not. While they handed over everything
 * and are not asked, that may be nobody.
 */
export function answeredWords(event: Extract<TurnEvent, { type: 'decision.answered' }>): string {
  return insteadLine(event) ?? `${event.byBot ? 'Vecdo Bot answered for you' : 'Answer'}: ${event.answer}`
}

/**
 * What only the user can decide or do, in full and never folded, like in the app: its first line with "!" in the colour
 * of what waits, which `paint` gives. A note that asks the user to act has its words under the title.
 */
export function forUserWords(
  notice: { text: string; left?: LeftToYou | undefined },
  paint: (text: string) => string,
): string {
  const [first = '', ...rest] = notice.text.split('\n')
  if (!notice.left && !notice.text.startsWith(OLD_LEFT)) return `${paint(`! ${LEFT_TITLE}`)}\n${notice.text}`
  return [paint(`! ${first}`), ...rest].join('\n')
}

/** Whether a note is about a Docker that waits or cannot be had, which has the colour of what waits, as in the app. */
export const lacksDocker = ({ service }: { service?: ServiceNote | undefined }): boolean =>
  service?.state === 'waits' || service?.state === 'lacks'

const PERIODS: Record<LimitWindow['period'], string> = {
  session: 'now',
  week: 'this week',
  month: 'this month',
  other: '',
}

/** Like "resets 09:00", "resets Fri 05:00" or "resets 3 Jan". */
function resets(at: number | null): string {
  return at === null ? '' : `resets ${when(at)}`
}

/** Like "09:00", "Fri 05:00" or "3 Jan", with `exact` also "3 Jan 05:00". */
export function when(at: number, exact = false): string {
  const minute = Math.round(at / 60_000) * 60_000 // the CLIs report 08:59:59.9 for 09:00
  const days = (minute - Date.now()) / 86_400_000
  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: false }
  const options =
    days < 1
      ? time
      : days < 7
        ? { weekday: 'short' as const, ...time }
        : { day: 'numeric' as const, month: 'short' as const, ...(exact ? time : {}) }
  return new Intl.DateTimeFormat('en-GB', options).format(minute).replace(',', '')
}

/** Like "99% left this week", "resets Fri 05:00", and "runs out 15:30" when that is before it resets. */
export function describeLimit(window: LimitWindow) {
  const left = Math.round(percentLeft([{ ...window, model: null }], null))
  const text = [`${left}% left`, PERIODS[window.period], window.model && `for ${window.model}`]
    .filter(Boolean)
    .join(' ')
  const out = left > 0 ? runsOutAt(window) : null
  return { left, text, resets: resets(window.resetsAt), runsOut: out === null ? '' : `runs out ${when(out)}` }
}

export const dollars = (usd: number) => `$${usd.toFixed(2)}`

/**
 * Like "$19.20 of $20.00 left this month". An agent stops before the last of a budget is spent, where one more step could
 * cost more than that. A key without a budget has no `left`: it asks before each task.
 */
export function describeBudget(account: Account): { left: number | null; isLow: boolean; text: string } {
  const { budget } = account
  const left = budgetLeft(account)
  if (left === null || budget === null)
    return { left: null, isLow: false, text: 'no monthly budget, so it asks before it spends' }
  const used = isUsedUp(account)
  const text = `${dollars(wholeCents(left))} of ${dollars(budget)} left this month`
  return {
    left: wholeCents(left),
    isLow: used || left <= (budget * LOW_LEFT) / 100,
    text: used ? `used up: ${text}` : text,
  }
}

/** "API key …7Qx2", short enough for the pickers. "API key" for one of an older version, which did not keep its end. */
export const describeKey = ({ keyHint }: Account) => (keyHint ? `API key …${keyHint}` : 'API key')

/** A thought of an agent on one line, without the marks of Markdown. */
export const thoughtLine = (text: string) =>
  short(
    text
      .replace(/\*\*|`/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
    150,
  )

/** Like "paused", "paused until 4 Jan 05:00" or "pauses Fri 08:45", next to what is left. `''` without a pause. */
export function pauseWords(account: Account): string {
  const from = pausesAt(account)
  if (from !== null) return `pauses ${when(from, true)}`
  if (!isPaused(account)) return ''
  return account.pause?.until ? `paused until ${when(account.pause.until, true)}` : 'paused'
}

function describePause(account: Account): string {
  const words = pauseWords(account)
  return words && (isPaused(account) ? warn(`, ${words}`) : dim(`, ${words}`))
}

export function printAccounts(accounts: Account[], notes: Map<string, string>): void {
  const width = Math.max(...accounts.map((a) => a.label.length))
  const familyWidth = Math.max(...accounts.map((a) => a.family.length))
  for (const account of accounts) {
    const { id, family, label, info } = account
    const name = `${family.padEnd(familyWidth)}  ${bold(label.padEnd(width))}`
    const note = notes.get(id)
    if (note) console.log(`${name}  ${warn(note)}${describePause(account)}`)
    else if (account.kind === 'key') {
      const { text, isLow } = describeBudget(account)
      console.log(`${name}  ${dim(describeKey(account))} ${isLow ? warn(text) : text}${describePause(account)}`)
    } else if (!info?.signedIn) console.log(`${name}  ${warn('not signed in')}${describePause(account)}`)
    else if (loginChanged(account)) {
      // Like after a sign-in in the terminal: Vecdo does not use it until the user chooses in the app.
      console.log(`${name}  ${warn(`is ${account.email}, but signed in as ${loginChanged(account)} now`)}`)
    } else {
      const limits = info.limits.map((window) => {
        const { left, text, resets, runsOut } = describeLimit(window)
        return `${left <= LOW_LEFT ? warn(text) : text} ${dim([runsOut, resets].filter(Boolean).join(', '))}`
      })
      const { sure, at } = leftNow(account, info.models.find((model) => model.isDefault)?.id ?? null)
      const old = sure ? '' : warn(at === null ? 'could not be read' : `not sure, as of ${ago(at)} ago:`)
      const none = at === null && !sure ? '' : 'no limits reported'
      const why = sure ? null : limitsProblemWords(account)
      const said = [old, limits.join(dim(', ')) || none, why && dim(why)].filter(Boolean).join(' ')
      console.log(`${name}  ${dim((info.plan ?? '').padEnd(6))} ${said}${describePause(account)}`)
    }
  }
}

const short = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 1)}…` : text)

/** The skills, those for all projects first. Plain lines, for the terminal and the screen. */
export function describeSkills(skills: Skill[], off: string[] = []): string[] {
  if (skills.length === 0) {
    return ['No skills yet. Put them in ~/.agents/skills, or in .agents/skills of a repository.']
  }
  const width = Math.min(30, Math.max(...skills.map(({ name }) => name.length)))
  const group = (scope: Skill['scope'], title: string) => {
    const some = skills.filter((skill) => skill.scope === scope)
    if (some.length === 0) return []
    const lines = some.map(({ name, description }) =>
      off.includes(name) ? dim(`  ${name.padEnd(width)}  off`) : `  ${name.padEnd(width)}  ${short(description, 80)}`,
    )
    return [title, ...lines]
  }
  return [
    ...group('builtin', 'Brought along by Vecdo:'),
    ...group('agent', 'From your other agents, like Claude Code and its plugins:'),
    ...group('user', 'For all projects, in ~/.agents/skills:'),
    ...group('project', 'For this project, in .agents/skills:'),
    dim('Turn one off or on: vecdo skills off <name>, vecdo skills on <name>. Add one: vecdo skills add <owner/repo>'),
  ]
}

/** What a login's CLI says of its own sign-in to a server like Figma. */
const SIGN_INS: Record<McpLogin['state'], string> = {
  signedIn: 'signed in',
  signedOut: 'not signed in',
  unknown: 'not checked yet',
  signingIn: 'signing in, in your browser',
  unsupported: 'cannot connect to it',
}

/**
 * The MCP servers with what their tools do. Plain lines, for the terminal and the screen. With `accounts`, a server that
 * the CLIs connect to themselves, like Figma, lists each login and its own sign-in.
 */
export function describeServers(servers: McpServer[], accounts: Account[] = []): string[] {
  if (servers.length === 0) {
    return [
      'No MCP servers yet. Every agent on every account gets the tools of the ones you add:',
      '  vecdo mcp add <name> -- <command> [arguments]',
      '  vecdo mcp add <name> --url <address> [--header "Name: value"]',
    ]
  }
  return servers.flatMap(({ name, command, url, folders, status, error, tools, logins, ownBrowser }) => {
    const asking = tools.filter((tool) => tool.asks).length
    const askers = asking === tools.length && asking > 1 ? 'all' : `${asking}`
    const state =
      status === 'connected'
        ? `${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}${asking ? `, ${askers} ask you first` : ''}`
        : status === 'waiting'
          ? 'connecting'
          : status === 'direct'
            ? directState(name, logins)
            : (error ?? status)
    const where = folders.length > 0 ? [`  may change files in ${folders.map(home).join(', ')}`] : []
    const each = logins.flatMap(({ accountId, state }) => {
      const account = accounts.find(({ id }) => id === accountId)
      return account ? [`  ${account.label} (${FAMILY_NAMES[account.family]})  ${SIGN_INS[state]}`] : []
    })
    // As the owner decided on 2026-12-11: with the app open, the browser of the task is the browser for checks.
    const when = ownBrowser ? ['  agents get its tools only while the app of Vecdo is not open'] : []
    return [`${name}  ${state}`, `  ${short(command?.join(' ') ?? url ?? '', 100)}`, ...where, ...when, ...each]
  })
}

/** Like "through Claude Code and Codex, 1 of 6 signed in: vecdo mcp login figma signs in the others". */
function directState(name: string, logins: McpServer['logins']): string {
  const able = logins.filter(({ state }) => state !== 'unsupported')
  const signedIn = able.filter(({ state }) => state === 'signedIn').length
  const through = 'through Claude Code and Codex, each account with its own sign-in'
  if (able.length === 0 || signedIn === able.length) return `${through}${able.length > 0 ? ', all signed in' : ''}`
  return `${through}, ${signedIn} of ${able.length} signed in: vecdo mcp login ${name} signs in the others`
}

export const home = (path: string) => (process.env.HOME ? path.replace(process.env.HOME, '~') : path)

/** The CLIs on this computer and their own logins. Plain lines, for the terminal and the screen. */
/** `chosen`: the programs the user has chosen instead of those Vecdo finds. */
export function describeAgents(agents: Agent[], chosen: Settings['cliPaths'] = {}): string[] {
  return agents.map(({ family, path, version, defaultLogin }) => {
    const name = FAMILY_NAMES[family].padEnd(12)
    const program = chosen[family]
    if (!path) return `${name}${program ? `not at ${home(program)}, the program you chose` : 'not installed'}`
    const login = !defaultLogin
      ? 'did not answer'
      : defaultLogin.signedIn
        ? `signed in${defaultLogin.plan ? `, ${defaultLogin.plan}` : ''}${defaultLogin.email ? ` (${defaultLogin.email})` : ''}`
        : 'not signed in'
    return `${name}${login} · ${version ?? 'unknown version'} · ${home(path)}${program ? ', chosen by you' : ''}`
  })
}

/**
 * Whether Claude Code sends Anthropic how it is used and its errors. Nothing of an engine that does not say it, which
 * turns nothing off. What Vecdo itself was started with counts more than the setting (`Agent.telemetryOff`).
 */
export function describeTelemetry(claudeTelemetry: Settings['claudeTelemetry'], agents: Agent[]): string[] {
  if (claudeTelemetry === undefined) return []
  const { metrics, errors } = agents.find(({ family }) => family === 'claude')?.telemetryOff ?? {}
  const by = [metrics, errors].filter((name) => typeof name === 'string')
  const begins = 'An agent that works now follows a change from its next turn.'
  if (!claudeTelemetry)
    return [
      `Claude Code sends Anthropic no usage metrics and no error reports. ${begins} ${dim('Change it: vecdo agents telemetry on')}`,
    ]
  const all = 'usage metrics and error reports'
  const started = `because Vecdo was started with ${by.join(' and ')}`
  if (metrics && errors) return [`Claude Code sends Anthropic no ${all}, ${started}. ${dim(WITHOUT_METRICS)}`]
  const sends = metrics ? 'error reports' : errors ? 'usage metrics' : all
  const not = by.length > 0 ? `, but no ${metrics ? 'usage metrics' : 'error reports'}, ${started}` : ''
  return [
    `Claude Code sends Anthropic ${sends}${not}. ${dim(`${metrics ? WITHOUT_METRICS : WITHOUT_TELEMETRY} Change it: vecdo agents telemetry off`)}`,
  ]
}

/** The branches of a repository, newest first, and which folder has each. Plain lines, for the terminal and the screen. */
export function describeBranches(branches: ProjectBranch[], workspaces: Workspace[]): string[] {
  if (branches.length === 0) return ['This repository has no branches.']
  const width = Math.min(40, Math.max(...branches.map(({ name }) => name.length)))
  const described = branches.map((branch) => {
    const { current, checkedOutIn, workspaceId } = branch
    const task = workspaces.find(({ id }) => id === workspaceId)
    const where = current
      ? 'checked out in the repository'
      : task
        ? `the task ${taskName(task)}`
        : checkedOutIn
          ? `checked out in ${home(checkedOutIn)}`
          : ''
    // How far it is from its copy on the server, like in the menu of branches of the app.
    const cleanable = branch.merged && !current && checkedOutIn === null && workspaceId === null
    const counts = [branch.behind ? `↓${branch.behind}` : '', branch.ahead ? `↑${branch.ahead}` : '']
    return { branch, where, badge: cleanable ? 'merged' : counts.filter(Boolean).join(' ') }
  })
  const whereWidth = Math.max(...described.map(({ where }) => where.length))
  const rows = described.map(({ branch: { name, updatedAt }, where, badge }) =>
    `  ${name.padEnd(width)}  ${ago(updatedAt).padStart(4)}  ${where.padEnd(whereWidth)}  ${badge}`.trimEnd(),
  )
  const free = branches.some(({ checkedOutIn }) => checkedOutIn === null)
  return [
    ...rows,
    ...(free ? ['', 'A task can go on with one that nobody has: vecdo new "what to do" --branch <name>'] : []),
  ]
}

/**
 * What `vecdo branches` says above the branches: what went wrong when the server was asked, what Sync did, or what it
 * would bring forward. Nothing without a server.
 */
export function describeSync(list: BranchList, outcome: BranchSyncResult | null): string[] {
  const { sync, branches } = list
  const server = sync.server
  if (server === null) return []
  const lines: string[] = []
  if (sync.problem === 'login') {
    lines.push(
      `${server} wants a sign-in for git, which Vecdo never asks for. Sign in with git or gh, then sync again.`,
    )
  } else if (sync.problem) lines.push(sync.problem === 'offline' ? `Could not reach ${server}.` : 'The fetch failed.')
  if (sync.problem && sync.said) lines.push(`  ${sync.said}`)
  if (outcome) {
    for (const { name, commits } of outcome.updated)
      lines.push(`Brought ${name} up to date: ${commits} new ${commits === 1 ? 'commit' : 'commits'}.`)
    for (const { name, said } of outcome.failed) lines.push(`Could not bring ${name} forward: ${said}`)
    if (outcome.updated.length + outcome.failed.length === 0) lines.push('Nothing could be brought forward.')
  } else {
    const ready = branches.filter(({ catchUp }) => catchUp === 'ready').map(({ name }) => name)
    if (ready.length > 0) {
      const names = ready.length === 1 ? ready[0] : `${ready.slice(0, -1).join(', ')} and ${ready.at(-1)}`
      const [verb, them] = ready.length === 1 ? ['is', 'it'] : ['are', 'them']
      lines.push(`${names} ${verb} behind ${server}: vecdo branches sync brings ${them} forward.`)
    }
  }
  return lines.length > 0 ? [...lines, ''] : []
}

/** The repositories with chats of the CLIs. Plain lines, for the terminal and the screen. */
export function describeFound(projects: FoundProject[]): string[] {
  if (projects.length === 0) return ['No repositories with chats of Claude Code or Codex were found.']
  const width = Math.min(30, Math.max(...projects.map(({ name }) => name.length)))
  const rows = projects.map(({ name, path, worktrees, families, chats, lastUsedAt, projectId }) => {
    const where = `${home(path)}${worktrees ? ` and ${worktrees} ${worktrees === 1 ? 'worktree' : 'worktrees'}` : ''}`
    const agents = families.map((family) => FAMILY_NAMES[family]).join(', ')
    const count = `${chats} ${chats === 1 ? 'chat' : 'chats'}`
    return `  ${name.padEnd(width)}  ${count.padStart(9)}  ${ago(lastUsedAt).padStart(4)}  ${agents} · ${where}${projectId ? ' · added' : ''}`
  })
  const open = projects.filter(({ projectId }) => !projectId).length
  const have = projects.length === 1 ? 'repository has' : 'repositories have'
  return [`${projects.length} ${have} chats, ${open} ${open === 1 ? 'is' : 'are'} not added yet:`, ...rows]
}

/** The chats of the CLIs in a project, numbered. Plain lines, for the terminal and the screen. */
export function describeFoundChats(chats: FoundChat[]): string[] {
  if (chats.length === 0) return ['There are no chats of Claude Code or Codex in this project.']
  const width = String(chats.length).length
  return chats.map(
    ({ family, title, updatedAt }, n) =>
      `  ${String(n + 1).padStart(width)}  ${ago(updatedAt).padStart(4)}  ${FAMILY_NAMES[family].padEnd(11)}  ${title}`,
  )
}

/** What stands above a message that the user wrote on a phone of theirs, to Vecdo Bot. */
export const FROM_PHONE = 'From your phone:'

/** The lines of a file that a message is about, like "src/page.tsx 5–8". */
export const describeAbout = ({ path, from, to }: About) => `${path} ${from === to ? from : `${from}–${to}`}`

/** The message that a message replies to, on one line. */
export function replyLine(quote: Quote): string {
  const words = quoteLine(quote.text)
  return `In reply to ${quotedWho(quote)}: ${words.length > 100 ? `${words.slice(0, 100).trimEnd()}…` : words}`
}

/** How full the context window of a chat is, like "180k of 1M used, 82% left". */
export function describeContext({ usedTokens, windowTokens }: { usedTokens: number; windowTokens: number | null }) {
  const tokens = (n: number) =>
    n >= 1_000_000 ? `${Number((n / 1_000_000).toFixed(1))}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(n)
  if (!windowTokens) return `${tokens(usedTokens)} used`
  const left = Math.max(0, Math.round(100 - (usedTokens / windowTokens) * 100))
  return `${tokens(usedTokens)} of ${tokens(windowTokens)} used, ${left}% left`
}

/** What putting a task into its folder, or taking it out again, did: the files of it that are said to the user. */
type Done = { written: string[]; removed: string[]; failed?: { path: string; why: string }[] | undefined }

/** The files that were not written or removed, each with why and, when it is not as it was, with where it is now. */
const failedLines = ({ failed = [] }: Done, what: string) =>
  failed.length > 0 && [`${what}:`, ...failed.map(({ path, why }) => `  ${path}: ${why}`)].join('\n')

/** What putting the changes of a task into its folder did. For the terminal and the screen. */
export function describeApplied(done: Done, folder: string): string {
  const { written, removed } = done
  const failed = failedLines(done, `Could not be put into ${folder}`)
  if (written.length + removed.length === 0) return failed || `${folder} has all changes of this task already.`
  const lines = [
    written.length > 0 && `Put into ${folder}: ${written.join(', ')}`,
    removed.length > 0 && `Removed from ${folder}: ${removed.join(', ')}`,
    failed,
  ]
  return [...lines.filter(Boolean), dim('What the folder was before is kept in the history of Vecdo.')].join('\n')
}

/** What taking the changes of a task out of its folder again did. For the terminal and the screen. */
export function describeTakenOut(done: Done, folder: string): string {
  const { written, removed } = done
  const failed = failedLines(done, `Could not be put back into ${folder}`)
  if (written.length + removed.length === 0) return failed || `${folder} is as it was before already.`
  const lines = [
    written.length > 0 && `Put back into ${folder} as before: ${written.join(', ')}`,
    removed.length > 0 && `Removed from ${folder}: ${removed.join(', ')}`,
    failed,
  ]
  return lines.filter(Boolean).join('\n')
}

/** What Vecdo kept before a command took it away, in one line. The app puts it back: Settings › Storage. */
export function keptWords(event: Omit<Extract<TurnEvent, { type: 'backup' }>, 'type' | 'id' | 'bytes'>): string {
  const until = new Date(event.expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const why = event.asked ? 'Kept before it went' : 'Not asked, because Vecdo kept it first'
  const before = event.kind === 'database' ? 'Kept first' : event.kind === 'env' ? 'Changed, and kept as it was' : why
  return `${before}: ${event.what}${event.detail ? ` · ${event.detail}` : ''} · until ${until}. Undo is in the app, in Settings › Storage.`
}

/** A command that ran without a question although Vecdo could not read a script of it first. */
export const unreadWords = ({ command }: { command: string }): string =>
  `Ran without asking, as Vecdo could not read a script in it first: ${command.split('\n')[0]}`

/** The task went to another project, or Vecdo offers it, which the user does in the app. */
export const movedWords = ({ did, from, to, why }: Omit<Extract<TurnEvent, { type: 'task.moved' }>, 'type'>): string =>
  did === 'offered'
    ? `All tasks of this chat are in ${to.name}${offeredWhy(why)}. Move it there in the app, if you want.`
    : `Moved to the project ${to.name} from ${from.name}. The app has Undo.`

/** How a goal of Vecdo Bot goes on. What came out of it stands whole in the app, and here what was not done. */
export function goalLine({ did, needs, title, text, report }: Extract<TurnEvent, { type: 'goal' }>): string {
  const still = needs ? 'Goal needs you' : 'Goal needs a look'
  const word = { step: 'Step done', done: 'Goal done', stuck: still, dropped: 'Goal given up' }[did]
  const left = report
    ? [...report.steps.filter(({ is }) => !isStepOver(is)).map((step) => ({ ...step, why: step.what })), ...report.left]
    : []
  const lines = left.map((one) => `  Not done: ${one.text} (${one.why})`)
  return [`${word}: ${title}. ${text}${report ? ' The app has the report.' : ''}`, ...lines].join('\n')
}

/** What Vecdo Bot learned from the user's own answers. A rule is handed over only in an app, whose key signs it. */
export const learnedWords = ({ did, text }: { did: string; text: string }): string =>
  did === 'offered' || did === 'week' ? `${text} Hand it over in the app, in Settings › Vecdo Bot.` : text

/**
 * What stands where a question says for whom it waits, while Vecdo Bot or the Decider looks at it first: the user may
 * answer it too, but it does not wait for them yet. `null`: for the user.
 */
export function looksFirst(decision: Pick<Decision, 'status' | 'deciding' | 'bot'>): string | null {
  const who = whoLooksFirst(decision)
  return who && `${who} looks first`
}

/** Who looks at a question first, or what Vecdo Bot prepared of one of a task that it leads, and why it is the user's. */
export function botWords(decision: Pick<Decision, 'status' | 'deciding' | 'bot'>): string[] {
  const first = whoLooksFirst(decision)
  if (first) return [`${first} looks at this first. You can answer it too.`]
  const { bot } = decision
  if (!bot || bot.did === 'answered' || bot.did === 'looks') return []
  const rows = [
    bot.did === 'prepared' ? 'Prepared by Vecdo Bot, for you to decide.' : '',
    bot.changes && `What changes: ${bot.changes}`,
    bot.back && `How to go back: ${bot.back}`,
    bot.left && `Why you: ${bot.left}`,
  ]
  return rows.flatMap((row) => row || [])
}

/** The risk of full permission, told before it takes effect and as long as it is on. `projects`: those without a guard. */
export function describeRisk(
  { askBefore, fullAccess }: Pick<Settings, 'askBefore' | 'fullAccess'>,
  projects: readonly Project[],
): string[] {
  const open = unguardedWords(projects, fullAccess)
  const done = doneAnyway(askBefore, fullAccess)
  return [
    `${bold(FULL_PERMISSION_RISK.lead)} ${FULL_PERMISSION_RISK.text}`,
    `${STILL_GUARDED}${open ? ` ${bold(open)}` : ''}`,
    `${LEFT_OUT_THEN}${done ? ` ${bold(done)}` : ''}`,
  ]
}

/** What the terminal says once, where it stands in for the app, after it turned full permission on after an update. */
export function describeOnNow(settings: Settings, projects: readonly Project[]): string {
  const done = doneAnyway(settings.askBefore, settings.fullAccess)
  const open = unguardedWords(projects, settings.fullAccess)
  const still = stillAsking(settings.fullPermissionBegan?.asks.length ?? 0)
  const { title, lead, notAsked, words, yours, nothingRan } = ON_NOW
  return [
    bold(`${title}. Turn it off: vecdo ask full off`),
    lead,
    `${bold(FULL_PERMISSION_RISK.lead)} ${FULL_PERMISSION_RISK.text}`,
    `${STILL_GUARDED}${open ? ` ${bold(open)}` : ''}`,
    `${bold(notAsked.lead)} ${notAsked.text}`,
    `${bold(words.lead)} ${words.text}${done ? ` ${bold(done)}` : ''}`,
    `${bold(yours.lead)} ${yours.text}`,
    questionsThen(settings),
    `${nothingRan}${still ? ` ${still}` : ''} ${dim('What was done without asking: vecdo log')}`,
    '',
  ].join('\n')
}

/** Whether agents work with full permission, with the projects that are not as the others. */
function describePermission(
  settings: Pick<Settings, 'fullPermission' | 'askBefore' | 'fullAccess'>,
  projects: readonly Project[],
): string[] {
  const on = settings.fullPermission === true
  const other = projects.filter((project) => hasFullPermission(settings, project) !== on)
  const names = other.length === 0 ? '' : ` ${bold(`Not so in ${namesOf(other)}.`)}`
  const change = `Turn it ${on ? 'off' : 'on'}: vecdo ask full ${on ? 'off' : 'on'}. For one project alone: --project <path>`
  if (!on) return [`${FULL_PERMISSION} is off. ${ASK_ME_FIRST_IS}${names} ${dim(change)}`]
  return [
    `${FULL_PERMISSION} is on. ${FULL_PERMISSION_IS}${names} ${dim(change)}`,
    ...describeRisk(settings, projects),
    `Everything that they did without asking is written down. ${dim('See it: vecdo log')}`,
    '',
    'Where it is off:',
  ]
}

/** When agents ask the user first, and how long a question waits. For the terminal and the screen. */
export function describeAsking(settings: Settings, projects: readonly Project[]): string {
  const { askBefore, answerAfter } = settings
  const line = (on: boolean, what: string, key: string) =>
    on
      ? `They ask before ${what}. ${dim(`Turn it off: vecdo ask ${key} off`)}`
      : `They do not ask before ${what}. ${dim(`Turn it on: vecdo ask ${key} on`)}`
  const minutes = answerAfter === 1 ? '1 minute' : `${answerAfter} minutes`
  // What it asks at the end of an answer goes on by itself only where nothing waits for the user.
  const [orDecides, atEnd] =
    settings.fullPermission === true
      ? [
          ', or decides it itself',
          'goes on only with what it recommends, and what only you decide waits for you, like money, a merge or a release',
        ]
      : ['', 'waits until you answer']
  return [
    ...describePermission(settings, projects),
    'Agents always ask before they delete files or data, or git history that Vecdo could not keep first, spend money,',
    'read a password from the keychain, or use a tool that may change something. With an API key they do not ask for money',
    'as far as its monthly budget.',
    askBefore.backedUp
      ? `They ask before deleting or rewriting git history, also what Vecdo kept first. ${dim('Turn it off: vecdo ask kept off')}`
      : `They do not ask before deleting or rewriting git history that Vecdo kept and proved first: Undo puts it back for ${BACKUP_DAYS} days. ${dim('Turn it on: vecdo ask kept on')}`,
    askBefore.unread
      ? `They ask before scripts that Vecdo cannot read first. ${dim('Turn it off: vecdo ask unread off')}`
      : `Scripts that Vecdo cannot read first run in the data guard without asking. With Full access an AI reads them first, and what that leaves is asked once for each task. ${dim('Ask every time: vecdo ask unread on')}`,
    line(askBefore.push, 'pushing to other branches, merging or deploying', 'push'),
    line(askBefore.publish, 'publishing', 'publish'),
    line(askBefore.branch, 'pushing their own branch or opening its pull request', 'branch'),
    answerAfter
      ? `A question waits ${minutes}, then the agent goes on with what it recommends${orDecides}. One at the end of an answer ${atEnd}. ${dim('Never: vecdo ask after never')}`
      : `A question waits until you answer. ${dim('To go on with what the agent recommends after a while: vecdo ask after 15')}`,
  ].join('\n')
}

/** Whether the Decider answers the questions of agents, and how many a day. For the terminal and the screen. */
export function describeDecider(decider: DeciderSettings, accounts: Account[]): string {
  const { mode, thinker, second, otherAgents, depth, sure, dailyMax, merge } = decider
  const named = ({ accountId, model }: DeciderAgent) => {
    const account = accounts.find(({ id }) => id === accountId)
    return account ? `${account.family} ${account.label} (${model})` : 'an account that was removed'
  }
  const council = {
    quick: 'It thinks alone, without a council.',
    adaptive: 'A council questions its big answers first.',
    deep: 'A council questions every answer it gives itself.',
  }[depth]
  const limit = [
    `${thinker ? `${named(thinker)} thinks` : 'The agent that asked thinks'}.`,
    `The second opinion: ${second ? named(second) : otherAgents ? 'an agent of another family, with your accounts' : 'the one who thinks'}.`,
    council,
    `Less sure than ${sure}%, it leaves the question to you.`,
    dailyMax === null ? 'It has no limit a day.' : `It makes at most ${dailyMax} decisions a day.`,
    merge
      ? 'It may merge the pull request of a task into main, which Vecdo does only when everything is green.'
      : 'It never merges into main.',
  ].join(' ')
  const change = dim(
    'Change it: vecdo decider learn, on, off, by <account>, second <account>, depth, sure, limit or merge on/off',
  )
  if (mode === 'off')
    return `The Decider is off: you answer the questions of agents. ${dim('Let it learn how you decide: vecdo decider learn')}`
  const never = 'Production, deleting, money and access are always yours.'
  if (mode === 'learn')
    return `The Decider learns: it answers the questions of agents only for itself, and shows its answer after yours.
${limit}
${change}`
  return `The Decider is on: it answers the way you would when it is as sure as you asked, and advises you on the rest. ${never}
${limit}
${change}`
}

/** What goes on while the user is away, one line each. */
export function describeNonstop(
  { goOnAtReset, goOnAfterRestart, keepAwake, wakeLeads, docker, leftRunning }: Settings,
  service: { supported: boolean; on: boolean },
): string[] {
  return [
    goOnAtReset
      ? 'A task that a limit stopped goes on with the same account when the limit resets. At the end of the budget of an API key it waits for you.'
      : 'A task that a limit stopped waits for you.',
    goOnAfterRestart
      ? 'A task that a shutdown cut off goes on when Vecdo runs again.'
      : 'A task that a shutdown cut off waits for you: vecdo continue',
    (wakeLeads ?? true)
      ? 'A chat is woken when a task it split off finishes, asks or fails, with the same account.'
      : 'A chat is not told about the tasks it split off.',
    keepAwake
      ? 'The computer stays awake while agents work or wait for a limit, unless its lid is closed.'
      : 'The computer may go to sleep while agents work.',
    ...(docker
      ? [
          docker.opens
            ? `Docker that is closed is opened when work needs it, with what the project uses in it${docker.closes ? ', and closed again after the work' : ''}.`
            : 'Docker that is closed stays closed, and a check that needs it counts as not tested.',
        ]
      : []),
    ...(leftRunning
      ? [
          leftRunning.ends
            ? 'What tasks leave running, like a server, ends once nobody has used it for a while.'
            : 'What tasks leave running, like a server, goes on until somebody ends it.',
        ]
      : []),
    ...(service.supported
      ? [
          service.on
            ? 'Vecdo starts with your computer, and again after a crash.'
            : 'Vecdo starts when you open it or use vecdo. To start it with the computer: vecdo nonstop login on',
        ]
      : []),
    dim(
      'Change it: vecdo nonstop reset, restart, tell, awake, docker, servers or login, with on or off, or "docker close"',
    ),
  ]
}

/** What the Decider thought, the newest last, with the questions and what the user answered. */
export function describeDeciderLog(runs: DeciderRun[], decisions: Decision[]): string {
  if (runs.length === 0) return 'The Decider has not thought about anything yet.'
  const titles = new Map(decisions.map(({ id, title }) => [id, title]))
  const time = (at: number) => new Date(at).toTimeString().slice(0, 5)
  const lines = [...runs].reverse().map((run) => {
    if (run.kind === 'next') return describeNextRun(run, time(run.createdAt))
    const question = bold(titles.get(run.decisionId ?? '') ?? 'A question')
    const sure = run.confidence === null ? '' : ` (${run.confidence}%)`
    const said = run.answer === null ? '' : ` ${run.answer}${sure}`
    const what = {
      thinking: 'Thinks about it.',
      decided: `Answered:${said}.`,
      advised: `Would answer:${said}.`,
      failed: 'Found no answer.',
      skipped: 'Did not think about it.',
    }[run.status]
    const user =
      run.userAnswer === null
        ? ''
        : ` You: ${run.userAnswer}${run.agreed === true ? ', the same' : run.agreed === false ? ', not the same' : ''}.`
    const left =
      run.leftToUser && run.status !== 'decided'
        ? `
      ${dim(run.leftToUser)}`
        : ''
    return `${dim(time(run.createdAt))}  ${question}
      ${what}${user}${left}`
  })
  return lines.join('\n')
}

/** What the Decider answered to the end of a turn, each thing with what the user answered. */
function describeNextRun(run: DeciderRun, time: string): string {
  const what = {
    thinking: 'Thinks about it.',
    decided: 'Went on in your place.',
    advised:
      run.mode === 'learn'
        ? 'Answered for itself.'
        : isNotNow(run)
          ? 'Nothing of it was to do now.'
          : 'Left it to you.',
    failed: 'Found no answer.',
    skipped: 'Did not think about it.',
  }[run.status]
  const items = (run.items ?? []).map(({ ask, answer, user, agreed }) => {
    const same = agreed === true ? ', the same' : agreed === false ? ', not the same' : ''
    return `\n      - ${ask}: ${answer}${user === null ? '' : `. You: ${user}${same}`}`
  })
  const left = run.leftToUser && run.status !== 'decided' ? `\n      ${dim(run.leftToUser)}` : ''
  return `${dim(time)}  ${bold('The end of a turn')}\n      ${what}${items.join('')}${left}`
}

/** Whether changes are reviewed, and by whom. For the terminal and the screen. */
export function describeReview({ review, reviewer }: Settings, accounts: Account[]): string {
  if (!review) return 'Changes are not reviewed. Turn it on with: vecdo review on'
  const account = accounts.find(({ id }) => id === reviewer?.accountId)
  const who =
    account && reviewer ? `${account.family} ${account.label} (${reviewer.model})` : 'The agent that did the work'
  return `${who} reviews every change that is more than documentation, in a clean session, after the checks.`
}

/** The checks of a project, and where they come from. Plain lines, for the terminal and the screen. */
export function describeChecks({ checks, automatic }: ProjectChecks): string[] {
  if (checks.length === 0) {
    return automatic
      ? ['No checks were found in this project. Set them, like: vecdo checks set "npm test"']
      : ['No checks run for this project. To find them again: vecdo checks auto']
  }
  const from = automatic ? 'Found in the project' : 'Set by you'
  return [
    `${from}. They run after an agent has changed something, and what fails goes back to the agent:`,
    ...checks.map(({ name, command }) => (name === command ? `  ${command}` : `  ${name}: ${command}`)),
  ]
}

/** The CI of a project on this computer, which stands in when GitHub could not run its own before a merge. */
export function describeCi({ commands, automatic }: LocalCi): string[] {
  const when =
    'It runs only before a merge of the Decider, when GitHub could not run its CI, on exactly the commit it merges.'
  if (automatic)
    return [
      `The checks of this repository are its CI on this computer. ${when}`,
      ...commands.map(({ name, command }) => (name === command ? `  ${command}` : `  ${name}: ${command}`)),
      dim('Your own: vecdo ci set "pnpm check" --container "pnpm install && pnpm check" --image node:26'),
    ]
  return [
    `Set by you. ${when}`,
    ...commands.map(
      ({ command, container, image }) =>
        `  ${command}${container ? dim(`  (in a container of ${image ?? 'no image'} that Vecdo starts, needs Docker)`) : ''}`,
    ),
    dim('The checks again: vecdo ci auto'),
  ]
}

/** The end of the output of a check, indented. */
export const lastLines = (output: string, count: number) =>
  output
    .split('\n')
    .slice(-count)
    .map((line) => `    ${line}`)
    .join('\n')

export const VERBS = { command: 'Run', read: 'Read', edit: 'Edit', search: 'Search', web: 'Open', other: 'Use' }

/**
 * A secret that the agent kept, without its value, as the owner decided on 2026-12-10: its name, its note, and how the
 * user shows or copies it in the terminal, with the name of the task when it is known.
 */
export function secretWords(
  { name, note }: { name: string; note: string },
  task = '<task>',
): { line: string; how: string } {
  return {
    line: `🔑 ${name} (hidden)${note ? ` · ${note}` : ''}`,
    how: `vecdo secret reveal ${task} ${name} · vecdo secret copy ${task} ${name}`,
  }
}

/** Shows what an agent does, as it happens. */
export class Transcript {
  readonly #accounts: Map<string, Account>
  readonly #task: string | undefined
  #midLine = false
  /** What the agent says now, how much of it is shown, and whether its status is shown already. */
  #said = ''
  #printed = 0
  #statusShown = false
  #cost = 0
  /** Who works on the turn of now. */
  #accountId: string | null = null
  readonly #titles = new Map<string, string>()
  /** The skills that the answer of now has used, which show once each. */
  readonly #skills = new Set<string>()
  /** Whether the review of now looks at only what the agent changed for the problems of the review before. */
  #fixes = false
  /** What went without asking in the turn of now, for one line at its end: every command is in the log. */
  readonly #done = new DoneCount()

  /** `task`: its name, for the commands it names, like how a secret is shown. */
  constructor(accounts: Account[], task?: string) {
    this.#accounts = new Map(accounts.map((account) => [account.id, account]))
    this.#task = task
  }

  show({ event, at }: ChatEvent): void {
    if (event.type !== 'text.delta') this.#endSaid()
    switch (event.type) {
      case 'cost':
        this.#cost += event.usd
        break
      case 'turn.started':
        this.#cost = 0
        this.#accountId = event.accountId
        this.#skills.clear()
        this.#done.clear()
        if (event.movedFrom)
          this.#line(warn(`${this.#name(event.movedFrom)} is paused. ${this.#name(event.accountId)} goes on.\n`))
        // Vecdo woke the chat about its tasks: its own quiet lines, never a message of the user.
        if (event.woke) {
          this.#line(
            `\n${dim(`${wokeLine(event.woke)}\n${wokeTasks(event.woke)}`)}\n${dim([this.#name(event.accountId), event.model, event.effort].filter(Boolean).join(', '))}\n`,
          )
          break
        }
        // What the user let it do from their list: the words beside it are for its agent.
        if (event.letDo) {
          this.#line(`\n${dim(letDoLine(event.letDo))}\n`)
          break
        }
        // Nobody answered what it asked, so it goes on: the words beside it are for its agent too.
        if (event.wentOn) {
          this.#line(`\n${dim(wentOnText(event.wentOn))}\n`)
          break
        }
        this.#line(
          `\n${event.about ? `${dim(describeAbout(event.about))}\n` : ''}${event.quote ? `${dim(replyLine(event.quote))}\n` : ''}${event.byDecider ? `${dim('The Decider, in your place:')}\n` : ''}${event.byVecdo ? `${dim('Vecdo, while you were away:')}\n` : ''}${event.fromPhone ? `${dim(FROM_PHONE)}\n` : ''}${bold(`> ${event.text}`)}\n${dim([this.#name(event.accountId), event.model, event.effort].filter(Boolean).join(', '))}\n`,
        )
        break
      // One of several answers of Vecdo Bot, each for its own message.
      case 'answer.begins':
        if (!event.alone) this.#line(`\n${dim(event.to.map(replyLine).join('\n'))}`)
        break
      case 'text.delta':
        this.#said += event.text
        this.#showSaid(false)
        break
      case 'thinking':
        this.#line(dim(`  ${thoughtLine(event.text)}`))
        break
      case 'tool.started': {
        const title = `${VERBS[event.kind]} ${event.title.split('\n')[0]}`.slice(0, 150)
        this.#titles.set(event.id, title)
        this.#line(dim(`  ${title}`))
        break
      }
      case 'tool.finished':
        if (!event.ok) {
          const how = event.instead ? notRunWords(event.instead) : warn('failed')
          this.#line(dim(`  ${how} ${this.#titles.get(event.id) ?? ''}`))
        }
        break
      case 'skill.used':
        this.#titles.set(event.id, `Skill activated: ${event.name}`)
        if (this.#skills.has(event.name)) break
        this.#skills.add(event.name)
        this.#line(dim(`  ✦ Skill activated: ${event.name}`))
        break
      case 'message.added':
        if (event.letDo) {
          this.#line(`\n${dim(letDoLine(event.letDo))}\n`)
          break
        }
        this.#line(
          `\n${event.about ? `${dim(describeAbout(event.about))}\n` : ''}${event.quote ? `${dim(replyLine(event.quote))}\n` : ''}${event.fromPhone ? `${dim(FROM_PHONE)}\n` : ''}${bold(`> ${event.text}`)}\n${dim('Written while it works')}\n`,
        )
        break
      case 'account.switched':
        this.#accountId = event.to
        if (event.by) {
          const how = event.by === 'bot' ? ', as you wrote to Vecdo Bot' : ''
          this.#line(dim(`You switched to ${this.#name(event.to)}, ${event.model}${how}.\n`))
        } else this.#line(warn(`${this.#name(event.from)} reached its limit. ${this.#name(event.to)} goes on.\n`))
        break
      case 'decision.asked':
        // With full permission nothing waits: what became of it is said right after.
        if (!event.unasked) this.#line(warn('\nWaiting for you'))
        this.#line(bold(event.unasked ? `\n${doneTitle(event.title)}` : event.title))
        break
      case 'decision.answered':
        this.#line(dim(`${answeredWords(event)}\n`))
        break
      case 'preference':
        this.#line(dim(`Remembered for all agents: ${event.text}\n`))
        break
      case 'backup':
        this.#line(dim(`${keptWords(event)}\n`))
        break
      case 'learned':
        this.#line(dim(`${learnedWords(event)}\n`))
        break
      case 'task.moved':
        this.#line(dim(`${movedWords(event)}\n`))
        break
      case 'unread.ran':
        this.#line(dim(`  ${unreadWords(event)}\n`))
        break
      case 'passed':
        this.#done.add(event)
        break
      case 'lead.asked':
      case 'lend.asked':
      case 'app.asked':
      case 'tasks.renamed':
      case 'handed':
        this.#line(dim(`${event.text}\n`))
        break
      case 'card.asked': {
        const { columns } = process.stdout
        this.#line(dim(`${columns ? cardRows(event.text, columns).join('\n') : event.text}\n`))
        break
      }
      case 'tasks.switched':
        this.#line(dim(`${[event.text, event.warning].filter(Boolean).join('\n')}\n`))
        break
      case 'goal':
        this.#line(dim(`${goalLine(event)}\n`))
        break
      case 'followup':
        this.#line(dim(`Looks again ${whenWords(event.dueAt)}: ${event.title}\n`))
        break
      case 'notice': {
        // Here is no button for what a task left running, so it says what to do.
        const text = event.programs ? `${event.text} ${leftHint(event.programs)}` : event.text
        this.#line(forUser(event) ? forUserWords(event, warn) : (lacksDocker(event) ? warn : dim)(text))
        break
      }
      case 'secret.saved': {
        const { line, how } = secretWords(event, this.#task)
        this.#line(`  ${line}\n  ${dim(how)}`)
        break
      }
      case 'retry':
        this.#line(warn(retryLine(event, at)))
        break
      case 'delivered':
        this.#line(`\n${deliveredText(event.title, event.items, bold, dim)}`)
        break
      case 'jobs':
        if (event.waiting && event.jobs.length > 0) this.#line(dim(waitingFor(event.jobs)))
        break
      case 'turn.waits':
        this.#line(warn(waitsWords(event, this.#name(event.accountId))))
        break
      case 'review.started':
        this.#fixes = event.fixes === true
        this.#line(
          dim(
            this.#fixes
              ? `  ${this.#name(event.accountId)} checks the fixes, ${event.model}, in a clean session`
              : `  Review by ${this.#name(event.accountId)}, ${event.model}, in a clean session`,
          ),
        )
        break
      case 'review.finished': {
        // What the review of the fixes was not shown, which nobody looked at again, is left, as in the app.
        const unseen = event.unseen ?? ''
        const more = unseen ? problemsIn(unseen) : 0
        const one = more === 1
        const notShown = `${more} ${one ? 'problem was' : 'problems were'} not shown to it, and ${one ? 'is' : 'are'} left`
        if (event.ok && more === 0) {
          this.#line(dim(this.#fixes ? '  The problems are fixed.' : '  The review found no problems.'))
        } else if (event.ok) {
          this.#line(`${warn(`  The problems it was shown are fixed. ${notShown}:`)}\n${dim(lastLines(unseen, 20))}`)
        } else {
          const found = this.#fixes ? '  These problems are left:' : '  The review found problems:'
          this.#line(`${warn(found)}\n${dim(lastLines(event.findings, 20))}`)
          if (more > 0) this.#line(warn(`  ${notShown} too.`))
        }
        break
      }
      case 'check.waiting':
        this.#line(dim(`  The checks wait: ${checksWaitFor(event)}`))
        break
      case 'check.started':
        this.#line(dim(`  Check ${event.name}: ${event.command}`))
        break
      case 'check.finished': {
        const { name, ok, seconds, needs, output } = event
        // One that is only said to have lacked a service did not run again for that.
        const took = needs && seconds === 0 ? '' : ` (${seconds} s)`
        if (ok) this.#line(dim(`  ${name} passed${took}`))
        else {
          // One that lacked a service of the project says nothing of the code.
          const how = needs ? `was not tested${took}. ${lackWords(needs)}` : `failed${took}`
          this.#line(warn(`  ${name} ${how}`) + (output ? `\n${dim(lastLines(output, 12))}` : ''))
        }
        break
      }
      case 'turn.undone':
        this.#line(dim('\nUndone. The files are as they were before.'))
        break
      case 'turn.finished':
      case 'turn.failed':
      case 'turn.stopped':
      case 'turn.paused': {
        const done = this.#done.line(this.#task)
        if (done) this.#line(`\n${dim(done)}`)
        this.#done.clear()
        const account = this.#accounts.get(this.#accountId ?? '')
        this.#line(`\n${describeEnd(event, this.#cost, account?.kind === 'key' ? account.label : null)}`)
      }
    }
  }

  /**
   * Writes what the agent says as it comes, but its status block only once it is whole, as a checklist in colour. Text
   * that may still become such a block waits for the next piece.
   */
  #showSaid(ended: boolean): void {
    const text = this.#said
    const found = findStatus(text)
    if (found && found.end !== null && !this.#statusShown) {
      this.#write(text.slice(this.#printed, Math.max(this.#printed, found.start)))
      const colours = process.stdout.isTTY === true && !process.env.NO_COLOR
      const paint = (kind: StatusKind, words: string) => trueColour(STATUS_COLOURS[kind], words, colours)
      // A status that only hands over has no points: its list comes by itself, and no empty line stands for it.
      const rows = found.status ? statusText(found.status, paint) : text.slice(found.start, found.end).trimEnd()
      if (rows) this.#line(rows)
      this.#printed = found.end
      this.#statusShown = true
    }
    const until = ended || this.#statusShown ? text.length : shownSoFar(text)
    if (until > this.#printed) {
      this.#write(text.slice(this.#printed, until))
      this.#printed = until
    }
  }

  /** What the agent said is over: what was held back is written as it is. */
  #endSaid(): void {
    if (this.#said) this.#showSaid(true)
    this.#said = ''
    this.#printed = 0
    this.#statusShown = false
  }

  #write(text: string): void {
    if (!text) return
    process.stdout.write(text)
    this.#midLine = !text.endsWith('\n')
  }

  #name(accountId: string): string {
    const account = this.#accounts.get(accountId)
    return account ? `${account.family} ${account.label}` : 'An account'
  }

  #line(text: string): void {
    if (this.#midLine) process.stdout.write('\n')
    this.#midLine = false
    console.log(text)
  }
}

/** Before each line of a long text on a card, as the engine writes it (`cards.ts`). */
const SET_IN = '  | '

/**
 * The words of a card of Vecdo Bot in rows of this width. A line of a long text on it, which the bot may have written, stays
 * set in where it breaks, so that no part of it looks like a line of Vecdo. Tabs are spaces, because a terminal goes further
 * for one than what is counted here, and would break the row itself.
 */
export const cardRows = (text: string, width: number): string[] =>
  text
    .replaceAll('\t', '   ')
    .split('\n')
    .flatMap((line) => {
      const before = line.startsWith(SET_IN) ? SET_IN : ''
      const rows = wrapTextWithAnsi(line.slice(before.length), Math.max(1, width - before.length))
      return rows.map((row) => `${before}${row}`)
    })

/** `key`: the name of the API key that the turn worked with. `null`: a login. */
function describeEnd(
  event: Extract<TurnEvent, { type: 'turn.finished' | 'turn.failed' | 'turn.stopped' | 'turn.paused' }>,
  cost: number,
  key: string | null,
): string {
  const spent = cost ? dim(` It cost ${dollars(cost)}.`) : ''
  if (event.type === 'turn.paused') {
    return `${warn(`${pausedBy(event)}. ${pausedDetail(event)}`.trim())}${spent}${dim('\nGo on: vecdo resume <task>')}`
  }
  if (event.type === 'turn.finished') return styleText('green', 'Done.') + spent
  if (event.type === 'turn.failed') {
    const larger = key
      ? `\nGive the API key a larger budget, and go on: vecdo accounts budget "${key}" <dollars>, then vecdo continue <task>`
      : ''
    const hint = dim(
      `${larger}\nGo on now with another account or agent: vecdo continue <task> -a <account>\nOr let Vecdo change between accounts of the same agent by itself: vecdo auto-switch on`,
    )
    // An error that may pass, after which Vecdo tried again as often as it does: the user can go on when it has.
    const again = retriesOf(event.reason) > 0 ? dim('\nGo on when it works again: vecdo continue <task>') : ''
    return styleText('red', `Failed: ${event.message}`) + spent + (event.reason === 'limit' ? hint : again)
  }
  return warn(event.by === 'user' ? 'Stopped.' : 'Cut off, because the engine was stopped.') + spent
}

/** How a command ended in the guard, in one line, with what it printed in quotes. */
export function triedLine(tried: TriedInGuard): string {
  const { words, printed } = triedInWords(tried)
  return printed ? `${words} “${printed}”` : words
}

/** One of several choices, with the number that takes it. */
const choiceLine = (index: number, label: string, means?: string | null): string =>
  `  ${index + 1}  ${label}${means ? dim(`  ${means}`) : ''}`

export function printDecision(decision: Decision): void {
  const { about, detail, options, multiple } = decision
  for (const line of botWords(decision)) console.log(dim(line))
  // What the agent says its command does, before the command.
  if (about) console.log(about)
  if (detail) console.log(dim(withoutTaskLinks(detail)))
  if (decision.tried) console.log(dim(triedLine(decision.tried)))
  for (const [n, { label, description, picture }] of options.entries()) {
    console.log(choiceLine(n, label, description))
    // Its picture, which the app shows on the choice: here where it is.
    if (picture) console.log(dim(`     Picture: ${picture.from ?? picture.name}`))
  }
  if (multiple) console.log(dim('  Several are possible, like 1,3'))
}

/** Tells the user in the terminal what ends with a task that they mark as done, and asks which of the answers they take. */
export const askDone: AskDone = async ({ title, lines, answers }) => {
  console.log(bold(title))
  for (const line of lines) console.log(line)
  for (const [n, { label, means }] of answers.entries()) console.log(choiceLine(n, label, means))
  const number = await readNumber('Number, or enter to leave it as it is: ', answers.length)
  return number === null ? null : (answers[number - 1] ?? null)
}

/**
 * How long to wait for what comes next in a task whose account was paused, which another one may go on with, or that a
 * limit stopped, of which the chat says when it goes on by itself or why it does not.
 */
const MOVING_MS = 10_000

/** Prints a chat from `afterSeq` on until the turn that is running ends. Returns whether it finished well. */
export async function follow(
  client: EngineClient,
  chatId: string,
  afterSeq: number,
  accounts: Account[],
  taskName: string,
): Promise<boolean> {
  const transcript = new Transcript(accounts, taskName)
  // What is printed for a person is seen, like a chat in the app, and the engine keeps that for every app.
  const reading = process.stdout.isTTY ? new Reading(client) : null
  reading?.open(chatId)
  const open = new Map<string, AbortController>()
  let running = false
  let good = true
  let finish = () => {}
  const finished = new Promise<void>((resolve) => (finish = resolve))
  let moving: NodeJS.Timeout | undefined
  let caughtUp = false

  /** Asks here, until somebody has answered here or anywhere else. */
  const askHere = async (id: string) => {
    const abort = new AbortController()
    open.set(id, abort)
    const decision = (await client.request('decision.list', { status: 'waiting' })).find((d) => d.id === id)
    if (!decision) return
    printDecision(decision)
    if (!process.stdin.isTTY)
      return console.log(dim(`Answer with: vecdo answer ${taskName} <number or your own words>`))
    const answer = await readAnswer(decision, abort.signal)
    if (answer) await client.request('decision.answer', { id, answer }).catch(() => {}) // somebody was faster
  }

  await client.watch(chatId, afterSeq, ({ event, ...rest }) => {
    transcript.show({ event, ...rest })
    const ends = ['turn.finished', 'turn.failed', 'turn.stopped', 'turn.paused', 'decision.asked'].includes(event.type)
    reading?.shown(chatId, rest.seq, ends && caughtUp)
    if (event.type === 'turn.started') {
      running = true
      clearTimeout(moving)
    }
    // Why a task whose account was paused goes on with no other one, or how it goes on after a limit.
    if (moving && (event.type === 'turn.waits' || (event.type === 'notice' && event.stays))) finish()
    if (event.type === 'decision.asked' && !event.unasked) {
      if (caughtUp) askHere(event.decisionId)
      else open.set(event.decisionId, new AbortController())
    }
    if (event.type === 'decision.answered') {
      open.get(event.decisionId)?.abort()
      open.delete(event.decisionId)
    }
    if (
      event.type === 'turn.finished' ||
      event.type === 'turn.failed' ||
      event.type === 'turn.stopped' ||
      event.type === 'turn.paused'
    ) {
      for (const abort of open.values()) abort.abort()
      open.clear()
      running = false
      good = event.type === 'turn.finished'
      if (!caughtUp) return
      // Its account was paused at its time: the task goes on with another one at once, or a notice says why it cannot.
      const isMoving = event.type === 'turn.paused' && event.by === 'account'
      if (isMoving || (event.type === 'turn.failed' && event.reason === 'limit')) moving = setTimeout(finish, MOVING_MS)
      else finish()
    }
  })
  caughtUp = true
  reading?.flush()
  for (const id of [...open.keys()]) askHere(id)
  if (running) {
    const lost = client.closed.then(() => Promise.reject(new Error('The engine was stopped')))
    await Promise.race([finished, lost])
  }
  clearTimeout(moving)
  reading?.open(null)
  return good
}

/** "today 9:00 am", "tomorrow 9:00 am" or "Mon, Dec 14, 9:00 am". */
export function whenWords(at: number, now = Date.now()): string {
  const day = (time: number) => new Date(time).toDateString()
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const time = new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  if (day(at) === day(now)) return `today ${time}`
  if (day(at) === tomorrow.toDateString()) return `tomorrow ${time}`
  return `${new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`
}

/** The automations, numbered, each with when it runs next and how its last run went. */
/** What the runs of an automation may do, as the app says it. */
const MODE_WORDS: Record<Automation['mode'], string> = {
  report: 'reports',
  ask: 'asks first',
  code: 'changes code',
}

export function describeAutomations(
  automations: Automation[],
  projects: Project[],
  accounts: Account[],
  now = Date.now(),
): string[] {
  if (automations.length === 0) return ['No automations yet. Make one in the app, under Automations.']
  return automations.flatMap((automation, index) => {
    const project = projects.find(({ id }) => id === automation.projectId)?.name ?? 'a removed project'
    const account = accounts.find(({ id }) => id === automation.accountId)?.label ?? 'a removed account'
    const next = nextDue(automation.schedule, Math.max(now, automation.since))
    const run = automation.lastRun
    const ran = run?.nothing ? 'nothing new' : run?.status === 'started' ? 'ran' : run?.status
    const last = run
      ? `last ${whenWords(run.dueAt ?? run.createdAt, now)}: ${ran}${run.reason ? `, ${run.reason}` : ''}`
      : 'not run yet'
    return [
      `${index + 1}. ${bold(automation.name)}  ${triggerWords(automation.trigger, automation.schedule)} · ${MODE_WORDS[automation.mode]} · ${project} · ${account} ${automation.model}`,
      `   ${automation.on ? (automation.trigger.kind === 'schedule' ? `next ${next === null ? 'never' : whenWords(next, now)}` : 'looks every 15 minutes') : `off${automation.stopped ? `: ${automation.stopped}` : ''}`} · ${dim(last)}`,
    ]
  })
}
