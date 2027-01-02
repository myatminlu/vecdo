import type { PhoneNow, PhoneStep } from '@vecdo/client'

// What the pretended phone says, in the words of the app on the computer.

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** What the bot does with one of its tools, and what it did. */
const STEPS: Record<string, [does: string, did: string]> = {
  list_projects: ['Looks at your projects', 'Looked at your projects'],
  list_tasks: ['Looks at the tasks', 'Looked at the tasks'],
  read_task: ['Reads a task', 'Read a task'],
  search_history: ['Searches earlier work', 'Searched earlier work'],
  list_artifacts: ['Looks at the pages', 'Looked at the pages'],
  read_artifact: ['Reads a page', 'Read a page'],
  new_task: ['Starts a task', 'Started a task'],
  message_task: ['Writes to a task', 'Wrote to a task'],
  do_left_step: ['Takes your answer to a step to its task', 'Took your answer to a step to its task'],
  stop_task: ['Stops a task', 'Stopped a task'],
  user_stops_work: ['Looks whether you stopped a task', 'Looked whether you stopped a task'],
  open_docker: ['Has Docker opened on your computer', 'Had Docker opened on your computer'],
  manage_tasks: ['Changes who manages tasks', 'Changed who manages tasks'],
  answer_task: ['Answers a task', 'Answered a task'],
  suggest_answer: ['Suggests an answer', 'Suggested an answer'],
  ask_to_lead: ['Asks to lead tasks', 'Asked to lead tasks'],
  ask_to_borrow: ['Asks to use more of an account', 'Asked to use more of an account'],
  write_memory: ['Writes a note', 'Wrote a note'],
  write_todo: ['Writes its list', 'Wrote its list'],
  write_plan: ['Writes a plan', 'Wrote a plan'],
  read_notes: ['Reads its notes', 'Read its notes'],
  change_notes: ['Changes its notes', 'Changed its notes'],
  look_at_computer: ['Looks at your computer', 'Looked at your computer'],
  list_automations: ['Looks at your automations', 'Looked at your automations'],
  list_open: ['Looks at what is left open', 'Looked at what is left open'],
  put_away: ['Takes something off its list', 'Took something off its list'],
  wake_me_when: ['Puts something off', 'Put something off'],
  finish_everything: [
    'Looks whether you ordered to finish everything',
    'Looked whether you ordered to finish everything',
  ],
  switch_tasks: ['Switches tasks to another account or model', 'Switched tasks to another account or model'],
  what_vecdo_can: ['Looks at what Vecdo can do', 'Looked at what Vecdo can do'],
  look_in_vecdo: ['Looks something up in Vecdo', 'Looked something up in Vecdo'],
  do_in_vecdo: ['Does something in Vecdo', 'Did something in Vecdo'],
  open_in_vecdo: ['Opens a place in the app on your computer', 'Opened a place in the app on your computer'],
  prepare_card: ['Prepares a change', 'Prepared a change'],
}
/** A phone that does not know a tool still says that something is done. */
export function stepWords({ tool, how }: PhoneStep): string {
  const [does, did] = STEPS[tool] ?? ['Does something', 'Did something']
  return { runs: `${does}…`, well: did, failed: `${did}, which failed`, cut: `${did}, cut off in the middle` }[how]
}

const STATUS: Record<string, string> = {
  ...{ running: 'Working', waiting: 'Waits for you', paused: 'Paused', finished: 'Finished', failed: 'Failed' },
  ...{ stopped: 'Stopped', interrupted: 'Cut off', lined: 'Goes on by itself at its turn' },
  ...{ asks: 'Asks Vecdo Bot', looks: 'The Decider looks at what it asks', watching: 'Watching' },
  ...{ holds: 'On hold', problem: 'Stopped by a problem' },
}
export const statusWords = (status: string): string => STATUS[status] ?? status

/** What a card is about, by the kind of its decision. */
const KINDS: Record<string, string> = {
  ...{ question: 'A question', push: 'Sends work to a server', publish: 'Publishes something', deploy: 'Deploys' },
  ...{ data: 'Changes or deletes data', history: 'Rewrites git history', secret: 'Reads a password or a key' },
  ...{ tool: 'Uses a tool', spend: 'Costs money', guard: 'Runs outside the guard', signIn: 'Needs you to sign in' },
}
export const kindWords = (kind: string): string => KINDS[kind] ?? 'Asks you'

/** What became of what the user wrote while the bot worked. Nothing once it has read it. */
export const TAKEN = {
  waiting: 'It reads this at its next step',
  read: null,
  unread: 'It stopped before reading this. It gets it with your next message.',
}

/** What stands in the chat of the computer that a phone only points to. */
const ELSEWHERE: Record<string, string> = {
  lead: 'Vecdo Bot asks to lead tasks or projects of yours. You see and answer it on your computer.',
  lend: 'Vecdo Bot asks to use what is kept for you on an account. You see and answer it on your computer.',
  learned: 'Vecdo Bot offers to do something by itself from now on. You see and answer it on your computer.',
  card: 'Vecdo Bot prepared a change for you. You see and press it on your computer.',
  switched: 'Tasks go on with another account or model. Your computer says which, and has Undo.',
  app: 'Vecdo Bot asked the app on your computer for something. You see it there.',
  day: 'What happened while you were not asked is summed up here. You read it on your computer.',
  left: 'Steps that waited for you were left out. Your computer says which.',
}
/** A phone that does not know what it is still says that something stands there. */
export const elsewhereWords = (what: string): string =>
  ELSEWHERE[what] ?? 'Something stands here that you see on your computer.'

/** Why a turn broke off, as far as a phone is told. */
const WHY: Record<string, string> = {
  ...{ limit: 'its account reached its limit', auth: 'its account is signed out', network: 'there was no connection' },
  ...{ model_unavailable: 'its model is not there now', overloaded: 'its provider is overloaded' },
  rate: 'its provider had too many requests',
}
export function endedWords(how: string, why: string | null): string {
  if (how === 'stopped') return 'You stopped this answer.'
  if (how === 'paused') return 'This answer is paused.'
  if (how === 'interrupted') return 'This answer was cut off.'
  return `This answer broke off${why && WHY[why] ? `: ${WHY[why]}` : ''}. Your computer says more.`
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
/** Like "2:05 PM", with the day before it when that was not today. */
export function whenWords(at: number, now = Date.now()): string {
  const today = new Date(at).toDateString() === new Date(now).toDateString()
  return today ? TIME.format(at) : `${DAY.format(at)}, ${TIME.format(at)}`
}

/** How many questions wait, also those that the phone was not told of. */
export const waitingOf = ({ cards, more }: PhoneNow['screen']): number => cards.length + more.cards

/** How many tasks of the stopped bot still work: each ends the step that runs, for two minutes at most. */
export const stillWork = ({ tasks }: PhoneNow['screen']): number =>
  tasks.filter(({ led, status }) => led && status === 'running').length

/** The line under the name of the bot. */
export function headWords({ state, lostAt, screen }: Pick<PhoneNow, 'state' | 'lostAt' | 'screen'>): string {
  const { bot, tasks } = screen
  if (state !== 'open' && lostAt !== null) return 'Not connected'
  if (!bot) return 'Looking for your computer…'
  if (!bot.on) return 'Off'
  if (bot.stopped) {
    const [still, paused] = [stillWork(screen), bot.stopped.tasks]
    const parts = [still > 0 && `${still} still working`, paused > 0 && `${count(paused, 'task')} paused`]
    return ['Stopped', ...parts.filter(Boolean)].join(' · ')
  }
  if (bot.stuck) return 'None of its accounts can work now'
  const works = tasks.filter(({ status }) => status === 'running').length
  const waits = waitingOf(screen)
  const parts = [works > 0 && `${works} working`, waits > 0 && `${waits} waiting`].filter(Boolean)
  return parts.join(' · ') || (bot.working ? 'At work' : 'Nothing to do now')
}
