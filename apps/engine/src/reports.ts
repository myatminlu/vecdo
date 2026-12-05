import type { Decision, Turn, TurnEvent, Workspace } from '@vecdo/protocol'
import { CONTINUE } from '@vecdo/protocol'

// The notes that the engine writes from its work log. They are made anew every time, so they are never out of date.

const LONG = 6_000
const DETAILED_TURNS = 5
const COMMANDS = 20

/** What the user wants from a task, for an agent that has not read the conversation. */
export function brief(turns: Turn[], decisions: Decision[]): string {
  const messages = turns
    .filter(({ text }) => text !== CONTINUE)
    .map(({ createdAt, text }) => ({ at: createdAt, text: `## ${time(createdAt)}\n${cut(text, LONG)}` }))
  const answers = decisions
    .filter(({ status, category }) => status === 'answered' && category === 'question')
    .map((d) => ({ at: d.createdAt, text: `## ${time(d.createdAt)}, answer to "${oneLine(d.title)}"\n${d.answer}` }))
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
export function progress(turns: DoneTurn[], now: { branch: string; changed: string[] }): string {
  const parts = turns.map(({ turn, who, events, commits }, n) => {
    const detailed = n >= turns.length - DETAILED_TURNS
    const undone = events.some((event) => event.type === 'turn.undone')
    return [
      `## ${n + 1}. ${time(turn.createdAt)}, ${who}, ${undone ? 'undone by the user' : turn.status}`,
      `Asked: ${cut(oneLine(turn.text), 300)}`,
      list('Commits', commits),
      detailed && list('Commands', commandsIn(events)),
      turn.result && `Result:\n${cut(turn.result, detailed ? 2_000 : 400)}`,
    ]
      .filter(Boolean)
      .join('\n')
  })
  const files = list('Changed and not committed', now.changed) || 'Everything is committed.'
  return page('What was done in this task', 'Newest last.', [...parts, `## Now\nBranch ${now.branch}\n${files}`])
}

/** The last commands with what became of them. A turn can have hundreds. */
function commandsIn(events: TurnEvent[]): string[] {
  const results = new Map(events.flatMap((e) => (e.type === 'tool.finished' ? [[e.id, e.ok ? 'ok' : 'failed']] : [])))
  return events
    .filter((event) => event.type === 'tool.started')
    .filter(({ kind }) => kind === 'command')
    .slice(-COMMANDS)
    .map(({ id, title }) => `${results.get(id) ?? 'not finished'}: ${cut(oneLine(title), 200)}`)
}

/** What the user has decided in any task of the project. */
export function decisionLog(decisions: (Decision & { task: string })[]): string {
  const parts = decisions
    .filter(({ status, category }) => status === 'answered' && category === 'question')
    .slice(-200)
    .map((d) => `- ${time(d.createdAt)}, ${d.task}: **${oneLine(d.title)}** ${cut(oneLine(d.answer ?? ''), 500)}`)
  return page('What the user has decided', 'Newest last. The newer one counts when two contradict each other.', [
    parts.join('\n') || 'Nothing yet.',
  ])
}

/** All tasks of a project, so that nothing is built twice. */
export function taskList(tasks: { workspace: Workspace; turns: Turn[] }[]): string {
  const parts = tasks
    .flatMap(({ workspace, turns }) => {
      const [first, last] = [turns[0], turns.at(-1)]
      if (!first || !last) return []
      const lines = [
        `- \`${workspace.branch}\`, ${last.status}, ${time(last.createdAt)}: ${cut(oneLine(first.text), 200)}`,
      ]
      if (last.result) lines.push(`  Result: ${cut(oneLine(last.result), 300)}`)
      return [lines.join('\n')]
    })
    .slice(-200)
  return page('All tasks of this project', 'Newest last. Each one has its own branch.', [
    parts.join('\n') || 'None yet.',
  ])
}

const page = (title: string, hint: string, parts: string[]) =>
  `# ${title}\n\nWritten by Vecdo, changes are lost. ${hint}\n\n${parts.join('\n\n')}\n`

const list = (title: string, lines: string[]) =>
  lines.length > 0 && `${title}:\n${lines.map((l) => `- ${l}`).join('\n')}`

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length)} … (${text.length - length} more characters)` : text

/** Like "2026-12-05 00:12", in the time of this computer. */
function time(at: number): string {
  const date = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
  return `${day} ${two(date.getHours())}:${two(date.getMinutes())}`
}
