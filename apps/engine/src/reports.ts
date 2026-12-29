import type { Aside, Decision, Quote, Turn, TurnEvent, Workspace } from '@vecdo/protocol'
import { answeredItself, CONTINUE, lackWords, problemsIn } from '@vecdo/protocol'
import { aboutLines, inReplyTo, isLeftToAgent } from './instructions.ts'
import { GOES_ON_ITSELF } from './managing.ts'
import { withoutSecrets } from './masking.ts'

// The notes that the engine writes from its work log. They are made anew every time, so they are never out of date.

const LONG = 6_000
const CONVERSATION = 80_000
const DETAILED_TURNS = 5
const COMMANDS = 20

/**
 * What the user wants from a task, for an agent that has not read the conversation. `added`: what the user wrote while a
 * turn ran, by turn. `byVecdo`: the turns that Vecdo began with words of its own. `quotes`: the message that a turn
 * replies to, by turn.
 */
export function brief(
  turns: Turn[],
  decisions: Decision[],
  added = new Map<string, string[]>(),
  byVecdo = new Set<string>(),
  quotes = new Map<string, Quote>(),
): string {
  const messages = turns.flatMap((turn) => {
    // What Vecdo wrote to go on, or to begin a turn with words of its own, is not what the user asked for.
    const own = turn.text === CONTINUE || byVecdo.has(turn.id) ? [] : [said(turn, quotes.get(turn.id))]
    const texts = [...own, ...(added.get(turn.id) ?? [])]
    return texts.length === 0
      ? []
      : [{ at: turn.createdAt, text: `## ${time(turn.createdAt)}\n${cut(texts.join('\n\nWhile it worked: '), LONG)}` }]
  })
  const answers = decisions.filter(isDecided).map((d) => ({
    at: d.createdAt,
    text: `## ${time(d.createdAt)}, answer to "${oneLine(d.title)}"${notTheirs(d)}\n${d.answer}`,
  }))
  const parts = [...messages, ...answers].sort((a, b) => a.at - b.at).map(({ text }) => text)
  return page('What the user asked for in this task', 'The newer one counts when two contradict each other.', parts)
}

export interface DoneTurn {
  turn: Turn
  who: string
  events: TurnEvent[]
  /** Lines like "abc1234 Fix the login". */
  commits: string[]
}

/** What agents have done in a task. */
/** Where a folder of the task is now: its branch and what is not committed. */
export interface Now {
  branch: string
  changed: string[]
}

/** `others`: the task's folders of other repositories, by their names. */
export function progress(turns: DoneTurn[], now: Now, others: (Now & { name: string; path: string })[] = []): string {
  const parts = turns.map(({ turn, who, events, commits }, n) => {
    const detailed = n >= turns.length - DETAILED_TURNS
    const undone = events.some((event) => event.type === 'turn.undone')
    return [
      `## ${n + 1}. ${time(turn.createdAt)}, ${who}, ${undone ? 'undone by the user' : turn.status}`,
      `${begunIn(events) ?? 'Asked'}: ${cut(oneLine(said(turn, quoteIn(events))), 600)}`,
      ...addedIn(events).map((text) => `Also wrote while it worked: ${cut(oneLine(text), 300)}`),
      list('Commits', commits),
      detailed && list('Commands', commandsIn(events)),
      list('Checks run by Vecdo', checksIn(events)),
      turn.result && `Result:\n${cut(turn.result, detailed ? 2_000 : 400)}`,
    ]
      .filter(Boolean)
      .join('\n')
  })
  const files = ({ changed }: Now) => list('Changed and not committed', changed) || 'Everything is committed.'
  const there = others.map((other) => `### ${other.name}, in ${other.path}\nBranch ${other.branch}\n${files(other)}`)
  const current = [`## Now\nBranch ${now.branch}\n${files(now)}`, ...there].join('\n\n')
  return page('What was done in this task', 'Newest last.', [...parts, current])
}

/** Everything that was said in a task, for an agent that was not there. When it gets long, the beginning is left out. */
export function conversation(turns: DoneTurn[]): string {
  const parts: string[] = []
  let space = CONVERSATION
  for (const [n, { turn, who, events }] of [...turns.entries()].reverse()) {
    const undone = events.some((event) => event.type === 'turn.undone')
    const title = `## ${n + 1}. ${time(turn.createdAt)}, ${who}, ${undone ? 'undone by the user' : turn.status}`
    const wrote = begunIn(events) ?? 'User'
    const text = [`**${wrote}:** ${cut(said(turn, quoteIn(events)), LONG)}`, ...saidIn(events)].join('\n\n')
    const isCut = text.length > space
    if (isCut && space < LONG) break
    parts.unshift(`${title}\n\n${isCut ? `… ${withoutSecrets(text).slice(-space)}` : text}`)
    space -= text.length
    if (isCut) break
  }
  const hint =
    parts.length < turns.length || space < 0 ? ' The beginning is left out, brief.md and progress.md have it.' : ''
  return page('What was said in this task', `Newest last.${hint}`, parts)
}

/**
 * Whose words a turn began with, when Vecdo wrote them itself: to wake the chat with news of the tasks that it started,
 * or because the user let its task do a step of their list. `null`: the user's, or of who wrote for them.
 */
export const begunIn = ([started]: TurnEvent[]): string | null => {
  if (started?.type !== 'turn.started') return null
  if (started.woke) return 'Vecdo, which woke the chat, not the user'
  return started.letDo ? 'Vecdo, because the user let it do a step of their list' : null
}

/** What the user wrote, with the message it replies to and the lines of a file it is about. */
const said = ({ text, about }: Pick<Turn, 'text' | 'about'>, quote?: Quote | null) =>
  inReplyTo(quote) + (about ? `(About ${aboutLines(about)}) ${text}` : text)

/** The message that the one which began a turn replies to. */
const quoteIn = ([started]: TurnEvent[]) => (started?.type === 'turn.started' ? started.quote : null)

/** What the user wrote while a turn ran. */
export const addedIn = (events: TurnEvent[]) =>
  events.flatMap((event) =>
    event.type === 'message.added' && !event.byVecdo
      ? [said({ ...event, about: event.about ?? null }, event.quote)]
      : [],
  )

/** What an agent said and did in a turn so far, for the one that takes it over. When it is long, its beginning is left out. */
export function soFar(events: TurnEvent[], space = 24_000): string {
  const text = saidIn(events).join('\n\n')
  // Without passwords and keys before it is cut, see `cut`.
  return text.length > space ? `…${withoutSecrets(text).slice(-space)}` : text
}

/** The words of the agent, what it did, and what it asked. */
function saidIn(events: TurnEvent[]): string[] {
  const parts: { kind: string; text: string }[] = []
  const add = (kind: 'text' | 'tools' | 'other', text: string, between = '') => {
    const last = parts.at(-1)
    if (last && last.kind === kind && kind !== 'other') last.text += between + text
    else parts.push({ kind, text })
  }
  for (const event of events) {
    if (event.type === 'text.delta') add('text', event.text)
    if (event.type === 'tool.started') add('tools', `- ${event.kind}: ${cut(oneLine(event.title), 200)}`, '\n')
    if (event.type === 'skill.used') add('tools', `- skill: ${event.name}`, '\n')
    if (event.type === 'decision.asked') add('other', `**Question to the user:** ${event.title}`)
    if (event.type === 'decision.answered') add('other', `**${answeredBy(event)}:** ${event.answer}`)
    // With full permission nobody was asked about it. Not of what Vecdo could not read, like tests, which are hundreds.
    if (event.type === 'passed' && !event.unread)
      add('tools', `- nobody was asked: ${cut(oneLine(event.title), 200)}`, '\n')
    if (event.type === 'task.moved' && event.did === 'moved')
      add('other', `**Vecdo:** The task moved from the project ${event.from.name} to ${event.to.name}.`)
    if (event.type === 'message.added' && event.byVecdo) add('other', `**Vecdo, while it worked:** ${letDoIn(event)}`)
    else if (event.type === 'message.added') {
      add(
        'other',
        `**User, while it worked:** ${cut(said({ ...event, about: event.about ?? null }, event.quote), LONG)}`,
      )
    }
    if (event.type === 'check.finished') add('other', `**Check ${event.name}:** ${checkEnded(event)}`)
    if (event.type === 'review.finished') add('other', `**Review in a clean session:** ${reviewed(event)}`)
    if (event.type === 'turn.failed') add('other', `Failed: ${event.message}`)
  }
  return parts.map(({ text }) => text.trim()).filter(Boolean)
}

/** That the user let a task do a step from their list, for the notes: the words beside it are for its agent. */
export const letDoIn = ({ letDo }: Pick<Extract<TurnEvent, { type: 'message.added' }>, 'letDo'>): string =>
  letDo
    ? `The user ${letDo.asks ? 'can be asked now about this' : 'lets it do this, once'}: ${cut(letDo.what, 200)}`
    : ''

/** Who answered something, as the notes say it: what is no word of the user never stands there as one. */
function answeredBy({ byBot, instead }: Extract<TurnEvent, { type: 'decision.answered' }>): string {
  if (instead === 'let') return 'Vecdo, as the user let it do this before, from their list'
  // Also in a task that the user leads, with full permission.
  if (instead)
    return `Vecdo, not the user${instead === 'aside' || instead === 'left' ? ', who has not decided it' : ''}`
  return byBot ? 'Vecdo Bot, not the user' : 'User'
}

/**
 * What a review found. What it was not shown, because there were too many problems to pass on to the fix and its review,
 * is left too, also when it found the rest fixed.
 */
function reviewed({ ok, findings, unseen = '' }: Extract<TurnEvent, { type: 'review.finished' }>): string {
  const more = unseen ? problemsIn(unseen) : 0
  const one = more === 1
  const notShown = `${more} ${one ? 'problem was' : 'problems were'} not shown to it, and ${one ? 'is' : 'are'} left`
  if (more === 0) return ok ? 'no problems' : `problems:\n${findings}`
  return ok
    ? `the problems it was shown are fixed. ${notShown}:\n${unseen}`
    : `problems:\n${findings}\n\n${notShown} too:\n${unseen}`
}

/** The last commands with what became of them. A turn can have hundreds. */
function commandsIn(events: TurnEvent[]): string[] {
  const became = ({ ok, instead }: Extract<TurnEvent, { type: 'tool.finished' }>) =>
    instead === 'aside'
      ? 'set aside for the user'
      : instead === 'left'
        ? 'left out'
        : instead
          ? 'not run'
          : ok
            ? 'ok'
            : 'failed'
  const results = new Map(events.flatMap((e) => (e.type === 'tool.finished' ? [[e.id, became(e)]] : [])))
  return events
    .filter((event) => event.type === 'tool.started')
    .filter(({ kind }) => kind === 'command')
    .slice(-COMMANDS)
    .map(({ id, title }) => `${results.get(id) ?? 'not finished'}: ${cut(oneLine(title), 200)}`)
}

/** How a check ended. One that lacked a service of the project says nothing of the code, so that nobody changes it for that. */
const checkEnded = ({ ok, needs }: Extract<TurnEvent, { type: 'check.finished' }>): string =>
  ok ? 'passed' : needs ? `not tested. ${lackWords(needs)}` : 'failed'

/** The checks of the quality gate, the last round of each. */
function checksIn(events: TurnEvent[]): string[] {
  const last = new Map<string, string>()
  for (const event of events) if (event.type === 'check.finished') last.set(event.name, checkEnded(event))
  return [...last].map(([name, how]) => `${name}: ${how}`)
}

/** What the user did since with what was set aside for them. */
const ASIDE_NOW: Record<Aside['state'], string> = {
  open: 'who has not decided it',
  same: 'who has not decided it',
  allowed: 'who lets its task do it once',
  used: 'who let its task do it',
  dropped: 'who does not want it',
  left: 'who is not asked',
  closed: 'closed since, and not done',
}

/** After an answer that Vecdo Bot or Vecdo itself gave, so that nobody takes it for a decision of the user. */
export function notTheirs(
  decision: Pick<Decision, 'category' | 'answer' | 'byBot' | 'byVecdo' | 'bot' | 'aside' | 'way'>,
): string {
  // That its agent decides it itself says who says it.
  if (!(decision.byBot || decision.byVecdo) || isLeftToAgent(decision.answer)) return ''
  if (decision.aside?.state === 'left') return ' (left out: nobody asked the user, who has not decided it)'
  if (decision.aside) return ` (set aside for the user, ${ASIDE_NOW[decision.aside.state]})`
  if (decision.bot?.way || decision.way) return ' (told to do it in another way first: the user has not decided it)'
  if (!decision.byBot) return ''
  const who = answeredItself(decision) ? 'Vecdo, with what its agent recommended' : 'Vecdo Bot'
  return ` (answered by ${who}, not by the user, who may still decide otherwise)`
}

/** Whether a question has an answer that others go by, and not only that its agent decides it itself. */
const isDecided = ({ status, category, answer }: Decision) =>
  status === 'answered' && category === 'question' && !isLeftToAgent(answer)

/**
 * What the user has decided in any task of the project, and Vecdo Bot in their place. What Vecdo went on with because
 * nobody answered holds for the task that asked alone: no other one takes it for settled.
 */
export function decisionLog(decisions: (Decision & { task: string })[]): string {
  const parts = decisions
    .filter((decision) => isDecided(decision) && !answeredItself(decision))
    .slice(-200)
    .map(
      (d) =>
        `- ${time(d.createdAt)}, ${d.task}: **${oneLine(d.title)}** ${cut(oneLine(d.answer ?? ''), 500)}${notTheirs(d)}`,
    )
  return page('What the user has decided', 'Newest last. The newer one counts when two contradict each other.', [
    parts.join('\n') || 'Nothing yet.',
  ])
}

/** All tasks of a project, so that nothing is built twice. */
export function taskList(tasks: { workspace: Workspace; turns: Turn[]; soon?: boolean }[]): string {
  const parts = tasks
    .flatMap(({ workspace, turns, soon }) => {
      const [first, last] = [turns[0], turns.at(-1)]
      if (!first || !last) return []
      const lines = [
        `- \`${workspace.branch}\`, ${soon ? GOES_ON_ITSELF : last.status}, ${time(last.createdAt)}: ${cut(oneLine(first.text), 200)}`,
      ]
      const others = workspace.repositories.map(({ repository, branch }) => `${repository} on \`${branch}\``)
      if (others.length > 0) lines.push(`  Also changes ${others.join(', ')}`)
      if (last.result) lines.push(`  Result: ${cut(oneLine(last.result), 300)}`)
      return [lines.join('\n')]
    })
    .slice(-200)
  return page('All tasks of this project', 'Newest last. Each one has its own branch.', [
    parts.join('\n') || 'None yet.',
  ])
}

/** Other agents and reviewers read the notes, so passwords and keys that the user pasted are hidden. */
const page = (title: string, hint: string, parts: string[]) =>
  withoutSecrets(`# ${title}\n\nWritten by Vecdo, changes are lost. ${hint}\n\n${parts.join('\n\n')}\n`)

const list = (title: string, lines: string[]) =>
  lines.length > 0 && `${title}:\n${lines.map((l) => `- ${l}`).join('\n')}`

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Without passwords and keys before it is cut: a part of one does not look like one any more, and `page` would leave it. */
function cut(whole: string, length: number): string {
  if (whole.length <= length) return whole
  const text = withoutSecrets(whole)
  return text.length > length ? `${text.slice(0, length)} … (${text.length - length} more characters)` : text
}

/** Like "2026-12-05 00:12", in the time of this computer. */
function time(at: number): string {
  const date = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
  return `${day} ${two(date.getHours())}:${two(date.getMinutes())}`
}
