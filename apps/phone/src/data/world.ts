// What the app shows. The screens know only this and not who tells it, which for now is the demo (`demo.ts`): a computer
// cannot add a phone yet.

/** How a task stands. The app shows it as a mark with a shape and a colour of its own; the name is for who hears it. */
export type State = 'you' | 'bad' | 'working' | 'watching' | 'paused' | 'done'
export const STATES: readonly State[] = ['you', 'bad', 'working', 'watching', 'paused', 'done']

/** The five steps of a task, which are the five blocks of the V. */
export const STAGES = ['think', 'write', 'check', 'pull', 'main'] as const
export type StageIs = 'done' | 'now' | 'asks' | 'bad' | 'paused' | 'open' | 'skipped'

export type Agent = 'Claude' | 'Codex' | 'Antigravity'
export const AGENTS: readonly Agent[] = ['Claude', 'Codex', 'Antigravity']

/** A picture or a file, `picture`: one that the app draws itself, of the demo. */
export interface Attached {
  id: string
  name: string
  uri: string | null
  picture: PictureName | null
}
export type PictureName = 'orders' | 'bag' | 'shop' | 'pay'

interface Said {
  id: string
  by: 'you' | 'agent'
  text: string
  at: number
  files: readonly Attached[]
  /** Of what the user wrote: whether the agent has read it. */
  read: boolean
}

/** One thing that a task does or did, as its agent lists it. */
export interface Part {
  text: string
  is: 'done' | 'now' | 'asks' | 'bad' | 'watching' | 'open'
  note: string | null
}

export interface Task {
  id: string
  name: string
  project: string
  state: State
  /** When it last changed. */
  at: number
  /** What it does now, or what it waits for. */
  now: string | null
  /** A short word at the end of its line, like "#42" or "12 min". */
  mark: string | null
  agent: Agent
  stages: readonly StageIs[]
  /** What stands beside each stage, like "3 files". */
  notes: readonly (string | null)[]
  /** The files that changed, by the stage "write". */
  changed: readonly { file: string; added: number; gone: number }[]
  parts: readonly Part[]
  said: readonly Said[]
  picture: PictureName | null
  unread: boolean
}

export interface Ask {
  id: string
  taskId: string
  task: string
  project: string
  text: string
  /** More about it, in the words of the task. */
  why: string | null
  options: readonly { label: string; picture: 'button' | 'words' | 'phone' | null }[]
  /** Only the computer lets this go on. */
  onMac: boolean
  /** The user had it put before all else on the computer. */
  first: boolean
  picture: PictureName | null
  checks: readonly [passed: number, all: number] | null
  files: number | null
  at: number
}

export interface Project {
  name: string
  /** Its place in the colours of the projects. */
  colour: number
}

export interface Idea {
  id: string
  text: string
  /** `null`: of no project yet. */
  project: string | null
  at: number
  files: readonly Attached[]
  /** When it became a task, and which one. */
  usedAt: number | null
  taskId: string | null
  /** It is only on this phone until the computer answers, and goes there by itself then. */
  waits: boolean
  /** One of the demo, and not of the user. */
  madeUp: boolean
}

export interface Automation {
  id: string
  name: string
  when: string
  may: string
  project: string
  on: boolean
  /** Its last runs, the newest last: whether each went well. */
  runs: readonly boolean[]
}

export interface Kind {
  /** `idea`: the one that it comes from. */
  task: { text: string; project: string; files: readonly Attached[]; idea: string | null }
  idea: { text: string; project: string | null; files: readonly Attached[] }
  automation: { text: string; project: string; when: number; may: number }
  project: { text: string }
}
/** Something new that the user makes. The app chooses its id, so that asking twice makes one. */
export type New = { [K in keyof Kind]: { kind: K; id: string } & Kind[K] }[keyof Kind]

/** One thing in the chat of the bot. `of`: the message of the user that it belongs to. */
export type Item = { id: string; at: number; of: string } & (
  | { kind: 'said'; text: string; files: readonly Attached[]; read: boolean }
  /** What the bot does before it answers. */
  | { kind: 'step'; does: 'looks' | 'starts'; runs: boolean }
  /** `taskId`: what it started for the user. */
  | { kind: 'answer'; text: string; taskId: string | null }
  /** A line of Vecdo itself. */
  | { kind: 'note'; text: string }
)

/** What the user wrote to the bot that is not in its chat yet. `late`: it waits for them, because the line was gone. */
export interface Draft {
  id: string
  text: string
  files: readonly Attached[]
  /** The id of the task about which it is, and that the user sees named in it. */
  about: string | null
  at: number
  late: boolean
}

export interface World {
  /** `lastAt`: the last time that it was heard, while it does not answer because it sleeps, is off or has no network. */
  computer: { is: 'here'; lastAt: null } | { is: 'gone'; lastAt: number }
  bot: {
    is: 'idle' | 'working' | 'stopped'
    items: readonly Item[]
    drafts: readonly Draft[]
    unread: boolean
  }
  tasks: readonly Task[]
  asks: readonly Ask[]
  projects: readonly Project[]
  ideas: readonly Idea[]
  /** How many ideas are on this phone that it cannot open. */
  unopened: number
  automations: readonly Automation[]
  files: readonly (Attached & { project: string })[]
}

export interface Source {
  now(): World
  subscribe(listener: () => void): () => void
  /** Writes to the bot, about a task when it has the id of one, and gives the id by which its answer is found. */
  say(text: string, files: readonly Attached[], about?: string | null): string
  sayAgain(id: string): void
  takeBack(id: string): void
  /** The user has the chat of the bot before them. */
  readBot(): void
  stopAll(): void
  answer(id: string, text: string): void
  /** Has the computer show this one before all else, for what only it lets go on. */
  putFirst(askId: string): void
  tell(taskId: string, text: string, files: readonly Attached[]): void
  stopTask(taskId: string): void
  goOn(taskId: string): void
  readTask(taskId: string): void
  /** An idea with an id that is there already is changed. It is taken also while the computer does not answer. */
  add(made: New): void
  dropIdea(id: string): void
  dropUnopened(): void
  turn(automationId: string, on: boolean): void
  /** Has the pretended computer sleep, to see what the app does then. */
  sleep(on: boolean): void
}
