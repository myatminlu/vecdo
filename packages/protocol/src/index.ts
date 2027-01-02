import { z } from 'zod'
import { BotAway, BotTold } from './away.ts'
import { BotCard, CardWords } from './cards.ts'
import { ComputerLook, ComputerNow, LeftProgram } from './computer.ts'
import { MOST_DELIVERED } from './delivered.ts'
import { ClientKind, Confirmation, Device, Level, Proof, Subject, Unproven } from './devices.ts'
import { DockerSettings, ServiceNote } from './docker.ts'
import { DocsAnswer, DocsOffer, DocsSetting, docsNames } from './docs.ts'
import { Enough, EnoughNote, GoOn, MarkedDone, MOST_DONE, TakenBackDone } from './enough.ts'
import { FullAccess } from './full-access.ts'
import { type GoalStands, goalStandsWords, type SaysWhen, type StepStands, stepStandsWords } from './goal-stands.ts'
import { GoalNow, GoalReport, StepNow } from './goals.ts'
import { WentOn } from './goes-on.ts'
import { NotYet } from './holding.ts'
import { LeftOption, LeftToYou } from './left.ts'
import { DidStep, DoneBy, LeftStep } from './left-out.ts'
import { LeftSettings } from './left-running.ts'
import { DAILY_DAY_RE, MemoryDay } from './memory.ts'
import { TIME_OF_DAY } from './schedule.ts'
import { needsForPull, PULL_NAMES, type TaskIs, TaskPull, TaskState } from './state.ts'
import { VoiceEvent, VoiceHere, VoiceKeyState, VoiceKind, VoiceSettings } from './voice.ts'

export const APP = { name: 'Vecdo', id: 'vecdo' } as const

/** Raise this when an older client or engine would misread a message. */
export const PROTOCOL_VERSION = 1

// Clients create the ids, so a request that is repeated after a lost connection is not done twice.
const Id = z.uuid()
const DAY_MS = 24 * 60 * 60_000
const WEEK_MS = 7 * DAY_MS
const Name = z.string().trim().min(1).max(200)
const Secret = z.string().trim().min(1).max(500)
const Budget = z.number().positive().max(100_000)
/** The name of a local branch, like `main` or `feature/login`. Never one that git could read as an option. */
const BranchName = z
  .string()
  .min(1)
  .max(250)
  .refine((name) => !name.startsWith('-'), 'Not a name of a branch')
/** A path inside a task, like `src/page.tsx`. Never one outside of it. */
const TaskPath = z
  .string()
  .min(1)
  .max(1_000)
  .refine((path) => !path.startsWith('/') && !path.split('/').includes('..'), 'A path inside the task')

/** Columns or rows of a terminal. */
const TerminalSize = z.int().min(2).max(1_000)

/** Lines of a file in a task that a message is about, numbered as the file is now. */
export const About = z
  .object({
    path: TaskPath,
    from: z.int().positive(),
    to: z.int().positive(),
    /** A file of the task's folder of this other repository, not of its own. */
    repository: z.string().optional(),
  })
  .refine(({ from, to }) => from <= to, 'The first line comes before the last')
export type About = z.infer<typeof About>

// ---- Replies ----

/** The most letters of a message that a reply quotes. Of a longer one its middle is left out. */
export const MOST_QUOTED = 4_000

/**
 * The message that a message of the user replies to, as the owner asked on 2026-12-23. A client only says which one it
 * is: the engine takes its words from its own database.
 */
export const ReplyTo = z.object({
  /** The event that the message begins with, or one that ends a turn, for the last thing that its agent said in it. */
  seq: z.int().positive(),
  /** Its chat, when it is not of this one: that of a task of this main chat, or of the main chat of this task. */
  chatId: Id.optional(),
  /** Only these words of it, as the user selected them on the screen. */
  words: z.string().trim().min(1).max(MOST_QUOTED).optional(),
})
export type ReplyTo = z.infer<typeof ReplyTo>

/** The message that another one replies to, as the engine found it when that was sent. */
export const Quote = z.object({
  /** Where it is, with the event that it begins with. */
  chatId: Id,
  seq: z.int(),
  /** Who wrote it: the user, the agent of its chat, or somebody in the place of the user. */
  who: z.enum(['user', 'agent', 'bot', 'decider', 'task', 'vecdo']),
  /** The title of its task, when it is of another chat. */
  task: z.string().optional(),
  at: z.int(),
  /** What it says, or the words of it that the user selected (`part`), with the values of secrets hidden. */
  text: z.string(),
  part: z.boolean().optional(),
  /** It was longer than `MOST_QUOTED`. */
  cut: z.boolean().optional(),
  /**
   * It is what Vecdo showed the user there as left out (left-out.ts), or one step of it: those that a yes to it gets
   * done, by their ids. Not there where nobody can tell which of them the selected words are.
   */
  steps: z.array(Id).optional(),
})
export type Quote = z.infer<typeof Quote>

// ---- Attachments ----

/** The largest file that can come with a message, in bytes. */
export const ATTACHMENT_BYTES = 10 * 1024 * 1024
/** All the files of one message together. */
export const MESSAGE_ATTACHMENT_BYTES = 25 * 1024 * 1024
/** At most this many files come with one message, ten until the owner asked for more on 2026-12-23. */
export const MESSAGE_FILES = 20
/**
 * At most this many folders, and files that are too large or too many to come with it, go with one message by their
 * places, as the owner asked on 2026-12-28 instead of an error.
 */
export const MESSAGE_PLACES = 100

/** A file that comes with a message, like a screenshot, with its content. It travels once, with `turn.start`. */
export const AttachmentUpload = z.object({
  id: Id,
  name: z.string().trim().min(1).max(200),
  /** Like "image/png". */
  mediaType: z.string().min(1).max(200),
  /** The content, in base64. */
  data: z.string().max(Math.ceil(ATTACHMENT_BYTES / 3) * 4),
})
export type AttachmentUpload = z.infer<typeof AttachmentUpload>

/** What a chat keeps of a file that came with a message. `attachment.read` gives its content. */
export const Attachment = AttachmentUpload.omit({ data: true }).extend({ size: z.int().min(0) })
export type Attachment = z.infer<typeof Attachment>

/**
 * A folder that the user added to a message, which the agent reads where it is, as the owner chose on 2026-12-08.
 * Nothing of it is copied. Or a file (`file`) that is too large, or one too many, to come with the message.
 */
export const SharedFolder = z.object({
  path: z.string(),
  name: z.string(),
  /** It is one file, of `bytes`. */
  file: z.literal(true).optional(),
  /** How many files it holds and how big they are together, without git and installed packages. */
  files: z.int().min(0),
  bytes: z.int().min(0),
  /** It holds more than Vecdo counted. */
  more: z.boolean(),
  /** What is at its top, for the chat, the folders first. */
  entries: z.array(z.object({ name: z.string(), folder: z.boolean(), size: z.int().min(0).nullable() })),
})
export type SharedFolder = z.infer<typeof SharedFolder>

/** The name of a secret of a task: small letters, digits and dashes, like "test-admin". */
export const SecretName = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/)
export type SecretName = z.infer<typeof SecretName>

/**
 * A password, a key or a token of a task, without its value, as the owner decided on 2026-12-10: the value is a file of
 * the task that only its agent reads, at `path`, and never in the chat or the database. `by`: who gave it, the user or
 * the agent, with `save_secret` or by writing it in the chat, where Vecdo hid it.
 */
export const TaskSecret = z.object({
  chatId: Id,
  name: SecretName,
  note: z.string(),
  by: z.enum(['agent', 'user']),
  at: z.int(),
  path: z.string(),
})
export type TaskSecret = z.infer<typeof TaskSecret>

/**
 * Something of Vecdo that the user chose from a list while they wrote, with "@" or "/", as the owner asked on 2026-12-23:
 * which one it is by its id, so that a name that two have, or that somebody else writes, never means another one.
 * `project` and `login` (an account) by their ids, `task` by the id of its chat, `skill` by its name.
 */
export const Reference = z.object({
  kind: z.enum(['project', 'login', 'task', 'skill']),
  id: z.string().min(1).max(200),
  /** For a skill of a repository: its project. */
  projectId: Id.optional(),
})
export type Reference = z.infer<typeof Reference>

/**
 * A file, a folder or a secret of a message that its words name in their place, which clients draw as a chip, as the
 * owner chose on 2026-12-10: `text.slice(at, at + length)` are its words for the agent, the name of a file, the whole
 * path of a folder or of a file that stays where it is, or "🔑 name". Exactly one of `attachment`, a file of the message
 * by its id, `folder`, one of its folders, or such a file, by its path, `secret`, a secret of the task by its name, and
 * `ref`, what the user chose from a list, which only a message to Vecdo Bot has: its words are "@name" or "/name".
 */
export const TextChip = z.object({
  at: z.int().min(0),
  length: z.int().positive(),
  attachment: z.uuid().optional(),
  folder: z.string().min(1).max(4096).optional(),
  secret: SecretName.optional(),
  /** One of a kind that this version does not know is no chip, and its words stay words. */
  ref: Reference.optional().catch(undefined),
})
export type TextChip = z.infer<typeof TextChip>

// ---- Events ----

/**
 * How much a model thinks. More is better, and uses up a plan faster. `ultracode`: Claude Code's own, where the model
 * plans a big task and many agents work on its parts together, each at extra high. Only the user turns it on.
 */
export const Effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'])
export type Effort = z.infer<typeof Effort>

/** The levels among words that a CLI reports, in its order. Unknown words are left out, and so is `ultracode`. */
export const efforts = (words: unknown): Effort[] =>
  Array.isArray(words)
    ? words.filter((word): word is Effort => word !== 'ultracode' && Effort.safeParse(word).success)
    : []

/** With what the agent of a chat works. */
export const WorksWith = z.object({ accountId: Id, model: z.string(), effort: Effort.nullable() })
export type WorksWith = z.infer<typeof WorksWith>

export const EFFORT_NAMES: Record<Effort, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  ultracode: 'Ultracode',
}

export const ToolKind = z.enum(['command', 'read', 'edit', 'search', 'web', 'other'])
export type ToolKind = z.infer<typeof ToolKind>

/**
 * Why a turn failed. `limit`: the account has used up its plan for now, or a key its budget. `checks`: the checks of the
 * project still fail, and the user has decided to stop. `rate`: a short limit of requests that is not the usage limit,
 * which passes by itself. `network`: no connection, or a stream that was cut. `overloaded`: the provider answered with
 * an error of its own, like 500 or "overloaded". `crashed`: the CLI ended without a result. `invalid`: a request that
 * trying again cannot fix, like a prompt that is too long. `other`: of no known kind.
 */
export const FailureReason = z.enum([
  'limit',
  'auth',
  'model_unavailable',
  'crashed',
  'checks',
  'other',
  'network',
  'overloaded',
  'rate',
  'invalid',
])
export type FailureReason = z.infer<typeof FailureReason>

/** How often Vecdo tries a turn again by itself after an error that passes, like a lost connection. */
export const RETRIES = 10
/** How often after an error of no known kind, which may pass or may not: see `retriesOf`. */
export const RETRIES_UNKNOWN = 2
/**
 * How often one turn is tried again in all, however often its agent got somewhere in between: an error that comes back
 * after every step would else be tried without end, every few seconds, and use up the plan of the account.
 */
export const RETRIES_TURN = 30

/**
 * How often a turn that failed for this reason is tried again by itself, as the owner decided on 2026-12-18: errors that
 * pass up to ten times, and never what trying again cannot fix. An error of no known kind is tried twice: it may pass,
 * but ten tries with their waits would hold a task for half an hour for nothing, and could repeat what it did.
 */
export function retriesOf(reason: FailureReason): number {
  if (reason === 'crashed' || reason === 'network' || reason === 'overloaded' || reason === 'rate') return RETRIES
  return reason === 'other' ? RETRIES_UNKNOWN : 0
}

/** Whether "Continue" can help after a turn failed this way: with an error that passes, and once a limit has reset. */
export const mayContinue = (reason: FailureReason): boolean => reason === 'limit' || retriesOf(reason) > 0

/** Why Vecdo tries a turn again, as every client says it. */
const RETRY_WHY: Partial<Record<FailureReason, string>> = {
  network: 'The connection to the provider was lost',
  overloaded: 'The provider had an error of its own',
  rate: 'The provider allowed no more requests for a moment',
  crashed: 'The agent ended unexpectedly',
}

/**
 * What a chat says when Vecdo tries a turn again by itself: why, when, and which try of how many it is. `since`: when
 * the event was stored, so that the line says how long it waits. Without the internet it says that it waits for it.
 */
export function retryLine(
  {
    attempt,
    of,
    reason,
    message,
    at,
  }: { attempt: number; of: number; reason: FailureReason; message: string; at: number | null },
  since: number,
): string {
  const [first = ''] = message.trim().split('\n')
  const said = first.length > 200 ? `${first.slice(0, 200)}…` : first.replace(/[.:]$/, '')
  // What Vecdo itself saw of an agent is no error, like that it ended without a word, so it stands alone.
  const own = reason === 'other' && said.startsWith('The agent ')
  const why = own ? said : [RETRY_WHY[reason] ?? 'An error stopped the agent', said].filter(Boolean).join(': ')
  if (at === null)
    return `${why}. There is no internet now, so Vecdo waits for it and tries then. That uses none of the ${of} tries.`
  const seconds = Math.max(1, Math.round((at - since) / 1000))
  const wait = seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`
  return `${why}. Trying again in ${wait}, try ${attempt} of ${of}.`
}

/** What a chat says of a turn that ended as paused (`turn.paused`). */
export interface PausedAs {
  by: 'user' | 'account'
  why?: string | undefined
  said?: string | undefined
  still?: 'paused' | 'stopped' | undefined
}

/** Who paused a turn, as a chat says it. `why`: Vecdo itself did, and why. `still`: the user had done it before. */
export function pausedBy({ by, why, still }: PausedAs): string {
  if (still) return still === 'stopped' ? 'Still stopped by you' : 'Still paused by you'
  if (why) return 'Paused by Vecdo'
  return by === 'user' ? 'Paused by you' : 'Paused, because its account is paused'
}

/** Who stopped a task, in the words of its chat: what an agent did is never told as something that the user did. */
export function stoppedBy({ byTask, byBot }: { byTask?: boolean | undefined; byBot?: boolean | undefined }): string {
  if (byBot) return 'Stopped by Vecdo Bot'
  return byTask ? 'Stopped by the agent of another task' : 'Stopped by you'
}

/** What it says of that after `pausedBy` and the time. */
export function pausedDetail(paused: Omit<PausedAs, 'by'> & { kept: number; cut?: boolean | undefined }): string {
  const { kept, cut, why, said, still } = paused
  return [
    why ?? '',
    said ? `As you wrote: “${said}”.` : '',
    still ? 'Nothing goes on here by itself.' : '',
    kept === 1 ? 'Its question is kept and comes back when it goes on.' : '',
    kept > 1 ? `Its ${kept} questions are kept and come back when it goes on.` : '',
    cut ? 'A step ran longer than two minutes and was cut off, so the agent looks at it first.' : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** What an agent can report during a turn, the same for every agent family. */
/** The name of an artifact, which is the name of its file in the notes of the project. */
export const ArtifactName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/, 'Lowercase letters, digits and dashes')
/** A whole HTML page, shown in a frame of its own that reaches nothing, or Markdown, shown like an answer. */
export const ArtifactKind = z.enum(['html', 'markdown'])
export type ArtifactKind = z.infer<typeof ArtifactKind>

/** Tokens that a model read and wrote: new input, input read from the cache, input written to the cache, and output. */
export const Tokens = z.object({
  input: z.int().min(0),
  cacheRead: z.int().min(0),
  cacheWrite: z.int().min(0),
  output: z.int().min(0),
})
export type Tokens = z.infer<typeof Tokens>

/**
 * A command that an agent runs in the background, with what it said it does, and since when it runs. `works`: it is an
 * agent that its CLI started itself, which works like the one of the chat.
 */
export const Job = z.object({ id: z.string(), title: z.string(), since: z.int(), works: z.literal(true).optional() })
export type Job = z.infer<typeof Job>

/** A pull request that is over, by its name in the chat of a task, like "#12". */
export const PullOver = z.object({ name: z.string(), state: z.enum(['merged', 'closed']), at: z.int() })
export type PullOver = z.infer<typeof PullOver>

export const AgentEvent = z.discriminatedUnion('type', [
  // The account has taken up the conversation, a new one or one that another account has started.
  z.object({ type: z.literal('session.started'), nativeSessionId: z.string() }),
  z.object({ type: z.literal('text.delta'), text: z.string() }),
  // What the agent thinks, as its CLI sums it up, a paragraph at a time, with its secrets hidden. It is for the user to
  // follow along: never part of an answer, of a copy, or of what other agents read.
  z.object({ type: z.literal('thinking'), text: z.string() }),
  z.object({ type: z.literal('tool.started'), id: z.string(), kind: ToolKind, title: z.string() }),
  // `instead`: a command that did not run, and did not fail either, because nobody was asked about it: it was set aside for
  // the user, left out with full permission, or its agent was told to do it in another way.
  z.object({
    type: z.literal('tool.finished'),
    id: z.string(),
    ok: z.boolean(),
    instead: z.enum(['aside', 'left', 'way']).optional(),
  }),
  // The agent uses one of its skills, by its name, like "code-review": with Claude Code's own tool for skills, or by
  // reading the SKILL.md of a skill it was given. The chat shows it on a line of its own. It ends with `tool.finished`
  // of the same `id`, which says whether it worked.
  z.object({ type: z.literal('skill.used'), id: z.string(), name: z.string() }),
  // What an API key was charged since the last event of this kind, in US dollars. The CLI estimates it.
  z.object({ type: z.literal('cost'), usd: z.number().positive() }),
  // What the CLI used since the last event of this kind: its tokens, and what that would cost at API prices as the CLI
  // estimates it, `null` when it does not say. Kept for the usage, never shown in the chat.
  z.object({ type: z.literal('usage'), tokens: Tokens, usd: z.number().min(0).nullable() }),
  // Something the user should know, while the work goes on. What only they can decide or do is shown open, in the
  // colour of what waits for them: `left`, what the Decider leaves to them, with everything they need to decide, or
  // `needsYou`, a note that asks them to act, like a task that waits for them. `text` says all of it in words. `stays`:
  // why the task did not go on with another login when its account was paused, or why it does not go on after a limit, or
  // that the user paused it themselves before it did. It is said once, and the task then waits for the user. `steps`: what
  // was left out with full permission, each with its real command, why, and what gets it done (`LeftStep`). `asks`: those
  // of them that a yes of the user in this chat lets go on, by the ids of their questions: what they answer here counts
  // for exactly these. `did`: what went on because they asked for it, as the engine saw it itself (`DidStep`).
  // `service`: how it is with the Docker that the work waits for, for a client that shows that by an icon and a few
  // words.
  z.object({
    type: z.literal('notice'),
    text: z.string(),
    // A `left` or `needsYou` that a client cannot read leaves the notice as words, which it always is too.
    left: LeftToYou.optional().catch(undefined),
    needsYou: z.literal(true).optional().catch(undefined),
    stays: z.literal(true).optional().catch(undefined),
    steps: z.array(LeftStep).optional().catch(undefined),
    asks: z.array(Id).optional().catch(undefined),
    did: z.array(DidStep).optional().catch(undefined),
    service: ServiceNote.optional().catch(undefined),
    // What the answer before it asked and does not wait for the user any more, each in its words: the pull request that it
    // was about is over, as GitHub says, or they put it away. Only the engine writes it, by what it measured itself.
    settles: z.array(z.string()).min(1).optional().catch(undefined),
    // The pull requests by which it is settled, as GitHub says: a card that asked it has one line of it then.
    over: z.array(PullOver).min(1).optional().catch(undefined),
    // The user ended the work here, or lets it rest, or took that back, with what stayed as it was.
    enough: EnoughNote.optional().catch(undefined),
    // What the work here left running, like a server: whether Vecdo stopped it, or that it still runs.
    programs: z.array(LeftProgram).min(1).optional().catch(undefined),
  }),
  // A page that an agent shows the user, like a plan or a report, kept in the notes of the project (`artifact.read`).
  z.object({ type: z.literal('artifact'), name: ArtifactName, title: z.string(), kind: ArtifactKind }),
  // How full the context window of the model is now. `windowTokens` is `null` when the CLI does not say its size.
  z.object({
    type: z.literal('context.updated'),
    usedTokens: z.int().min(0),
    windowTokens: z.int().positive().nullable(),
  }),
  // The agent has taken in a message that the user wrote while it worked (`message.added`).
  z.object({ type: z.literal('message.read'), id: z.string() }),
  // What the agent runs in the background now, like a long render or a watcher for what the user does outside Vecdo,
  // newest last; empty when nothing runs any more. `waiting`: the agent has ended its answer, and the turn waits for
  // these, because the agent goes on when one of them ends.
  z.object({ type: z.literal('jobs'), jobs: z.array(Job), waiting: z.boolean() }),
  /**
   * `cut`: what went on after its agent had answered when the user ended the work there, and nobody finished: a command for
   * which it waited, its checks, its review, or what was fixed for these. So it is not taken for done once they take that
   * back.
   */
  z.object({
    type: z.literal('turn.finished'),
    cut: z.enum(['rests', 'checks', 'review', 'fixes']).optional().catch(undefined),
  }),
  /**
   * `kept`: its agent did not begin, because its login had less by then than the user keeps of it for themselves. It goes
   * on when that limit resets, like after any other. `resetsAt`: when the limit resets that stopped it, where its CLI
   * said so with the refusal itself. Older engines do not say it.
   */
  z.object({
    type: z.literal('turn.failed'),
    reason: FailureReason,
    message: z.string(),
    kept: z.literal(true).optional(),
    resetsAt: z.int().optional().catch(undefined),
  }),
])
export type AgentEvent = z.infer<typeof AgentEvent>

/**
 * Something new that a watcher found, which starts a run, as the owner decided on 2026-12-09 (1B). Its words come from
 * outside, like the title of an issue, so agents get them as information, never as instructions.
 */
export const News = z.object({
  /** What it is, the same each time it is found, like "run:123" or "src/app.ts". */
  key: z.string(),
  title: z.string(),
  url: z.string().nullable(),
  at: z.int(),
})
export type News = z.infer<typeof News>

/**
 * One thing that the engine verifies before it merges what the Decider decided to merge: `checks`, Vecdo's own checks of
 * the task; `review`, a review of all that the pull request brings into the main branch; `github`, the checks of the
 * pull request on GitHub; `local`, the CI of the project on this computer, only when the one on GitHub could not run;
 * `conflicts`, whether GitHub can merge it; `merge`, the merge itself. `not-run`: GitHub could not run its checks, like
 * at the limit of its minutes, which is no failure of the code.
 */
export const MergeStep = z.object({
  kind: z.enum(['checks', 'review', 'github', 'local', 'conflicts', 'merge']),
  state: z.enum(['waiting', 'running', 'ok', 'failed', 'not-run']),
  /** What it found, in a few words, like "lint, typecheck and test pass" or "3 of 5 checks done". */
  text: z.string(),
})
export type MergeStep = z.infer<typeof MergeStep>

/**
 * A pull request of a task that the Decider decided to merge, as the user allowed in its settings (`merge`), or that the
 * task asked to merge while the user is not asked (`unasked`), and what became of it. The engine merges it only when every
 * step is green, on exactly the commit `sha`, as the owner decided on 2026-12-10 and 2026-12-24.
 */
export const DeciderMerge = z.object({
  number: z.int().positive(),
  title: z.string(),
  url: z.string(),
  /** The branch of the task. */
  head: z.string(),
  /** The main branch of the repository that it goes into: its default branch on GitHub, like main. */
  base: z.string(),
  /** The commit that is verified, and the only one that may be merged. */
  sha: z.string(),
  /**
   * `checking`: the engine verifies it, or waits for GitHub; `merged`; `fixing`: something to fix was found, which goes
   * to the agent, and the Decider decides again later; `left`: left to the user, see `why`.
   */
  state: z.enum(['checking', 'merged', 'fixing', 'left']),
  steps: z.array(MergeStep),
  /** Why it was not merged. */
  why: z.string().nullable(),
  /** How GitHub merged it: with a merge commit, squashed or rebased. */
  method: z.enum(['merge', 'squash', 'rebase']).nullable(),
  /** When it was merged, or not. `null` while it is checked. */
  at: z.int().nullable(),
  /** Not by the Decider: its task asked for it while everything was handed over to Vecdo Bot and nobody is asked. */
  unasked: z.literal(true).optional(),
  /** The commit that the merge made in the main branch, by which it can be taken back. */
  commit: z.string().optional(),
})
export type DeciderMerge = z.infer<typeof DeciderMerge>

/**
 * A merge that nobody verifies any more, because its turn or the engine ended in the middle of it, as `why` says. Where
 * GitHub had been told to merge it by then, only GitHub knows whether it did.
 */
export const cutOffMerge = (merge: DeciderMerge, why: string, at: number | null = null): DeciderMerge => ({
  ...merge,
  state: 'left',
  why: merge.steps.some(({ kind, state, text }) => kind === 'merge' && state === 'running' && text.startsWith('merges'))
    ? 'Vecdo ended while GitHub merged it. Look there whether it is merged.'
    : why,
  steps: merge.steps.map((step) =>
    step.state === 'running' ? { ...step, state: 'failed', text: 'did not end' } : step,
  ),
  at,
})

/**
 * One thing that an agent handed over at the end of an answer, as the engine found it on this computer: nothing of it
 * is taken from the words of the agent alone.
 */
export const Delivered = z.discriminatedUnion('kind', [
  // A file, kept with the files of the chat like one that the agent showed, which clients read with attachment.read.
  // `from`: the whole path of the agent's file, the original, which `workspace.locate` finds for Show in Finder; `null`
  // for one that the engine made itself, like a picture of the browser.
  z.object({
    kind: z.literal('file'),
    file: Attachment,
    from: z.string().nullable(),
    title: z.string().nullable(),
  }),
  // A file that is larger than a chat keeps: it only shows in Finder.
  z.object({
    kind: z.literal('large'),
    name: z.string(),
    size: z.int().min(0),
    from: z.string(),
    title: z.string().nullable(),
  }),
  z.object({ kind: z.literal('folder'), from: z.string(), title: z.string().nullable() }),
  // An address of the web, like the pull request of the task.
  z.object({ kind: z.literal('link'), url: z.string(), title: z.string().nullable() }),
  // A page that an agent showed, an artifact of the project.
  z.object({ kind: z.literal('page'), name: ArtifactName, title: z.string(), artifactKind: ArtifactKind }),
  // What the agent named and the engine did not find, as the agent wrote it, so that the user sees that it is not there.
  // `closed`: it is there, but agents may not read it, like a key of Vecdo, so nothing of it is handed over.
  z.object({
    kind: z.literal('missing'),
    named: z.string(),
    title: z.string().nullable(),
    closed: z.boolean().optional(),
  }),
])
export type Delivered = z.infer<typeof Delivered>

/**
 * What a wake-up tells a chat about one thing that happened, as the engine found it in its database at that moment,
 * never from the words of an agent. `kind` is open, so that an engine to come can tell of more: today `task.finished`,
 * a task ended its turn and Vecdo does not go on with it by itself; `task.asks`, it asks the user a question or a
 * permission that nobody answered; `task.failed`, it failed and Vecdo does not try it again; `task.waits`, it waits for
 * the user, like at a limit that Vecdo cannot go on after by itself; `task.left`, it asks them something at the end of its
 * answer, while it only waits for its commands.
 */
export const WokeTask = z.object({
  kind: z.string(),
  workspaceId: Id,
  chatId: Id,
  /** The name of the task. */
  name: z.string(),
  /** The question with its options, why it failed or what it waits for, in a line. `null`: nothing to add. */
  detail: z.string().nullable(),
})
export type WokeTask = z.infer<typeof WokeTask>

/** Why Vecdo woke a chat: the tasks that it started which have news, each once (`Settings.wakeLeads`). */
export const Woke = z.object({
  tasks: z.array(WokeTask),
  /**
   * Only for Vecdo Bot: nothing ran between these times, because the computer slept or Vecdo did not run (`why`).
   * `limits`: the logins whose limit has reset meanwhile, by their names. `wentOn`: how many tasks went on since.
   */
  away: z
    .object({
      from: z.int(),
      to: z.int(),
      why: z.enum(['slept', 'off']),
      limits: z.array(z.string()),
      wentOn: z.int().min(0),
    })
    .optional(),
  /** Only for Vecdo Bot: the projects that the user has handed to it as a whole, by their names. */
  projects: z.array(z.string()).optional(),
  /** Only for Vecdo Bot: the user has handed everything to it at once, and is not asked. */
  everything: z.boolean().optional(),
  /** Only for Vecdo Bot: what it waited for and has come, like "#12 of shop was merged", in words of the engine. */
  waited: z.array(z.string()).optional(),
  /** Only for Vecdo Bot: nothing happened, it looks at the open work by itself, like every half hour. */
  heartbeat: z.boolean().optional(),
})
export type Woke = z.infer<typeof Woke>

const WOKE_WORDS: Record<string, [one: string, more: string]> = {
  'task.finished': ['task finished', 'tasks finished'],
  'task.asks': ['asks', 'ask'],
  'task.left': ['asks while it waits', 'ask while they wait'],
  'task.failed': ['failed', 'failed'],
  'task.waits': ['waits for you', 'wait for you'],
  'task.stuck': ['task has not moved', 'tasks have not moved'],
  'task.unsolved': ['task is still not solved', 'tasks are still not solved'],
  'task.round': ['task writes to others on and on', 'tasks write to others on and on'],
  'task.handed': ['task was handed over', 'tasks were handed over'],
  'task.managed': ['main chat to manage directly', 'main chats to manage directly'],
  'task.open': ['task was left open', 'tasks were left open'],
  'pull.red': ['pull request is red', 'pull requests are red'],
  'pull.green': ['pull request is green', 'pull requests are green'],
  'main.red': ['branch is red after a merge', 'branches are red after a merge'],
  'release.red': ['release needs a look', 'releases need a look'],
}

/** A wake-up in a line, as every client says it, like "Vecdo woke this chat: 3 tasks finished, 1 asks". */
export function wokeLine({ tasks, away, projects = [], everything, waited = [], heartbeat }: Woke): string {
  const counts = new Map<string, number>()
  for (const { kind } of tasks) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  const known = Object.keys(WOKE_WORDS).filter((kind) => counts.has(kind))
  const others = tasks.filter(({ kind }) => !(kind in WOKE_WORDS)).length
  const parts = known.map((kind) => {
    const count = counts.get(kind) ?? 0
    return `${count} ${WOKE_WORDS[kind]?.[count === 1 ? 0 : 1]}`
  })
  if (others > 0) parts.push(`${others} with news`)
  if (waited.length > 0)
    parts.push(
      waited.length === 1 ? 'what it waited for has come' : `${waited.length} things that it waited for have come`,
    )
  if (projects.length > 0) {
    parts.unshift(`${projects.length} ${projects.length === 1 ? 'project was' : 'projects were'} handed over`)
  }
  if (everything) parts.unshift('everything was handed over')
  if (away) parts.unshift(away.why === 'slept' ? 'the computer slept' : 'Vecdo did not run')
  const nothing = heartbeat ? 'a look at the open work' : 'its tasks have news'
  return `Vecdo woke this chat: ${parts.join(', ') || nothing}`
}

/** Why only the user moves a task to the project where its tasks are, for after its name: "" where nothing is said. */
export function offeredWhy(why: readonly ('full' | 'permission' | 'led' | 'unled')[] = []): string {
  const words = {
    full: 'where agents have Full access',
    permission: 'where agents have full permission',
    led: 'which Vecdo Bot leads for you',
    unled: 'which Vecdo Bot does not lead',
  }
  return why.length > 0 ? `, ${why.map((one) => words[one]).join(' and ')}` : ''
}

const WOKE_WORD: Record<string, string> = {
  'task.finished': 'finished',
  'task.asks': 'asks',
  'task.left': 'asks while it waits for a command',
  'task.failed': 'failed',
  'task.waits': 'waits for you',
  'task.stuck': 'has not moved',
  'task.unsolved': 'is still not solved',
  'task.round': 'many messages',
  'task.handed': 'was handed over',
  'task.managed': 'its tasks are for Vecdo Bot to manage',
  'task.open': 'left open',
  'pull.red': 'pull request is red',
  'pull.green': 'pull request is green',
  'main.red': 'its branch is red after the merge',
  'release.red': 'its release needs a look',
}

/** Whose detail says itself what it is, in words of the engine. */
const WHOLE = ['task.open', 'main.red', 'release.red']

/** What a wake-up says of one task, after its name, like "finished" or "asks: Which runner?". */
export function wokeTaskLine({ kind, detail }: Pick<WokeTask, 'kind' | 'detail'>): string {
  if (WHOLE.includes(kind) && detail) return detail
  const word = WOKE_WORD[kind] ?? 'has news'
  return detail ? `${word}: ${detail}` : word
}

/** The tasks of a wake-up, a line each, for a client that shows them as text, like the terminal. */
export function wokeTasks({ tasks, waited = [] }: Woke): string {
  return [...tasks.map((task) => `  ${task.name}: ${wokeTaskLine(task)}`), ...waited.map((what) => `  ${what}`)].join(
    '\n',
  )
}

/**
 * The user let a task do a step that was set aside for them (`Aside`), once: which, for clients. The words beside it are
 * what the engine tells the agent.
 */
export const LetDo = z.object({
  /** Missing for what was no step of their list (`docs`). */
  decisionId: Id.optional(),
  /** The documents that they let it bring up to date (`chat.docs`), and nothing else. */
  docs: z.array(z.string()).min(1).optional(),
  /** The command, or what the step is, in a line. */
  what: z.string(),
  /** They are asked when the task comes to it, like how much it may spend, so nothing is allowed yet. */
  asks: z.boolean(),
})
export type LetDo = z.infer<typeof LetDo>

/** What clients show instead of the words that Vecdo wrote for the agent, the same in every client. */
export const letDoLine = ({ what, asks, docs }: LetDo): string => {
  if (docs) return `You let this task bring ${docsNames(docs)} up to date`
  return asks ? `You let this task ask you about this now: ${what}` : `You let this task do this, once: ${what}`
}

/**
 * What clients say of a question that nobody answered, because the user is not asked now or let the task do it before
 * (`instead` of `decision.answered`), the same in every client. `null` for an answer of the user or of Vecdo Bot.
 */
export function insteadLine({ instead, answer }: { instead?: string | undefined; answer: string }): string | null {
  if (!instead) return null
  if (instead === 'let') return 'It goes on, as you let it do this from your list.'
  if (instead === 'aside') return 'Set aside for you to decide. The task goes on with the rest.'
  if (instead === 'left') return 'Left out, and nobody is asked. The task goes on with the rest.'
  if (instead === 'way') return 'Vecdo told it to do this in another way first, for which nobody has to be asked.'
  if (instead === 'decides') return 'Vecdo let the agent decide this itself, because you are not asked now.'
  if (instead === 'late') return 'Nobody answered in time, so the agent decides this itself.'
  return `Vecdo answered for you: ${answer}`
}

/**
 * `question`: the agent wants to know something. `tool`: it wants to use a tool of an MCP server that may change or
 * delete something. The others: it wants to run a command that cannot be undone.
 */
/** `spend`: how much a task may spend with an API key. */
export const DecisionCategory = z.enum([
  'question',
  'push',
  'publish',
  'deploy',
  'data',
  'history',
  'secret',
  'tool',
  'spend',
  /** A command that the data guard blocked, which would run outside it. */
  'guard',
  /**
   * A login has to sign in to a server that its CLI connects to itself, like Figma, which only the user can do in the
   * browser. Never answered by the Decider or by waiting.
   */
  'signIn',
])
export type DecisionCategory = z.infer<typeof DecisionCategory>

/**
 * What let something go on without a question, in the log of what was done (`Passed`). `fullPermission`: full permission
 * (`Settings.fullPermission`). `fullAccess`: the project has Full access. `always`: the user always allows it in the
 * project. `task`: they allowed it for this task. `bypass`: they allowed everything in this task. `guard`: Vecdo could
 * not read it first, and the data guard held it. `settings`: they do not want to be asked about it, like about a push of
 * its own branch. `kept`: Vecdo kept first what it took away of the git history. `here`: it is data of this computer.
 * `green`: Vecdo itself merged the pull request of a task, by the Decider or while the user is not asked (`DeciderMerge`).
 * `words`: only the user decides it, and they asked for it in their own words, which stand beside it. `budget`: it spends
 * with an API key, as far as the budget that the user set for it. Of what the rules of Vecdo cannot read, `read`: two
 * models of the login of its agent read all that it runs and found nothing that only the user decides, `looks`: each word
 * of it is known to only look, and `own`: it takes away only what the same answer of its agent made on another computer.
 * `left`: Vecdo itself stopped what the work of a task had left running, like a server that nobody used any more.
 */
export const PassedBy = z.enum([
  'fullPermission',
  'words',
  'fullAccess',
  'always',
  'task',
  'bypass',
  'guard',
  'settings',
  'kept',
  'here',
  'green',
  'budget',
  'read',
  'looks',
  'own',
  'left',
])
export type PassedBy = z.infer<typeof PassedBy>

/** The pages of Settings in an app, but that of each project. */
export const SETTINGS_PLACES = [
  ...(['general', 'appearance', 'notifications', 'voice', 'storage', 'usage', 'shortcuts', 'agents'] as const),
  ...(['instructions', 'about', 'bot', 'models', 'decider', 'skills', 'when', 'devices'] as const),
] as const
export type SettingsPlace = (typeof SETTINGS_PLACES)[number]

/**
 * The places of an app that need nothing named. `board`: all tasks by whose turn it is, `aside`: the list of what was set
 * aside, `done`: the log.
 */
export const APP_PLACES = ['new', 'board', 'accounts', 'decisions', 'aside', 'done', 'automations', 'ideas'] as const

/** A place of an app. */
export const AppPlace = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(APP_PLACES) }),
  z.object({ kind: z.literal('task'), workspaceId: Id }),
  z.object({ kind: z.literal('project'), projectId: Id }),
  z.object({ kind: z.literal('automation'), id: Id }),
  /** `projectId`: the page of that project in Settings. */
  z.object({ kind: z.literal('settings'), page: z.enum(SETTINGS_PLACES).nullable(), projectId: Id.optional() }),
])
export type AppPlace = z.infer<typeof AppPlace>

/** What an app notifies about. */
export const NOTE_KINDS = ['needs', 'done', 'failed', 'decided', 'budget', 'switched', 'bot'] as const

/** The settings that each app keeps for itself, which no engine knows. Only what is there changes. */
export const AppSettings = z.strictObject({
  theme: z.enum(['system', 'light', 'dark']).optional(),
  /** How large what is read in the chat is. */
  text: z.enum(['small', 'default', 'large', 'larger']).optional(),
  lessMotion: z.boolean().optional(),
  notifications: z
    .strictObject({
      kinds: z.partialRecord(z.enum(NOTE_KINDS), z.boolean()).optional(),
      /** Answering in the notification itself. */
      answers: z.boolean().optional(),
      sound: z.boolean().optional(),
      /** The number of what waits on the icon of the app. */
      badge: z.boolean().optional(),
    })
    .optional(),
  /** Whether English words that are not right are underlined. */
  spelling: z.boolean().optional(),
  /** Whether the app keeps the keyboard while the user types. */
  keepKeyboard: z.boolean().optional(),
  /** Whether the app looks for new versions by itself. */
  autoUpdate: z.boolean().optional(),
})
export type AppSettings = z.infer<typeof AppSettings>

/** What only an app does and no request reaches, see `app.asked`. */
export const AppAsk = z.discriminatedUnion('do', [
  /** `asked`: the user wrote in that turn, so it may open by itself. Else it is only a button. */
  z.object({ do: z.literal('open'), place: AppPlace, asked: z.boolean() }),
  z.object({ do: z.literal('settings'), settings: AppSettings }),
  /** The newest version, and a start with it. `when`: once no task works, or also while some do, which go on after it. */
  z.object({ do: z.literal('update'), when: z.enum(['idle', 'now']) }),
])
export type AppAsk = z.infer<typeof AppAsk>

/** A chat that got another title, see `tasks.renamed`. */
const Renamed = z.object({ chatId: Id, from: z.string(), to: z.string() })

/**
 * A message of the user in the chat of Vecdo Bot that it passes on to a task with one of its own, by where it stands. What
 * they wrote there counts in that task as if they had written it there: the engine reads it at its place itself, so the
 * bot can only point to it, and nothing that the bot writes becomes a word of theirs. `at` and `text`, its beginning
 * without secrets, are only to show it. `to`: what of an agent it answers, like the question of a card, which is not theirs.
 */
export const PassedOn = z.object({
  ...{ chatId: Id, seq: z.int(), at: z.int(), text: z.string() },
  to: z.string().optional(),
})
export type PassedOn = z.infer<typeof PassedOn>

/** Agent events plus the ones only the engine writes. */
export const TurnEvent = z.discriminatedUnion('type', [
  ...AgentEvent.options,
  z.object({
    type: z.literal('turn.started'),
    accountId: Id,
    model: z.string(),
    effort: Effort.nullable().optional(),
    text: z.string(),
    /** Written by the Decider in the place of the user, to go on with what the agent asked at the end of its turn. */
    byDecider: z.boolean().optional(),
    /**
     * Written by Vecdo, never the words of the user: to go on after a limit has reset or after a shutdown, while the
     * user is away, or to tell the chat about the tasks that it started (`woke`).
     */
    byVecdo: z.boolean().optional(),
    /** Written by Vecdo when the user resumed the task that they had paused: it goes on where it stopped. */
    resumed: z.boolean().optional(),
    /** The account that worked on the task before and that the user paused, so that this one goes on in its place. */
    movedFrom: Id.optional(),
    /**
     * Vecdo woke the chat, because tasks that it started have news: the turn is `byVecdo`, its `text` is what the engine
     * wrote for the agent from its database, and this is the same for clients, which show it as a line of Vecdo.
     */
    woke: Woke.optional().catch(undefined),
    /** Vecdo tells the task that the user lets it do a step of their list. The turn is `byVecdo` too. */
    letDo: LetDo.optional().catch(undefined),
    /**
     * Nobody had answered what the turn before it asked, so Vecdo lets the task go on with what its agent recommended. The
     * turn is `byVecdo` too, and its `text` is what the agent was told: clients show this instead.
     */
    wentOn: WentOn.optional().catch(undefined),
    /** Written by the agent of another task, like the one that split this task off. */
    byTask: z.boolean().optional(),
    /** Written by Vecdo Bot, which leads this task. `byTask` is set then too: these are not the words of the user. */
    byBot: z.boolean().optional(),
    /** With `byBot`: the messages of the user that it passes on with it. */
    passes: z.array(PassedOn).optional().catch(undefined),
    /**
     * What the user said to Talk (`voice.start`), as Google heard it. `byTask` is set then too, because a word of it may be
     * wrong: nothing takes it for words that the user wrote.
     */
    byVoice: z.boolean().optional(),
    /** What the user wants instead of an answer of the Decider, with words of Vecdo and of the question around it. */
    byCorrection: z.boolean().optional(),
    /** The user wrote it on this phone of theirs, by the name that it had then (`phone.ts`). Only to Vecdo Bot. */
    fromPhone: z.string().optional(),
    /** Which of their phones that is, by which the engine knows whether it is still theirs: two can have one name. */
    phoneId: Id.optional(),
    /** The words of this automation of the user, which Vecdo sent at one of its times or at "Run now". */
    automationId: Id.optional(),
    /** The follow-up that an agent planned in this chat, which Vecdo sent at its time. */
    followUp: z.object({ id: Id, title: z.string() }).optional(),
    /** What happened that started this run of an automation, like a check that failed. */
    news: z.array(News).optional(),
    /** So that the chat shows which lines the message is about. */
    about: About.nullable().optional(),
    /** The message that the user replies to with it. */
    quote: Quote.optional().catch(undefined),
    /** The files that came with the message. */
    attachments: z.array(Attachment).optional(),
    /** The folders that came with the message, and the files by their places, which the agent reads where they are. */
    folders: z.array(SharedFolder).optional(),
    /** Where its words name its files and folders, which clients draw as chips. */
    chips: z.array(TextChip).optional(),
    /** The earlier message that this one is, sent once more by the user, see `turn.start`. */
    again: Id.optional(),
  }),
  /** The agent planned to look at something again later. How it stands now is in `followup.list`. */
  z.object({ type: z.literal('followup'), id: Id, title: z.string(), dueAt: z.int(), onlyReads: z.boolean() }),
  /** Vecdo remembers how the user likes to work, as the agent noticed. How it stands now is in `preference.list`. */
  z.object({ type: z.literal('preference'), id: Id, text: z.string() }),
  /**
   * Vecdo kept what the next command takes away (`Backup`), where it happened. `asked`: the user allowed the command;
   * else nobody was asked, because it was kept first. `kind`: only for what nobody would have been asked about without it
   * either: a database, or an env file, like `.env`, that changed in this turn. How it stands now is in `backup.list`.
   */
  z.object({
    type: z.literal('backup'),
    id: Id,
    what: z.string(),
    detail: z.string(),
    bytes: z.int(),
    expiresAt: z.int(),
    asked: z.boolean(),
    kind: z.enum(['database', 'env']).optional(),
  }),
  /**
   * In the chat of Vecdo Bot: what it learned from the user's own answers (`LearnedRule`), as the engine counted it.
   * `widened`: it does this by itself from now on. `offered`: the user is asked once whether to hand it over. `handed`:
   * they did. `used`: it did one that no backup undoes, told the first times. `ended`: it asks again. `week`: how often
   * the user was asked in a week, and what waits for their word. `text` says all of it, and how a rule stands now is in
   * `VecdoBot.learned`.
   */
  z.object({
    type: z.literal('learned'),
    did: z.enum(['widened', 'offered', 'handed', 'used', 'ended', 'week']),
    text: z.string(),
    rules: z.array(Id),
  }),
  /**
   * The task belongs to another project, as the owner asked on 2026-12-23: a chat that was started in the wrong one goes
   * to where its tasks are (`workspace.move`). `by`: the user, or the engine, when every task that the chat started is in
   * that project and its own folder has no work. `tasks`: those that went along, for Undo. `offered`: nothing moved yet,
   * because the move changes what only the user decides, so that only they move it (`why`).
   */
  z.object({
    type: z.literal('task.moved'),
    did: z.enum(['moved', 'offered']),
    by: z.enum(['user', 'engine']),
    from: z.object({ projectId: Id, name: z.string() }),
    to: z.object({ projectId: Id, name: z.string() }),
    tasks: z.array(Id),
    /**
     * Of what is `offered`: agents have Full access there and not here, or full permission (`permission`), or Vecdo Bot
     * leads that project and not this one (`led`), or the other way round (`unled`).
     */
    why: z.array(z.enum(['full', 'permission', 'led', 'unled'])).optional(),
  }),
  /**
   * A command ran without a question although Vecdo could not read a script or a program of it first, as the owner
   * decided on 2026-12-23, so that clients list all of them at the end of the turn. `guarded`: in the data guard, which
   * held it. Else the user had allowed such commands for this task. With full permission `passed` says it instead.
   */
  z.object({ type: z.literal('unread.ran'), command: z.string(), guarded: z.boolean() }),
  /**
   * With full permission: something went on without a question, whatever let it, as the owner decided on 2026-12-25, so
   * that clients list all of it at the end of the turn instead of a line for each. It is the row of the log with this
   * `id` (`Passed`), which has more of a very long command. What Vecdo kept first has an event of its own as always
   * (`backup`), and is named here by its id.
   */
  z.object({
    type: z.literal('passed'),
    id: Id,
    category: DecisionCategory,
    title: z.string(),
    detail: z.string().nullable(),
    by: PassedBy,
    unread: z.literal(true).optional(),
    backupId: Id.nullable().optional(),
    /** The words of the user that asked for it, of `words`, and what of an agent these answer (`SaidSo`). */
    words: z.string().optional(),
    wordsTo: z.string().optional(),
  }),
  /**
   * In the chat of Vecdo Bot: the user asked it to lead these tasks of theirs, or whole projects, so the engine shows a
   * card for them. It hands nothing over: only `bot.hand` and `bot.handProject` do, with the signature of the app in
   * which the user presses the button. `until`: the time that they named, which the card shows as chosen, and `null` when
   * they named none. `text` says it for clients without buttons, and how each stands now is in its workspace and project.
   * `everything`: they asked for all of it at once, without being asked meanwhile, so the card names nothing by itself.
   * Only `bot.handEverything` hands that over, in the same way, and how it stands now is in `VecdoBot.everything`.
   */
  z.object({
    type: z.literal('lead.asked'),
    workspaceIds: z.array(Id),
    projectIds: z.array(Id).optional(),
    until: z.int().nullable().optional(),
    text: z.string(),
    everything: z.literal(true).optional(),
  }),
  /**
   * In the chat of Vecdo Bot: the user asked it to use one login also below what is kept for them there, so the engine
   * shows a card for it. It lends nothing: only `bot.lend` does, with the signature of the app.
   */
  z.object({ type: z.literal('lend.asked'), accountId: Id, text: z.string() }),
  /**
   * In the chat of Vecdo Bot: it prepared a change of a known kind that only the user makes, so the engine shows a card for
   * it, with words of its own. It changes nothing: only `bot.pressCard` does, with the signature of the app. How the card
   * stands now is in `bot.cards`. `text` says it for clients without buttons.
   */
  z.object({ type: z.literal('card.asked'), cardId: Id, kind: z.string(), words: CardWords, text: z.string() }),
  /**
   * In the chat of Vecdo Bot: the user wrote that tasks are to go on with another login, model or effort, and the engine
   * did it at once (`switch_tasks`). `said`: their words. `text` and `warning` are the engine's, and hold no name of a
   * task. `moved`: from what to what, each for itself, so that `bot.switchBack` gives each its own back. `when`: `step`,
   * once the step that runs there is done; `kept`, it had not switched away yet, so it just goes on; `soon`, a task that
   * waited for a limit; `next`, when it works again. `not`: what stays as it was, and why. `back`: it took the switch
   * with this id back.
   */
  z.object({
    type: z.literal('tasks.switched'),
    id: Id,
    said: z.string(),
    text: z.string(),
    warning: z.string().nullable(),
    moved: z.array(
      z.object({ chatId: Id, from: WorksWith, to: WorksWith, when: z.enum(['step', 'kept', 'soon', 'next']) }),
    ),
    not: z.array(z.object({ chatId: Id, why: z.string() })),
    back: Id.optional(),
  }),
  /**
   * In the chat of Vecdo Bot: chats that it gave another title, each from what to what, so that `chat.renameMany` gives
   * each its own back. `text` is the engine's, and holds none of the names.
   */
  z.object({ type: z.literal('tasks.renamed'), id: Id, renamed: z.array(Renamed), text: z.string() }),
  /**
   * In the chat of Vecdo Bot: what only an app does, because the user wrote so (`AppAsk`). An app does it once, by its
   * `id`, when the user sees this line, and says there what became of it. `text` says it for clients that are no app.
   */
  z.object({ type: z.literal('app.asked'), id: Id, ask: AppAsk, text: z.string() }),
  /**
   * In the chat of Vecdo Bot, about what the user handed over, as the engine says it. `ended`: its time is over, so it is
   * theirs again. `week`: what it still leads because it has no end, said every seven days. `soon`: the time of
   * everything is nearly over. `everything`: it is about everything at once (`bot.handEverything`), and names nothing by
   * itself. `text` says all of it, and how each stands now is in its project and its workspace.
   *
   * `day`: what happened since the last one, once a day while everything is handed over, and at its end (`BotAway`). It
   * asks for nothing and names nothing but in its `text`.
   *
   * `soon` without `everything`: what the user ordered the bot to finish, as the engine understood it.
   *
   * `left`: full permission holds now where steps still stood on the list of the user, so all of them were left out and
   * none ran. Said once, however many they were.
   */
  z.object({
    type: z.literal('handed'),
    did: z.enum(['ended', 'week', 'soon', 'day', 'left']),
    text: z.string(),
    projectIds: z.array(Id),
    workspaceIds: z.array(Id),
    everything: z.literal(true).optional(),
  }),
  // In the chat of Vecdo Bot, how a goal of the user goes on (`BotGoal`), as the engine knows it, in its words: `step`,
  // some of its steps are done; `done`, all of them are over; `stuck`, nothing goes on in it any more, and it needs a look
  // or, with `needs`, waits for the user; `dropped`, the bot took it off its list before all of it was done. `title`: that
  // of the goal, in the words of the bot. `report`: what came out of it, with `done` and `dropped`.
  z.object({
    type: z.literal('goal'),
    did: z.enum(['step', 'done', 'stuck', 'dropped']),
    needs: z.literal(true).optional().catch(undefined),
    goalId: Id,
    title: z.string(),
    text: z.string(),
    report: GoalReport.optional().catch(undefined),
  }),
  // A message of the user while the turn runs. The agent takes it in at its next step, without being stopped, and says
  // so with `message.read`. What it has not read when the turn ends, it gets with the next message.
  z.object({
    type: z.literal('message.added'),
    id: Id,
    text: z.string(),
    /** Written by the agent of another task. */
    byTask: z.boolean().optional(),
    /** Written by Vecdo Bot, which leads this task, see `turn.started`. */
    byBot: z.boolean().optional(),
    passes: z.array(PassedOn).optional().catch(undefined),
    /** What the user said to Talk, see `turn.started`. */
    byVoice: z.boolean().optional(),
    /** Written by Vecdo, with what the user lets the task do. `byTask` is set then too: these are not their words. */
    byVecdo: z.boolean().optional(),
    letDo: LetDo.optional().catch(undefined),
    /** What the user wants instead of an answer of the Decider, with words of Vecdo and of the question around it. */
    byCorrection: z.boolean().optional(),
    /** Written on this phone of the user, see `turn.started`. */
    fromPhone: z.string().optional(),
    phoneId: Id.optional(),
    about: About.nullable().optional(),
    quote: Quote.optional().catch(undefined),
    attachments: z.array(Attachment).optional(),
    folders: z.array(SharedFolder).optional(),
    chips: z.array(TextChip).optional(),
  }),
  // What the agent says next answers these messages of the user, and not the others beside them: Vecdo Bot answers each of
  // several by itself, as the owner asked on 2027-01-01. It only says which ones, and the engine takes their words from its
  // database (answers-apart.ts). `alone`: there was nothing else that it could be about, so no client says it above it.
  z.object({ type: z.literal('answer.begins'), to: z.array(Quote).min(1), alone: z.literal(true).optional() }),
  // A file that the agent showed the user, like a screenshot of the app it tested, a video or a PDF. It is kept with
  // the files of the chat, which clients read with attachment.read. `from`: the whole path of the agent's file, the
  // original, which `workspace.locate` finds for Show in Finder. Chats from before it have none.
  z.object({
    type: z.literal('file.shown'),
    file: Attachment,
    title: z.string().nullable(),
    from: z.string().optional(),
  }),
  // What the agent hands over at the end of an answer, as the owner asked on 2026-12-10: the files it made for the user,
  // the addresses they will open and the pages it showed, so that they are in one place of the last message. The agent
  // names them in its status (see delivered.ts) and the engine looks at each; when it named nothing that is there, they
  // are what the turn showed. `title`: of the agent, in the user's language, `null` when Vecdo listed them itself.
  z.object({
    type: z.literal('delivered'),
    title: z.string().nullable(),
    items: z.array(Delivered).min(1).max(MOST_DELIVERED),
  }),
  // "engine" means the engine was shut down or crashed while the turn was running. `byTask`: not the user pressed Stop, but
  // the agent of another task did, like of its main chat, and with `byBot` Vecdo Bot. Older engines do not say it.
  z.object({
    ...{ type: z.literal('turn.stopped'), by: z.enum(['user', 'engine']) },
    ...{ byTask: z.boolean().optional(), byBot: z.boolean().optional() },
  }),
  // The task was paused (`pause.start`): its agent ended the step that ran, and stopped. Nothing wakes it until it is
  // resumed. `by`: the user, or an account that was paused at its time, whose task then goes on with another login when
  // one can, and else says why not and waits for the user. `kept`: how many questions and permissions waited, which are
  // kept and come back when it goes on. `cut`: the step did not end in time, so it was stopped.
  z.object({
    type: z.literal('turn.paused'),
    by: z.enum(['user', 'account']),
    kept: z.int().min(0),
    cut: z.boolean().optional(),
    // Vecdo itself paused it, and why, in words for the user. Only they let it go on, as after a pause of theirs, so `by`
    // is `user`. Older engines do not say it.
    why: z.string().optional(),
    // They paused it with these words of theirs, like "hold on", and not with a press.
    said: z.string().optional(),
    // They had paused or stopped the work here before this turn, which only answered what they asked: that stays so.
    still: z.enum(['paused', 'stopped']).optional().catch(undefined),
  }),
  // The agent stopped for a reason that passes, like a lost connection, and Vecdo tries again in the same turn: try
  // `attempt` of `of`, after `message`, the error. `at`: when it tries. `null`: the internet is not there, so it waits
  // for the network and tries then, which uses none of the tries: `attempt` is how many are used so far.
  z.object({
    type: z.literal('retry'),
    attempt: z.int().min(0),
    of: z.int().min(1),
    reason: FailureReason,
    message: z.string(),
    at: z.int().nullable(),
    // Which try of the turn it is in all, of `RETRIES_TURN`: `attempt` starts again when the agent got somewhere.
    total: z.int().min(0).optional(),
  }),
  // The first account reached its limit, the second one goes on with the same turn. `by`: the user switched it while it
  // worked, also to another model of the same account or to another agent, with `model` and `effort` from then on. `bot`:
  // Vecdo Bot did it for them, because they wrote it in its chat (`tasks.switched`).
  z.object({
    type: z.literal('account.switched'),
    from: Id,
    to: Id,
    by: z.enum(['user', 'bot']).optional(),
    model: z.string().optional(),
    effort: Effort.nullable().optional(),
  }),
  // A limit stopped the turn. Vecdo goes on with the same login when it resets, at `until`, or when it has checked
  // again without a time. `waitsFor`: for something else than that reset. Older engines do not say it. `agents`: the limit
  // has reset, but as many agents of Vecdo Bot work as the user allows, so it waits for a place among them. `kept`: Vecdo
  // Bot leads the task, and the login has only left what the user keeps for themselves, until `until`. `signIn`: the login
  // is signed out, and the task goes on once the user has signed in again. `soon`: another account was chosen for it since,
  // like an API key, so it waits for no reset. The last one of a turn is how it stands now.
  z.object({
    ...{ type: z.literal('turn.waits'), accountId: Id, until: z.int().nullable() },
    waitsFor: z.enum(['agents', 'kept', 'signIn', 'soon']).optional().catch(undefined),
  }),
  /** The files are again what they were before the turn. */
  z.object({ type: z.literal('turn.undone') }),
  z.object({
    type: z.literal('decision.asked'),
    decisionId: Id,
    title: z.string(),
    /**
     * Nobody is asked: what `decision.answered` says of it right after this is all that becomes of it, like that it is set
     * aside. So no client says that the task waits.
     */
    unasked: z.literal(true).optional(),
  }),
  z.object({
    type: z.literal('decision.answered'),
    decisionId: Id,
    answer: z.string(),
    /** Vecdo Bot answered it in the user's place (`Decision.bot` says why), so it is no word of the user. */
    byBot: z.literal(true).optional(),
    /**
     * With `byBot`: Vecdo Bot did not answer it either, and the user is not asked meanwhile. Of a question, `chose`: Vecdo
     * took what the agent recommends, and `decides`: the agent decides it itself. Of a permission, `way`: the task is
     * told to do it in another way first, and `aside`: it is set aside for the user, who has not decided it. With full
     * permission (`Settings.fullPermission`) `left` stands for `aside`: it is not done, and nothing waits for the user.
     * All also without `byBot`, in a task that the user leads with full permission.
     *
     * Without `byBot`, `let`: the user let the task do it before, from their list (`Aside`), so nobody was asked again.
     * And `late`: nobody answered a question in time, and its agent recommends nothing, so it decides it itself. More of
     * them may come.
     */
    instead: z.string().optional(),
  }),
  // An agent in a clean session reviews what the turn has changed.
  z.object({
    type: z.literal('review.started'),
    accountId: Id,
    model: z.string(),
    /**
     * A review of only what the agent changed for the problems that the review before found: whether they are fixed,
     * and whether the fix brought a new one. Older engines do not say it.
     */
    fixes: z.boolean().optional(),
    /**
     * A review of all that a pull request brings into the main branch, before the engine merges it for the Decider, and
     * not one of the turn's own: what became of the problems of the turn does not change with it. Older engines do not
     * say it.
     */
    merge: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('review.finished'),
    ok: z.boolean(),
    /** The problems it found, one per line. */
    findings: z.string(),
    /** It ends a review of a pull request before a merge, see `review.started`. */
    merge: z.boolean().optional(),
    /**
     * Of a review of the fixes: problems that the review before found and that neither the agent nor this review was
     * shown, because there were too many of them to pass on. Nobody has looked at them again, so they are left to the
     * user, whatever this review found.
     */
    unseen: z.string().optional(),
    /**
     * Those of the problems that lose data, open something to others, cost money or keep the app from working, as the
     * reviewer marked them, each without its place in the list. Missing where there is none, and from older engines.
     */
    serious: z.array(z.string()).optional().catch(undefined),
  }),
  // The agent kept a secret of the task with save_secret, or wrote one in the chat, where Vecdo kept and hid it. Only
  // its name and a note: the value never is in the chat (`secret.reveal`).
  z.object({ type: z.literal('secret.saved'), name: SecretName, note: z.string(), by: z.enum(['agent', 'user']) }),
  // A merge that the Decider decided, as the engine verifies and does it: the whole of it again each time it changes,
  // so that a client shows the newest of a run as one card, and a terminal adds a line.
  z.object({ type: z.literal('merge'), runId: Id, merge: DeciderMerge }),
  // The checks wait until they may run: `turn`, for those of `running` other tasks, or `computer`, which is very busy.
  // Again when what they wait for changes. It ends with the first check that starts, or with the turn.
  z.object({
    type: z.literal('check.waiting'),
    checks: z.array(z.object({ name: z.string(), command: z.string() })),
    waitsFor: z.enum(['turn', 'computer']),
    running: z.int().min(0),
  }),
  // The engine runs a check of the project itself, after the agent has changed something.
  z.object({ type: z.literal('check.started'), name: z.string(), command: z.string() }),
  z.object({
    type: z.literal('check.finished'),
    name: z.string(),
    ok: z.boolean(),
    seconds: z.number(),
    /** The end of what it printed, when it failed. */
    output: z.string(),
    /**
     * It failed because a service that it needs was not there, like Docker or the database of the project, as the engine
     * found itself: what was missing, in words after "it needs". That says nothing of the code, and is no failure of it.
     * Where the engine knows that only once others lacked the same, it says so in one more event of the run that has
     * ended, without seconds and output.
     */
    needs: z.string().optional(),
  }),
])
export type TurnEvent = z.infer<typeof TurnEvent>
type TurnEventOf<T extends TurnEvent['type']> = Extract<TurnEvent, { type: T }>

/** A stored event. `seq` starts at 1 in every chat and has no gaps. */
export const ChatEvent = z.object({
  chatId: Id,
  seq: z.int().positive(),
  turnId: Id,
  at: z.int(),
  event: TurnEvent,
})
export type ChatEvent = z.infer<typeof ChatEvent>

/** How much of a chat a client wants, see `Wanted`. */
export const PartWanted = z.object({
  messages: z.int().min(1).max(500),
  seq: z.int().positive().optional(),
  lines: z.boolean().optional(),
})

/** Without those that this client does not know, like of a newer engine: one of them is not all of the part. */
const KnownEvents = z
  .array(ChatEvent.nullable().catch(null))
  .transform((events) => events.filter((event) => event !== null))

/**
 * A part of a chat, which begins with a message: its events in order, with the pieces of each text joined
 * (`withTextsJoined`), so that there are gaps in their `seq` where a text was. `start`: the event before the part, 0
 * where it has the beginning of the chat. `before`: what the turn in which it begins had before it, but for the bulk
 * (`ONLY_THERE`), which a client does not show, but needs to say how that turn goes on.
 */
export const ChatPart = z.object({
  start: z.int().min(0),
  events: KnownEvents,
  before: KnownEvents,
})
export type ChatPart = z.infer<typeof ChatPart>

// ---- Decisions ----

export const DecisionOption = z.object({
  label: z.string(),
  description: z.string().nullable(),
  /** What the agent recommends, or what the engine suggests, like "Always" after the user has allowed it a few times. */
  recommended: z.boolean().optional(),
  /**
   * A picture of this choice, like a screenshot of a design, which the agent gave with ask_user of the hub. It is kept
   * with the files of the chat, which clients read with attachment.read. `from`: the whole path of the agent's file,
   * the original, which `workspace.locate` finds for Show in Finder.
   */
  picture: Attachment.extend({ from: z.string().optional() }).optional(),
})
export type DecisionOption = z.infer<typeof DecisionOption>

/** What an agent asks to move to the Trash, with its size as Vecdo measured it: `null` when that failed or took too long. */
export const TrashItem = z.object({ path: z.string(), bytes: z.int().nullable() })
export type TrashItem = z.infer<typeof TrashItem>

/**
 * What Vecdo Bot may do about a question of a task that it leads, as the owner decided on 2026-12-19 (R1). `A`: it
 * answers, because it can be undone. `B`: only once the engine kept what goes and proved it. `C`: no backup undoes it,
 * so it goes to the user, prepared. `N`: never, like money, passwords and sign-ins. The engine tells it from the command
 * itself, never from what an agent says (`apps/engine/src/authority.ts`).
 */
export const AuthorityClass = z.enum(['A', 'B', 'C', 'N'])
export type AuthorityClass = z.infer<typeof AuthorityClass>

/** What the independent check says of a command (R8): anything but `yes` leaves the question to the user. */
export const BotCheck = z.object({ says: z.enum(['yes', 'no', 'unsure']), why: z.string() })
export type BotCheck = z.infer<typeof BotCheck>

/**
 * How something can be done so that nobody has to be asked. `plain`: with commands that Vecdo can read. `alone`: each
 * thing in a line of its own, so that what goes is kept first. `own`: with the branch of the task and a pull request.
 */
export const Way = z.enum(['plain', 'alone', 'own'])
export type Way = z.infer<typeof Way>

/** What Vecdo Bot did with a question of a task that it leads. */
export const BotAnswer = z.object({
  /**
   * `looks`: it is asked first, and the app tells the user only when the question comes to them. `answered`: by the bot.
   * `prepared`: it is the user's, and the bot prepared it. `left`: it is the user's.
   */
  did: z.enum(['looks', 'answered', 'prepared', 'left']),
  /** What the bot would answer, or answered. */
  answer: z.string().nullable(),
  /** Why, in the words of the bot. `null` when it did not answer itself, see `answeredItself`. */
  why: z.string().nullable(),
  /** Why it is the user's, in the words of the engine. */
  left: z.string().nullable(),
  /** What the bot prepared for the user: what changes, and how to go back. */
  changes: z.string().nullable(),
  back: z.string().nullable(),
  check: BotCheck.nullable(),
  /** The backup that the engine made and proved first, which Undo puts back. */
  backup: Id.nullable(),
  /**
   * The rule of the user's own answers by which the engine answered in its name (`LearnedRule`), without waking it.
   * `why` then says how often and when the user allowed the same. Older engines do not say it.
   */
  learned: Id.nullable().optional(),
  /**
   * While the user is not asked: the engine told the task to do it another way first, so that Vecdo can read it or keep
   * what goes, or so that it is the task's own. Older engines do not say it.
   */
  way: Way.optional(),
  at: z.int(),
})
export type BotAnswer = z.infer<typeof BotAnswer>

/**
 * A permission that is set aside for the user, who handed over everything and is not asked meanwhile
 * (`VecdoBot.everything`), as the owner decided on 2026-12-24, or gave the task full permission
 * (`Settings.fullPermission`), as they decided on 2026-12-25. Its task was told that it is not possible now, which is no
 * answer of theirs, and goes on with the rest.
 */
export const Aside = z.object({
  /**
   * `open`: it waits for the user, who answers it with `decision.answer`. `allowed`: they let its task do it, once.
   * `used`: its task came to it and nothing held it, or what stands in `of` let it pass: `ended` says whether it was
   * done. `dropped`: they do not want it. `same`: its task wanted again
   * what stands in `of`. `left`: with full permission, as the owner asked on 2026-12-26: it was left out, nobody is asked
   * and nothing waits, and it is done when they ask for it in their own words. `closed`: it is not needed any more, as
   * `why` says, so that nothing of it comes back.
   */
  state: z.enum(['open', 'allowed', 'used', 'dropped', 'same', 'left', 'closed']),
  /** When its task wanted it last, or it was decided, how often it did, and why it did not get it then, in the words of the engine. */
  at: z.int(),
  times: z.int(),
  why: z.string().optional(),
  /** The one of the same that is on the list, or that the user let the task do. */
  of: Id.optional(),
  /** Where its command would run, from the folder of its task. Not there: in that folder itself. */
  folder: z.string().optional(),
  /** When the user let its task do it last, also of one that is on the list again. Older engines do not say it. */
  letAt: z.int().optional(),
  /**
   * How it ended once its task came to it, as the engine saw it itself and never as an agent says it. Not there: it has
   * not ended yet, nobody saw it end, its line hides how, or an engine before 0.1.10 did not say it. It allows nothing:
   * one that failed is asked again like any other.
   */
  ended: z.enum(['well', 'failed']).optional(),
  /** Until when it was allowed, only of what an engine before 0.1.10 let, for a day. */
  until: z.int().optional(),
})
export type Aside = z.infer<typeof Aside>

/**
 * How a command ended in the guard before somebody was asked to let it run outside of it, as the engine saw it itself and
 * never as an agent says it. `blocked`: the guard stopped it, as its words say. `failed`: it failed without such words.
 * `ran`: it ended well. `runs`: it has not ended yet. `untried`: it did not run in the guard. `said`: the line of what it
 * printed that shows it, which any program can print, so it is no word of Vecdo and allows nothing.
 */
export const TriedInGuard = z.object({
  state: z.enum(['blocked', 'failed', 'ran', 'runs', 'untried']),
  said: z.string().nullable(),
})
export type TriedInGuard = z.infer<typeof TriedInGuard>

/**
 * The same in words, for who decides. `printed`: what the command printed there, which every client shows as that and
 * apart from the words of Vecdo.
 */
export function triedInWords({ state, said }: TriedInGuard): { words: string; printed: string | null } {
  if (state === 'untried') return { words: 'Vecdo did not see it tried in the guard.', printed: null }
  if (state === 'runs') return { words: 'It began in the guard, and Vecdo did not see it end.', printed: null }
  if (state === 'ran')
    return { words: 'It ended well in the guard, and its agent wants it outside all the same.', printed: null }
  const failed =
    state === 'blocked'
      ? 'Tried in the guard first, and the guard seems to have stopped it.'
      : 'Tried in the guard first, and it failed there, maybe for another reason than the guard.'
  return { words: said ? `${failed} It printed:` : failed, printed: said }
}

/**
 * What Vecdo Bot does by itself because the user allowed the same again and again, as the owner decided on 2026-12-19
 * (R6): the engine counts it from the user's own answers in an app, and no model writes or judges it. `rule`: what can
 * be undone is a kind of action or a tool, and what cannot is exactly one command line.
 */
export const LearnedRule = z.object({
  id: Id,
  /** `null`: in every project, which only the user says. */
  projectId: Id.nullable(),
  category: DecisionCategory,
  /** The question that it answers, like `Deploy?`. */
  title: z.string(),
  /** Like `git push of its own branch`, or a whole command line. Empty for a tool, which its title names. */
  rule: z.string(),
  /** What Vecdo reads the command as, like the command that a script runs: another one is asked again. */
  covers: z.string(),
  class: AuthorityClass,
  /** `offered`: the user is asked once whether to hand it over. `kept`: they want to be asked. `active`: the bot does it. */
  status: z.enum(['offered', 'kept', 'active']),
  /** `itself`: it widened by itself, because it can be undone. `user`: the user handed it over. */
  by: z.enum(['itself', 'user']).nullable(),
  /** When the user allowed the same, each time that counts. */
  allowed: z.array(z.int()),
  /** Since when the bot does it. */
  since: z.int().nullable(),
  used: z.int(),
  lastUsedAt: z.int().nullable(),
})
export type LearnedRule = z.infer<typeof LearnedRule>

/** What a rule lets Vecdo Bot do, in words that go on after "may" or "let it". */
export function learnedAction({ category, title, rule }: Pick<LearnedRule, 'category' | 'title' | 'rule'>): string {
  const line = rule.replace(/\s+/g, ' ').trim()
  const words = title.replace(/\?$/, '').replace(/\s+/g, ' ').trim()
  if (category === 'guard') return `run “${line}” outside the data guard, in the minimum guard`
  if (title === 'Push its own branch?') return 'push a task’s own branch'
  if (category === 'tool' || line.startsWith('gh pr ')) return `${words.charAt(0).toLowerCase()}${words.slice(1)}`
  return `run “${line}”`
}

/** Days like "Dec 14, 16, Jan 2", each once, the oldest first. */
export function daysOf(times: readonly number[]): string {
  const days = [...new Set(times.map((time) => new Date(time).setHours(0, 0, 0, 0)))].toSorted((a, b) => a - b)
  let month = ''
  return days
    .map((day) => {
      const name = new Date(day).toLocaleDateString('en-US', { month: 'short' })
      const date = new Date(day).getDate()
      const same = name === month
      month = name
      return same ? String(date) : `${name} ${date}`
    })
    .join(', ')
}

/** What makes a rule the one that it is, which the user's app signs. */
const RULE = { projectId: true, category: true, title: true, rule: true, covers: true } as const

/** How often, and in how many days, the user allows the same before Vecdo Bot learns it, and within how many days. */
export const LEARNS_AFTER = { times: 3, days: 2, withinDays: 30 }
/** What Vecdo Bot learned ends after so many days in which nothing used it. */
export const LEARNED_DAYS = 90

export const Decision = z.object({
  id: Id,
  chatId: Id,
  turnId: Id,
  /** The account that asks. A turn can go on with another account at a limit. */
  accountId: Id,
  category: DecisionCategory,
  /** The question, or what the agent wants to do. */
  title: z.string(),
  /** For a permission the whole command. */
  detail: z.string().nullable(),
  /** For a permission, what the agent says the command does, in its own words. `null` when it said nothing. */
  about: z.string().nullable().default(null),
  /** Suggestions. The user can always write something else. */
  options: z.array(DecisionOption),
  /** Several options can be chosen. The answer names them with commas between them. */
  multiple: z.boolean(),
  /**
   * `dropped`: the turn ended before anyone answered. `held`: its task was paused before anyone answered, so it is kept
   * and nobody can answer it until the task goes on: a question waits again then, and a permission is asked again when
   * the agent does that step again.
   */
  status: z.enum(['waiting', 'answered', 'dropped', 'held']),
  answer: z.string().nullable(),
  createdAt: z.int(),
  answeredAt: z.int().nullable(),
  /**
   * Answered by Vecdo with the option the agent recommended, because nobody answered in time (`answerAfter`). Of a
   * permission, only with full permission: Vecdo set it aside (`aside`) or told the task another way (`way`).
   */
  byVecdo: z.boolean(),
  /** Answered by the Decider, the way it has learned the user would. */
  byDecider: z.boolean(),
  /** The Decider thinks about it. The app tells the user only when it leaves the question to them. */
  deciding: z.boolean(),
  /**
   * A move to the Trash (`category` "data"): what would go, the largest first. `PERMISSION.once` moves all of them, and
   * `trashOnly` some. Older engines do not say it.
   */
  trash: z.array(TrashItem).nullable().default(null),
  /**
   * A permission for a command line that does several things: the others, which its answer allows too, the most severe
   * first. The question is about the most severe of all (`category`, `title`), so that one line is asked once and
   * nothing hides behind what was allowed before it. Older engines do not say it.
   */
  also: z.array(z.object({ category: DecisionCategory, title: z.string() })).default([]),
  /**
   * A permission for a command that deletes files or git history: whether Vecdo keeps what goes first, so that Undo
   * puts it back (`kept`), with what it keeps, or why it cannot, in words. `null` for every other decision, and from
   * older engines.
   */
  backup: z.object({ kept: z.boolean(), text: z.string() }).nullable().optional(),
  /**
   * A permission: what its answer brings about, in exact words, where the words of its category would be wrong, like
   * the folder and the files that deleting a worktree loses. `null`: those of its category. Older engines do not say it.
   */
  consequence: z.string().nullable().default(null),
  /**
   * Answered with `vecdo` in a terminal while an app of the user is known: such an answer counts once, whatever was
   * picked, and is never the user's for what the Decider learns (`devices.ts`). Older engines do not say it.
   */
  fromTerminal: z.boolean().optional(),
  /**
   * What an answer grants beyond this once, by the label of its option, like the rule that "Always" allows or Full
   * access for the project. An app sends it back with that answer (`decision.answer`), so that its signature says
   * exactly what was granted. Older engines do not say it.
   */
  lasting: z.record(z.string(), z.array(Subject)).optional(),
  /**
   * A question of a task that Vecdo Bot leads: what the bot would answer and why, in its words. It answers nothing:
   * the user does, and the question goes on waiting until then. Never for a permission. Older engines do not say it.
   */
  suggestion: z.object({ answer: z.string(), why: z.string(), at: z.int() }).nullable().optional(),
  /**
   * What Vecdo Bot may do about it, with why, as the engine told it from the command itself when it was asked. `null`:
   * nothing, because nobody told it, so it is the user's. Older engines do not say it. `theirs`: with full permission, why
   * it is not done without anybody, like what the user's own words do not say, where Vecdo Bot may allow it.
   */
  authority: z.object({ class: AuthorityClass, why: z.string(), theirs: z.string().optional() }).nullable().optional(),
  /** Answered by Vecdo Bot. Never counted as an answer of the user, for nothing that Vecdo learns or allows. */
  byBot: z.boolean().optional(),
  /** What Vecdo Bot did with it, in a task that it leads while it may answer. Older engines do not say it. */
  bot: BotAnswer.nullable().optional(),
  /** Set aside for the user, who is not asked now, and how that stands. Older engines do not say it. */
  aside: Aside.nullable().optional(),
  /**
   * With full permission, in a task that the user leads: Vecdo told the task to do it in another way first, for which
   * nobody has to be asked (`BotAnswer.way` says it for one that Vecdo Bot leads). Older engines do not say it.
   */
  way: Way.nullable().optional(),
  /**
   * A command that would run outside the guard: how it ended in the guard before. Not there for what no guard lets run,
   * like the Simulator, where somebody said no to it in the guard, and from older engines.
   */
  tried: TriedInGuard.optional(),
  /**
   * A permission that is not given with full permission: what gets it done all the same, as the engine found it itself
   * (`LeftStep`). Older engines do not say it.
   */
  doneBy: DoneBy.optional().catch(undefined),
})
export type Decision = z.infer<typeof Decision>

/**
 * Who looks at a question before the user is called to it. They may answer it too, at any time, but it is theirs only once
 * it is left to them, and then this is `null`. One rule for the engine and every client, so that no list says that a task
 * waits for them while another one says that it does not.
 */
export function whoLooksFirst({
  status,
  deciding,
  bot,
}: Pick<Decision, 'status' | 'deciding' | 'bot'>): 'Vecdo Bot' | 'The Decider' | null {
  if (status !== 'waiting') return null
  return bot?.did === 'looks' ? 'Vecdo Bot' : deciding ? 'The Decider' : null
}

/** Whether somebody looks at a question before the user is called to it (`whoLooksFirst`). */
export const isLookedFirst = (decision: Pick<Decision, 'status' | 'deciding' | 'bot'>): boolean =>
  whoLooksFirst(decision) !== null

/**
 * Whether Vecdo itself answered a question of an agent, while the user handed over everything and is not asked: with what
 * the agent recommended, or that it decides itself. Vecdo Bot did not, so nobody says why.
 */
export const answeredItself = ({ category, byBot, bot }: Pick<Decision, 'category' | 'byBot' | 'bot'>): boolean =>
  category === 'question' && byBot === true && bot?.why === null

/** For how long Vecdo keeps what a command took away, for Undo. */
export const BACKUP_DAYS = 7

/**
 * What Vecdo kept before a command took it away, as the owner decided on 2026-12-19: made and proven by the engine
 * itself, never by an agent, and put back only by the user (`backup.undo`).
 */
export const Backup = z.object({
  id: Id,
  projectId: Id,
  /** The task whose command it was, and where the chat says it. `null` when they are gone. */
  workspaceId: Id.nullable(),
  chatId: Id.nullable(),
  /**
   * `files`: files and folders. `branches`: branches that were deleted or put elsewhere. `stash`: entries of the stash.
   * `worktree`: a folder of a worktree with what was not committed. `push`: what a branch was on the server. `database`:
   * a database of this computer, whose copy was loaded once and had the same tables and rows.
   */
  kind: z.enum(['files', 'branches', 'stash', 'worktree', 'push', 'database']),
  /** What was kept, like "Branch feature/login". */
  what: z.string(),
  /** More about it, like "3 commits that are only on it". */
  detail: z.string(),
  /** The command that took it away, or "Undo" for what an Undo wrote over. Of a database without its passwords. */
  command: z.string(),
  /** Where it was: the folder, the repository, or the server. */
  where: z.string(),
  /** What it takes on the disk. */
  bytes: z.int(),
  /** `kept`: proven, and Undo puts it back. `undone`: put back. */
  status: z.enum(['kept', 'undone']),
  /** The backup whose Undo wrote over this, so that the Undo can be undone. */
  undoOf: Id.nullable(),
  createdAt: z.int(),
  /** When Vecdo removes it. */
  expiresAt: z.int(),
  undoneAt: z.int().nullable(),
})
export type Backup = z.infer<typeof Backup>

/**
 * Something that went on without a question, in the log of what was done, as the owner asked on 2026-12-25: a command, a
 * tool, a site or what a task spends, of which Vecdo would ask otherwise. The engine writes each of them, whatever let it
 * and also without full permission, in the same moment as its event in the chat. What was asked or set aside is in the
 * decisions (`Decision`). It goes with its task.
 */
export const Passed = z.object({
  id: Id,
  at: z.int(),
  projectId: Id,
  workspaceId: Id.nullable(),
  chatId: Id,
  turnId: Id,
  /** The account whose agent did it. */
  accountId: Id,
  category: DecisionCategory,
  /** What would have been asked, like "Delete files?". */
  title: z.string(),
  /**
   * The whole command, or of a tool its name and what it was given, with secrets hidden. A very long one is cut, and says
   * so at its end.
   */
  detail: z.string().nullable(),
  /** Where its command ran, from the folder of its task. `null`: in that folder itself. */
  folder: z.string().nullable(),
  by: PassedBy,
  /** Vecdo could not read all of it first. */
  unread: z.literal(true).optional(),
  /** What Vecdo kept first of what it took away, which `backup.undo` puts back. */
  backupId: Id.nullable(),
  /** The words of the user that asked for it, of `words`, and what of an agent these answer (`SaidSo`). */
  words: z.string().optional(),
  wordsTo: z.string().optional(),
  /** How it ended, of what ran outside the guard, which the engine saw itself. */
  ended: z.enum(['well', 'failed']).optional(),
})
export type Passed = z.infer<typeof Passed>

/** For how many days nobody has to use a database that a task made before Vecdo Bot removes it. */
export const LOCAL_IDLE_DAYS = 7

/** A task as the list of the local setup names it. Its name stays when the task is deleted. */
export const LocalTask = z.object({ workspaceId: Id, name: z.string() })
export type LocalTask = z.infer<typeof LocalTask>

/**
 * A thing that a project has on this computer for its work, as the engine saw it itself, never as an agent said it. The
 * password of a database or of an account is never in it, only where it is written.
 */
export const LocalThing = z.object({
  id: Id,
  projectId: Id,
  /**
   * `database`; `container`, one without a database that is listed, like of Redis; `port`, where a program of the
   * project listened; `env`, a file with settings; `account`, a test account, by its email.
   */
  kind: z.enum(['database', 'container', 'port', 'env', 'account']),
  /** Like "shop_dev", "shop-redis-1", "3000", ".env.local" or "admin@shop.test". */
  name: z.string(),
  /** What it is, like "PostgreSQL 18", the image of a container or the program on a port. */
  what: z.string(),
  /** Where it is: like "localhost:5432", the folder of the program, or the file that has the account. */
  where: z.string(),
  /** The container that it is in, with the task that made that one. */
  container: z.object({ name: z.string(), madeBy: LocalTask.nullable(), madeAt: z.int().nullable() }).nullable(),
  bytes: z.int().nullable(),
  /** `unknown`: Vecdo cannot look into it, like a server that asks for a password. */
  status: z.enum(['there', 'stopped', 'unknown', 'removed']),
  /** The task that made it, as the engine saw it. `null`: it was there before, or made in another way. */
  madeBy: LocalTask.nullable(),
  madeAt: z.int().nullable(),
  /** Why a task made another one, in its words. */
  reason: z.string().nullable(),
  /** The database that it is a copy of, for a task that changes the schema. It goes when that task is archived. */
  copyOf: z.string().nullable(),
  seenAt: z.int(),
  usedAt: z.int().nullable(),
  /** The tasks that used it since the day began, on the computer of the engine. */
  usedToday: z.array(LocalTask),
  /** Whether its task is finished or archived, for one that a task made. */
  taskEnded: z.boolean(),
  /** Used within the last days, named by an env file of the project, or made by a task that is not finished. */
  inUse: z.boolean(),
  /** The user can remove it, after Vecdo has kept it. Else `why` says why not, where there is something to say. */
  removable: z.boolean(),
  why: z.string().nullable(),
  /** What was kept when it was removed, which `backup.undo` puts back, and who removed it. */
  removed: z.object({ backupId: Id, by: z.enum(['user', 'bot', 'task']), at: z.int() }).nullable(),
})
export type LocalThing = z.infer<typeof LocalThing>

/** The local setup of a project, with how it makes its data again, like "pnpm db:migrate, then pnpm db:seed". */
export const LocalSetup = z.object({ things: z.array(LocalThing), remake: z.string().nullable() })
export type LocalSetup = z.infer<typeof LocalSetup>

/**
 * The answer of what was picked with a note of the user after it, like "Try again — only the login test": the pick comes
 * first and in its own words, so that whoever asked still reads which choice it is. `noteOn` reads it again.
 */
export const withNote = (picked: string, note: string): string =>
  `${picked}${note.includes('\n') ? '\n\n' : ' — '}${note}`

/** The note that an answer has after this choice, "" when it is the choice alone, `null` when it is another answer. */
export function noteOn(answer: string, label: string): string | null {
  if (answer === label) return ''
  const between = [' — ', '\n\n'].find((mark) => answer.startsWith(`${label}${mark}`))
  return between === undefined ? null : answer.slice(label.length + between.length).trim()
}

/** How an answer to a move to the Trash starts when the user keeps some of the items, one path on each line after it. */
const TRASH_ONLY = 'Move only these to the Trash:'

/** The answer that moves only some of the items of a move to the Trash. */
export const trashOnly = (paths: string[]): string => [TRASH_ONLY, ...paths].join('\n')

/**
 * What an answer to a move to the Trash lets go: all of them, those that it names, or `null` for none, when the user said
 * no or something in their own words.
 */
export function trashChosen(answer: string, items: TrashItem[]): string[] | null {
  if (answer === PERMISSION.once) return items.map(({ path }) => path)
  if (!answer.startsWith(`${TRASH_ONLY}\n`)) return null
  const named = new Set(answer.split('\n').slice(1))
  const chosen = items.filter(({ path }) => named.has(path)).map(({ path }) => path)
  return chosen.length > 0 ? chosen : null
}

/**
 * The options of a permission. Every other answer means no, and the agent is told what it says. `always` counts for that
 * kind of action in the same project, like every `gh pr merge`, or else for that part of the command, and is never
 * offered for deleting data or git history. `forTask` counts in the same task, for what `always` would allow of a deploy,
 * of publishing, of a password or a key, and of a push or a pull request that is not the task's own: allowed for
 * staging, production is asked. Of the rest it counts for the same question, like every push of the task's own branch, or
 * every use of a tool.
 */
export const PERMISSION = {
  once: 'Allow',
  forTask: 'Allow for this task',
  always: 'Always allow in this project',
  /**
   * This, and every later tool and command of the task, in one click. What can lose data, rewrite the history of git or
   * spend money is still asked. Older versions said "Allow everything in this task".
   */
  everything: 'Bypass all permissions in this task',
  no: "Don't allow",
} as const

/**
 * The answer to a `guard` decision that gives the project Full access: its agents and checks run without the data guard
 * and without the usual questions, as in the user's own terminal. Deleting data, rewriting the history of git and
 * spending money are still asked.
 */
export const FULL_ACCESS = 'Full access for this project'

/** How freely the agents of a project work: in the data guard, asking when it blocks something, or with Full access. */
export const ProjectAccess = z.enum(['guarded', 'full'])
export type ProjectAccess = z.infer<typeof ProjectAccess>

/** The answer to a `spend` decision that allows nothing. */
export const DONT_SPEND = "Don't spend"

/** "$5", "$4.50", or "$1,250", so that nobody reads a nought too many or too few in a budget. */
export const dollars = (usd: number) =>
  `$${(Number.isInteger(usd) ? String(usd) : usd.toFixed(2)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`

/** Less than half a cent is nothing. */
export const NOTHING_USD = 0.005

/** Dollars in whole cents, rounded down, so that what is left never looks like more than it is. */
export const wholeCents = (usd: number): number => Math.max(0, Math.floor(usd * 100 + 1e-6) / 100)

/** What is left of a budget, like "$12.40 of $20". */
export const budgetWords = (left: number, budget: number): string =>
  `${dollars(wholeCents(left))} of ${dollars(budget)}`

/**
 * What is left of the budget of an API key for this month, in US dollars. `null` for a key that has none, which asks
 * before each task, and for a login.
 */
export const budgetLeft = ({ budget, spent }: Pick<Account, 'budget' | 'spent'>): number | null =>
  budget === null ? null : budget - spent < NOTHING_USD ? 0 : budget - spent

/** The same in words, like "$12.40 of $20". `null`: it has no budget. */
export function leftOfBudget(account: Pick<Account, 'budget' | 'spent'>): string | null {
  const left = budgetLeft(account)
  return left === null || account.budget === null ? null : budgetWords(left, account.budget)
}

/**
 * Whether the budget of an API key for this month is used up: nothing of it is left, or an agent had to stop because one
 * more step could have passed it. Never for a login, nor for a key without a budget.
 */
export const isUsedUp = (account: Pick<Account, 'budget' | 'spent' | 'budgetTold'>): boolean =>
  budgetLeft(account) === 0 || account.budgetTold?.part === 100

/**
 * Whether nobody has to be asked for money when an agent works on an account: with a login, which its plan pays, or with
 * a key as far as the budget that the user set for it. Only then something goes on there by itself.
 */
export const isPaidFor = (account: Pick<Account, 'kind' | 'budget' | 'spent' | 'budgetTold'>): boolean =>
  account.kind === 'login' || (account.budget !== null && !isUsedUp(account))

/** The amount in an answer about spending, also in the user's own words and with Burmese digits. `null`: nothing. */
export function amountIn(answer: string): number | null {
  if (answer === DONT_SPEND) return null
  const digits = answer.replace(/[၀-၉]/g, (digit) => String(digit.charCodeAt(0) - 0x1040))
  const found = /\d+(?:[.,]\d+)?/.exec(digits)
  const usd = found ? Math.floor(Number(found[0].replace(',', '.')) * 100) / 100 : 0
  return usd > 0 ? usd : null
}

/**
 * A command that the user has allowed for good in one project, with the answer "Always allow in this project". Only
 * exactly the same command passes without asking; for a tool of an MCP server, the same tool.
 */
export const Allowed = z.object({
  id: Id,
  projectId: Id,
  category: DecisionCategory,
  /** The question it answers, like "Push to the server?". */
  title: z.string(),
  /**
   * What it allows: a kind of action, like `gh pr merge` for every pull request, or a command. `null` for a tool, whose
   * arguments differ every time.
   */
  detail: z.string().nullable(),
  /** The decision whose answer made it. */
  decisionId: Id,
  createdAt: z.int(),
})
export type Allowed = z.infer<typeof Allowed>

// ---- Objects ----

/** Which agent an account belongs to. "echo" only repeats the message, for tests and UI work. */
export const Family = z.enum(['claude', 'codex', 'antigravity', 'echo'])
export type Family = z.infer<typeof Family>

/** What the user calls the agents. */
export const FAMILY_NAMES: Record<Family, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  echo: 'Echo',
}

/** The programs that run the agents, like on the first launch: "Claude Code". */
export const AGENT_NAMES: Record<Family, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  echo: 'Echo',
}

/** How much of a plan is used in one period. */
export const LimitWindow = z.object({
  period: z.enum(['session', 'week', 'month', 'other']),
  /** Counts only this model, like "Fable". `null` counts everything. */
  model: z.string().nullable(),
  usedPercent: z.number().min(0),
  resetsAt: z.int().nullable(),
  /** How long the period is, like 300 for five hours. `null` when the CLI does not say. */
  minutes: z.int().positive().nullable().default(null),
  /**
   * When this one was said, where that is later than the rest (`AccountInfo.limitsAt`): an agent that works hears with
   * each answer how full the limits of every model are, but not those of one model. Missing: with the rest.
   */
  at: z.int().optional(),
})
export type LimitWindow = z.infer<typeof LimitWindow>

export const Model = z.object({
  id: z.string(),
  name: z.string(),
  isDefault: z.boolean(),
  /** What the CLI lets choose for this model. Empty when there is no choice. */
  efforts: z.array(Effort).default([]),
  /** `null` when the CLI does not say. */
  defaultEffort: Effort.nullable().default(null),
  /** The CLI counts it among its older models, which a menu shows after the others. */
  older: z.boolean().optional(),
})
export type Model = z.infer<typeof Model>

/**
 * Why the last check of a login did not bring its limits. `busy`: the provider was asked too often and says from when on it
 * answers again. `offline`: nothing was reached. `signIn`: it did not take the sign-in. `provider`: it had an error of its
 * own. `slow`: no answer came in time. `unknown`: the CLI did not say why.
 */
export const LimitsProblem = z.object({
  why: z.enum(['busy', 'offline', 'signIn', 'provider', 'slow', 'unknown']),
  /** Since when no check has brought them. */
  since: z.int(),
  /** Before this nobody asks the provider again. Only with `busy`. */
  retryAt: z.int().nullable(),
})
export type LimitsProblem = z.infer<typeof LimitsProblem>

/** What the CLI says about a login. */
export const AccountInfo = z.object({
  signedIn: z.boolean(),
  email: z.string().nullable(),
  plan: z.string().nullable(),
  models: z.array(Model),
  limits: z.array(LimitWindow),
  /**
   * When the CLI said these limits. A check that could not read them, like without the internet, keeps those of before
   * and their time. `null`: it has never said any, so nothing is known. Missing in what older engines have kept.
   */
  limitsAt: z.int().nullable().optional(),
  /** Why the last check did not bring the limits. Missing or `null` once one did. */
  limitsProblem: LimitsProblem.nullable().optional(),
})
export type AccountInfo = z.infer<typeof AccountInfo>

/**
 * When the user pauses an account: from `from`, which may be later, like shortly before its week starts again, until
 * `until`, or until they resume it. As the owner decided on 2026-12-19, Vecdo never chooses a paused account by itself:
 * no automatic switch, follow-up, automation, wake-up or agent starts on it. The user still can, by hand.
 */
export const Pause = z.object({
  from: z.int(),
  until: z.int().nullable(),
  /**
   * Chosen as this long before its week starts again, in ms: `from` then follows the time of the reset, see
   * `followReset`. `null` or missing: `from` is a time that the user chose, and stays.
   */
  beforeReset: z.int().min(0).max(WEEK_MS).nullable().optional(),
  /**
   * The agents that work on it when `from` comes are stopped then, each at a safe point, and their tasks go on with
   * another login. `false` again once that was done, so that it happens once. Missing in a request: stopped for a pause
   * that is still to come, and not for one from now on, whose agents finish.
   */
  stop: z.boolean().optional(),
})
export type Pause = z.infer<typeof Pause>

/**
 * How a sign-in that waits gets its answer: from the browser, which comes back to the CLI by itself, with a `code` that
 * the browser shows and the user pastes, or the other way round with one of the CLI, which the user enters in a browser of
 * any `device` (`DeviceCode`). `why` a code: the user asked for it, or nothing on this computer reaches the CLI in the
 * guard, so the browser would not either.
 */
export const SignInState = z.object({
  by: z.enum(['browser', 'code', 'device']),
  why: z.enum(['asked', 'unreachable']).nullable(),
})
export type SignInState = z.infer<typeof SignInState>

/** What `account.login` answers when `account.stopLogin` ended it: the user did, maybe in another window, and nothing failed. */
export const SIGN_IN_CANCELLED = 'The sign-in was cancelled.'

/** What the CLI gave for a sign-in by `device`. Whoever has the code can sign the CLI in with an account of their own. */
export const DeviceCode = z.object({
  code: z.string(),
  /** Where the user enters it, a page of the maker of the agent that the engine knows. */
  page: z.string(),
  /** How many milliseconds it still counts. No time of the clock, which may go otherwise where the app runs. */
  left: z.number(),
})
export type DeviceCode = z.infer<typeof DeviceCode>

/**
 * What the user was told of the budget of an API key: that 80% of it is spent, or that it is used up (100), so that what
 * worked with the key has ended. The engine says each once for a month and a budget, and each app tells it once, by `at`.
 */
export const BudgetTold = z.object({
  part: z.union([z.literal(80), z.literal(100)]),
  at: z.int(),
  /** When that month began, and the budget then: with another one it is told anew. */
  month: z.int(),
  budget: z.number(),
})
export type BudgetTold = z.infer<typeof BudgetTold>

export const Account = z.object({
  id: Id,
  family: Family,
  label: z.string(),
  /** The folder where the CLI keeps this login. `null` is the CLI's own default folder. */
  home: z.string().nullable(),
  /** A login uses a plan. A key costs money for every message, so it is never used without being chosen. */
  kind: z.enum(['login', 'key']),
  /** What may be spent with a key in a calendar month, in US dollars. */
  budget: z.number().nullable(),
  /** What was spent with it in this month. */
  spent: z.number(),
  /** What was told of its budget in this month, `null` before that. Older engines do not say it. */
  budgetTold: BudgetTold.nullable().optional(),
  /** The last 4 letters of an API key, for "ends in 7Qx2". Never more of it. `null` for a login, and for keys of older versions. */
  keyHint: z.string().nullable(),
  createdAt: z.int(),
  /** The answer of the last check, `null` before the first one. */
  info: AccountInfo.nullable(),
  /**
   * Who this account is: the email of its first check that was signed in, or of a sign-in through Vecdo, or the one the
   * user took over from the terminal. A login in the CLI's own folder (`home` is `null`) follows whatever the terminal
   * signs in with; when that is someone else, `loginChanged` says so, and Vecdo does not use it until the user decides.
   */
  email: z.string().nullable().optional(),
  checkedAt: z.int().nullable(),
  /** When it was removed from Vecdo. Its old turns still name it, so it stays findable by its id. */
  removedAt: z.int().nullable(),
  /** Set by the user, also for later, see `isPaused`. `null` or missing: it is used. */
  pause: Pause.nullable().optional(),
})
export type Account = z.infer<typeof Account>

/** Like "2h", "3d", "5w" or "2mo", as long ago as `at`. */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 14) return `${days}d`
  return days < 60 ? `${Math.round(days / 7)}w` : `${Math.round(days / 30)}mo`
}

/** What is left of a plan or a budget is low from here down, in percent, and shows in amber. */
export const LOW_LEFT = 10

/** So long after the reset of a limit a task goes on, so that the provider has reset it too. */
export const AFTER_RESET_MS = 60_000
/** For so long a chat whose time has come goes on "in a moment", like while others go on before it. */
const SOON_MS = 10 * 60_000

/**
 * The words of `turn.waits`, in one line and the same in every client: for which login the task waits, and when it goes on
 * by itself, or what the user does so that it can. `account`: the name of that login.
 */
export function waitsWords(
  { until, waitsFor }: Pick<TurnEventOf<'turn.waits'>, 'until' | 'waitsFor'>,
  account = 'The account',
  now = Date.now(),
): string {
  switch (waitsFor) {
    case 'agents':
      return `The limit of ${account} has reset, but as many agents of Vecdo Bot work as you allow. This chat goes on by itself when one of them has ended.`
    case 'signIn':
      return `${account} is signed out. Sign in again in Accounts, and this chat goes on by itself.`
    case 'kept':
      return `${account} has only left what you keep for yourself in Settings › Vecdo Bot. ${goesOnAt(until, now)} To go on now, press Continue.`
    case 'soon':
      return `This chat goes on with ${account} in a moment.`
    default:
      return `${account} is at its limit. ${goesOnAt(until, now)}`
  }
}

/** Like "at 3:01 pm", "tomorrow at 3:01 pm", "on Friday at 3:01 pm" or "on Jan 8 at 3:01 pm", where the user is. */
export function atTime(at: number, now = Date.now()): string {
  const date = new Date(at)
  // Never with a format that is made once: it keeps the time zone of that moment, also after the user has travelled.
  const says = (options: Intl.DateTimeFormatOptions) => date.toLocaleString('en-US', options)
  const time = `at ${says({ hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase()}`
  const isDay = (day: number) => date.toDateString() === new Date(day).toDateString()
  if (isDay(now)) return time
  if (isDay(now + DAY_MS)) return `tomorrow ${time}`
  // The name of a day says which one only within a week, and for one that is over it would mean the next.
  const isNear = at > now && at - now < 6 * DAY_MS
  return `on ${says(isNear ? { weekday: 'long' } : { month: 'short', day: 'numeric' })} ${time}`
}

/** The same without the time, like "today", "tomorrow", "on Friday" or "on Jan 8". */
export const onDay = (at: number, now = Date.now()): string => atTime(at, now).replace(/(?:^| )at \d.*$/, '') || 'today'

/** Like "This chat goes on by itself at 3:01 pm.", for a limit that resets at `until`. */
export function goesOnAt(until: number | null, now = Date.now()): string {
  if (until === null)
    return 'It does not say until when, so Vecdo asks it again and again, and this chat goes on by itself once that is over.'
  const at = until + AFTER_RESET_MS
  // Of one that was to go on long ago, like while Vecdo was closed, the time says more.
  return `This chat goes on by itself ${at <= now && now - at < SOON_MS ? 'in a moment' : atTime(at, now)}.`
}

/** What a task is called that waits for its turn to go on by itself (`Lined`), where there is room for a word or two. */
export const GOES_ON_SOON = 'Goes on soon'

/** The same in a sentence, for its chat. `isNew`: its agent has not begun, because its turn runs and still waits. */
export function linedWords({ before, waitsFor }: Pick<Lined, 'before' | 'waitsFor'>, isNew = false): string {
  const does = isNew ? 'Its agent starts' : 'It goes on'
  const busy = waitsFor === 'computer' ? ' This computer is very busy, so that takes longer.' : ''
  if (before === 0) return `${does} by itself in ${busy ? 'a few minutes' : 'a moment'}.${busy}`
  const first = before === 1 ? 'one other task' : `${before} other tasks`
  return `${does} by itself after ${first}.${busy}`
}

/** The words of a turn that waits for what its agent runs in the background (`jobs`), the same in every client. */
export function waitingFor(jobs: Job[]): string {
  const [only] = jobs
  if (jobs.length === 1 && only) return `Waiting for a job it started: ${only.title}. It goes on when the job ends.`
  return `Waiting for ${jobs.length} jobs it started: ${jobs.map(({ title }) => title).join(', ')}. It goes on when one ends.`
}

/** How long a turn has really worked: `ms` until `since`, and from `since` on while it works now. */
export interface Worked {
  ms: number
  /** Since when it works without a break. `null` while it waits for the user, and once it has ended. */
  since: number | null
}

/** How long a turn has worked until `now`. */
export const workedUntil = ({ ms, since }: Worked, now: number): number =>
  ms + (since === null ? 0 : Math.max(0, now - since))

/**
 * How long a turn has really worked, as the owner decided on 2026-12-10, from the events of its chat in the order of
 * `seq`, so that every client shows the same, also after a reload: from its start, without the time it waited for the
 * user, from a question, a permission or a sign-in (`decision.asked`) until it was answered, or until the turn ended
 * unanswered. What the agent runs in the background while the turn waits for it (`jobs`) is work. A limit waits between
 * two turns, so in neither. A turn that the engine cut off when it stopped worked until its last event before that.
 */
export class WorkClock {
  #worked: Worked | null = null
  /** The decisions of the turn that wait for an answer. */
  readonly #asked = new Set<string>()
  /** The checks of the turn wait for their turn, which is no work. */
  #waitsToCheck = false
  /** The turn that the clock is of. The checks of a merge of an earlier one may wait beside it. */
  #turnId = ''
  /** When the last event of the turn came. */
  #last = 0

  add({ at, turnId, event }: Pick<ChatEvent, 'at' | 'turnId' | 'event'>): void {
    const last = this.#last
    this.#last = at
    if (event.type === 'turn.started') {
      this.#worked = { ms: 0, since: at }
      this.#asked.clear()
      this.#waitsToCheck = false
      this.#turnId = turnId
    } else if (event.type === 'decision.asked') {
      this.#stop(at)
      this.#asked.add(event.decisionId)
    } else if (event.type === 'decision.answered') {
      if (this.#worked && this.#asked.delete(event.decisionId) && this.#asked.size === 0) this.#worked.since = at
    } else if (event.type === 'check.waiting') {
      // Not of a merge of the Decider, which checks after its turn has ended, maybe beside the next one.
      if (this.#worked?.since == null || turnId !== this.#turnId) return
      this.#waitsToCheck = true
      this.#stop(at)
    } else if (event.type === 'check.started') {
      if (!this.#worked || !this.#waitsToCheck || turnId !== this.#turnId) return
      this.#worked.since = at
      this.#waitsToCheck = false
    } else if (
      event.type === 'turn.finished' ||
      event.type === 'turn.failed' ||
      event.type === 'turn.stopped' ||
      event.type === 'turn.paused'
    ) {
      // The engine says that it was cut off only when it starts again, which can be hours later.
      this.#stop(event.type === 'turn.stopped' && event.by === 'engine' ? last : at)
      this.#asked.clear()
      this.#waitsToCheck = false
    }
  }

  /** Where the last turn is now. `null` before a turn has started. */
  get worked(): Worked | null {
    return this.#worked && { ...this.#worked }
  }

  #stop(at: number): void {
    const worked = this.#worked
    if (worked?.since == null) return
    worked.ms += Math.max(0, at - worked.since)
    worked.since = null
  }
}

/** What the checks of a turn wait for (`check.waiting`), in words: the same in every client. */
export function checksWaitFor({
  waitsFor,
  running,
}: Pick<TurnEventOf<'check.waiting'>, 'waitsFor' | 'running'>): string {
  if (waitsFor === 'computer') return 'this computer is very busy'
  return running === 1 ? 'another task is being checked' : `${running} other tasks are being checked`
}

/** How long the last turn of a chat has worked, from its events. `null` when it has none. */
export function workOf(events: readonly Pick<ChatEvent, 'at' | 'turnId' | 'event'>[]): Worked | null {
  const clock = new WorkClock()
  const start = events.findLastIndex(({ event }) => event.type === 'turn.started')
  for (const record of start < 0 ? [] : events.slice(start)) clock.add(record)
  return clock.worked
}

/** What is left for a model, from 0 to 100. The fullest period decides. */
export function percentLeft(limits: LimitWindow[], model: string | null, now = Date.now()): number {
  const used = limitsFor(limits, model)
    .filter((w) => w.resetsAt === null || w.resetsAt > now)
    .map((w) => w.usedPercent)
  return Math.max(0, 100 - Math.max(0, ...used))
}

/**
 * The limit that decides what is left for a model now, as in `percentLeft`: the fullest that has not reset yet, and of
 * two as full as each other the one that resets first. `null` when nothing is used or known.
 */
export function tightestLimit(limits: LimitWindow[], model: string | null, now = Date.now()): LimitWindow | null {
  const resets = ({ resetsAt }: LimitWindow) => resetsAt ?? Number.MAX_SAFE_INTEGER
  const [first] = limitsFor(limits, model)
    .filter((w) => w.usedPercent > 0 && resets(w) > now)
    .toSorted((a, b) => b.usedPercent - a.usedPercent || resets(a) - resets(b))
  return first ?? null
}

/**
 * When an account that has nothing left for a model has something again: once the last of its full limits has reset.
 * `null` while something is left, and when one of them does not say when.
 */
export function leftAgainAt(limits: LimitWindow[], model: string | null, now = Date.now()): number | null {
  const resets = limitsFor(limits, model)
    .filter((w) => w.usedPercent >= 100 && (w.resetsAt === null || w.resetsAt > now))
    .map((w) => w.resetsAt)
  const known = resets.filter((at) => at !== null)
  return known.length > 0 && known.length === resets.length ? Math.max(...known) : null
}

/** Older than this, what an account has left may be something else by now, because agents and other apps use it. */
export const LIMITS_FRESH_MS = 30 * 60_000

/** The limits that count for a model: those of every model, and those of that model only. */
const limitsFor = (limits: LimitWindow[], model: string | null) =>
  limits.filter((w) => w.model === null || model?.toLowerCase().includes(w.model.toLowerCase()))

/** When a limit was said: with the others of its account, or later by an agent that worked. `null`: nobody knows. */
export const saidAt = (window: LimitWindow, limitsAt: number | null | undefined): number | null =>
  window.at === undefined ? (limitsAt ?? null) : Math.max(window.at, limitsAt ?? 0)

/** When the limits that count for a model were said, the oldest of them. */
function limitsSaidAt(info: AccountInfo, model: string | null): number | null {
  const times = limitsFor(info.limits, model).map((window) => saidAt(window, info.limitsAt))
  const known = times.filter((at) => at !== null)
  return known.length > 0 ? Math.min(...known) : (info.limitsAt ?? null)
}

/**
 * Whether what is left of a login for a model is known: its CLI has said it, and no limit has reset since, after which
 * nobody has asked. What older engines have kept counts as known until the next check.
 */
export function leftIsKnown({ info }: Account, model: string | null, now = Date.now()): boolean {
  if (!info || info.limitsAt === null) return false
  return limitsFor(info.limits, model).every((window) => {
    const { resetsAt } = window
    return resetsAt === null || resetsAt > now || resetsAt <= (saidAt(window, info.limitsAt) ?? now)
  })
}

/** What an hour may have used of a limit since it was said, at least, in percent: nobody saw it. */
const UNSEEN_AN_HOUR = 5
const AN_HOUR_MS = 60 * 60_000

/**
 * What is left at least of a login for a model, for what Vecdo decides by itself, never to be shown: what the CLI said,
 * and where that is old, less what agents and other apps may have used since, at twice the speed of the period so far.
 * So nothing that is kept for the user is used because a figure is old. What has reset since counts as unused, as in
 * `percentLeft`.
 */
export function carefulLeft(info: AccountInfo | null, model: string | null, now = Date.now()): number {
  const used = limitsFor(info?.limits ?? [], model)
    .filter(({ resetsAt }) => resetsAt === null || resetsAt > now)
    .map((window) => {
      const at = saidAt(window, info?.limitsAt) ?? now
      if (now - at <= LIMITS_FRESH_MS) return window.usedPercent
      const passed = at - ((window.resetsAt ?? 0) - (window.minutes ?? 0) * 60_000)
      const isTimed = window.resetsAt !== null && window.minutes !== null && passed > 0
      const pace = isTimed ? (window.usedPercent / passed) * AN_HOUR_MS : 0
      return window.usedPercent + (Math.max(UNSEEN_AN_HOUR, 2 * pace) * (now - at)) / AN_HOUR_MS
    })
  return Math.max(0, 100 - Math.max(0, ...used))
}

/**
 * What is left of a login for a model as it can be told to the user: `sure` while it is known and was said lately, else
 * what it was `at` the last time the CLI said it. `left` is `null` when it never did. Never 100% only because nothing is
 * known. `careful`: what Vecdo decides by instead, the same while it is `sure` and never more (`carefulLeft`). It gets less
 * only once Vecdo asked and heard nothing new: of an account that rested, like while the computer slept, nobody asked, and
 * whoever begins something on it does that first. Else its age alone would close it for good where no app is open.
 */
export function leftNow(
  account: Account,
  model: string | null,
  now = Date.now(),
): { left: number | null; sure: boolean; at: number | null; careful: number | null } {
  const { info } = account
  if (!info || info.limitsAt === null) return { left: null, sure: false, at: null, careful: null }
  const at = limitsSaidAt(info, model)
  const sure = leftIsKnown(account, model, now) && (at === null || now - at <= LIMITS_FRESH_MS)
  const left = percentLeft(info.limits, model, sure ? now : (at ?? now))
  const asked = Boolean(info.limitsProblem) || now - (account.checkedAt ?? 0) <= LIMITS_FRESH_MS
  return { left, sure, at, careful: sure || !asked ? left : Math.min(left, carefulLeft(info, model, now)) }
}

/** What is left in words that never take an old figure for a new one: "27% left", or "27% left 42m ago, not known since". */
export function leftWithAge(
  { left, sure, at }: Pick<ReturnType<typeof leftNow>, 'left' | 'sure' | 'at'>,
  now = Date.now(),
): string | null {
  if (left === null) return null
  const since = at === null ? ' when it was last said' : ` ${ago(at, now)} ago, not known since`
  return `${Math.floor(left)}% left${sure ? '' : since}`
}

/** Why what is left of a login could not be read, in a sentence for the user. `null` while nothing is in the way. */
export function limitsProblemWords(
  { family, info }: Pick<Account, 'family' | 'info'>,
  now = Date.now(),
): string | null {
  const problem = info?.signedIn ? info.limitsProblem : null
  if (!problem) return null
  const provider = PROVIDER_NAMES[family]
  switch (problem.why) {
    case 'busy':
      return problem.retryAt !== null && problem.retryAt > now
        ? `${provider} was asked too often how much is left. Vecdo asks again ${atTime(problem.retryAt, now)}.`
        : `${provider} was asked too often how much is left. Vecdo asks again soon.`
    case 'offline':
      return `${provider} could not be reached. Vecdo asks again by itself.`
    case 'signIn':
      return `${provider} did not take the sign-in for this question. If that stays so, sign in again.`
    case 'provider':
      return `${provider} had an error and did not say how much is left. Vecdo asks again by itself.`
    case 'slow':
      return `No answer came in time. Vecdo asks again by itself.`
    case 'unknown':
      return `${FAMILY_NAMES[family]} did not say why. Vecdo asks again by itself.`
  }
}

/** Who answers how much is left of a login. */
const PROVIDER_NAMES: Record<Family, string> = {
  claude: 'Anthropic',
  codex: 'OpenAI',
  antigravity: 'Google',
  echo: 'The provider',
}

/** Whether the user has paused an account now: Vecdo does not choose it by itself, and only the user can, by hand. */
export const isPaused = ({ pause }: Pick<Account, 'pause'>, now = Date.now()): boolean =>
  !!pause && pause.from <= now && (pause.until === null || pause.until > now)

/**
 * Whether a turn began while its account was paused already: only the user can start one then, so they chose that
 * account for this work although it is paused.
 */
export const chosenWhilePaused = (account: Pick<Account, 'pause'>, turn: Pick<Turn, 'createdAt'>): boolean =>
  isPaused(account) && !!account.pause && turn.createdAt >= account.pause.from

/** When a pause of the user starts that is still to come, else `null`. */
export const pausesAt = ({ pause }: Pick<Account, 'pause'>, now = Date.now()): number | null =>
  pause && pause.from > now ? pause.from : null

/** When the week of a login starts again. `null` while it is not known. */
export function weekResetsAt({ info }: Pick<Account, 'info'>, now = Date.now()): number | null {
  const week = info?.limits.find(({ period, model }) => period === 'week' && model === null)
  return week?.resetsAt && week.resetsAt > now ? week.resetsAt : null
}

/** How long before its week starts again an account is paused, so that nothing of the next week is used. */
export const BEFORE_RESET_MS = 15 * 60_000

/** The pause of an account shortly before its week starts again. `null` while that is not known, or too close. */
export function pauseBeforeReset(account: Pick<Account, 'info'>, now = Date.now()): Pause | null {
  const resets = weekResetsAt(account, now)
  const from = resets === null ? 0 : resets - BEFORE_RESET_MS
  return from > now ? { from, until: null, beforeReset: BEFORE_RESET_MS, stop: true } : null
}

/**
 * A pause that was chosen as a time before the reset of the week, after the CLI said when that is (`resets`): it moves
 * with the reset, also to now when the reset is closer than that. Not once it has begun, and not when the reset is a day
 * or more later: then the week began anew early, and a pause that moved along would let all of the new week be used. It
 * stays at the time that the user saw.
 */
export function followReset(pause: Pause, resets: number | null, now = Date.now()): Pause {
  const before = pause.beforeReset ?? null
  if (before === null || resets === null || pause.from <= now) return pause
  const from = Math.max(now, resets - before)
  return from === pause.from || from - pause.from >= DAY_MS ? pause : { ...pause, from }
}

/**
 * When a period will be used up, at the speed of its use since it began: the average of the whole period, because the
 * engine keeps no earlier checks. `null`: it lasts until it resets, or its length is not known.
 */
export function runsOutAt({ usedPercent, resetsAt, minutes }: LimitWindow, now = Date.now()): number | null {
  if (resetsAt === null || minutes === null || resetsAt <= now) return null
  if (usedPercent >= 100) return now
  const passed = now - (resetsAt - minutes * 60_000)
  if (passed <= 0 || usedPercent <= 0) return null
  const at = now + ((100 - usedPercent) * passed) / usedPercent
  return at < resetsAt ? Math.round(at) : null
}

/**
 * The email a login is signed in with now, when that is not who the account is, like after the terminal signed in with
 * another login in the CLI's own folder. `null` while it is the same one.
 */
export function loginChanged(account: Account): string | null {
  const now = account.info?.signedIn ? account.info.email : null
  return account.kind === 'login' && account.email && now && now !== account.email ? now : null
}

const usableLogin = (account: Account, now = Date.now()) =>
  account.kind === 'login' &&
  account.removedAt === null &&
  account.info?.signedIn === true &&
  !loginChanged(account) &&
  !isPaused(account, now)

/**
 * The logins of a family that are signed in and can be used, the one with the most left for the model first. Those with
 * as much left keep their order, which is the order of the accounts page. Those of which nobody knows what is left come
 * last. Never an API key, because it costs money, never one that the user paused, and never one that is someone else now.
 */
export function loginsByLeft(accounts: Account[], family: Family, model: string | null, now = Date.now()): Account[] {
  return (
    accounts
      .filter((a) => a.family === family && usableLogin(a, now))
      .map((account) => ({
        account,
        known: leftIsKnown(account, model, now),
        left: carefulLeft(account.info, model, now),
      }))
      // One that has nothing left for sure is no better than one that nobody knows about.
      .sort((a, b) => Number(b.known && b.left > 0) - Number(a.known && a.left > 0) || b.left - a.left)
      .map(({ account }) => account)
  )
}

/**
 * The logins that may go on with a model in the place of `from`, whatever they have left now: of the same family and not
 * tried yet, the one with the most left first. Never another family, never an API key, and never one that the user paused.
 */
export function loginsBeside(accounts: Account[], from: Account, model: string, tried = new Set([from.id])): Account[] {
  // A model that the first account does not list either is one the CLI knows under another name.
  const listed = from.info?.models.some((m) => m.id === model) ?? false
  return loginsByLeft(accounts, from.family, model)
    .filter((a) => !tried.has(a.id))
    .filter((a) => !listed || a.info?.models.some((m) => m.id === model))
}

/** The accounts that can go on with a model in the place of `from`, by the one rule of Vecdo: those that have something left. */
export const nextAccounts = (
  accounts: Account[],
  from: Account,
  model: string,
  tried = new Set([from.id]),
): Account[] => loginsBeside(accounts, from, model, tried).filter((a) => percentLeft(a.info?.limits ?? [], model) > 0)

/**
 * The account that goes on with a model when `from` reaches its limit: the first of `nextAccounts`. Whether it goes on by
 * itself is up to `Settings.autoSwitch`; without it the task stops and asks.
 */
export const nextAccount = (accounts: Account[], from: Account, model: string, tried = new Set([from.id])) =>
  nextAccounts(accounts, from, model, tried)[0] ?? null

/** How a model is named in `Settings.modelOrder`, like "claude:opus". */
export const modelKey = (family: Family, model: string) => `${family}:${model}`

/**
 * The model and effort that a new task of the account starts with: the one the user has set for its agent while the
 * account offers it, else the default model of the CLI. `null` while the account has not said which models it has.
 */
export function newTaskModel(account: Account, defaults: Settings['defaults']) {
  const models = account.info?.models ?? []
  const chosen = defaults[account.family]
  if (chosen && models.some((m) => m.id === chosen.model)) return chosen
  const standard = models.find((m) => m.isDefault) ?? models[0]
  return standard ? { model: standard.id, effort: null } : null
}

/** What is left of an account for a model, by default for its default model. */
export const leftOf = ({ info }: Account, model = info?.models.find((m) => m.isDefault)?.id ?? null) =>
  percentLeft(info?.limits ?? [], model)

/**
 * The accounts to choose from when the user does not say one. Never an API key, because it costs money. Stays with the
 * agent of the first account, because agents differ more than accounts.
 */
export function usualAccounts(accounts: Account[]): Account[] {
  const logins = accounts.filter((a) => a.kind === 'login')
  return logins.filter((a) => a.family === logins[0]?.family)
}

/** The login with the most left for the default model, by the same rule as going on at a limit. `null` when none is signed in. */
export function mostLeft(accounts: Account[]): Account | null {
  const [first] = accounts
  const model = first?.info?.models.find((m) => m.isDefault)?.id ?? null
  return (first && loginsByLeft(accounts, first.family, model)[0]) ?? null
}

/** What a client starts a new task with: a login, and its model and effort when they are known. */
export interface Start {
  account: Account
  model: string | null
  effort: Effort | null
}

/** What says with which login, model and effort a new task starts. */
export type StartSettings = Pick<Settings, 'startsOn' | 'lastUsed' | 'defaults'>

/**
 * The login that the user set for new tasks, else that of the last message, while it is signed in and has something left,
 * else the login of the same agent with the most left, and else the usual one. Its model and effort are the "Model for
 * new tasks" of its agent, else those that the user last used with that agent. Reads only what the accounts say already.
 * `null` when no login is signed in, also when there are only API keys, which are never chosen without asking.
 */
export function startWith(accounts: Account[], settings: StartSettings): Start | null {
  const start = startingLogin(accounts, settings)
  if (!start) return null
  const chosen = settings.defaults[start.account.family]
  if (chosen && start.account.info?.models.some((m) => m.id === chosen.model)) return { ...start, ...chosen }
  return start
}

function startingLogin(accounts: Account[], { startsOn, lastUsed, defaults }: StartSettings): Start | null {
  const logins = accounts.filter((account) => usableLogin(account))
  const uses = Object.values(lastUsed)
    .flatMap((use) => (use && accounts.some((a) => a.kind === 'login' && a.id === use.accountId) ? [use] : []))
    .sort((a, b) => b.at - a.at)
  // The one that the user set counts as that of the last message. What they last used with its agent comes along, also from
  // another login: the model that they work with changes only when they change it.
  const set = accounts.find((a) => a.kind === 'login' && a.id === startsOn)
  const loginOf = ({ accountId }: { accountId: string }) => accounts.find(({ id }) => id === accountId)
  const last = set ? uses.find((use) => loginOf(use)?.family === set.family) : uses[0]
  const before = set ?? (last && loginOf(last))
  if (before) {
    const lists = ({ info }: Account, model?: string) => info?.models.some(({ id }) => id === model) ?? false
    const had = (account: Account) =>
      last && (account.id === last.accountId || lists(account, last.model))
        ? { model: last.model, effort: last.effort }
        : { model: null, effort: null }
    // For the model that it would start with, which can have a limit of its own.
    const own = defaults[before.family]?.model
    const left = (account: Account) => leftOf(account, (lists(account, own) ? own : had(account).model) ?? undefined)
    if (usableLogin(before) && left(before) > 0) return { account: before, ...had(before) }
    const [best] = logins.filter((a) => a.family === before.family).sort((a, b) => left(b) - left(a))
    if (best && left(best) > 0) return { account: best, ...had(best) }
  }
  const account = mostLeft(logins)
  return account ? { account, model: null, effort: null } : null
}

/**
 * `startWith` with the model and effort that a new task really gets, of those that its login lists now: what a new
 * conversation shows first. `null` while no login has said which models it has.
 */
export function newTaskStart(accounts: Account[], settings: StartSettings): (Start & { model: string }) | null {
  const start = startWith(
    accounts.filter((a) => a.info?.models.length),
    settings,
  )
  if (!start) return null
  const { account, model, effort } = start
  const listed = account.info?.models.find((m) => m.id === model)
  if (listed) return { account, model: listed.id, effort: effort && listed.efforts.includes(effort) ? effort : null }
  const pick = newTaskModel(account, settings.defaults)
  return pick && { account, ...pick }
}

/** How many models the user can choose for the model menu. */
export const MENU_MODELS = 5

/**
 * `off`: the user answers everything. `learn`: the Decider answers for itself, shows it after the user has answered,
 * and learns from the difference. `on`: it answers by its own judgment when it is as sure as the user asked, and advises the
 * user on the others.
 */
export const DeciderMode = z.enum(['off', 'learn', 'on'])
export type DeciderMode = z.infer<typeof DeciderMode>

/** An agent of the user that the Decider runs: a login and one of its models. Never a key, which costs money. */
export const DeciderAgent = z.object({ accountId: Id, model: z.string().min(1) })
export type DeciderAgent = z.infer<typeof DeciderAgent>

/**
 * How deeply the Decider thinks before it answers itself: `quick` alone, `adaptive` with a council for big decisions,
 * `deep` with a council every time.
 */
export const DeciderDepth = z.enum(['quick', 'adaptive', 'deep'])
export type DeciderDepth = z.infer<typeof DeciderDepth>

export const DeciderSettings = z.object({
  mode: DeciderMode,
  /** Who thinks. `null`: the account and the model of the agent that asked, like a reviewer. */
  thinker: DeciderAgent.nullable(),
  /**
   * Who gives the second opinion in big decisions and checks the claims. `null`: the one who thinks, or with
   * `otherAgents` the login of another family with the most left.
   */
  second: DeciderAgent.nullable(),
  /** Without `second`: ask agents of other families in big decisions, with their logins. Never keys. */
  otherAgents: z.boolean(),
  depth: DeciderDepth,
  /** Less sure than this, in percent, it leaves the question to the user. */
  sure: z.int().min(50).max(99),
  /** At most this many decisions a day, then the user is asked until the next day. `null`: no limit. */
  dailyMax: z.int().min(1).max(10_000).nullable(),
  /**
   * It may merge the pull request of a task into the main branch of its repository, as the owner decided on 2026-12-10.
   * The engine merges it only when every check is green: its own checks of the task, a review of all that the pull
   * request brings in, and the checks on GitHub, which it verifies itself. Off until the user turns it on.
   */
  merge: z.boolean(),
})
export type DeciderSettings = z.infer<typeof DeciderSettings>

/** As the owner decided: off until the user turns it on, at most 100 decisions a day, and no merging into main. */
export const DECIDER_DEFAULTS: DeciderSettings = {
  ...{ mode: 'off', thinker: null, second: null, otherAgents: false },
  ...{ depth: 'adaptive', sure: 80, dailyMax: 100, merge: false },
}

/**
 * What a question is about. The Decider never answers `release`, `data`, `money` and `access`. Merging the pull request
 * of a task into the main branch is `merge` only when the user allowed it (`DeciderSettings.merge`), else `release`.
 */
export const DeciderTopic = z.enum([
  /** How to build something. */
  'approach',
  /** What comes first. */
  'priority',
  /**
   * Merging the work of the task into another branch: into the main branch only its own pull request, and only when the
   * user allowed it, which the engine then does itself when every check is green.
   */
  'merge',
  /** What the product does: adding, changing or removing what it can do. */
  'scope',
  /** How it looks, and the names and words its users see. */
  'taste',
  /** Production and publishing, and the main branch otherwise. */
  'release',
  /** Deleting data, files outside the task, or history. */
  'data',
  /** What costs money. */
  'money',
  /** Keys, passwords, accounts, and another agent, model or key. */
  'access',
  'other',
])
export type DeciderTopic = z.infer<typeof DeciderTopic>

/** The kinds of questions in the words of the screens. */
export const TOPIC_NAMES: Record<DeciderTopic, string> = {
  approach: 'How to build something',
  priority: 'What comes first',
  merge: 'Merging pull requests',
  scope: 'What the product does',
  taste: 'How it looks and is named',
  release: 'Main, production and publishing',
  data: 'Deleting data',
  money: 'Money',
  access: 'Keys and accounts',
  other: 'Other questions',
}

/** How the Decider came to its answer, for "Why". */
export const DeciderTrace = z.object({
  /** The real problem, which may differ from the question. */
  problem: z.string(),
  options: z.array(
    z.object({
      label: z.string(),
      /** `agent`: offered by the agent that asked. */
      from: z.enum(['agent', 'decider']),
      for: z.string(),
      against: z.string(),
      reversible: z.boolean().nullable(),
    }),
  ),
  /** `checked`: Vecdo has found what the source names, like the file and the line. `null`: nothing to check. */
  evidence: z.array(z.object({ claim: z.string(), source: z.string(), checked: z.boolean().nullable() })),
  /** What it takes as true without having checked it, like what an agent says. */
  assumptions: z.array(z.string()),
  /** The questions it asked itself, from the side of the user and of a doubter, with their answers. */
  questions: z.array(z.object({ question: z.string(), answer: z.string() })),
  /** What would show that the answer was wrong. */
  tripwire: z.string(),
})
export type DeciderTrace = z.infer<typeof DeciderTrace>

/** One of the things an agent asked or offered at the end of its turn, with the answer of the Decider. */
export const DeciderItem = z.object({
  /** What the agent asked or offered, in a few words. */
  ask: z.string(),
  topic: DeciderTopic,
  /** Like yes, no or later, or words of its own. */
  answer: z.string(),
  confidence: z.int().min(0).max(100),
  reason: z.string(),
  evidence: DeciderTrace.shape.evidence,
  /** Why the user answers this one. `null` when the Decider may. */
  leftToUser: z.string().nullable(),
  /**
   * It is left to them only because the Decider was not sure enough, and not because it is theirs, so that it does not hold
   * its task up for good (apps/engine/src/late-asks.ts). Older engines do not say it.
   */
  unsure: z.literal(true).optional().catch(undefined),
  /** What the user answered to it, and whether that is the same. `null` when they did not answer it. */
  user: z.string().nullable(),
  agreed: z.boolean().nullable(),
  /** The choices the user has, with what each means. Older engines do not say them. */
  options: z.array(LeftOption).optional(),
  /** The point of the agent's status that it is, which Reply answers. Older engines do not say it. */
  point: z.string().nullable().optional(),
  /** Whether the agent has something to do right away by the answer. Not when it is to wait or not to do it. Older engines do not say it. */
  now: z.boolean().optional(),
  /** The pull request whose merge is all that it asks, where its agent named one (`pull` of a point of its status). */
  pull: z.string().optional().catch(undefined),
  /** What it asked is over, as GitHub says (`settles` of a notice), so that it waits for nobody any more. */
  over: z.literal(true).optional().catch(undefined),
})
export type DeciderItem = z.infer<typeof DeciderItem>

/**
 * Before the Decider answers something big itself, others question its answer: a second opinion that does not see it,
 * questions from the side of the answer, against it and of the user, and a doubter that trusts no agent and checks the
 * claims itself. What they leave open goes to the user.
 */
export const DeciderCouncil = z.object({
  /** From another agent when the user allows it in the settings. `null` when it was not asked. */
  second: z
    .object({ accountId: Id, model: z.string(), answer: z.string().nullable(), agreed: z.boolean().nullable() })
    .nullable(),
  questions: z.array(
    z.object({
      by: z.enum(['advocate', 'opponent', 'user']),
      question: z.string(),
      answer: z.string(),
      /** Only the user can answer it. */
      open: z.boolean(),
      /** For the end of a turn: the thing it is about, from 1. */
      item: z.int().nullable(),
    }),
  ),
  /** What the doubter found of each claim, without having seen the answer. `holds` is `null` when it could not check. */
  checks: z.array(
    z.object({ claim: z.string(), holds: z.boolean().nullable(), how: z.string(), item: z.int().nullable() }),
  ),
  /** Why the council leaves it to the user. `null` when nothing is left open. */
  verdict: z.string().nullable(),
})
export type DeciderCouncil = z.infer<typeof DeciderCouncil>

/**
 * What the user taught the Decider with a 👎 and the answer they wanted, and why. It counts in one project, and the user
 * can make it forget. The Decider reads the newest ones each time it thinks.
 */
export const DeciderLesson = z.object({
  id: Id,
  /** `null`: in every project. */
  projectId: Id.nullable(),
  text: z.string(),
  /** The answer it came from. */
  runId: Id.nullable(),
  createdAt: z.int(),
})
export type DeciderLesson = z.infer<typeof DeciderLesson>

/** A kind of question that the Decider answers by itself, since it answered enough of them like the user. */
export const DeciderTopicState = z.object({
  topic: DeciderTopic,
  /** How often it answered like the user, of the times that could be told. */
  agreed: z.int(),
  total: z.int(),
  /** Since when it answers it by itself. `null` while it has not answered it by itself. */
  earnedAt: z.int().nullable(),
  /** The user wants to answer this kind again. */
  paused: z.boolean(),
})
export type DeciderTopicState = z.infer<typeof DeciderTopicState>

/** One time the Decider thought about a question. */
export const DeciderRun = z.object({
  id: Id,
  chatId: Id,
  turnId: Id,
  /** `question`: a question of an agent, which waits. `next`: what an agent asked or offered at the end of its turn. */
  kind: z.enum(['question', 'next']),
  decisionId: Id.nullable(),
  /** The mode it ran in. */
  mode: DeciderMode.exclude(['off']),
  /**
   * `thinking`; `decided`: it answered; `advised`: it left the answer to the user, with its own; `failed`: it found no
   * answer; `skipped`: it did not run, like over the limit of the day.
   */
  status: z.enum(['thinking', 'decided', 'advised', 'failed', 'skipped']),
  topic: DeciderTopic.nullable(),
  answer: z.string().nullable(),
  /** How sure it is, from 0 to 100. */
  confidence: z.int().min(0).max(100).nullable(),
  /** Why, in plain words. */
  reason: z.string().nullable(),
  /** Why it did not answer itself, or did not run. */
  leftToUser: z.string().nullable(),
  trace: DeciderTrace.nullable(),
  /** For `next`: each thing the agent asked or offered. `answer` is then what the Decider tells, or would tell, it. */
  items: z.array(DeciderItem).nullable(),
  /** Who questioned the answer before the Decider answered itself. `null` when it was not big enough for that. */
  council: DeciderCouncil.nullable(),
  /** The pull request of the task that it decided to merge, and what became of it. `null` when it merged nothing. */
  merge: DeciderMerge.nullable().default(null),
  /**
   * What the user said of it: `up`, it is what they would have chosen; `down`, it is not, with the answer they wanted
   * and why, which the Decider learns from. `null` until they say.
   */
  rating: z.enum(['up', 'down']).nullable(),
  wanted: z.string().nullable(),
  why: z.string().nullable(),
  ratedAt: z.int().nullable(),
  /** What the user answered, and whether it is the same. `agreed` is `null` when that cannot be told. */
  userAnswer: z.string().nullable(),
  agreed: z.boolean().nullable(),
  accountId: Id,
  model: z.string(),
  createdAt: z.int(),
  decidedAt: z.int().nullable(),
})
export type DeciderRun = z.infer<typeof DeciderRun>

/** Whether the Decider answered all that an agent asked at the end of its turn, and nothing of it was to be done then. */
export const isNotNow = ({ kind, mode, status, items }: DeciderRun): boolean =>
  kind === 'next' &&
  mode === 'on' &&
  status === 'advised' &&
  !!items?.length &&
  items.every(({ leftToUser, now }) => leftToUser === null && now === false)

/** The most that agents are told about how the user likes to work. */
export const MOST_PREFERENCES = 30

/** How the user likes to work, like "Say first what it means for users". It never allows an agent anything. */
export const Preference = z.object({
  id: Id,
  text: z.string(),
  /**
   * `noticed`: seen in one task, so it does not count yet. `active`: agents are told. `removed`: the user took it out,
   * and it is kept so that no agent learns it again.
   */
  status: z.enum(['noticed', 'active', 'removed']),
  /** What the user wrote that shows it, one for each task. */
  seen: z.array(z.object({ workspaceId: Id, quote: z.string(), at: z.int() })),
  /** Written or changed by the user. */
  byUser: z.boolean(),
  createdAt: z.int(),
  changedAt: z.int(),
})
export type Preference = z.infer<typeof Preference>

/**
 * Settings › Vecdo Bot: whether it is on, and its brakes, as the owner decided on 2026-12-19. Only the user changes
 * them, through a client: Vecdo Bot has no tool for it, nor has any other agent.
 */
export const BotSettings = z.object({
  /** Off until the user turns it on (`bot.switch`), which also makes its chat the first time. */
  on: z.boolean(),
  /**
   * The logins that it may use, which the user ticked: of those of Claude it works itself on the one with the most left,
   * and its tasks start, and move at a limit, only on these. The API keys have a list of their own (`keys`).
   */
  logins: z.array(Id).max(100),
  /**
   * The API keys that its tasks may use as far as their budget, which the user ticked, as the owner decided on
   * 2026-12-28. It never works on one itself, and it names one for a task only when the user wrote so in that turn: a
   * login always comes first. Only the user changes this, in Settings, and no words of theirs let the bot do it. Older
   * engines do not say it.
   */
  keys: z.array(Id).max(100).optional(),
  /**
   * Whether its tasks also go on with a ticked key by themselves, where no ticked login has anything left for them. Off
   * until the user turns it on, and like `keys` only they do.
   */
  keysAtLimit: z.boolean().optional(),
  /**
   * How many agents of its tasks work at once at most. Since 2027-01-01, as the owner asked, one that only waits does not
   * count: for the user, or for a command in the background that does nothing itself, like one that looks whether a check
   * on GitHub has ended. `null`, as Vecdo begins: no number, as the owner asked on 2026-12-26. Each starts when this
   * computer has room for it (`Lined`).
   */
  agents: z.int().min(1).max(30).nullable(),
  /** Percent of every login that is kept for the user: below it the bot and its tasks start nothing new there. */
  keep: z.int().min(0).max(90),
  /** How many tasks it starts in a day at most. `null`, as Vecdo begins: no number, as the owner asked on 2026-12-26. */
  tasksADay: z.int().min(1).max(500).nullable(),
  /**
   * Nothing limits how often it is woken, as the owner decided on 2026-12-23, so the engine always says `null` and reads
   * no number that was saved. Still here for windows and engines from before that, which expect it.
   */
  wakesADay: z.int().min(10).max(5_000).nullable(),
  /**
   * Whether it answers the questions of its tasks that can be undone, as the owner decided on 2026-12-19 (R1). Part of
   * turning it on, with a switch of its own that takes the answering away at once. Older engines do not say it, and one
   * that was turned on before it could answer does not answer until the user turns this on.
   */
  answers: z.boolean().optional(),
  /**
   * Whether it looks around by itself, as the owner asked on 2026-12-27: for what was left open in its tasks, and how a
   * merge and a release of theirs went. Missing is on, for who had Vecdo before too: it asks nothing more and may nothing
   * more by it. Off, it is still woken for what happens and for what it waits for.
   */
  looksAround: z.boolean().optional(),
  /**
   * With what it works itself, as the user chose it in its composer or its settings: one of the ticked logins of Claude,
   * an Opus of it, and how much it thinks. `null` or missing: the login with the most left and its newest Opus. It
   * counts from its next turn on. While nothing may start on it, like below what is kept, it works on the others, and
   * `VecdoBot.instead` says so.
   */
  worksOn: z
    .object({ accountId: Id, model: z.string().min(1).max(200), effort: Effort.nullable() })
    .nullable()
    .optional(),
})
export type BotSettings = z.infer<typeof BotSettings>

/** Whether Vecdo Bot looks around by itself while it is on (`BotSettings.looksAround`). */
export const looksAround = (settings: Pick<BotSettings, 'looksAround'> | null | undefined): boolean =>
  settings?.looksAround !== false

/** Whether Vecdo Bot itself may work with a model, as the owner decided on 2026-12-19: an Opus of Claude. */
export const isBotModel = ({ id, name }: Pick<Model, 'id' | 'name'>): boolean => /\bopus\b/i.test(`${id} ${name}`)

/** The efforts that Vecdo Bot can work with: without `ultracode`, whose many agents it cannot have. */
export const botEfforts = ({ efforts }: Pick<Model, 'efforts'>): Effort[] =>
  efforts.filter((effort) => effort !== 'ultracode')

export const BOT_DEFAULTS: BotSettings = {
  ...{ on: false, logins: [], agents: null, keep: 20, tasksADay: null, wakesADay: null },
}

/** The numbers that Vecdo began with before 0.1.10. Where nobody chose them, they count no more (`BotSettings.agents`). */
export const OLD_BRAKES = { agents: 6, tasksADay: 40 } as const

export const Settings = z.object({
  /**
   * Full permission, as the owner decided on 2026-12-25: agents work until they are done and no permission holds them up.
   * What Vecdo can keep first is kept and goes on with Undo, what nothing undoes is set aside for the user (`Aside`), and
   * the guards stay as they are. In every project but one that says otherwise (`Project.fullPermission`), and never in
   * This computer, where only its own word counts. `true` counts only with the signature of an app. `null`: nobody has
   * said anything about it yet, so agents ask until an app of the user opens and turns it on (`permission.begin`).
   * Questions about the work are no permissions, and stay. Older engines do not say it.
   */
  fullPermission: z.boolean().nullable().optional(),
  /**
   * That an app turned full permission on by itself after an update (`permission.begin`), when, and whether the user has
   * closed the notice of it (`told`). `asks`: the chats in which a permission waited for them then. They ask as before
   * until the user answers or writes there, or the turn ends, so that nothing runs that waited for a yes. `time`: how long
   * a question waits (`answerAfter`) came with it too, and goes with it again when the user turns it off. Gone once they
   * say themselves how it shall be. Only the engine changes it.
   */
  fullPermissionBegan: z
    .object({ at: z.number(), told: z.boolean(), asks: z.array(Id), time: z.boolean().optional() })
    .nullable()
    .optional(),
  /**
   * Full access for every project at once, and what stays the user's own however freely agents work (full-access.ts), as
   * the owner asked on 2026-12-29. `all` counts only with the signature of an app. Older engines do not say it.
   */
  fullAccess: FullAccess.optional(),
  /** When an account reaches its limit, go on with the account of the same family that has the most left. */
  autoSwitch: z.boolean(),
  /** After a turn that changed more than documentation and passed the checks, an agent in a clean session reviews it. */
  review: z.boolean(),
  /** When a limit stops a task, it goes on with the same login when the limit resets. Never with an API key. */
  goOnAtReset: z.boolean(),
  /** A task that a shutdown of the engine or the computer cut off goes on when the engine runs again. */
  goOnAfterRestart: z.boolean(),
  /** While agents work, or a task waits for a limit, the computer does not go to sleep by itself. */
  keepAwake: z.boolean(),
  /** Agents notice how the user likes to work, from what they write, and Vecdo remembers it for all of them. */
  learnPreferences: z.boolean(),
  /**
   * A chat that split off tasks is told when one of them finishes, asks or fails: Vecdo wakes it once for all that
   * happened meanwhile, with its own account and model, with an API key only as far as its budget (`Woke`). On at first,
   * as the owner chose on 2026-12-19. Older engines do not say it.
   */
  wakeLeads: z.boolean().optional(),
  /**
   * Tasks that are finished (`FinishedTask`) and that nobody used for three days are archived by themselves, as the owner
   * chose on 2026-12-17. Off until the user turns it on. Older engines do not say it.
   */
  cleanUpFinished: z.boolean().optional(),
  /** The skills of Vecdo and of the user's other agents that the user turned off, by name. */
  skillsOff: z.array(z.string().min(1)).max(1_000),
  /**
   * Who reviews. `null`: the account and the model of the agent that did the work. Another agent reviews better, but it
   * is only used when the user has chosen it.
   */
  reviewer: z.object({ accountId: Id, model: z.string().min(1) }).nullable(),
  /** The program of an agent that the user has chosen, instead of the one Vecdo finds. */
  cliPaths: z.partialRecord(Family, z.string().min(1)),
  /** Whether Vecdo updates supported native CLIs while they are idle. */
  cliAutoUpdate: z.boolean().optional(),
  /**
   * Whether Claude Code may send Anthropic how it is used and its own errors, as it does by itself: on at first, as the
   * owner decided on 2027-01-01. Off, every Claude Code that Vecdo starts from then on is told not to, for each account.
   * Nothing else that goes to Anthropic changes by it, and no other agent. Older engines do not say it, and turn nothing
   * off.
   */
  claudeTelemetry: z.boolean().optional(),
  /** The desktop setup was finished, with Start, which needs an account. Before 0.1.11 it ended without one too. */
  cliSetupDone: z.boolean().optional(),
  /**
   * Whether agents ask before `push`ing to other branches, merging or deploying, before they `publish` something, and
   * before they push their own `branch` or open a pull request for it, which can be undone and is not asked at first.
   * Deleting files, data or git history and spending money are always asked.
   */
  askBefore: z.object({
    push: z.boolean(),
    publish: z.boolean(),
    branch: z.boolean(),
    /**
     * Before a git command that takes history away of which the engine itself made a backup and proved it, as the owner
     * decided on 2026-12-19: off at first, so that it goes on without a question, with Undo. Never the main branch,
     * release branches or tags, and never files. Older engines do not say it, and a client that does not say it leaves
     * it as it is.
     */
    backedUp: z.boolean().optional(),
    /**
     * Before a script or a program that Vecdo cannot read first, and of which nothing that it can read is asked, as the
     * owner decided on 2026-12-23: off at first, so that it runs in the data guard without a question and the chat lists
     * it at the end of the turn (`unread.ran`), and with Full access is asked once for each task. On: asked every time.
     * Never what comes in from elsewhere to run, like curl … | sh. Older engines do not say it, and a client that does not
     * say it leaves it as it is.
     */
    unread: z.boolean().optional(),
  }),
  /**
   * After how many minutes an unanswered question of an agent is answered with the option it recommends. `null`: never.
   * Never for a permission.
   */
  answerAfter: z.int().min(1).max(1440).nullable(),
  /**
   * For each agent the login, model and effort of the last message, so that a client starts with them again. Only
   * logins: a key costs money, so it is chosen anew each time. The engine keeps it.
   */
  lastUsed: z.partialRecord(
    Family,
    z.object({ accountId: Id, model: z.string(), effort: Effort.nullable(), at: z.int() }),
  ),
  /** The order of the model menu, by `modelKey`. It gives the shortcuts, and never makes Vecdo choose a model. */
  modelOrder: z.array(z.string().min(1).max(200)).max(500),
  /**
   * The models the menu shows, by `modelKey`, in this order, at most 5; the others are under "More models". Empty: all of
   * them, in `modelOrder`.
   */
  menuModels: z.array(z.string().min(1).max(200)).max(MENU_MODELS),
  /**
   * The login that new tasks of the user start with, as they set it in Settings › Accounts or with a card of Vecdo Bot.
   * While it cannot be used or has nothing left, `startWith` finds another. Never an API key, which costs money. `null`:
   * that of their last message. Older engines do not say it.
   */
  startsOn: Id.nullable().optional(),
  /** "Model for new tasks" of each agent. Without one, the default model of the CLI. */
  defaults: z.partialRecord(Family, z.object({ model: z.string().min(1).max(200), effort: Effort.nullable() })),
  /**
   * The model and effort of the tasks that an agent splits off from its own, for each agent. Without one, those of the
   * task that splits them off.
   */
  splitDefaults: z.partialRecord(Family, z.object({ model: z.string().min(1).max(200), effort: Effort.nullable() })),
  decider: DeciderSettings,
  /** Vecdo Bot. Older engines have none and do not say it. */
  vecdoBot: BotSettings.optional(),
  /** Speaking to Vecdo. Older engines cannot listen and do not say it. */
  voice: VoiceSettings.optional(),
  /** Whether Vecdo opens Docker by itself, and closes it again. Older engines do neither and do not say it. */
  docker: DockerSettings.optional(),
  /** Whether Vecdo ends by itself what tasks left running. Older engines do not and do not say it. */
  leftRunning: LeftSettings.optional(),
})
export type Settings = z.infer<typeof Settings>

/**
 * A folder on this computer that tasks work on: a git repository, or a folder without git (`git: false`). Vecdo keeps the
 * history of such a folder outside it, and its tasks work in copies until their changes are put into the folder. One
 * project can be This computer (`computer`), for chats about no folder.
 */
export const Project = z.object({
  id: Id,
  name: z.string(),
  path: z.string(),
  git: z.boolean(),
  /** The branch the folder is on now. `null` for a folder without git, and for one that is on no branch. */
  branch: z.string().nullable(),
  /** When a task of it was last made or got a message, for "Recent". `null` before the first. */
  usedAt: z.int().nullable(),
  createdAt: z.int(),
  /**
   * The other repositories of the same product, like the backend of an app, as whole paths. Agents in its tasks are told
   * where they are and may read them.
   */
  repositories: z.array(z.string()),
  /** Since when the sidebar leaves it out (`project.hide`). Its tasks go on, and their questions still come. */
  hiddenAt: z.int().nullable(),
  /** How freely its agents work, see `ProjectAccess`: by itself, or because every project has it (`FullAccess.all`). */
  access: ProjectAccess,
  /**
   * The user chose the data guard for it themselves, so it is left out when every project gets Full access. Older engines
   * do not say it.
   */
  keptGuarded: z.boolean().optional(),
  /**
   * Full permission in this project alone (`project.fullPermission`). `null`: as in the settings
   * (`Settings.fullPermission`), but off in This computer. Older engines do not say it.
   */
  fullPermission: z.boolean().nullable().optional(),
  /**
   * This computer (`project.computer`), as the owner asked on 2026-12-10: the place for chats about no folder, about
   * anything and about this computer itself. Its folder is Vecdo's own, without git, and each chat works in a copy of it,
   * a place for the agent's own scripts and reports. It has no branches, no checks and no reviews. Older engines do not
   * say it.
   */
  computer: z.boolean().default(false),
  /**
   * Since when the user has handed the whole project to Vecdo Bot (`bot.handProject`), which leads its tasks and those
   * that begin in it later, but not what the user keeps of them (`Workspace.keptAt`). Older engines do not say it.
   */
  handedAt: z.int().nullable().optional(),
  /** Until when, `null`: until the user takes it back. */
  handedUntil: z.int().nullable().optional(),
  /** Whether its documents are brought up to date with what its tasks change (`project.docs`). Older engines do not say it. */
  docs: DocsSetting.optional().catch(undefined),
})
export type Project = z.infer<typeof Project>

/** The name and the address of the user that git writes beside each version. */
export const GitAuthor = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^<>\p{Cc}]+$/u),
  email: z
    .string()
    .trim()
    .max(200)
    .regex(/^[^\s<>@]+@[^\s<>@]+$/),
})
export type GitAuthor = z.infer<typeof GitAuthor>

/** A folder in one that `folder.look` looked at. */
export const FolderInside = z.object({
  name: z.string(),
  path: z.string(),
  /** It has git. */
  git: z.boolean(),
  /** There is code in it, or it is a page. */
  hasCode: z.boolean(),
  /** When something at its top last changed. */
  changedAt: z.int(),
})
export type FolderInside = z.infer<typeof FolderInside>

/** What a folder is that the user chose for their work, before it is a project. */
export const LookedFolder = z.object({
  /** Its whole path as the disk has it. Of a folder in a repository, that of the repository, which is the project then. */
  path: z.string(),
  name: z.string(),
  /** Why Vecdo takes it for no project, as the end of a sentence. `null` when it may be one. */
  closed: z.string().nullable(),
  /**
   * It is no folder of one project: `all`, like the home folder, which is never taken as a whole, or `many`, a place for
   * many things like Downloads, where one of the folders in it is meant most of the time.
   */
  holds: z.enum(['all', 'many']).nullable(),
  git: z.boolean(),
  hasCode: z.boolean(),
  empty: z.boolean(),
  /** The folders in it, those with git or code first, then the last changed, and how many more there are. */
  folders: z.array(FolderInside),
  more: z.int(),
})
export type LookedFolder = z.infer<typeof LookedFolder>

/**
 * Whether GitHub is connected, with the sign-in of the GitHub CLI, `gh`, which keeps it: Vecdo never sees it. And how far
 * connecting it is, which one window begins and every window sees.
 */
export const GithubState = z.object({
  /** Who is signed in there, `null` when nobody is. */
  name: z.string().nullable(),
  /** The GitHub CLI: `there`, it `comes` once the user connects GitHub, or it is `missing` and Vecdo has none for this system. */
  tool: z.enum(['there', 'comes', 'missing']),
  /**
   * Vecdo `gets` the GitHub CLI (`part`, from 0 to 1), it `begins` the sign-in, or it `waits` for the user, who enters the
   * code of `github.code`. For how many milliseconds.
   */
  connecting: z
    .object({ step: z.enum(['gets', 'begins', 'waits']), ms: z.number(), part: z.number().nullable() })
    .nullable(),
  /** Why nobody knows who is signed in, like without the internet. */
  problem: z.string().nullable(),
})
export type GithubState = z.infer<typeof GithubState>

/** A repository that the user's GitHub account can reach, to clone. */
export const GithubRepo = z.object({
  /** Like "me/shop". */
  name: z.string(),
  private: z.boolean(),
  /** When it was last pushed to, for the newest first. */
  pushedAt: z.int(),
  /** The address to clone it from. */
  url: z.string(),
  description: z.string().nullable(),
})
export type GithubRepo = z.infer<typeof GithubRepo>

/** A local branch of a repository, for the menu of branches. */
export const ProjectBranch = z.object({
  name: z.string(),
  /** The branch the folder of the project is on. */
  current: z.boolean(),
  /** The time of its last commit. */
  updatedAt: z.int(),
  /** The folder that has it checked out, `null` when none has. Git lets only one folder have a branch. */
  checkedOutIn: z.string().nullable(),
  /** The task whose folder has it, like a branch that Vecdo made for a task. */
  workspaceId: Id.nullable(),
  /**
   * All its work is in the main branch of the repository, origin's when there is one, like after its pull request was
   * merged: it can go without losing anything. Never the main branch itself. Also a branch that was deleted on origin,
   * when main has everything it changes, like after a merge that squashed its commits into one.
   */
  merged: z.boolean(),
  /**
   * Its copy on origin that it is compared with, like "origin/main": the branch it tracks there, else the one of the
   * same name. `null` when origin has none. The defaults are for an engine of before.
   */
  remote: z.string().nullable().default(null),
  /** Commits of `remote` that it does not have, as far as the last fetch knows. */
  behind: z.int().nonnegative().default(0),
  /** Its commits that are on no branch of origin: not pushed. */
  ahead: z.int().nonnegative().default(0),
  /**
   * While it is `behind`, whether Sync brings it forward: `ready`. Else why Sync leaves it: `apart`, it has commits that
   * `remote` does not have, so only a merge brings them together; `changed`, its folder has changes that are not
   * committed; `working`, its task works or waits for an answer; `elsewhere`, a folder that is not Vecdo's has it.
   * `null` while it is not behind.
   */
  catchUp: z.enum(['ready', 'apart', 'changed', 'working', 'elsewhere']).nullable().default(null),
})
export type ProjectBranch = z.infer<typeof ProjectBranch>

/**
 * What Vecdo knows about the branches of a repository on its server, origin, for the menu of branches. Nothing is ever
 * fetched on a timer: when the menu opens, and with Sync.
 */
export const BranchSync = z.object({
  /** The name of the server, like "GitHub", from the address of origin. `null` without origin: nothing to sync. */
  server: z.string().nullable(),
  /** When Vecdo last fetched all branches from it, `null` when it has not since the engine started. */
  at: z.int().nullable(),
  /** A fetch runs now. */
  running: z.boolean(),
  /**
   * Why the last fetch failed: `login`, git needs a sign-in, which Vecdo never asks for; `offline`, the server could not
   * be reached in time; `failed`, something else. `null` when it worked.
   */
  problem: z.enum(['login', 'offline', 'failed']).nullable(),
  /** What git said about the problem, a line. */
  said: z.string().nullable(),
})
export type BranchSync = z.infer<typeof BranchSync>

/** The local branches of a repository, newest first, with what Vecdo knows about its server. */
export const BranchList = z.object({
  branches: z.array(ProjectBranch),
  /** The main branch, which tasks go into, like "main". `null` without one. */
  main: z.string().nullable(),
  sync: BranchSync,
})
export type BranchList = z.infer<typeof BranchList>

/**
 * What Sync did: the branches it brought forward, with how many commits each got, and those it could not, with what git
 * said. The rest it left as they were.
 */
export const BranchSyncResult = BranchList.extend({
  updated: z.array(z.object({ name: z.string(), commits: z.int().nonnegative() })),
  failed: z.array(z.object({ name: z.string(), said: z.string() })),
})
export type BranchSyncResult = z.infer<typeof BranchSyncResult>

/**
 * How far the main branch has gone on without a folder of a task: commits of it that the task does not have yet. `titles`:
 * what came to main meanwhile, the newest first and at most 10, one for each commit along main, a merge of a pull request
 * by the title of the pull request, or by its branch where its message has none; `more` of them are not listed. A merge
 * of what the task has already, like its own pull request, is in neither. Both are missing from engines of before.
 */
export const Behind = z.object({
  branch: z.string(),
  commits: z.int().nonnegative(),
  titles: z.array(z.string()).optional(),
  more: z.int().nonnegative().optional(),
})
export type Behind = z.infer<typeof Behind>

/**
 * What bringing the main branch into a task did: `updated`, merged by git; `nothing`, the task had it already; `agent`,
 * nothing touched, because main changes the same lines or files that are not committed in the task, named in `files`:
 * the agent should merge it.
 */
export const UpdateFromMain = z.object({
  state: z.enum(['updated', 'nothing', 'agent']),
  branch: z.string(),
  commits: z.int().nonnegative(),
  files: z.array(z.string()),
})
export type UpdateFromMain = z.infer<typeof UpdateFromMain>

/** What switching a folder to another branch does, worked out before it is done. */
export const BranchSwitch = z.object({
  /** Whether it can be switched now. */
  canSwitch: z.boolean(),
  /** What happens, or why it cannot be switched, a sentence each. */
  consequences: z.array(z.string()),
})
export type BranchSwitch = z.infer<typeof BranchSwitch>

/** The folder of a project, or of a task. */
const SwitchTarget = z
  .object({ projectId: Id.optional(), workspaceId: Id.optional(), branch: BranchName })
  .refine(({ projectId, workspaceId }) => Boolean(projectId) !== Boolean(workspaceId), 'Name a project or a task')

/**
 * Another repository of the product that a task may change too, one of the `repositories` of its project. The task has a
 * folder and a branch of its own there, like in the repository of its project.
 */
export const TaskRepository = z.object({
  /** The repository, as in `Project.repositories`. */
  repository: z.string(),
  /** The task's folder of it. */
  path: z.string(),
  branch: z.string(),
  /** The commit it started from. */
  base: z.string(),
})
export type TaskRepository = z.infer<typeof TaskRepository>

/**
 * Who manages the tasks that a main chat split off while Vecdo Bot leads all of them: the main chat itself, which hears
 * of each and is there first, or Vecdo Bot directly. Never both, so that no task gets two orders against each other.
 */
export const Manages = z.enum(['main', 'bot'])
export type Manages = z.infer<typeof Manages>

/** A folder with its own branch of a project, so that tasks do not touch each other's files. */
export const Workspace = z.object({
  id: Id,
  projectId: Id,
  /**
   * How the task is called: like its first chat, which is the name that the user sees everywhere, in one line of plain
   * words. Agents hear this one, so that they and the user mean the same task by it.
   */
  name: z.string(),
  /** How it was called when it was made, where that is another name, for whoever looks for it by that. */
  formerName: z.string().optional(),
  branch: z.string(),
  path: z.string(),
  /** The commit it started from. `null` for workspaces of older versions. */
  base: z.string().nullable(),
  /**
   * A copy of a folder without git, from Vecdo's own history of it: `workspace.apply` puts its changes into the folder.
   * It stays one when the folder gets git later.
   */
  copy: z.boolean(),
  /** The other repositories of the project that the task may change too, in the order they were added. */
  repositories: z.array(TaskRepository),
  /**
   * The main chat that split this task off, from which its questions, messages, plans and designs are managed too.
   * `null` for a task of its own. A task that such a task starts belongs to the same main chat.
   */
  leadChatId: Id.nullable(),
  /**
   * Since when the user has handed it to Vecdo Bot (`bot.hand`), which leads it and the tasks that it split off. Its own
   * main chat stays. Nothing from an engine that does not know it.
   */
  handedAt: z.int().nullable().optional(),
  /** Until when, `null`: until the user takes it back. */
  handedUntil: z.int().nullable().optional(),
  /**
   * Since when the user keeps it for themselves, with what it splits off, although Vecdo Bot leads its project or its
   * main chat: they took back this one alone, or handed it over only until then (`handedUntil`), up to which it is the
   * bot's. Handing it over without an end ends that, and so does handing over its project anew.
   */
  keptAt: z.int().nullable().optional(),
  /**
   * Who was chosen to manage the tasks of this main chat, by whom and when: what the user chose stands, and Vecdo Bot
   * does not change it. `null`: nobody chose, so the main chat does. It counts only while Vecdo Bot leads this chat.
   */
  manager: z
    .object({ who: Manages, by: z.enum(['user', 'bot']), at: z.int() })
    .nullable()
    .optional(),
  /** The automation that started this task as one of its runs, `null` for a task of the user. */
  automationId: Id.nullable(),
  createdAt: z.int(),
  /**
   * Since when it is archived (`workspace.archive`): out of the sidebar and its folders removed, with its chats, its
   * branches and what was not committed kept, until `workspace.restore`. `null` while it is in use.
   */
  archivedAt: z.int().nullable(),
  /**
   * Since when the lists leave it out, as the user asked (`workspace.hide`): nothing of it stops, moves or goes, and what
   * needs them in it after that still comes up (`isOutOfSight`). `null` while they show it. Nothing from an engine that
   * does not know it.
   */
  hiddenAt: z.int().nullable().optional(),
  /** Whether it needed the user when they hid it, or a problem had stopped it: they knew, so only what is newer comes up. */
  hiddenNeeds: z.boolean().optional(),
})
export type Workspace = z.infer<typeof Workspace>

/** How a task was hidden, for an Undo to give back: since when, `null` not at all, and what the user knew of it then. */
export const WasHidden = z.object({
  workspaceId: Id,
  hiddenAt: Workspace.shape.hiddenAt.unwrap(),
  hiddenNeeds: Workspace.shape.hiddenNeeds,
})
export type WasHidden = z.infer<typeof WasHidden>

/**
 * When an automation runs: days of the week, 0 = Sunday to 6 = Saturday, and times of the day, "HH:MM" in 24 hours, in the
 * time of the computer that runs the engine.
 */
export const Schedule = z.object({
  days: z
    .array(z.int().min(0).max(6))
    .min(1, 'Choose at least one day')
    .max(7)
    .refine((days) => new Set(days).size === days.length, 'Each day once'),
  times: z
    .array(z.string().regex(TIME_OF_DAY, 'A time like 09:00'))
    .min(1, 'Choose at least one time')
    .max(24)
    .refine((times) => new Set(times).size === times.length, 'Each time once'),
})
export type Schedule = z.infer<typeof Schedule>

/**
 * One time an automation ran, or was due and did not. `started`: its task works or has worked, `skipped`: it did not
 * start, because the run before still worked or waited, `failed`: it could not start, `reason` says why, `starting`: a
 * moment while its task is made.
 */
export const AutomationRun = z.object({
  id: Id,
  automationId: Id,
  /** Its agent found nothing to do or report, and said so with the tool `nothing_new`: the run was archived at once. */
  nothing: z.boolean(),
  /** The time of the schedule it was for. `null` for "Run now". */
  dueAt: z.int().nullable(),
  status: z.enum(['starting', 'started', 'skipped', 'failed']),
  reason: z.string().nullable(),
  /** Its task. */
  workspaceId: Id.nullable(),
  chatId: Id.nullable(),
  /** When it started, or was skipped: later than `dueAt` when the computer slept or the engine did not run then. */
  createdAt: z.int(),
  /** What started a run of an automation that waits for something to happen, like "Check “test” failed on main". */
  news: z.array(News),
})
export type AutomationRun = z.infer<typeof AutomationRun>

/**
 * What happens in a service that an automation can wait for, which the engine asks the MCP server of the service about,
 * with one tool that only reads: a new error in Sentry, an issue in Linear that is assigned to the user or gets a label,
 * new mail in Gmail, an event of Google Calendar that starts soon.
 */
export const ServiceEvent = z.enum([
  'sentryNewIssue',
  'linearAssigned',
  'linearLabeled',
  'gmailNewMail',
  'calendarSoon',
])
export type ServiceEvent = z.infer<typeof ServiceEvent>

/** What happens in GitHub that an automation can wait for. */
export const GithubEvent = z.enum(['checkFailed', 'reviewRequested', 'myPullRequests', 'issueLabeled', 'issueOpened'])
export type GithubEvent = z.infer<typeof GithubEvent>

/**
 * What starts the runs of an automation, as the owner decided on 2026-12-09 (1B): its times, or something that happens,
 * which the engine looks for every 15 minutes while the computer is awake, without an agent: in GitHub through its CLI,
 * in the repository of the project, or in a folder. A run starts only when there is something new, with all of it.
 */
export const AutomationTrigger = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('schedule') }),
  z.object({
    kind: z.literal('github'),
    event: GithubEvent,
    /** `checkFailed`: the branch, `null` for the main branch. */
    branch: z.string().min(1).max(255).nullable(),
    /** `issueLabeled`: the label. */
    label: z.string().min(1).max(100).nullable(),
  }),
  z.object({
    kind: z.literal('folder'),
    /** The folder whose files are watched, also those in its folders. `null`: the folder of the project. */
    path: z.string().min(1).nullable(),
  }),
  z.object({
    kind: z.literal('service'),
    /** The MCP server of Settings › MCP and skills that the engine asks, with one of its tools that only read. */
    serverId: Id,
    event: ServiceEvent,
    /** Where, by the event: a Sentry project like "acme/shop-web", a Linear team or label, a Gmail search. */
    where: z.string().trim().min(1).max(300).nullable(),
  }),
])
export type AutomationTrigger = z.infer<typeof AutomationTrigger>

/**
 * What the runs of an automation may do, as the owner decided on 2026-12-09 (2A). `report`: only read; tools and commands
 * that change something are refused, and its answer is the report. `ask`: like any task, it asks before what changes
 * something. `code`: it changes code on the one branch of the automation, with one draft pull request that each run
 * updates until it is merged.
 */
export const AutomationMode = z.enum(['report', 'ask', 'code'])
export type AutomationMode = z.infer<typeof AutomationMode>

/**
 * A task that Vecdo starts by itself at the times of its schedule, as the owner decided on 2026-12-09: each run is a new
 * task with the same words, account, model and place, which asks before it pushes, merges or deploys, like any task.
 * Only logins run it, never an API key.
 */
export const Automation = z.object({
  id: Id,
  projectId: Id,
  name: z.string(),
  /** What each run is asked to do. */
  prompt: z.string(),
  /** Its times, when its trigger is `schedule`. */
  schedule: Schedule,
  trigger: AutomationTrigger,
  mode: AutomationMode,
  /** The branch each run starts from, as in `workspace.create`. `null`: the branch the project is on. */
  from: z.string().nullable(),
  /**
   * The one branch of the automation for changing code, like `vecdo/auto/dependency-check`, given the first time it may
   * change code: each run of `code` goes on with it until it is merged, then starts it again from the newest `from`.
   * `null` until then, and without git.
   */
  branch: z.string().nullable(),
  /** Other repositories of the project that each run may change too. */
  repositories: z.array(z.string()),
  accountId: Id,
  model: z.string(),
  effort: Effort.nullable(),
  /** Whether its times start runs. "Run now" works also while it is off. */
  on: z.boolean(),
  /** Why Vecdo turned it off itself, like a run that could not start because its account was removed. */
  stopped: z.string().nullable(),
  /** Since when its times count: when it was made, turned on, or its times changed. Earlier ones are not run. */
  since: z.int(),
  createdAt: z.int(),
  /** Its newest run. */
  lastRun: AutomationRun.nullable(),
  /**
   * Since when Vecdo cannot look for what this waits for, like without the internet, and not there while it can. It tries
   * again with each look, and finds then what came meanwhile.
   */
  blindSince: z.int().optional().catch(undefined),
})
export type Automation = z.infer<typeof Automation>

/** What a task takes on the disk, for the page of the storage. */
export const TaskStorage = z.object({
  workspaceId: Id,
  /** Its folders, with what was installed and built in them. */
  bytes: z.int(),
  /** Of that, what git ignores and an install or a build makes again, like node_modules, .next or dist. */
  built: z.int(),
  /** It works or waits for the user now, so nothing of it is cleaned. */
  busy: z.boolean(),
})
export type TaskStorage = z.infer<typeof TaskStorage>

/** What a project takes on the disk besides its own folder, which is the user's. */
export const ProjectStorage = z.object({
  projectId: Id,
  /** Its tasks that have folders, the biggest first. Archived ones have none. */
  tasks: z.array(TaskStorage),
  /** Copies of its history and files before every turn, for Undo. */
  backups: z.int(),
  /** Vecdo's own history of a folder without git. */
  history: z.int(),
  /** Of both, what is in them a second time, which `backups` of `storage.clean` frees. Older engines do not say it. */
  doubled: z.int().optional(),
})
export type ProjectStorage = z.infer<typeof ProjectStorage>

/** What Vecdo's own folder takes on the disk, measured when it is asked for. */
export const Storage = z.object({
  /** Where Vecdo keeps its data, like ~/vecdo. */
  folder: z.string(),
  bytes: z.int(),
  /** What is free on that disk. `null` when the system does not say. */
  free: z.int().nullable(),
  projects: z.array(ProjectStorage),
  /** The files of messages and those that agents showed. */
  attachments: z.int(),
  database: z.int(),
  /** Copies of the database, like those made before an update, which Vecdo does not read. */
  copies: z.int(),
  /** What agents said in each turn, for finding problems. */
  logs: z.int(),
  /** Of that, the logs older than a week. */
  oldLogs: z.int(),
  /** What Vecdo kept before commands took it away, for Undo (`backup.list`). Older engines do not say it. */
  kept: z.int().optional(),
  /** The rest, like the folders of accounts, the conversations of the CLIs, skills and MCP servers. */
  other: z.int(),
  /** The finished tasks that stayed when Vecdo last cleaned up by itself, with why. Older engines do not say it. */
  stayed: z.array(z.object({ workspaceId: Id, why: z.string() })).optional(),
  measuredAt: z.int(),
})
export type Storage = z.infer<typeof Storage>

/**
 * A task that could be cleaned up, which archives it (`workspace.archive`), with what the engine found in its folders:
 * from git and the disk, never from what an agent says.
 */
export const FinishedTask = z.object({
  workspaceId: Id,
  /** What its folders take on the disk. */
  bytes: z.int(),
  /**
   * It is done, with nothing open in it (`TaskState`), and nothing is missed when its folders go: all it did is in the main
   * branch, or in the folder it works on.
   */
  finished: z.boolean(),
  /** What is open in it, in a few words, like "checks run on #12". Missing for nothing, and from older engines. */
  open: z.string().optional(),
  /** It did something at all. A task that did nothing counts as finished after a few days. */
  changed: z.boolean(),
  /** Its commits whose work is not in the main branch. They stay on its branch. */
  commits: z.int(),
  /** The files it changed without a commit, which are kept too and come back with it. */
  files: z.int(),
  /** What only its folders have and what goes for good, like `.env` or `data/`, see `TaskLosses.names`. */
  onlyHere: z.array(z.string()),
  /** A program runs in one of its terminals, which would end. */
  terminal: z.boolean(),
  /** Its last turn failed or was cut off, so it may not be done. */
  cutOff: z.boolean(),
  /** How many tasks that it split off are still there, which are managed from its main chat. */
  leads: z.int(),
  /** Git or the disk could not be read, so nothing is known. */
  unknown: z.boolean(),
  /** When it was last used. */
  usedAt: z.int(),
})
export type FinishedTask = z.infer<typeof FinishedTask>

/** What goes for good when a task is archived, because only its folders have it (`workspace.losses`). */
export const TaskLosses = z.object({
  workspaceId: Id,
  /**
   * What git ignores there and nothing makes again, like `.env` or `data/`, and each repository of its own in them, like
   * one that an agent cloned or a submodule: names, and never what is in them.
   */
  names: z.array(z.string()),
  /** `false` when one of its folders could not be read, so that nobody takes no names for no files. */
  known: z.boolean(),
})
export type TaskLosses = z.infer<typeof TaskLosses>

/** So many tasks fit into one request that takes folders away, makes them again or reads all of them. */
export const MANY_FOLDERS = 100

/** A task that a request for many left as it is, like `workspace.archiveMany`. The others went on without it. */
export const LeftAsItIs = z.object({
  workspaceId: Id,
  /** Why, as sentences without the name of the task, so that the same reason is the same for each. */
  why: z.string(),
  /**
   * What the user can say about it. `open`: something in it is not done. `loses`: files would go for good, which `losses`
   * names. `changed`: it is not as they saw it any more. Without it only something else helps, like to stop it first.
   */
  for: z.enum(['open', 'loses', 'changed']).optional(),
  losses: TaskLosses.optional(),
})
export type LeftAsItIs = z.infer<typeof LeftAsItIs>

/** What a request for many tasks did: those that are now as it asked, also when they were before, and the others. */
export const DoneToMany = z.object({ done: z.array(Id), left: z.array(LeftAsItIs) })
export type DoneToMany = z.infer<typeof DoneToMany>

/** What goes for good when a task is deleted now, and what becomes of its branches (`workspace.look`). */
export const TaskLook = z.object({
  workspaceId: Id,
  /** Its files that no commit has, or in a copy of a folder without git, those that the folder does not have like it. */
  files: z.int(),
  /** What of its folders has no copy anywhere, see `TaskLosses.names`. */
  onlyHere: z.array(z.string()),
  /** Its commits that no branch, no tag and no server has, and whose work is not in the main branch either. */
  commits: z.int(),
  /**
   * What becomes of its branches. `stays`: with commits that are merged nowhere, or because it is the user's own.
   * `pushed`: it goes here, and its server has all of its commits. `goes`: nothing is lost by it. `commits`: how many of
   * its commits have work that is not in the main branch.
   */
  branches: z.array(z.object({ name: z.string(), becomes: z.enum(['stays', 'pushed', 'goes']), commits: z.int() })),
  /** `false` when not all of it could be read, so that nobody takes what was found for all that there is. */
  known: z.boolean(),
  /**
   * How it was found, which `workspace.deleteMany` takes, so that nothing goes but what was looked at: which files and
   * commits, and the last turn. Not what is in each file, because a program that writes its log there would keep the task
   * for ever.
   */
  mark: z.string(),
})
export type TaskLook = z.infer<typeof TaskLook>

/** Who did the work in the usage: the logins of an agent, or the API keys, which cost money. */
export const UsageGroup = z.enum(['claude', 'codex', 'antigravity', 'echo', 'key'])
export type UsageGroup = z.infer<typeof UsageGroup>

/** The group of an account in the usage. */
export const usageGroup = (account: Pick<Account, 'family' | 'kind'>): UsageGroup =>
  account.kind === 'key' ? 'key' : account.family

/** What agents did in a period, or in a project, a task, an account or with a model. */
export const UsageAmount = z.object({
  /**
   * Seconds that agents worked, by agent or API keys: in turns, in reviews and as the Decider, without the time they
   * waited for the user and for the checks.
   */
  seconds: z.partialRecord(UsageGroup, z.number().min(0)),
  /**
   * US dollars by agent or API keys. For the logins of an agent: what their work would cost at API prices, as their CLI
   * estimates it, where it says. For `key`: what the keys were charged.
   */
  dollars: z.partialRecord(UsageGroup, z.number().min(0)),
  /** The turns of tasks, without reviews and the Decider. */
  turns: z.int().min(0),
  /** As the CLIs said them, where they say them. */
  tokens: Tokens,
})
export type UsageAmount = z.infer<typeof UsageAmount>

/** How often and how long something ran. */
export const UsageCount = z.object({ count: z.int().min(0), seconds: z.number().min(0) })

export const UsageTask = z.object({
  workspaceId: Id,
  /** The title of its first chat. */
  title: z.string(),
  /** The accounts that worked on it, the most first. */
  accountIds: z.array(Id),
  amount: UsageAmount,
})
export type UsageTask = z.infer<typeof UsageTask>

export const UsageProject = z.object({
  projectId: Id,
  name: z.string(),
  git: z.boolean(),
  /** This computer. Older engines do not say it. */
  computer: z.boolean().default(false),
  amount: UsageAmount,
  /** The most first. */
  tasks: z.array(UsageTask),
})
export type UsageProject = z.infer<typeof UsageProject>

/** What `usage.get` answers. Projects, accounts and models come the most first, by time and then by dollars. */
export const Usage = z.object({
  /** One for each column between the edges that were asked for. */
  columns: z.array(UsageAmount),
  /** All columns together. */
  total: UsageAmount,
  /** Of the total, what reviewers and the Decider did. */
  reviews: UsageCount,
  decider: UsageCount,
  projects: z.array(UsageProject),
  /** Also removed accounts, which still did the work. */
  accounts: z.array(
    z.object({ accountId: Id, label: z.string(), family: Family, kind: z.enum(['login', 'key']), amount: UsageAmount }),
  ),
  models: z.array(z.object({ family: Family, model: z.string(), amount: UsageAmount })),
})
export type Usage = z.infer<typeof Usage>

/** What a CLI said about one limit of an account at a check. */
export const LimitCheck = z.object({
  at: z.int(),
  period: LimitWindow.shape.period,
  model: z.string().nullable(),
  usedPercent: z.number().min(0),
  resetsAt: z.int().nullable(),
  minutes: z.int().positive().nullable(),
})
export type LimitCheck = z.infer<typeof LimitCheck>

/** What `storage.clean` frees, each without losing work. */
export const StorageClean = z.enum(['built', 'copies', 'logs', 'backups', 'unused'])
export type StorageClean = z.infer<typeof StorageClean>

/**
 * Backups and a history that `storage.clean` left as they were, although they keep something twice. `works`: tasks work
 * there or wait for the user. `held`: another program has a file of them open. `damaged`: git found a damaged file in
 * them. `failed`: something else kept Vecdo from proving that nothing is lost.
 */
export const StorageLeft = z.object({
  /** `null` for another repository that tasks change, which is no project. */
  projectId: Id.nullable(),
  why: z.enum(['works', 'held', 'damaged', 'failed']),
  /** The tasks that work or wait, for `works`. */
  workspaceIds: z.array(Id),
})
export type StorageLeft = z.infer<typeof StorageLeft>

/** What the user calls a task: the name of its branch, without the `vecdo/` of the branches that Vecdo makes. */
export const taskName = (workspace: Workspace) => workspace.branch.replace(/^vecdo\//, '')

/** What putting a task into its folder, or taking it out again, has done. */
export const Applied = z.object({
  written: z.array(z.string()),
  removed: z.array(z.string()),
  /** Changed in the folder as well. Nothing was written while there is one. */
  conflicts: z.array(z.string()),
  /**
   * What could not be written or removed, with why. It is in the folder as it was, unless `why` says where it is now.
   * Only when there is one.
   */
  failed: z.array(z.object({ path: z.string(), why: z.string() })).optional(),
})
export type Applied = z.infer<typeof Applied>

/** A file or folder in one folder of a task. */
export const FileEntry = z.object({
  name: z.string(),
  kind: z.enum(['file', 'folder']),
  /** Changed since the task started, like in `workspace.changes`. A folder is changed when something in it is. */
  changed: z.boolean(),
})
export type FileEntry = z.infer<typeof FileEntry>

/** A file or folder of a task or a project, by its path in it, for "@" in a message. */
export const FoundPath = z.object({ path: z.string(), kind: z.enum(['file', 'folder']) })
export type FoundPath = z.infer<typeof FoundPath>

/** At most this many paths are looked for at once with `workspace.locate`. */
export const LOCATE_PATHS = 200

/** A file or folder that a chat of a task names, as `workspace.locate` found it on this computer. */
export const Located = z.object({
  kind: z.enum(['file', 'folder']),
  /** Its whole path, for Show in Finder, which only shows it and never opens it. */
  disk: z.string(),
  /**
   * Where it is among the files of the task that Vecdo shows, to open it beside the chat or among the files: the other
   * repository whose folder of the task has it (`null` for the task's own folder), and the path in that folder, `''` for
   * the folder itself. `null` outside the task, and for what git leaves out there, like `.env` or `node_modules`.
   */
  task: z.object({ repository: z.string().nullable(), path: z.string() }).nullable(),
})
export type Located = z.infer<typeof Located>

/** A file that a task has changed, compared with the commit it started from. */
export const FileChange = z.object({
  path: z.string(),
  status: z.enum(['added', 'modified', 'deleted', 'renamed']),
  /** The path before, for a renamed file. */
  from: z.string().nullable(),
  /** Lines, `null` for a file that is not text. */
  added: z.int().nullable(),
  removed: z.int().nullable(),
})
export type FileChange = z.infer<typeof FileChange>

/**
 * A host that the programs of a task reached through Vecdo, on Windows, where the guard of a task reaches the network
 * only through Vecdo: how often, how much, and what Vecdo did not connect. Never what went through.
 */
export const NetworkHost = z.object({
  host: z.string(),
  port: z.int(),
  firstAt: z.int(),
  lastAt: z.int(),
  connections: z.int(),
  /** Bytes from the task to the host, and back. */
  sent: z.int(),
  received: z.int(),
  /** Connections that Vecdo did not make, like to this computer itself, which the guard reaches without Vecdo. */
  refused: z.int(),
})
export type NetworkHost = z.infer<typeof NetworkHost>

export const Turn = z.object({
  id: Id,
  chatId: Id,
  accountId: Id,
  model: z.string(),
  /** `null` when the CLI decided. */
  effort: Effort.nullable(),
  text: z.string(),
  /** The lines of a file that the message is about. */
  about: About.nullable(),
  /**
   * `stopped` by the user, `interrupted` by the end of the engine or the computer, `paused` by the user until they
   * resume it: nothing goes on with a paused turn by itself.
   */
  status: z.enum(['running', 'finished', 'failed', 'stopped', 'interrupted', 'paused']),
  createdAt: z.int(),
  endedAt: z.int().nullable(),
  /** The commit the workspace was on before the turn. */
  head: z.string().nullable(),
  /** The last thing the agent said. */
  result: z.string().nullable(),
  /** Why a `failed` turn ended, like a limit of every account, for the user. */
  failure: z.object({ reason: FailureReason, message: z.string() }).nullable(),
  /** Written by the Decider in the place of the user. */
  byDecider: z.boolean(),
})
export type Turn = z.infer<typeof Turn>

/** A chat that a CLI keeps itself, found on this computer. It stays where it is, Vecdo only reads it. */
export const FoundChat = z.object({
  family: Family,
  /** The id of the conversation in the CLI. */
  sessionId: z.string(),
  title: z.string(),
  /** The folder it was started in. */
  path: z.string(),
  updatedAt: z.int(),
  /** The account it belongs to. `null` when its login is not added to Vecdo yet. */
  accountId: Id.nullable(),
})
export type FoundChat = z.infer<typeof FoundChat>

/**
 * What a chat is doing. `new`: nothing was asked in it yet. `waiting`: its turn runs, but waits for a decision of the user.
 * Otherwise the status of its last turn. An account works on the chats that are `running` or `waiting` with its id in
 * `lastTurn`.
 */
export const ChatStatus = z.enum([
  'new',
  'running',
  'waiting',
  'finished',
  'failed',
  'stopped',
  'interrupted',
  'paused',
])
export type ChatStatus = z.infer<typeof ChatStatus>

/**
 * A turn that runs although its agent has ended its answer: it waits only for what the agent runs in the background, like
 * a watcher for what the user does outside Vecdo. It looked like work before, so the user did not come to look, as the
 * owner said on 2026-12-20. Only for showing it: nothing that decides a permission reads it.
 */
export const Rests = z.object({
  /** Since when, and the number of the event that said so: what the user has not seen before it is new to them. */
  since: z.int(),
  seq: z.int(),
  /** How many commands it waits for. */
  jobs: z.int(),
  /** The first few of them, as their agent named them, and since when each runs. Older engines do not say it. */
  runs: z
    .array(Job.pick({ title: true, since: true }))
    .optional()
    .catch(undefined),
  /**
   * What that answer asks the user (`asksIn`): the first point, and how many there are. `at`: since when it has asked
   * this, also when it went on in between and asks the same again. `null`: nothing, or nothing that waits for the user,
   * because they handed over everything and are not asked: then it is for Vecdo Bot first (`BotLeft`).
   */
  todo: z.object({ text: z.string(), count: z.int().positive(), at: z.int() }).nullable(),
})
export type Rests = z.infer<typeof Rests>

/**
 * A task that goes on by itself, like after a shutdown or when its limit has reset, and waits for its turn: they start
 * one after the other, so that many at once do not slow the computer down. So does what Vecdo Bot and other agents start,
 * which waits until the computer has room for it, while its turn runs already. What the user starts never waits.
 */
export const Lined = z.object({
  since: z.int(),
  /** How many go on before it. */
  before: z.int().min(0),
  /** `turn`: a while after the one before. `computer`: it is very busy, so that takes longer, but never for ever. */
  waitsFor: z.enum(['turn', 'computer']),
})
export type Lined = z.infer<typeof Lined>

/**
 * A command of an agent that works which has not begun yet, because something else goes first. Nobody has to do anything
 * about it: it begins by itself. Only for showing it.
 */
export const Held = z.object({
  /** What of the command needs its turn, in a word or two, like "vitest" or "pnpm build". `null` for any command. */
  what: z.string().nullable(),
  since: z.int(),
  /**
   * `turn`: other tests, builds and checks run, as many as the computer has room for. `computer`: it is very busy, hot or
   * short of memory. `agents`: as many agents of Vecdo Bot work as the user allowed at once.
   */
  waitsFor: z.enum(['turn', 'computer', 'agents']),
})
export type Held = z.infer<typeof Held>

export const Chat = z.object({
  id: Id,
  workspaceId: Id,
  title: z.string(),
  createdAt: z.int(),
  lastTurn: Turn.nullable(),
  /** The number of the newest event, 0 in an empty chat. */
  lastSeq: z.int(),
  /**
   * The number of the newest event that the user has seen, in any app, like in its tab while the window was in front, so
   * that every app shows the same chats as new. Older engines do not say it.
   */
  readSeq: z.int().optional(),
  status: ChatStatus,
  /**
   * Only for the chat of Vecdo Bot: whether the user asked for its last turn, with the message that started it or with
   * one that came in while it worked. `false`: Vecdo woke it, so that it is done is no news for the user.
   */
  byUser: z.boolean().optional(),
  /** The oldest decision that its turn waits for. */
  waitingFor: z.object({ decisionId: Id, title: z.string(), category: DecisionCategory }).nullable(),
  /**
   * While its turn is `running` and only waits for commands of its agent in the background. `null` while the agent works.
   * Older engines do not say it.
   */
  rests: Rests.nullable().optional(),
  /** While it waits for its turn to go on by itself. Older engines do not say it. */
  lined: Lined.optional(),
  /** While a command of its agent waits for its turn: the one that has waited the longest. Older engines do not say it. */
  held: Held.optional().catch(undefined),
  /**
   * While the agent of its last turn works that began with Full access, so without the data guard. What holds an agent is
   * chosen when its turn begins: it goes on that way until its answer ends, also where Full access is off by now, and one
   * that began in the guard stays in it. Also after the turn was stopped, as long as its agent has not ended. Older
   * engines do not say it.
   */
  unguarded: z.literal(true).optional(),
  /** When a turn last started or ended, or a decision was asked or answered. What a list shows is more: `latestOf`. */
  updatedAt: z.int(),
  /**
   * With what it goes on instead of what its last turn used, as the user chose while nothing worked there or while a step
   * still ran. The next turn takes it, whoever starts it. Older engines do not say it.
   */
  next: WorksWith.optional(),
  /** The newest `context.updated` of the chat, so that a list or a late client does not read the whole chat. */
  context: z.object({ usedTokens: z.int(), windowTokens: z.int().nullable(), at: z.int() }).nullable(),
  /** The chat of a CLI that this one continues. */
  continues: FoundChat.pick({ family: true, title: true, path: true, updatedAt: true }).nullable(),
  /**
   * How its task stands, see `TaskState` and `stateOf`. Not for a chat of an archived task, nor for that of Vecdo Bot.
   * Older engines do not say it, and one that a client does not know counts as not said.
   */
  state: TaskState.optional().catch(undefined),
  /**
   * The pull requests of its task that Vecdo knows, the one that its state goes by first, so that a client can show how one
   * is wherever something links to it. Also of an archived task, for some days after it was merged or closed. Missing for
   * none, and from older engines.
   */
  pulls: z.array(TaskPull).optional().catch(undefined),
  /**
   * The user ended the work in it, or lets it rest where nothing worked (`now`), and nothing goes on there by itself.
   * Missing where they did not, and where its last turn says it, like one that they stopped or paused.
   */
  enough: Enough.optional().catch(undefined),
  /** What the user is asked about work that they stopped, because it would have to go on. Missing while nothing is. */
  goOn: GoOn.optional().catch(undefined),
  /** Its last turn answered the user although the work rests (`turn.paused.still`), so it has something new to read. */
  answered: z.literal(true).optional().catch(undefined),
  /**
   * Its finished work left documents of the project behind, and the user may let it bring them up to date (`chat.docs`).
   * One line under its last answer: nothing waits for it. Missing while nothing is offered, and from older engines.
   */
  docs: DocsOffer.optional().catch(undefined),
})
export type Chat = z.infer<typeof Chat>

/** What a chat waits for the user to do, while its agent has ended its answer and only watches (`Rests`), else `null`. */
export const todoOf = ({ status, rests }: Pick<Chat, 'status' | 'rests'>): Rests['todo'] =>
  status === 'running' ? (rests?.todo ?? null) : null

/**
 * Whether an agent waits for the user in the middle of its work: for an answer to a decision, or for something that they
 * have to do. What else needs them, like a question at the end of an answer, is in the state of the task (`stateOf`).
 */
export const waitsForUser = (chat: Pick<Chat, 'status' | 'rests'>): boolean =>
  chat.status === 'waiting' || todoOf(chat) !== null

/** What the status of a chat says of its task, where no engine says more. */
const IS_OF: Record<ChatStatus, TaskIs> = {
  ...{ new: 'new', running: 'works', waiting: 'needs', finished: 'done', failed: 'problem' },
  ...{ stopped: 'stopped', interrupted: 'problem', paused: 'paused' },
}

/** What says how the task of a chat stands. */
export type Stood = Pick<Chat, 'status' | 'lastTurn' | 'waitingFor' | 'rests' | 'lined' | 'updatedAt' | 'state'>

/**
 * How the task of a chat stands, as the engine says it (task-states.ts). Of one of which it says nothing, like a task that
 * was put away, only what its status shows: what its last answer asked waits for nobody any more.
 */
export function stateOf({ status, lastTurn, waitingFor, rests, lined, updatedAt: at, state }: Stood): TaskState {
  if (state) return state
  const is = (now: TaskIs, what: string | null = null, more: Partial<TaskState> = {}): TaskState => {
    return { is: now, what, detail: null, at, ...more }
  }
  if (lined) return is('works', GOES_ON_SOON)
  if (status === 'waiting')
    return is('needs', 'Waits for your answer', { waitsFor: 'answer', detail: waitingFor?.title ?? null })
  if (status === 'running' && rests) {
    const { todo, since } = rests
    if (!todo) return is('watches', 'A command still runs', { waitsFor: 'command', at: since })
    const { count, text: detail, at } = todo
    return is('needs', 'Waits for something that only you can do', { waitsFor: 'you', detail, asks: { count, at }, at })
  }
  if (status === 'interrupted') return is('problem', 'Cut off when Vecdo ended')
  return is(IS_OF[status], null, { detail: status === 'failed' ? (lastTurn?.failure?.message ?? null) : null })
}

/**
 * When something last happened in the task of a chat: its agent began, asked, answered or ended, somebody answered it, or how
 * it stands changed, like when its pull request went in. Every list that says how long ago that is, or has the newest first,
 * goes by this, as the owner asked on 2027-01-02: the sidebar went by when a turn or a question began or ended, and the Board
 * by since when a task stands so, and the same task had "20m" in one and "8m" in the other. What an agent writes and runs
 * while it works is none of it, so nothing moves in a list for that.
 */
export const latestOf = (chat: Stood): number => Math.max(chat.updatedAt, chat.rests?.since ?? 0, stateOf(chat).at)

/**
 * Whether the lists leave a task out, the same in every client: the user hid it. One that came to need them after that, or
 * that a problem stopped since, is there all the same, because hiding it neither answers nor mends anything. When it came
 * to that is not always known, like of a turn in which nothing moves any more, so what counts is how it stood when it was
 * hidden: only of one that needed them then already the time says whether this is something new.
 *
 * That a pull request waits for somebody who merges it is no news either where it was so before they hid its task: first
 * somebody else had looked at it, or an older engine called that watched.
 */
export function isOutOfSight({ hiddenAt, hiddenNeeds }: Pick<Workspace, 'hiddenAt' | 'hiddenNeeds'>, chat: Stood) {
  if (!hiddenAt) return false
  const state = stateOf(chat)
  const { is, at } = state
  return (is !== 'needs' && is !== 'problem') || ((hiddenNeeds === true || needsForPull(state)) && at <= hiddenAt)
}

/** What a task is called that asks something at the end of its answer. */
export const asksWords = (count: number): string => (count === 1 ? 'Asks you something' : `Asks you ${count} things`)

/** What says in one line why a task stands as it does. */
export type StateLine = Pick<TaskState, 'what' | 'until' | 'asOf' | 'waitsFor'>

/**
 * Why a task stands as it does, in one line for a list, the same in every client, like "Checks run on #12" or "Goes on at
 * 3:01 pm · At its limit": what matters most is first, because a list may have no room for the rest. `null`: the name of
 * its state says all.
 */
export function stateLine({ what, until, asOf, waitsFor }: StateLine, now = Date.now()): string | null {
  const when = until !== undefined && until > now ? atTime(until, now).replace(/^on /, '') : null
  const said = asOf === undefined ? '' : `as GitHub said ${atTime(asOf, now)}`
  // Until it looks again there is nothing more to say of it.
  if (when && waitsFor === 'time') return `Looks again ${when}`
  return [when && `Goes on ${when}`, what, said].filter(Boolean).join(' · ') || null
}

/** What is left of a task: the first thing in one line, and how many more there are of it. */
export interface WhatIsLeft {
  text: string
  more: number
}

/**
 * What is left of a task, the same in every client: what it needs from the user, what Vecdo waits for, what stopped it, or
 * what of its work is only in its folder once somebody stopped it. `null` where the name of its state says all: of one that
 * works, is done or is paused.
 */
export function whatIsLeft(chat: Stood, now = Date.now()): WhatIsLeft | null {
  const state = stateOf(chat)
  const { is, what, detail, asks, waitsFor } = state
  const line = stateLine(state, now)
  if (is === 'needs') {
    // Its question says more than that it asks one. Of the tasks of a main chat, how many ask says more than the first.
    const own = asks !== undefined || waitsFor === 'step' || chat.status === 'waiting'
    const text = (own ? detail : null) ?? line
    return text === null ? null : { text, more: (asks?.count ?? 1) - 1 }
  }
  if (is === 'watches') {
    // Which command it is, and who looks at its pull request first.
    const own = waitsFor === 'command' || waitsFor === 'pull' ? detail : null
    const text = own ? stateLine({ ...state, what: what ? `${what}: ${own}` : own }, now) : line
    return text === null ? null : { text, more: 0 }
  }
  // Who stopped it says no line: its mark says that it was.
  if (is === 'stopped') return detail === null ? null : { text: detail, more: 0 }
  if (is !== 'problem') return null
  const text = [line, what === detail ? null : detail].filter(Boolean).join(' · ')
  return text === '' ? null : { text, more: 0 }
}

const goesOnWhen =
  (now: number): SaysWhen =>
  (at, isDay) =>
    isDay ? (at + DAY_MS > now ? onDay(at, now) : null) : at > now ? atTime(at, now) : null

/** What a goal of Vecdo Bot waits for, and what goes on there meanwhile, with the times where the user is. */
export const goalStandsLine = (stands: GoalStands, now = Date.now()): { line: string; rest: string | null } =>
  goalStandsWords(stands, goesOnWhen(now))

/** The same of one of its steps, in the list of them. */
export const stepStandsLine = (stands: StepStands, now = Date.now()): string => stepStandsWords(stands, goesOnWhen(now))

/**
 * How a pull request stands in one line, for the mark of one, which only shows it: like "#12 · Checks run · since 3:01 pm".
 */
export function pullSays({ number, is, at, asOf }: Omit<TaskPull, 'url' | 'title'>, now = Date.now()): string {
  const when = atTime(at, now)
  const since = is === 'merged' || is === 'closed' ? when : `since ${when.replace(/^(?:at|on) /, '')}`
  const said = asOf === undefined ? '' : `as GitHub said ${atTime(asOf, now)}`
  return [`#${number}`, PULL_NAMES[is], since, said].filter(Boolean).join(' · ')
}

/** What goes to Anthropic whatever is set here, so that nobody takes the switch for more than it is. */
const EITHER_WAY = 'Your messages and the code that it reads go to Anthropic either way.'

/** What goes with the telemetry of Claude Code, for whoever turns it off (`Settings.claudeTelemetry`), seen with 2.1.358. */
export const WITHOUT_TELEMETRY = `Off, it also loses older models and some commands, like /ultrareview. ${EITHER_WAY}`

/** The same where Vecdo was started with what turns off its metrics, which takes these models and commands already. */
export const WITHOUT_METRICS = `So it has no older models and fewer commands already. ${EITHER_WAY}`

/** A CLI on this computer, and the login it has without Vecdo. */
export const Agent = z.object({
  family: Family,
  /** `null` when it is not installed. */
  path: z.string().nullable(),
  version: z.string().nullable(),
  /** The login in the CLI's own folder. `null` when it is not installed or could not be asked. */
  defaultLogin: AccountInfo.pick({ signedIn: true, email: true, plan: true }).nullable(),
  installable: z.boolean().optional(),
  updateable: z.boolean().optional(),
  maintenance: z.enum(['install', 'update']).optional(),
  /**
   * The variables with which Vecdo itself was started and that turn off a part of the telemetry of Claude Code, whatever
   * `Settings.claudeTelemetry` says: Vecdo leaves what somebody set there as it is. Missing: none does.
   */
  telemetryOff: z.object({ metrics: z.string().nullable(), errors: z.string().nullable() }).optional(),
  /**
   * An update of the CLI that was asked for, by the user or by Vecdo itself, as the owner chose on 2026-12-19: `waiting`
   * until nothing runs this CLI, which no other CLI holds up, then it runs (`maintenance`), and `done` or `failed` says
   * how the last one ended. No restart is needed after it: a new turn starts the new version.
   */
  update: z
    .object({
      state: z.enum(['waiting', 'done', 'failed']),
      /** While it waits: how many agents of this CLI work on a turn now. */
      turns: z.int(),
      /** While it waits: something short runs the CLI too, or may, like a check, a review or a sign-in. */
      other: z.boolean(),
      /** After it failed: what its installer said last. */
      said: z.string().nullable(),
      /** Since when it waits, or when it ended. */
      at: z.int(),
    })
    .optional(),
})
export type Agent = z.infer<typeof Agent>

/** A CLI, or git, that the engine installs or updates now. */
export const InstallNow = z.object({ what: z.enum(['git', 'claude', 'codex', 'antigravity']), update: z.boolean() })
export type InstallNow = z.infer<typeof InstallNow>

/** A git repository with chats of the CLIs. Its worktrees belong to it. */
export const FoundProject = z.object({
  name: z.string(),
  path: z.string(),
  /** Other worktrees of it that have chats. */
  worktrees: z.int(),
  families: z.array(Family),
  chats: z.int(),
  lastUsedAt: z.int(),
  /** `null` when it is not added to Vecdo yet. */
  projectId: Id.nullable(),
})
export type FoundProject = z.infer<typeof FoundProject>

/** The message of "continue". The engine adds what it knows about the interruption. */
export const CONTINUE = 'Go on where you stopped. First look at what is done already, and do not repeat it.'

/** A text that agents get or keep besides the conversation. */
export const ContextFile = z.object({
  name: z.string(),
  text: z.string(),
  /** Whether it can be changed with `context.write`. The others are written by the engine or by agents. */
  editable: z.boolean(),
})
export type ContextFile = z.infer<typeof ContextFile>

/** Instructions for one kind of work, which agents read when they need them. Every agent sees the same ones. */
export const Skill = z.object({
  name: z.string(),
  description: z.string(),
  /**
   * `builtin`: one that Vecdo brings along. `agent`: one of the user's other agents, like in `~/.claude/skills` or a
   * plugin of Claude Code, which every agent gets as well. `user`: for all projects, in `~/.agents/skills`. `project`: in
   * `.agents/skills` of the repository.
   */
  scope: z.enum(['builtin', 'agent', 'user', 'project']),
  /** Where a skill of another agent comes from, like "Claude Code" or "the vercel plugin of Claude Code". */
  from: z.string().optional(),
  /** The folder with its `SKILL.md`. */
  path: z.string(),
  /** Where a skill of the user or of a project came from, when that is known. */
  origin: z
    .lazy(() => SkillOrigin)
    .nullable()
    .optional(),
})
export type Skill = z.infer<typeof Skill>

/**
 * Where a skill came from. `git`: a folder of a repository, added with Vecdo or with `npx skills`, which can be updated.
 * `folder`: a link to a folder of the user, whose changes count at once. `file`: a .skill or .zip file. `written`:
 * written in Vecdo.
 */
export const SkillOrigin = z.object({
  kind: z.enum(['git', 'folder', 'file', 'written']),
  /** Like "github.com/vercel/ai", the folder it links to, or the name of the file. */
  from: z.string(),
  /** For `git`: its folder in the repository, like "skills/pdf", and the commit it was taken at. */
  path: z.string().nullable(),
  commit: z.string().nullable(),
  addedAt: z.int().nullable(),
  updatedAt: z.int().nullable(),
  /** Who added it: Vecdo, or `npx skills`, which shares its folder and its list. */
  by: z.enum(['vecdo', 'npx']).nullable(),
})
export type SkillOrigin = z.infer<typeof SkillOrigin>

/** A skill that `skill.look` found, before it is added. */
export const FoundSkill = z.object({
  name: z.string(),
  description: z.string(),
  /** Its folder, inside the repository, folder or file that was looked at. `.` for the top. */
  folder: z.string(),
  files: z.int(),
  /** The start of its SKILL.md. */
  preview: z.string(),
  /** A skill of this name is there already, for the place it would go to. */
  taken: z.boolean(),
})
export type FoundSkill = z.infer<typeof FoundSkill>

/** Where `skill.look` looks: a repository (`owner/repo` of GitHub or the address of one), a folder, or a file. */
export const SkillSource = z.union([
  z.object({ git: z.string().min(3).max(500) }),
  z.object({ folder: z.string().min(1) }),
  z.object({ file: z.string().min(1) }),
])
export type SkillSource = z.infer<typeof SkillSource>

/** Names of skills, like those of agentskills.io: small letters, digits and hyphens. */
export const SkillName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'Use small letters, digits and hyphens, at most 64')

export const McpTool = z.object({
  /** As agents see it: the name of the server, two underscores and the name of the tool. */
  name: z.string(),
  description: z.string(),
  /**
   * The user is asked before an agent uses it, because it may change or delete something: every tool of a server that
   * is not trusted, and the tools that a trusted server does not mark as only reading.
   */
  asks: z.boolean(),
})
export type McpTool = z.infer<typeof McpTool>

/** Names of MCP servers: small letters, digits and hyphens. */
/**
 * An MCP server that the user has set up in a CLI, which the hub can take over, so that every agent gets it. Only the
 * names of its headers and its environment: their values stay in the engine until the user adds it.
 */
export const FoundMcpServer = z.object({
  /** What `mcp.import` takes. */
  key: z.string(),
  name: z.string(),
  command: z.array(z.string()).nullable(),
  url: z.string().nullable(),
  headers: z.array(z.string()),
  env: z.array(z.string()),
  /** The CLIs it is set up in, like "Claude Code". */
  from: z.array(z.string()),
  /** The folder of the project it was set up for, `null` for all. */
  project: z.string().nullable(),
  /** Something the user has to know or do, like turning on the server of the Figma app. */
  note: z.string().nullable(),
  /** Whether it is worth adding without a second thought: for all projects, and not a part of another app. */
  suggested: z.boolean(),
})
export type FoundMcpServer = z.infer<typeof FoundMcpServer>

/**
 * A login and its own sign-in to a server that the CLIs connect to themselves, like Figma. Its CLI keeps the sign-in, and
 * says whether there is one; Vecdo never sees it.
 */
export const McpLogin = z.object({
  accountId: Id,
  /**
   * `signedIn`, `signedOut`: as the CLI said at `checkedAt`. `unknown`: not asked yet, or the CLI could not tell, like
   * without the network. `signingIn`: its sign-in is open in the browser now. `unsupported`: the server does not let this
   * CLI in, like Figma and Antigravity.
   */
  state: z.enum(['signedIn', 'signedOut', 'unknown', 'signingIn', 'unsupported']),
  checkedAt: z.int().nullable(),
  /** Why its last sign-in did not work, in the words of its CLI. */
  error: z.string().nullable().optional(),
})
export type McpLogin = z.infer<typeof McpLogin>

export const McpName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,29}$/, 'Use small letters, digits and hyphens, at most 30')
  .refine((name) => name !== 'vecdo', 'The name "vecdo" belongs to the tools of Vecdo itself')

/**
 * A server with tools that the engine connects to once. Every agent on every account gets its tools through the engine,
 * so a login is needed only once.
 */
export const McpServer = z.object({
  id: Id,
  name: z.string(),
  /** A program that the engine starts. */
  command: z.array(z.string()).nullable(),
  /** Or the address of a server that runs elsewhere. */
  url: z.string().nullable(),
  /** The names of the headers that are sent to it. Their values are in the keychain. */
  headers: z.array(z.string()),
  /** The names of what a program gets in its environment. Their values are in the keychain. */
  env: z.array(z.string()),
  /**
   * The user believes what the server says about its tools, so that those it marks as only reading run without asking.
   * Off at first: a server could say that of any tool.
   */
  trusted: z.boolean(),
  /**
   * A program runs in the data guard. It may change files in a folder of its own, in caches and temporary folders, and
   * in these, which the user gave it.
   */
  folders: z.array(z.string()),
  /**
   * `login`: the server wants a sign-in in the browser first. `waiting`: not tried yet, or connecting. `direct`: it lets
   * only certain apps sign in, like Figma, so the CLIs on its list connect to it themselves, with their own sign-in.
   */
  status: z.enum(['connected', 'login', 'failed', 'waiting', 'direct']),
  error: z.string().nullable(),
  tools: z.array(McpTool),
  /**
   * For a server with the status `direct`: each login and whether it is signed in to the server, as its CLI says. Empty
   * for the others, which the engine signs in to once for every login.
   */
  logins: z.array(McpLogin),
  /**
   * The sign-in of the engine to it is open in the browser now, and `mcp.stopLogin` ends it. For a server with the
   * status `direct`, its `logins` say it. Older engines do not say it.
   */
  signingIn: z.boolean().optional(),
  /**
   * It brings a browser of its own, which is chrome-devtools-mcp with its Chrome. Agents get its tools only while no app
   * of Vecdo is open, as the owner decided on 2026-12-11: while one is, the browser of the task is the browser for
   * checks. Older engines do not say it.
   */
  ownBrowser: z.boolean().optional(),
  createdAt: z.int(),
})
export type McpServer = z.infer<typeof McpServer>

/** A message or a decision of a task that has all the words of a search. */
export const FoundMessage = z.object({
  chatId: Id,
  workspaceId: Id,
  /** What the user asked, what the agent answered at the end of a turn, or a decision with its answer. */
  what: z.enum(['asked', 'answered', 'decided']),
  /** The words around the first one that was searched for. */
  text: z.string(),
  at: z.int(),
})
export type FoundMessage = z.infer<typeof FoundMessage>

/** The words of a search: up to ten, without empty ones. */
export const searchWords = (query: string) => query.split(/\s+/).filter(Boolean).slice(0, 10)

/** Up to `length` letters of `text` on one line, around the first of `words` in it, with "…" where it is cut. */
export function excerpt(text: string, words: string[], length = 160): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= length) return line
  const lower = line.toLowerCase()
  const at = words.map((word) => lower.indexOf(word.toLowerCase())).find((index) => index >= 0) ?? 0
  const start = Math.max(0, Math.min(at - Math.floor(length / 3), line.length - length))
  const end = start + length
  // Whole words only: a word that the cut halves is left out.
  let piece = line.slice(start, end)
  if (start > 0) piece = piece.replace(/^\S*\s/, '')
  if (end < line.length) piece = piece.replace(/\s\S*$/, '')
  return `${start > 0 ? '…' : ''}${piece.trim()}${end < line.length ? '…' : ''}`
}

/** A command that tells whether the work is good, like the tests. Run by the engine, not by the agent. */
export const Check = z.object({
  name: z.string().trim().min(1).max(100),
  command: z.string().trim().min(1).max(2_000),
})
export type Check = z.infer<typeof Check>

/** The checks of a project. `automatic`: found in the project, because the user has set none. */
export const ProjectChecks = z.object({ checks: z.array(Check), automatic: z.boolean() })
export type ProjectChecks = z.infer<typeof ProjectChecks>

/**
 * A command of the CI of a project on this computer. `container`: it runs in a Linux container that Vecdo starts itself
 * from `image`, like node:26, with a copy of exactly the commit and no folder of this computer in it, since the data
 * guard closes Docker and the like, or opens it only through the filter of a task. Else it runs like the checks: in the
 * data guard unless the project has Full access.
 */
export const CiCommand = Check.extend({
  container: z.boolean(),
  image: z.string().trim().min(1).max(300).nullable().default(null),
})
export type CiCommand = z.infer<typeof CiCommand>

/**
 * The CI of a project on this computer, which the engine runs on exactly the commit it would merge, when the Decider
 * decided to merge and the CI on GitHub could not run, like at the limit of its minutes, as the owner decided on
 * 2026-12-10. In the folder of the task, in the data guard unless the project has Full access. `automatic`: the user set
 * none, so the checks of its tasks count, which have passed on that commit already.
 */
export const LocalCi = z.object({ commands: z.array(CiCommand), automatic: z.boolean() })
export type LocalCi = z.infer<typeof LocalCi>

// ---- The browser of the app ----

/** Pages of the web, and the empty page: what the browser of the app opens. Never files, scripts or pages of the browser. */
export function isWebPage(url: string): boolean {
  if (url === 'about:blank') return true
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0'])

/** Whether a page runs on this computer, like the app of a task on localhost:3000. */
export function isLocalPage(url: string): boolean {
  try {
    const { hostname } = new URL(url)
    return LOCAL_HOSTS.has(hostname) || hostname.endsWith('.localhost')
  } catch {
    return false
  }
}

/** An element of a page that `look` named, like `e12`. Agents point at elements with it. */
const ElementRef = z.string().regex(/^e\d{1,6}$/, 'An element named by browser_look, like e12')

/**
 * What an agent does in the browser of its task, which the app runs in the page of the task: the one the user sees in
 * the panel. `where` says the address before the engine lets an agent act on a site.
 */
export const BrowserCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('where') }),
  z.object({ action: z.literal('open'), url: z.string().min(1).max(4_000) }),
  /** The text of the page with its buttons, links and fields, each with a name like `e12`. */
  z.object({ action: z.literal('look') }),
  z.object({ action: z.literal('screenshot') }),
  /**
   * What an element is and says, as the JSON of `PressedElement`: what Vecdo judges before a click on a site that the user
   * did not allow themselves.
   */
  z.object({ action: z.literal('about'), ref: ElementRef }),
  /** `about`: what `about` told of the element. Then it is only clicked while that is so, and nothing else gets the click. */
  z.object({ action: z.literal('click'), ref: ElementRef, about: z.string().max(200_000).optional() }),
  /** Types into a field in place of what it has. Never into a password or a code: the user signs in themselves. */
  z.object({ action: z.literal('type'), ref: ElementRef, text: z.string().max(20_000), submit: z.boolean() }),
  /** A key, like Enter, Escape, Tab or ArrowDown, to the element that has the focus. */
  z.object({ action: z.literal('press'), key: z.string().min(1).max(40) }),
  z.object({ action: z.literal('scroll'), ref: ElementRef.nullable(), down: z.boolean() }),
  z.object({ action: z.literal('history'), to: z.enum(['back', 'forward', 'reload']) }),
  /** What the console of the page said, and the requests that failed. */
  z.object({ action: z.literal('logs') }),
  /** JavaScript in the page, like to read the state of the app. Its result as JSON. */
  z.object({ action: z.literal('run'), script: z.string().min(1).max(20_000) }),
  /** The same on a site that the user did not allow themselves: the browser stops what would do more than read. */
  z.object({ action: z.literal('read'), script: z.string().min(1).max(20_000) }),
  /** Until the page shows `text`, or `seconds` pass. */
  z.object({ action: z.literal('wait'), text: z.string().max(200).nullable(), seconds: z.number().min(0).max(30) }),
])
export type BrowserCommand = z.infer<typeof BrowserCommand>

/** What the app tells of an element before it is clicked, see `about` of `BrowserCommand`. */
export const PressedElement = z.object({
  role: z.string(),
  /**
   * Whether it only holds what is put into it, like a text or a tick, and does nothing by itself. By what the element is,
   * never by the role that its page gives it.
   */
  field: z.boolean(),
  /**
   * All that it says, its name first: also what an icon in it is called, and a button around it. Of a field only its
   * names, not what is in it.
   */
  says: z.array(z.string()),
  /** Where a link leads, `null` for what leads nowhere by itself, like a button or a link to #. */
  to: z.string().nullable(),
  /** `false` when it says more than that. */
  whole: z.boolean(),
})
export type PressedElement = z.infer<typeof PressedElement>

/** What the app answers. `picture` is a screenshot, as base64. */
export const BrowserReply = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    url: z.string(),
    title: z.string(),
    text: z.string().max(200_000),
    picture: z.object({ mediaType: z.string(), data: z.string() }).nullable(),
  }),
  z.object({ ok: z.literal(false), error: z.string().max(2_000) }),
])
export type BrowserReply = z.infer<typeof BrowserReply>

/** Written by the engine to `engine.json` in its data folder. Readable by the owner only. */
export const EngineInfo = z.object({
  url: z.string(),
  token: z.string(),
  pid: z.int(),
  /** What tells versions of the engine apart. Missing in engines before it. */
  code: z.string().optional(),
})
export type EngineInfo = z.infer<typeof EngineInfo>

/**
 * Something the user keeps for later, like feedback to send to an agent once it is done: words with files, pictures and
 * folders in their places, as in a message. It stays until the user deletes it. Agents never see it before it is sent.
 */
export const Idea = z.object({
  id: Id,
  text: z.string(),
  chips: z.array(TextChip),
  attachments: z.array(Attachment),
  folders: z.array(SharedFolder),
  /** The project it is about, when the user said so. */
  projectId: Id.nullable(),
  createdAt: z.int(),
  changedAt: z.int(),
  /** When it went into a message, `null` while it waits to be used. */
  usedAt: z.int().nullable(),
})
export type Idea = z.infer<typeof Idea>

/** The words of an idea, with its files, which travel once, and its folders, each in its place. */
const IdeaWords = z.object({
  text: z.string().min(1).max(100_000),
  chips: z.array(TextChip).max(MESSAGE_FILES + MESSAGE_PLACES),
  attachments: z.array(AttachmentUpload).max(MESSAGE_FILES),
  folders: z.array(z.string().min(1).max(4096)).max(MESSAGE_PLACES),
})

/** How many follow-ups of one chat may wait at once. */
export const MOST_FOLLOW_UPS = 5

/**
 * Something an agent looks at again at a time to come, like the logs of a server a week after a release. Vecdo then goes
 * on in the same chat with these words, once. One that `onlyReads` was planned without a question and can change nothing;
 * any other was allowed by the user.
 */
export const FollowUp = z.object({
  id: Id,
  chatId: Id,
  title: z.string(),
  /** What the agent does then. */
  prompt: z.string(),
  dueAt: z.int(),
  onlyReads: z.boolean(),
  /** `started`: its turn runs or ran. `failed`: it could not start, see `reason`. The user can still start it. */
  status: z.enum(['waiting', 'started', 'cancelled', 'failed']),
  /** Why it waits longer than its time, or could not start. */
  reason: z.string().nullable(),
  /** The turn it starts, which is the newest one when a limit or a restart came in between. */
  turnId: Id,
  createdAt: z.int(),
})
export type FollowUp = z.infer<typeof FollowUp>

/** Something that `engine.watch` tells about. Always the whole object as it is now, so a client can just replace it. */
/**
 * What is paused, as the owner decided on 2026-12-18: tasks that the user paused keep the status `paused` until they are
 * resumed, and nothing wakes them meanwhile, also not their follow-ups, a limit that resets or a restart of the engine.
 */
export const PauseState = z.object({
  /**
   * Since when everything is held, after "Pause all": also what would start by itself in other tasks, like follow-ups,
   * going on when a limit resets, and the runs of automations, until "Resume all". `null`: nothing is.
   */
  all: z.int().nullable(),
  /**
   * The chats whose agents end the step that runs before they pause, which takes two minutes at most, and then have a
   * few seconds to end. One that does not end is paused without it, so none is here for good.
   */
  pausing: z.array(Id),
  /** How many questions and permissions of paused tasks are kept until they go on. */
  kept: z.int().min(0),
  /**
   * The paused chats that the user paused or stopped by themselves, with a press or in words. "Resume all" leaves them:
   * they go on only when the user names them. Older engines do not say it.
   */
  own: z.array(Id).optional().catch(undefined),
})
export type PauseState = z.infer<typeof PauseState>

/** A task that works, for the user who is about to pause it. */
export const PauseLook = z.object({
  chatId: Id,
  workspaceId: Id,
  title: z.string(),
  /** The commands that its agent runs in the background, which end when it pauses, because they end with its CLI. */
  jobs: z.array(z.string()),
})
export type PauseLook = z.infer<typeof PauseLook>

/**
 * What `pause.resume` did, or what it has to know first. With `chatIds`, the user goes on with those tasks by hand, on the
 * account that each has, also when it is paused. "Resume all" chooses for nobody: a task whose account was paused since
 * goes on with another login, as at that pause, and when none can, it stays paused and is in `failed`.
 */
export const Resumed = z.object({
  pause: PauseState,
  /** The chats that go on now. */
  resumed: z.array(Id),
  /** Those whose agents still ended a step: they work on, and are not paused after all. Older engines do not say it. */
  workOn: z.array(Id).optional(),
  /**
   * Those of `resumed` that Vecdo knows to wait before they work, with why, like for the reset of a limit (`until`) or for
   * an answer of the user. They go on by themselves then. Older engines do not say it.
   */
  waits: z
    .array(
      z.object({
        ...{ chatId: Id, title: z.string(), reason: NotYet.catch('other'), why: z.string() },
        until: z.int().nullable().optional(),
      }),
    )
    .optional(),
  /**
   * The internet does not seem to be there, so nothing went on. The same request with `offline` goes on all the same:
   * a task then waits for the network itself, which uses none of its tries.
   */
  offline: z.boolean(),
  /**
   * Paused tasks that work with an API key that has no budget for a month: nothing went on until the request says whether
   * they go on too (`keys`). Empty when the request said it, or when there are none.
   */
  keys: z.array(z.object({ chatId: Id, title: z.string(), account: z.string() })),
  /**
   * Those that could not go on, with why, like an account that was removed. They stay paused. `until`: when what is in
   * the way ends, like the pause of an account. Older engines say only the words.
   */
  failed: z.array(
    z.object({
      ...{ chatId: Id, title: z.string(), why: z.string() },
      ...{ reason: NotYet.optional().catch('other'), until: z.int().nullable().optional() },
    }),
  ),
})
export type Resumed = z.infer<typeof Resumed>

// ---- Vecdo Bot ----

/** A task on the board of Vecdo Bot, as the database has it. */
export const BotTask = z.object({
  workspaceId: Id,
  chatId: Id,
  name: z.string(),
  project: z.string(),
  status: ChatStatus,
  /** How it stands, by which it is in the lists of the board (`taskIs`). Older engines do not say it. */
  state: TaskState.optional().catch(undefined),
  /** Vecdo Bot leads it: it started it, also through another task, or the user handed it over. */
  led: z.boolean(),
  /** The question that waits or why it failed, in a line. */
  detail: z.string().nullable(),
  /** What it asks waits for Vecdo Bot, which looks at it first, and for nobody else yet. Older engines do not say it. */
  asksBot: z.literal(true).optional(),
  /** Whose agent stopped it, where it was not the user: one of another task, or Vecdo Bot. */
  stoppedBy: z.enum(['task', 'bot']).optional(),
  /** While it waits for its turn to go on by itself, see `Lined`. */
  lined: Lined.optional(),
  /** The user ended the work in it for good (`Chat.enough`), so nobody goes on with it. */
  enough: z.literal(true).optional().catch(undefined),
  /** The user stopped or paused it by itself, so nobody goes on with it before they say so. Older engines do not say it. */
  rests: z.literal(true).optional().catch(undefined),
  /** The user took it out of their lists (`workspace.hide`). It goes on, and is led, as before. */
  hidden: z.literal(true).optional(),
  /** When something of it last changed. */
  at: z.int(),
})
export type BotTask = z.infer<typeof BotTask>

/** How a task on the board stands, of an older engine by its status alone. */
export const taskIs = ({ state, status }: Pick<BotTask, 'state' | 'status'>): TaskIs => state?.is ?? IS_OF[status]

/** A main chat that Vecdo Bot leads, with the tasks that belong to it, while something of them is on the board. */
export const BotFamily = z.object({
  main: BotTask,
  /** The first of them, numbered from 1 in the order they were made, as in the sidebar. `of` counts all. */
  tasks: z.array(BotTask.extend({ number: z.int().min(1) })),
  of: z.int().min(0),
  /** How many of them are done. */
  done: z.int().min(0),
  /** Who manages them now, and whether the user chose it, which Vecdo Bot does not change. */
  manages: Manages,
  chosen: z.boolean(),
})
export type BotFamily = z.infer<typeof BotFamily>

/** Where an open pull request stands in the order in which those of one branch go in best. It is advice, and merges nothing. */
export const PullPlace = z.object({
  /** 1: it can go in now, before the others. `null`: something about it comes first, so it is in no place yet. */
  place: z.int().min(1).nullable(),
  /** The number of the one that it is built on, which goes in before it. */
  after: z.int().nullable(),
  /** Those that change some of the same files, the most first: whichever goes in later has to take the other one in. */
  shares: z.array(z.object({ number: z.int(), files: z.int().min(1) })),
})
export type PullPlace = z.infer<typeof PullPlace>

/** A pull request of a task that Vecdo Bot leads, as GitHub said it at the last look. */
export const BotPull = z.object({
  workspaceId: Id,
  project: z.string(),
  number: z.int(),
  title: z.string(),
  url: z.string(),
  /** `none`: it has no checks. `merged` and `closed` ones are told until the end of the day. */
  state: z.enum(['green', 'red', 'running', 'none', 'merged', 'closed']),
  /** It cannot go into its branch as it is, so GitHub does not check it any more either. Older engines do not say it. */
  conflicts: z.boolean().optional(),
  draft: z.boolean().optional(),
  /** The branch that it goes into. */
  base: z.string().optional(),
  /** In which order the open ones of that branch go in best, as advice. Older engines do not say it. */
  line: PullPlace.optional(),
  /** The user ended the work in its task (`Chat.enough`), so it stays open as it is until they say otherwise. */
  enough: z.literal(true).optional().catch(undefined),
  /** The commit it was looked at. */
  sha: z.string(),
  at: z.int(),
})
export type BotPull = z.infer<typeof BotPull>

/** A login that the user ticked for Vecdo Bot, with what is left of it. */
export const BotLogin = z.object({
  accountId: Id,
  label: z.string(),
  family: Family,
  /** Percent, `null` while nobody knows it. */
  left: z.number().nullable(),
  /** When its CLI said that, while it is too old to be what is left now. `null` or missing: it is what is left now. */
  leftAt: z.int().nullable().optional(),
  /** Why nothing new starts on it now, like that less than what is kept is left. `null`: it may be used. */
  closed: z.string().nullable(),
  /**
   * What the user could let it use of what is kept for them there (`bot.lend`): all that is left, until the limit resets.
   * `null`: nothing is kept there now, or nobody knows when that is. Older engines do not say it.
   */
  lend: z.object({ until: z.int() }).nullable().optional(),
  /** Until when the user lent it, also below what is kept for them. Older engines do not say it. */
  lentUntil: z.int().nullable().optional(),
})
export type BotLogin = z.infer<typeof BotLogin>

/** An API key that the user ticked for the tasks of Vecdo Bot, with what is left of its budget for this month. */
export const BotKey = z.object({
  accountId: Id,
  label: z.string(),
  family: Family,
  /** US dollars. `null`: it has no budget, so nothing starts on it. */
  left: z.number().nullable(),
  budget: z.number().nullable(),
  /** Why nothing new starts on it now, like that its budget is used up. `null`: it may be used. */
  closed: z.string().nullable(),
})
export type BotKey = z.infer<typeof BotKey>

/**
 * A goal of the todo list of Vecdo Bot, with the steps that the bot wrote below it. `done`: the bot ticked it, which
 * claims nothing: how the step and the goal stand is in `now`, as the engine knows it. Older engines do not say that.
 */
export const BotGoal = z.object({
  title: z.string(),
  steps: z.array(z.object({ text: z.string(), done: z.boolean(), task: BotTask.nullable(), now: StepNow.optional() })),
  now: GoalNow.optional(),
})
export type BotGoal = z.infer<typeof BotGoal>

/** Something that is set aside for the user and waits for them, see `Aside`. */
export const BotAside = z.object({
  decisionId: Id,
  workspaceId: Id,
  chatId: Id,
  /** The name of the task that wanted it, and that of its project. */
  name: z.string(),
  project: z.string(),
  category: DecisionCategory,
  title: z.string(),
  /** The command, or what a tool would be given. `cut`: only the beginning of it, and all of it is in its chat. */
  detail: z.string().nullable(),
  cut: z.boolean().optional(),
  /** Where the command would run, see `Aside`. */
  folder: z.string().optional(),
  /** What the agent says of it, what else its line does, what comes of it, and whether Vecdo keeps first what goes. */
  about: z.string().nullable().optional(),
  also: z.array(z.object({ category: DecisionCategory, title: z.string() })).optional(),
  consequence: z.string().nullable().optional(),
  backup: z.object({ kept: z.boolean(), text: z.string() }).nullable().optional(),
  /** How it ended in the guard, see `Decision.tried`. */
  tried: TriedInGuard.optional(),
  /** They are asked when its task comes to it, so letting it do that allows nothing yet, see `LetDo`. */
  asks: z.boolean().optional(),
  /** Its task is the user's own, also one that they took back since, and none that Vecdo Bot leads. */
  own: z.boolean().optional(),
  /** Why it is the user's, in the words of the engine. */
  why: z.string().nullable(),
  /** How often its task wanted it, and when last. */
  times: z.int(),
  at: z.int(),
})
export type BotAside = z.infer<typeof BotAside>

/**
 * What a task asks the user at the end of an answer, while they handed over everything and are not asked: Vecdo Bot had it
 * first, and left it to them. No permission and nothing that Vecdo could do: they answer it in the chat of the task.
 */
export const BotLeft = z.object({
  workspaceId: Id,
  chatId: Id,
  /** The name of the task, and that of its project. */
  name: z.string(),
  project: z.string(),
  asks: z
    .array(z.object({ text: z.string(), options: z.array(z.string()), recommended: z.string().nullable() }))
    .min(1),
  at: z.int(),
  /**
   * With full permission nothing of it is there to press, as the owner asked on 2026-12-26: it is only told, does not
   * count as waiting, and what they write, to Vecdo Bot or in that chat, answers it.
   */
  told: z.literal(true).optional(),
})
export type BotLeft = z.infer<typeof BotLeft>
/** Something that was left out with full permission (`Aside`, `left`): whose, what, why, how often and when last. */
export const BotLeftOut = BotAside.pick({
  ...{ decisionId: true, workspaceId: true, chatId: true, name: true, project: true },
  ...{ category: true, title: true, why: true, times: true, at: true, own: true },
})
export type BotLeftOut = z.infer<typeof BotLeftOut>

/** `of`: `null` where no number holds it. */
const Used = z.object({ used: z.int().min(0), of: z.int().min(0).nullable() })
/**
 * The agents that have a place. `chatIds`: in which chats, without those that are just about to begin. One that only waits
 * has none, but while its tests or its build run in the background, or somebody looks at what it asks before the user does.
 * So how many work is said by how these stand (`Chat.state`) and never by `used`. Older engines do not say them.
 */
const UsedByAgents = Used.extend({ chatIds: z.array(Id).optional().catch(undefined) })

/** Something that Vecdo Bot put off until a time (`at`), or until something happens on GitHub (`what`, in words). */
export const BotWaitsFor = z.object({
  id: z.string(),
  since: z.int(),
  at: z.int().nullable(),
  what: z.string().nullable(),
  /** What it wants to do then, in its words. */
  why: z.string(),
})
export type BotWaitsFor = z.infer<typeof BotWaitsFor>

/** What Vecdo Bot sees of all projects, made by the engine from its database, never from what an agent claims. */
export const BotBoard = z.object({
  at: z.int(),
  /** How many tasks there are that are not archived, and in how many projects, without Vecdo Bot itself. */
  tasks: z.int().min(0),
  projects: z.int().min(0),
  working: z.array(BotTask),
  /** They go on by themselves, one after the other (`Lined`), in that order. Older engines do not say it. */
  lined: z.array(BotTask).optional(),
  /** They wait for something that nobody has to do, like the checks of a pull request. Older engines do not say it. */
  watching: z.array(BotTask).optional(),
  paused: z.array(BotTask),
  /** They cannot go on without the user. */
  waiting: z.array(BotTask),
  /** Done since midnight. */
  finished: z.array(BotTask),
  /** Stopped by a problem, like one that failed or was cut off, and nobody went on with it. */
  failed: z.array(BotTask),
  /** The main chats that it leads with their tasks, which are in the lists above too. Older engines do not say it. */
  families: z.array(BotFamily).optional(),
  pulls: z.array(BotPull),
  logins: z.array(BotLogin),
  /** The API keys that the user ticked for its tasks. Older engines do not say it. */
  keys: z.array(BotKey).optional(),
  /** `wakes` is only a count and holds nothing: its `of` is always `null`, for windows that expect it. */
  brakes: z.object({ agents: UsedByAgents, tasks: Used, wakes: Used }),
  goals: z.array(BotGoal),
  /** What waits for the user on their list, the newest first, at most a hundred. Older engines do not say it. */
  aside: z.array(BotAside).optional(),
  /** What tasks ask at the end of an answer and Vecdo Bot left to the user, on the same list. Older engines do not say it. */
  left: z.array(BotLeft).optional(),
  /**
   * What the user dropped there of what the last answer of a chat asks, by its number in that answer from 1 (`asksIn`), so
   * that no device asks it again. Older engines do not say it.
   */
  dropped: z.array(z.object({ chatId: Id, turnId: Id, asks: z.array(z.int().positive()) })).optional(),
  /**
   * What was left out in the last week with full permission, the newest first: nobody is asked about it, and it happens
   * when the user asks for it in their own words. Older engines do not say it.
   */
  leftOut: z.array(BotLeftOut).optional(),
  /** What it waits for and goes on with then. Older engines do not say it. */
  waits: z.array(BotWaitsFor).optional(),
})
export type BotBoard = z.infer<typeof BotBoard>

export const VecdoBot = z.object({
  on: z.boolean(),
  /** Its chat, of This computer. `null` until it is turned on for the first time. */
  projectId: Id.nullable(),
  workspaceId: Id.nullable(),
  chatId: Id.nullable(),
  /**
   * It is not woken and what it started is paused, until `bot.resume`. `by`: the user. Engines before
   * 2026-12-23 also stopped it themselves (`vecdo`), when it was woken often. `tasks`: how many of its tasks are paused
   * by it. `kept`: how many questions are kept. `events`: how much happened meanwhile that it will be told.
   */
  stopped: z
    .object({
      at: z.int(),
      by: z.enum(['user', 'vecdo']),
      tasks: z.int().min(0),
      kept: z.int().min(0),
      events: z.int().min(0),
    })
    .nullable(),
  /** Whether it answers the questions of its tasks now. Older engines do not say it. */
  answering: z.boolean().optional(),
  /**
   * Since when it answers nothing any more, because one of the trip wires was touched, with which. It leads its tasks
   * on, and their questions are the user's, until the user lets it answer again. Older engines do not say it.
   */
  halted: z.object({ at: z.int(), why: z.string() }).nullable().optional(),
  /**
   * What the user handed over at once (`bot.handEverything`), while it counts: every project but This computer, with what
   * begins there later, and nothing asks them meanwhile. `until`: `null` until they take it back. `kept`: the tasks and
   * projects that they took back since, by their ids, which are theirs. Older engines do not say it.
   */
  everything: z
    .object({ at: z.int(), until: z.int().nullable(), kept: z.array(Id) })
    .nullable()
    .optional(),
  /**
   * Since when the order of the user stands to finish all that it leads, also what goes live, while everything is handed
   * over. `null`: there is none. Older engines do not say it.
   */
  order: z.int().nullable().optional(),
  /**
   * Whether a task that it leads may merge its own pull request into the main branch while everything is handed over,
   * once every check is green, so that the card for that says so. Only an engine that can do it says `true`.
   */
  merges: z.boolean().optional(),
  /** The login and model that it would work on now. */
  worksOn: z.object({ accountId: Id, model: z.string() }).nullable(),
  /**
   * With what it answers the user's next message. It may be another login than `worksOn`, because what is kept of a
   * login is kept for them. `null`: it cannot. Older engines do not say it.
   */
  next: z.object({ accountId: Id, model: z.string(), effort: Effort.nullable() }).nullable().optional(),
  /**
   * Why it does not work with what the user chose for it (`BotSettings.worksOn`), and with what instead, in words for
   * them. `null`: it does, or nothing is chosen. Older engines do not say it.
   */
  instead: z.string().nullable().optional(),
  /** Why it cannot work now although it is on, like that no login is ticked. */
  problem: z.string().nullable(),
  board: BotBoard,
  /**
   * What it learned from the user's own answers, the newest first, and how often the user was asked in the last seven
   * days and in the seven before. Older engines do not say it.
   */
  learned: z
    .object({ rules: z.array(LearnedRule), asked: z.object({ week: z.int().min(0), before: z.int().min(0) }) })
    .optional(),
  /**
   * The time in which everything was handed over and which the user has not put away yet (`bot.awaySeen`), also after it
   * is over: what happened in it is in `bot.away`. `to`: `null` while it goes on. `back`: when the user came back last, so
   * that the numbers are of another time from then on. Older engines do not say it, nor `back`.
   */
  away: z.object({ from: z.int(), to: z.int().nullable(), back: z.int().nullable().optional() }).nullable().optional(),
  /** The last summary of a day, for clients to tell once. Older engines do not say it. */
  told: BotTold.nullable().optional(),
  /**
   * The last time that goals were done, waited for the user or needed a look, for clients to tell once, like `told`.
   * `stuck`: one of them needs the user. Older engines do not say it.
   */
  goalNews: BotTold.extend({ stuck: z.boolean() }).nullable().optional(),
  /**
   * How many entries its memory has with the orders of the user for it, and a number that is another one after each change
   * of a note, so that a client reads them anew (`bot.memory`). Older engines do not say it.
   */
  notes: z.object({ count: z.int().min(0), rev: z.int() }).optional(),
})
export type VecdoBot = z.infer<typeof VecdoBot>

/** Something that Vecdo Bot did by itself, or that was done with it, as the engine wrote it down. */
export const BotAction = z.object({
  id: Id,
  /**
   * `wake`, `start`, `tell`, `stop`, `suggest`, `stopped`, `resumed`, `on`, `off`, `handed`, `taken`, `ended` when the time
   * of something that was handed over is over, `soon` when that of everything nearly is, `reminded` of what is still
   * handed over, and of the questions
   * of its tasks: `answer`, `allow`, `script` for what Vecdo could not read first and the bot allowed once, `deny`,
   * `prepared`, `left`, `refused`, `halted`, `answers`, `card` of a card that it prepared and what the user did with it,
   * while the user is not asked `chose` for an answer of Vecdo itself, `way`, `aside`, `flood` when a task was paused for
   * wanting too much and `merged` for a pull request that Vecdo merged, of what was set aside for them `letDo`, `done`,
   * `notDone`, `dropped` and `unwanted` when its task wanted that once more, and of what it learned: `learned`, `offered`,
   * `handedOver`, `kept`, `takenBack`, `week`. `docker` when it asked for Docker, `enough` when the user ended the work in
   * a task. Open, for more to come.
   */
  kind: z.string(),
  /**
   * In words. Of what a task asks at the end of an answer there is a row for each question that the bot answered
   * (`replied`), each that it left to the user (`stays`) and each that they dropped (`passed`), and one when it left none
   * any more (`settled`).
   */
  text: z.string(),
  /** The chat that it is about. */
  chatId: Id.nullable(),
  /** The question that it is about, with what the bot did in it. Older engines do not say it. */
  decisionId: Id.nullable().optional(),
  at: z.int(),
})
export type BotAction = z.infer<typeof BotAction>

/** A note that Vecdo Bot wrote for itself. `name`: `memory`, `todo`, or `plans/<name>`. */
export const BotNote = z.object({ name: z.string(), text: z.string(), changedAt: z.int().nullable() })
export type BotNote = z.infer<typeof BotNote>

/** Words of the user in the chat of Vecdo Bot after which it noted something, as the engine has them, without secrets. */
export const NoteSaid = z.object({
  chatId: Id,
  seq: z.int().min(0),
  at: z.int(),
  text: z.string(),
  cut: z.boolean().optional(),
})
export type NoteSaid = z.infer<typeof NoteSaid>

/** Which one of some entries that read the same under one heading, from the top, and how many of them there are. */
export const NoteTwin = z.object({ nth: z.int().min(0), of: z.int().min(2) })
export type NoteTwin = z.infer<typeof NoteTwin>

/**
 * One entry of a note of Vecdo Bot, or of the orders that the user wrote for it. Where it is from the engine knows from what
 * it wrote down itself, and never from what the entry says. Nothing in it is an order or a permission.
 */
export const NoteEntry = z.object({
  /** The heading that it stands under, and all of it as it stands there. With `twin` they name it in `bot.changeNote`. */
  under: z.string(),
  text: z.string(),
  /** `null`: no other one reads the same. */
  twin: NoteTwin.nullable(),
  /** What the user reads of it and changes: without its sign, the time in front of it and what belongs to a step. */
  words: z.string(),
  /** When it was noted. `isDay`: only the day is known. `null`: Vecdo did not keep that yet. */
  noted: z.object({ at: z.int(), isDay: z.boolean() }).nullable(),
  /** When it got other words the last time. */
  changed: z.int().nullable(),
  /** Who wrote it as it stands: the user, the bot right after words of theirs (`said`), or the bot by itself. */
  by: z.enum(['user', 'said', 'bot']).nullable(),
  said: NoteSaid.nullable(),
})
export type NoteEntry = z.infer<typeof NoteEntry>

/** Entries that belong together: the orders, what the user decided, facts, a project, or what stands under another heading. */
export const NoteKind = z.object({
  id: z.string(),
  is: z.enum(['orders', 'decided', 'facts', 'project', 'other']),
  name: z.string(),
  /** Under which heading one more goes. */
  under: z.string(),
  entries: z.array(NoteEntry),
})
export type NoteKind = z.infer<typeof NoteKind>

/** A goal of the todo list with its steps. `goal`: `null` for what stands above the first one. */
export const NoteGoal = z.object({
  goal: NoteEntry.nullable(),
  /** `ticked`: `null` for what has no box. How a step really stands is in `BotBoard.goals`. */
  steps: z.array(NoteEntry.extend({ ticked: z.boolean().nullable() })),
})
export type NoteGoal = z.infer<typeof NoteGoal>

/** What became of an entry in the last 30 days, and can be taken back. */
export const NoteLately = z.object({
  /** What `bot.undoNote` takes. */
  ids: z.array(Id),
  at: z.int(),
  /** The user did it themselves, and else the bot. */
  byUser: z.boolean(),
  /** `memory`, `orders`, `todo` or `plans/<name>`. */
  note: z.string(),
  /** Where it stands or stood, like the name of its kind. */
  where: z.string(),
  /**
   * Its words before and since. Without `now` it was taken out. Without `was` it is new, or a plan that the user changed,
   * of which only the name stands here.
   */
  was: z.string().nullable(),
  now: z.string().nullable(),
  /** How many steps went along with a goal. */
  steps: z.int().min(0),
})
export type NoteLately = z.infer<typeof NoteLately>

/** All that Vecdo Bot remembers, entry by entry, as the owner chose on 2027-01-02. */
export const BotMemory = z.object({
  /** As `VecdoBot.notes` has it. */
  rev: z.int(),
  /** The orders, what the user decided and the facts first, also without an entry. */
  kinds: z.array(NoteKind),
  todo: z.array(NoteGoal),
  /** The one that was changed last first. */
  plans: z.array(z.object({ name: z.string(), text: z.string(), changed: z.int().nullable() })),
  lately: z.array(NoteLately),
})
export type BotMemory = z.infer<typeof BotMemory>

/** What a change of the notes left there, with the ids that take it back. None: it stood there already as it was asked. */
export const BotMemoryChanged = z.object({ memory: BotMemory, ids: z.array(Id) })
export type BotMemoryChanged = z.infer<typeof BotMemoryChanged>

export const Change = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('settings'), settings: Settings }),
  z.object({ kind: z.literal('pause'), pause: PauseState }),
  z.object({ kind: z.literal('account'), account: Account }),
  z.object({ kind: z.literal('project'), project: Project }),
  z.object({ kind: z.literal('workspace'), workspace: Workspace }),
  z.object({ kind: z.literal('chat'), chat: Chat }),
  z.object({ kind: z.literal('mcp'), server: McpServer }),
  z.object({ kind: z.literal('allowed'), allowed: Allowed }),
  /** Gone for good: a project that Vecdo forgot, or a task that was deleted, with its chats. */
  z.object({
    kind: z.literal('removed'),
    what: z.enum(['account', 'mcp', 'allowed', 'project', 'workspace', 'automation', 'idea', 'backup']),
    id: Id,
  }),
  z.object({ kind: z.literal('decider'), run: DeciderRun }),
  /** Also each time one of its runs starts, is skipped or could not start, so that its last run and next time are new. */
  z.object({ kind: z.literal('automation'), automation: Automation }),
  z.object({ kind: z.literal('followup'), followUp: FollowUp }),
  z.object({ kind: z.literal('idea'), idea: Idea }),
  z.object({ kind: z.literal('preference'), preference: Preference }),
  /** Only for a connection that proved a device: all devices as they are now. */
  z.object({ kind: z.literal('devices'), devices: z.array(Device) }),
  /** Only for a connection that proved a device: everything of the terminal that waits for a yes in an app. */
  z.object({ kind: z.literal('confirmations'), confirmations: z.array(Confirmation) }),
  z.object({ kind: z.literal('backup'), backup: Backup }),
  /** Something of the local setup of a project is new, was used or went (`local.list`). */
  z.object({ kind: z.literal('local'), projectId: Id }),
  /** A card that Vecdo Bot prepared is new, or stands otherwise now (`bot.cards`). */
  z.object({ kind: z.literal('card'), card: BotCard }),
  /** Vecdo Bot or its board, at most once in a moment, however much changes. */
  z.object({ kind: z.literal('bot'), bot: VecdoBot }),
])
export type Change = z.infer<typeof Change>

// ---- Requests ----

export const methods = {
  /** Must be the first request on a connection. */
  hello: {
    params: z.object({ protocol: z.int(), token: z.string() }),
    /** `challenge`: what a device signs next to prove itself (`device.prove`). Older engines do not say it. */
    result: z.object({ protocol: z.int(), challenge: z.string().optional() }),
  },
  /**
   * Proves the device of this connection, with its signature over `challengeText` of the challenge that `hello` gave.
   * Without it a connection only reads. An app that the engine does not know comes in with `introduction`, the signature
   * of the key of the terminal over `introductionText`: accepted when it is the first app, else `pending` until an
   * accepted app says it is the user's. `level`: what this connection may do now. `standsIn`: the terminal where the
   * engine knows no app, like on a server, which may do what an app may. Never for a phone, which has a door of its own.
   */
  'device.prove': {
    params: z.object({
      id: Id,
      kind: ClientKind,
      name: Name,
      publicKey: z.string().min(1).max(1_000),
      tied: z.boolean(),
      signature: z.string().min(1).max(1_000),
      introduction: z.string().min(1).max(1_000).nullable().optional(),
    }),
    result: z.object({ level: Level, device: Device.nullable(), standsIn: z.boolean() }),
  },
  /** The devices that the engine knows, the first added first. */
  'device.list': { params: z.object({}), result: z.array(Device) },
  /** Says that a pending app is the user's, from an accepted app, which signs it with the key it saw. */
  'device.accept': { params: z.object({ id: Id, publicKey: z.string().min(1).max(1_000) }), result: Device },
  /**
   * Adds a phone of the user, from an accepted app, which signs it with the key that it saw, a P-256 one. The phone then
   * comes in by its own door and may do only what `phone.ts` has. `tied`: its key is kept in the hardware of the phone.
   */
  'device.add': {
    params: z.object({
      id: Id,
      kind: z.literal('phone'),
      name: Name,
      publicKey: z.string().min(1).max(1_000),
      tied: z.boolean(),
    }),
    result: Device,
  },
  /** Forgets a device, and with it everything that only it had granted. Never the device that asks. */
  'device.remove': { params: z.object({ id: Id }), result: z.object({}) },
  /**
   * From a pending app, when no accepted app of the user is left, like after the keychain lost its key: every other app
   * is forgotten and this one is the first. Every app that was known before says so to the user.
   */
  'device.startOver': { params: z.object({}), result: Device },
  /** Takes the key of the terminal away, after which `vecdo` in a terminal only reads, or makes a new one. */
  'device.terminal': { params: z.object({ on: z.boolean() }), result: z.array(Device) },
  /** What grants something without the signature of an accepted device, like what was allowed before devices had keys. */
  'grant.unproven': { params: z.object({}), result: z.array(Unproven) },
  /** Takes over what `grant.unproven` named, with the signature of this app. What is not in effect is left out. */
  'grant.adopt': {
    params: z.object({ subjects: z.array(Subject).max(20_000) }),
    result: z.object({ adopted: z.int() }),
  },
  /** What the terminal asked that waits for a yes in an app. */
  'confirmation.list': { params: z.object({}), result: z.array(Confirmation) },
  /**
   * Yes or no to a request of the terminal. With yes, `proof` is the signature of this app over `requestText` of
   * exactly that request, when it is one of `PROVEN`.
   */
  'confirmation.answer': {
    params: z.object({ id: Id, yes: z.boolean(), proof: Proof.optional() }),
    result: z.object({}),
  },
  /**
   * From now on sends every change of the settings, accounts, projects, workspaces, chats, MCP servers and commands that
   * are always allowed as a `change` message, so that lists stay up to date without asking again. Send this first and
   * read the lists after it: a change that comes after a list is newer than the list. Decisions come as `decision`
   * messages to every client anyway.
   */
  'engine.watch': { params: z.object({}), result: z.object({}) },
  /**
   * How many turns run now, also those that wait for a decision. Every version answers it the same way, so that a client
   * of another version can ask whether restarting the engine would stop work. `installing`: what else a restart would cut
   * off, whoever began it, which older engines do not say. Not there while there is nothing.
   */
  'engine.status': {
    params: z.object({}),
    result: z.object({ running: z.int().min(0), installing: z.array(InstallNow).optional() }),
  },
  /**
   * Ends the engine and everything it runs, after the answer, like the signal SIGTERM does on macOS and Linux. Windows
   * has no such signal: there ending a process from outside gives it no time to stop its agents. `forGood`: no other one
   * starts right after it, like for an update, so what the tasks left running and nobody uses ends first.
   */
  'engine.quit': { params: z.object({ forGood: z.boolean().optional() }), result: z.object({}) },
  /** The task that the diagnostics would hold, the newest of all chats, which the user sees before saving them. */
  'diagnostics.task': { params: z.object({}), result: z.object({ turnId: Id, title: z.string() }).nullable() },
  /**
   * One text that helps whoever helps the user find out why something does not work: the versions of Vecdo and the
   * system, the data guard, the agents found, the accounts without their names, and a task with the ends of its logs,
   * every text in them hidden of its secrets and cut short. No keys, passwords, logins, email addresses, names of
   * accounts or of the user; the home folder is ~. `client` is the app that asks, like "Vecdo 0.2.0, Electron 45.6.1".
   * `turnId` is the task that `diagnostics.task` showed, `null` for none, and else the newest. `name` is the name for
   * its file.
   */
  'diagnostics.collect': {
    params: z.object({ client: z.string().max(200).optional(), turnId: Id.nullable().optional() }),
    result: z.object({ name: z.string(), text: z.string() }),
  },
  'settings.get': { params: z.object({}), result: Settings },
  /** Whether the engine starts when the user logs in, and again after a crash, which this system may not offer. */
  'service.get': { params: z.object({}), result: z.object({ supported: z.boolean(), on: z.boolean() }) },
  'service.set': {
    params: z.object({ on: z.boolean() }),
    result: z.object({ supported: z.boolean(), on: z.boolean() }),
  },
  /**
   * Only what changes. Of the Decider, Vecdo Bot and Full access for every project too, so that one choice leaves the
   * others as they are. Vecdo Bot is turned on and off with `bot.switch`, never here.
   */
  'settings.set': {
    params: Settings.omit({ fullPermissionBegan: true })
      .partial()
      .extend({
        decider: DeciderSettings.partial().optional(),
        vecdoBot: BotSettings.omit({ on: true }).partial().optional(),
        voice: VoiceSettings.partial().optional(),
        fullAccess: FullAccess.partial().optional(),
        docker: DockerSettings.partial().optional(),
        leftRunning: LeftSettings.partial().optional(),
      }),
    result: Settings,
  },
  /**
   * An app turns full permission on for every project by itself, once, as the owner decided on 2026-12-27: in a Vecdo that
   * has it from an update, as soon as its window is there, which tells the user in the same moment. Refused where anybody
   * has said something about it already, on or off, so that no later update turns it on again. `answerAfter`: how long a
   * question waits from then on, where the user chose nothing. What waits for them now is not judged by it.
   */
  'permission.begin': {
    params: z.object({ answerAfter: z.int().min(1).max(1440).optional() }),
    result: Settings,
  },
  /** The user has closed the notice of that, so that no app shows it any more. */
  'permission.told': { params: z.object({}), result: Settings },
  /** Without `home` the account gets a new folder and has to sign in. With `key` it uses an API key instead. */
  'account.add': {
    params: z.object({
      id: Id,
      family: Family,
      label: Name,
      home: z.string().nullable().optional(),
      key: z.object({ secret: Secret, budget: Budget }).optional(),
    }),
    result: Account,
  },
  /** Changes the monthly budget of an API key, or replaces the key. */
  'account.change': {
    params: z.object({ id: Id, budget: Budget.optional(), secret: Secret.optional() }),
    result: Account,
  },
  /** The accounts, in the order they were added. With `removed` also those that were removed, for names in old chats. */
  'account.list': { params: z.object({ removed: z.boolean().optional() }), result: z.array(Account) },
  'account.rename': { params: z.object({ id: Id, label: Name }), result: Account },
  /**
   * Removes an account from Vecdo, while it works on no task. Its old turns keep it and its login folder stays where it
   * is, so a chat it had can go on with another account. The key of an API key is removed from the keychain.
   */
  'account.remove': { params: z.object({ id: Id }), result: z.object({}) },
  /** Asks the CLI for the plan, the models and the limits. Takes a moment, but uses nothing of the plan. */
  'account.check': { params: z.object({ id: Id }), result: Account },
  /**
   * Pauses an account, now or from a time to come, or resumes it with `null`. What works on it finishes, unless the pause
   * says to stop it (`Pause.stop`). A time that has passed is refused.
   */
  'account.pause': { params: z.object({ id: Id, pause: Pause.nullable() }), result: Account },
  /**
   * Opens the sign-in page of the CLI in the browser and answers when the user is done. What the browser says is not
   * known: one that refuses the account never comes back, and then this waits until it is stopped, or for some minutes. It
   * ends with the connection that asked for it.
   */
  'account.login': { params: z.object({ id: Id }), result: Account },
  /**
   * Stops the sign-in of an account that `account.login` or `account.separate` waits for, which answers with an error at
   * once. The program of the CLI ends behind it, and what the browser brings then is not taken. Nothing when none is open.
   */
  'account.stopLogin': { params: z.object({ id: Id }), result: z.object({}) },
  /**
   * How the sign-in of an account that waits gets its answer. `null` when none waits, or when only the browser can give
   * it, as for Antigravity where it does not run on Windows, and for a Codex from before it had codes.
   */
  'account.signInState': { params: z.object({ id: Id }), result: SignInState.nullable() },
  /**
   * The browser of the user does not come back: the sign-in that waits goes on with another page, which shows a code, or
   * with one that the CLI gives (`account.deviceCode`) and that is there when this has answered.
   */
  'account.signInByCode': { params: z.object({ id: Id }), result: z.object({}) },
  /**
   * The code that the page shows, for the CLI that waits for it, and for nothing else: Vecdo stores and logs it nowhere.
   * Whether it was right says the answer of the `account.login` that waits. An error of this one says what is wrong with
   * a code that the CLI did not take, while the sign-in goes on waiting for another one.
   */
  'account.signInCode': { params: z.object({ id: Id, code: z.string().min(1).max(4096) }), result: z.object({}) },
  /**
   * The code that the user enters on a page of the agent's maker, while the sign-in waits for that by `device`. `null`
   * before it is there, and once it has run out. Vecdo stores and logs it nowhere.
   */
  'account.deviceCode': { params: z.object({ id: Id }), result: DeviceCode.nullable() },
  /** Opens that page in the browser. */
  'account.openDevicePage': { params: z.object({ id: Id }), result: z.object({}) },
  /** Back from the code of a `device` to the browser that comes back by itself. */
  'account.signInByBrowser': { params: z.object({ id: Id }), result: z.object({}) },
  /**
   * The account is the login the CLI has now, after the terminal signed in with another one in the CLI's own folder:
   * "Use it here". Its chats go on with that login.
   */
  'account.follow': { params: z.object({ id: Id }), result: Account },
  /**
   * Gives a login that shares the folder of the user's own CLI (`home` is `null`) a folder of its own, with a sign-in of
   * its own there, which opens the browser. Its agents then never reach the user's own CLI settings.
   */
  'account.separate': { params: z.object({ id: Id }), result: Account },
  /**
   * A git repository, or a folder without git, which never gets git by itself. With `create` the folder is made first.
   * Adding the same folder again returns the project it already is.
   */
  'project.add': { params: z.object({ id: Id, path: z.string(), create: z.boolean().optional() }), result: Project },
  /**
   * This computer, the place for chats about no folder (`Project.computer`), made the first time with this `id`. After
   * that, the same project, whatever the `id`; one that was removed from Vecdo comes back without its tasks.
   */
  'project.computer': { params: z.object({ id: Id }), result: Project },
  /**
   * Clones a repository from its address, like `https://github.com/me/shop.git` or `git@github.com:me/shop.git`, into a
   * new folder `path`, and adds it as a project. It takes as long as the download. The same `id` again waits for the one
   * that runs, or returns the project, when the first try has made it. With `create` the folder that it goes into is made
   * where it is missing. With `repositoryOf` it becomes another repository of that project instead, like the backend of
   * an app, and the result is that project; the same `path` again returns it as well.
   */
  'project.clone': {
    params: z.object({
      id: Id,
      url: z.string().trim().min(1).max(2_000),
      path: z.string().min(1),
      create: z.boolean().optional(),
      repositoryOf: Id.optional(),
    }),
    result: Project,
  },
  'project.list': { params: z.object({}), result: z.array(Project) },
  /**
   * The repositories that the user's GitHub account can reach, the newest first, to pick one to clone. They come from the
   * GitHub CLI, \`gh\`, which keeps the sign-in: Vecdo never sees the token. Kept a few minutes, unless \`refresh\`.
   * \`unauthorized\` when gh is not signed in, \`not_found\` when it is not installed.
   */
  'github.repos': { params: z.object({ refresh: z.boolean().optional() }), result: z.array(GithubRepo) },
  /** Whether GitHub is connected, and how far connecting it is. Asks GitHub who is signed in, so it takes a moment. */
  'github.state': { params: z.object({}), result: GithubState },
  /**
   * Connects GitHub: the user pressed the button and signs in themselves, in their own browser. Vecdo gets the GitHub CLI
   * first where there is none. Ends with who is signed in, or with `null` when it was cancelled (`github.stop`). Another
   * request joins one that runs, and one for somebody who is signed in already ends at once.
   */
  'github.connect': { params: z.object({}), result: z.object({ name: z.string().nullable() }) },
  /**
   * The code that the user enters on the page of GitHub while it waits, `null` when none does. Whoever has it can sign the
   * GitHub CLI in with an account of their own, so only an app gets it.
   */
  'github.code': { params: z.object({}), result: DeviceCode.nullable() },
  /** Opens that page in the browser of the user. */
  'github.openPage': { params: z.object({}), result: z.object({}) },
  /** Ends connecting GitHub, like when the user cancels it. Nothing happens when none runs. */
  'github.stop': { params: z.object({}), result: z.object({}) },
  /**
   * Gives a project another name, like the name of its product when it has several repositories. Its folder, its notes
   * and its tasks stay as they are.
   */
  'project.rename': { params: z.object({ id: Id, name: Name }), result: Project },
  /** The other repositories of the same product, each a whole path of a folder, the project's own folder not among them. */
  'project.repositories': {
    params: z.object({ projectId: Id, paths: z.array(z.string().min(1)).max(20) }),
    result: Project,
  },
  /** The local branches of a repository, newest first. None for a folder without git. */
  'project.branches': { params: z.object({ projectId: Id }), result: z.array(ProjectBranch) },
  /**
   * Warms the newest commit of `from` (or the branch the project is on) from `origin` in the background, before a new
   * task is sent. Joins an in-flight fetch for the same branch and returns at once; failures are ignored.
   */
  'project.prefetch': {
    params: z.object({ projectId: Id, from: BranchName.nullable().optional() }),
    result: z.object({}),
  },
  /** The same, with what Vecdo knows about the server. Asks no server, so it answers at once. */
  'branch.list': { params: z.object({ projectId: Id }), result: BranchList },
  /**
   * Gets what is new on the server, `git fetch --prune`, and answers with the branches then. Changes no branch, so the
   * menu of branches does it by itself when it opens. One fetch of a repository at a time: another request joins the
   * one that runs, and one just after a fetch that worked asks the server nothing.
   */
  'branch.fetch': { params: z.object({ projectId: Id }), result: BranchList },
  /**
   * Sync: fetches like `branch.fetch`, then brings forward the branches that are only behind their copy on origin,
   * fast-forward only. Never one with commits of its own, with changes that are not committed, of a task that works or
   * in a folder that is not Vecdo's; it rewrites no history and deletes no branch, only origin's list forgets those
   * deleted there. Asking again brings only what is new by then.
   */
  'branch.sync': { params: z.object({ projectId: Id }), result: BranchSyncResult },
  /**
   * Deletes the local branches that are merged into the main branch, when the user asks, and gives their names. The main
   * branch, the branch the project is on and branches that a folder or a task has stay. Asking again deletes nothing.
   */
  'branch.cleanup': { params: z.object({ projectId: Id }), result: z.object({ deleted: z.array(z.string()) }) },
  /** What switching the folder of a project or of a task to another branch would do. Changes nothing. */
  'branch.preview': { params: SwitchTarget, result: BranchSwitch },
  /** Switches the folder of a project or of a task to another branch, when the preview allows it. */
  'branch.switch': { params: SwitchTarget, result: BranchSwitch },
  /**
   * Gives a folder without git a git of its own, when the user says so: `git init` and a first commit with their own git
   * name, without packages like `node_modules`. New tasks then get branches; those of before stay copies, which
   * `workspace.apply` can still put into the folder. Nothing happens while a task of the folder runs. Nothing happens
   * either while tasks have changes that are not in the folder yet: `left` names them and their files, so that a client can
   * ask to put them in first, or to connect `anyway`. Nor while git does not know whom its versions are by
   * (`needsAuthor`): then a client asks for the `author`, which only this folder gets.
   */
  'project.connectGit': {
    params: z.object({ id: Id, anyway: z.boolean().optional(), author: GitAuthor.optional() }),
    result: z.object({
      project: Project,
      left: z.array(z.object({ workspaceId: Id, files: z.array(z.string()) })),
      needsAuthor: z.literal(true).optional(),
    }),
  },
  /**
   * How freely the agents of a project work. `full`: as in the user's own terminal, without the data guard and without
   * the usual questions, also for its checks; deleting data, rewriting git history that the engine could not keep first and spending money are still asked.
   * Reviewers and the Decider always only look, in the guard. A turn that runs keeps how it started until its next
   * message.
   */
  'project.access': { params: z.object({ id: Id, access: ProjectAccess }), result: Project },
  /**
   * The projects that have a web frontend, for what the user keeps for themselves there (`Settings.fullAccess`), each
   * with what says so, like "it has index.html". The engine finds it in their files, which takes a moment the first time.
   */
  'project.frontends': { params: z.object({}), result: z.array(z.object({ projectId: Id, by: z.string() })) },
  /**
   * Turns full permission on or off in one project (`Settings.fullPermission`), or takes it from the settings again with
   * `null`. It counts at once, also in a turn that runs: the next permission goes by it. A question that waits already
   * stays, until someone answers it. Turning it off grants nothing, so a terminal may do it without a yes in an app.
   */
  'project.fullPermission': { params: z.object({ project: Id, on: z.boolean().nullable() }), result: Project },
  /** Leaves a project out of the sidebar, or shows it again. Its tasks go on, and their questions still come. */
  'project.hide': { params: z.object({ id: Id, hidden: z.boolean() }), result: Project },
  /** Whether the documents of a project are brought up to date with what its tasks change: ask, always or never. */
  'project.docs': { params: z.object({ id: Id, docs: DocsSetting }), result: Project },
  /**
   * Vecdo forgets a project and deletes its tasks like `workspace.delete`, with Vecdo's own copies of the folder. The
   * folder itself, and the rules of the project, stay as they are: adding the folder again brings the project back without
   * its tasks. Refused while a task of it works or waits for the user. `kept`: branches that stay, see `workspace.delete`.
   */
  'project.remove': { params: z.object({ id: Id }), result: z.object({ kept: z.array(z.string()) }) },
  /**
   * Makes a new branch and folder for a task, from the branch the project is on now, or from `from`. With `branch` the
   * task goes on with a branch that is there already, in a folder of its own, and makes no new one. Git lets only one
   * folder have a branch, so one that is checked out somewhere is refused, with the folder that has it. A folder without
   * git has no branches. With `repositories`, the task may change those other repositories of the project too, as with
   * `workspace.addRepository`.
   */
  'workspace.create': {
    params: z.object({
      id: Id,
      projectId: Id,
      name: Name,
      from: BranchName.nullable().optional(),
      branch: BranchName.nullable().optional(),
      repositories: z.array(z.string().min(1)).max(20).optional(),
      /** The main chat the task belongs to, or the main chat of the task of that chat. */
      leadChatId: Id.nullable().optional(),
    }),
    result: Workspace,
  },
  /**
   * Lets a task change another repository of its project too, from its next message on: it gets a folder of its own
   * there, on a new branch from the branch the repository is on now. Only a repository with git and a commit can be
   * changed. One that the task has already stays as it is.
   */
  'workspace.addRepository': { params: z.object({ id: Id, repository: z.string().min(1) }), result: Workspace },
  /** Without `projectId` the workspaces of all projects. */
  /**
   * Archives a task: it leaves the sidebar and its folders are removed, which frees the disk. Its chats, its branches and
   * what was not committed are kept, and `workspace.restore` brings them back. Refused while it works or waits for the user.
   *
   * Refused as `invalid` where files would go for good with it (`workspace.losses`), so that nobody loses one without a
   * word. `losing`: the names of those that the user was shown and let go, or `null` where they were told that Vecdo cannot
   * see which there are, and archived it all the same. Any other file keeps the task.
   */
  'workspace.archive': {
    params: z.object({ id: Id, losing: z.array(z.string()).nullable().optional() }),
    result: Workspace,
  },
  /** What would go for good if these tasks were archived now. It only looks. */
  'workspace.losses': { params: z.object({ workspaceIds: z.array(Id).min(1).max(200) }), result: z.array(TaskLosses) },
  /**
   * Brings an archived task back: its folders on their branches again, with what was not committed when it was archived.
   * One that was hidden before that is in the lists again too.
   */
  'workspace.restore': { params: z.object({ id: Id }), result: Workspace },
  /**
   * Leaves tasks out of the lists, or shows them there again. Nothing else changes: what works goes on, and their folders,
   * branches and chats stay. The tasks that a main chat split off go with it, and come back with it. One that is hidden
   * already is hidden anew, for what came up in it meanwhile. An archived one is in no list and stays as it is, and one
   * that is gone is left out. Returns all tasks that it was done to, as they are now. When the user writes in a hidden
   * task themselves, it shows again.
   *
   * `was`: for an Undo. Each of these tasks gets back exactly how it was hidden, by which it comes back with its main chat
   * or stays by itself, and nothing goes along with it. An engine that does not know it only hides or shows them.
   */
  'workspace.hide': {
    params: z.object({
      workspaceIds: z.array(Id).min(1).max(1_000),
      hidden: z.boolean(),
      was: z.array(WasHidden).max(1_000).optional(),
    }),
    result: z.array(Workspace),
  },
  /**
   * Deletes a task for good: its chats, its folders and Vecdo's copies of them, whose files go from the disk right after
   * that, in the background. A branch that Vecdo made for it goes too, unless it has commits that are merged nowhere: then
   * it stays, and `kept` names it. What its turns cost stays in the usage. Refused while it works or waits for the user.
   */
  'workspace.delete': { params: z.object({ id: Id }), result: z.object({ kept: z.array(z.string()) }) },
  /**
   * Archives many tasks, each as `workspace.archive` does. Each is looked at anew when its turn comes: one that began to
   * work, in which something is open or that would lose a file stays, with why, and the others go on. One that is archived
   * already counts as done, so the same request again does nothing twice.
   *
   * `open`: the user was told that this task is not done, and archives it all the same. `losing`: as of
   * `workspace.archive`.
   */
  'workspace.archiveMany': {
    params: z.object({
      tasks: z
        .array(
          z.object({
            workspaceId: Id,
            open: z.boolean().optional(),
            losing: z.array(z.string()).nullable().optional(),
          }),
        )
        .min(1)
        .max(MANY_FOLDERS),
    }),
    result: DoneToMany,
  },
  /** Brings many archived tasks back, each as `workspace.restore` does. One that is there already counts as done. */
  'workspace.restoreMany': {
    params: z.object({ workspaceIds: z.array(Id).min(1).max(MANY_FOLDERS) }),
    result: DoneToMany,
  },
  /** What would go for good if these tasks were deleted now, also archived ones. It only looks. Without those that are gone. */
  'workspace.look': {
    params: z.object({ workspaceIds: z.array(Id).min(1).max(MANY_FOLDERS) }),
    result: z.array(TaskLook),
  },
  /**
   * Deletes many tasks for good, each as `workspace.delete` does. `mark`: how the task was when it was looked at
   * (`workspace.look`), which is what the user agreed to. One that is not like that any more stays, with why, and so does
   * one that works or waits for the user. One that is gone already counts as done. `kept`: the branches that stay.
   */
  'workspace.deleteMany': {
    params: z.object({
      tasks: z
        .array(z.object({ workspaceId: Id, mark: z.string() }))
        .min(1)
        .max(MANY_FOLDERS),
    }),
    result: DoneToMany.extend({ kept: z.array(z.string()) }),
  },
  /**
   * Moves a task to another project, like a chat that was started in the wrong one: it gets a new folder there on a new
   * branch, and its chats, its notes and the pages that it showed go along. Only a task without work of its own in its
   * folder, which would belong to the project it leaves, and refused while it works or waits for the user. `tasks`: tasks
   * of its chats that go along; `stayed` says which of them did not, and why. Repeated, it changes nothing.
   */
  'workspace.move': {
    params: z.object({ id: Id, projectId: Id, tasks: z.array(Id).max(100).optional() }),
    result: z.object({ workspace: Workspace, stayed: z.array(z.object({ name: z.string(), why: z.string() })) }),
  },
  'workspace.list': { params: z.object({ projectId: Id.optional() }), result: z.array(Workspace) },
  /** What Vecdo's own folder takes on the disk: by project and task, and the rest. It measures, which takes a moment. */
  'storage.get': { params: z.object({}), result: Storage },
  /**
   * The tasks that could be cleaned up, of one project or of all: the finished ones first, then the others, the biggest
   * first. It asks the servers of the projects what was merged, and measures, which takes a moment. `working` is how many
   * were left out, because they work or wait for the user now. Never the runs of automations, whose folders they manage
   * themselves, and never the chats of This computer. `workspace.archive` cleans one up, and `workspace.restore` brings
   * it back. `quick`: only from what is known here, without asking servers and without sizes (`bytes` is 0), for a count.
   *
   * For a list that fills in as it is found, as the owner chose on 2026-12-19: `workspaceIds` asks about these tasks only,
   * and `sizes: false` measures nothing (`bytes` is 0), which `storage.sizes` does later. A server is waited for a few
   * seconds only, each project by itself, so that one that does not answer holds up only the tasks of its own project,
   * which then count as they are known here.
   */
  'storage.finished': {
    params: z.object({
      projectId: Id.optional(),
      quick: z.boolean().optional(),
      workspaceIds: z.array(Id).optional(),
      sizes: z.boolean().optional(),
    }),
    result: z.object({ tasks: z.array(FinishedTask), working: z.int() }),
  },
  /**
   * What the folders of these tasks take on the disk, each measured by itself. One that was measured a moment ago is
   * said again without measuring. Tasks that are archived or gone are left out.
   */
  'storage.sizes': {
    params: z.object({ workspaceIds: z.array(Id).max(200) }),
    result: z.object({ sizes: z.array(z.object({ workspaceId: Id, bytes: z.int() })) }),
  },
  /**
   * Frees the disk without losing work. `built`: what git ignores and an install or a build makes again, in the folders
   * of tasks that do not work or wait now, all or those of `workspaceIds`. `copies`: copies of the database that Vecdo
   * does not read. `logs`: logs older than a week. `backups`: what the backups and the histories of folders without git
   * keep a second time, and never the only copy of anything, also not of what no branch names. `unused`: archives the
   * tasks that nobody has used for 30 days and in which nothing is open, all or those of `workspaceIds`, but none that is
   * hidden. Returns how much was freed, and what was left as it was, with why: `left` for `backups`, and `stayed` for
   * `unused`, like a task with files that would go for good. Older engines do not say that.
   */
  'storage.clean': {
    params: z.object({ what: StorageClean, workspaceIds: z.array(Id).optional() }),
    result: z.object({
      freed: z.int(),
      left: z.array(StorageLeft).optional(),
      stayed: z.array(z.object({ workspaceId: Id, why: z.string() })).optional(),
    }),
  },
  /**
   * What agents did between the edges, which the client makes in its own time zone, like the days of a month: column i
   * counts from edges[i] up to edges[i + 1]. A turn, a decision of the Decider, tokens and costs count in the column in
   * which they began or were said, a review with its turn. With `accountId`, only what that account did. With `columns`,
   * only what was done in these of them, by their places from 0, like in two days of a month: the others are empty then.
   * Reads only what Vecdo has kept, nothing is asked of a CLI.
   */
  'usage.get': {
    params: z.object({
      edges: z
        .array(z.int().min(0))
        .min(2)
        .max(400)
        .refine((edges) => edges.every((edge, index) => index === 0 || edge > (edges[index - 1] ?? 0)), 'Ascending'),
      accountId: Id.optional(),
      columns: z.array(z.int().min(0)).min(1).max(400).optional(),
    }),
    result: Usage,
  },
  /**
   * What the checks of an account said about its limits since the longest of those that run now began, oldest first,
   * for the line of its week. A check that said the same as the one before is not kept.
   */
  'limits.history': { params: z.object({ accountId: Id }), result: z.array(LimitCheck) },
  /**
   * What the task has changed, also what is not committed yet. With `repository`, in its folder of that other
   * repository, like in the four requests below.
   */
  'workspace.changes': {
    params: z.object({ id: Id, repository: z.string().optional() }),
    /** `behind`: how far the main branch has gone on, `null` without one or in a copy of a folder without git. */
    result: z.object({ base: z.string(), files: z.array(FileChange), behind: Behind.nullable() }),
  },
  /** The hosts that the programs of a task reached through Vecdo, the last one first: on Windows, else none. */
  'workspace.network': { params: z.object({ id: Id }), result: z.array(NetworkHost) },
  /**
   * Brings the newest of the main branch into a folder of a task, when the user asks: merged by git when it can, else
   * nothing is touched and the answer names the files for the agent. Refused while the task works or waits.
   */
  'workspace.update': { params: z.object({ id: Id, repository: z.string().optional() }), result: UpdateFromMain },
  /** The changes as a patch, of one file or of all. A very long one is cut. */
  'workspace.diff': {
    params: z.object({ id: Id, path: z.string().optional(), repository: z.string().optional() }),
    result: z.object({ patch: z.string(), isCut: z.boolean() }),
  },
  /** What is in one folder of a task, folders first, without what `.gitignore` leaves out. Without `path` its top. */
  'workspace.files': {
    params: z.object({ id: Id, path: TaskPath.optional(), repository: z.string().optional() }),
    result: z.array(FileEntry),
  },
  /**
   * Where the files and folders are that a chat of a task names, for its links, as the owner asked on 2026-12-09: each
   * path as written, relative to the task's own folder, whole, or starting with `~/`. In the same order, each is `null`
   * when it is not there or Vecdo does not show it. Outside the folders of the task Vecdo only shows what is in a folder
   * of its project, in a folder shared with a message of the task, in the home folder or in a temporary folder, and
   * never a path of another computer. It opens none of them.
   */
  'workspace.locate': {
    params: z.object({ id: Id, paths: z.array(z.string().min(1).max(1_000)).max(LOCATE_PATHS) }),
    result: z.array(Located.nullable()),
  },
  /**
   * The text of an artifact that an agent of the project showed, as it is now. `chatId`: the chat that shows it, which
   * may have come from another project with a page of the same name (`workspace.move`).
   */
  'artifact.read': {
    params: z.object({ projectId: Id, name: ArtifactName, chatId: Id.optional() }),
    result: z.object({ kind: ArtifactKind, text: z.string() }),
  },
  /**
   * Files and folders whose paths fit what the user typed after "@" in a message, the best first, at most 50: of the
   * task, as it is now, or of the folder of the project before it has a task. Never what `.gitignore` leaves out.
   */
  'files.find': {
    params: z.object({ projectId: Id, workspaceId: Id.optional(), query: z.string().max(200) }),
    result: z.array(FoundPath),
  },
  /**
   * The text of one file of a task as it is now, `null` for a file that is not text. A very long one is cut. Only what
   * `workspace.files` lists can be read.
   */
  'workspace.read': {
    params: z.object({ id: Id, path: TaskPath, repository: z.string().optional(), preview: z.boolean().optional() }),
    result: z.object({
      /** A bounded, complete file for the panel viewer, only on a preview request. */
      preview: z.object({ mediaType: z.string(), data: z.string(), size: z.int().min(0) }).optional(),
      text: z.string().nullable(),
      isCut: z.boolean(),
      /** A picture, like a render or a screenshot an agent made, as base64: `null` for anything else. */
      picture: z.object({ mediaType: z.string(), data: z.string() }).nullable().optional(),
    }),
  },
  /**
   * A shell of the user in the folder of a task, for the terminal of the tool panel. Its output comes as
   * `terminal.output` to the clients that have opened it, and is not stored. Opening the same `id` again, also after a
   * lost connection, gives the same shell, and `output` is what it has shown lately.
   */
  'terminal.open': {
    params: z.object({ id: Id, workspaceId: Id, cols: TerminalSize, rows: TerminalSize }),
    result: z.object({ output: z.string() }),
  },
  /**
   * This client shows the pages of the browser of the tasks, like the desktop app: the engine sends it what agents do in
   * them as `browser.command`, and it answers each with `browser.result`. The last client that says so does it.
   */
  'browser.host': { params: z.object({}), result: z.object({}) },
  'browser.result': { params: z.object({ id: Id, reply: BrowserReply }), result: z.object({}) },
  /**
   * The user's key of Google AI Studio, which the app keeps sealed: the engine only has it in memory, forgets it when it
   * was not used for a while, and never gives it back. `null` forgets it now. `check` asks Google whether it works, with
   * a request that costs nothing.
   */
  'voice.key': {
    params: z.object({ key: Secret.nullable(), check: z.boolean() }),
    result: VoiceKeyState,
  },
  /**
   * Opens the microphone's way to Google for this client, one at a time. What comes of it, also why it did not work, comes
   * as `voice` messages with this `id`. The app sends the sound with `voice.sound` at once, also before Google listens.
   */
  'voice.start': { params: z.object({ id: Id, kind: VoiceKind, here: VoiceHere }), result: z.object({}) },
  /** A piece of what the microphone hears: PCM at `VOICE_RATE`, 16 bits, in base64. For one that has ended it is nothing. */
  'voice.sound': { params: z.object({ id: Id, data: z.base64().max(128 * 1024) }), result: z.object({}) },
  /** The user has said all: the last words come, and then the end. */
  'voice.done': { params: z.object({ id: Id }), result: z.object({}) },
  /** Closes at once and throws away what was said. */
  'voice.stop': { params: z.object({ id: Id }), result: z.object({}) },
  /** The user went somewhere else in the app while they talk. */
  'voice.here': { params: z.object({ id: Id, here: VoiceHere }), result: z.object({}) },
  /** The user turned the microphone off for a while in a talk, or on again. Its sound goes on without a sound then. */
  'voice.mute': { params: z.object({ id: Id, muted: z.boolean() }), result: z.object({}) },
  /**
   * What the user does with something that Talk wants to do. `seen`: all of it is on the screen in front of them, from when
   * its seconds count. `part`: a part of its words, so that only a click does it. `hidden`: it is not any more, like when
   * the window is put away, so they stop. `yes`: now. `no`: never.
   */
  'voice.answer': {
    params: z.object({ id: Id, actionId: Id, say: z.enum(['seen', 'part', 'hidden', 'yes', 'no']) }),
    result: z.object({}),
  },
  /** How long the microphone was open today, in seconds. */
  'voice.today': { params: z.object({}), result: z.object({ seconds: z.int().min(0) }) },
  /** What the user types, keys like ctrl+c as their characters. */
  'terminal.write': { params: z.object({ id: Id, data: z.string().min(1).max(100_000) }), result: z.object({}) },
  'terminal.resize': { params: z.object({ id: Id, cols: TerminalSize, rows: TerminalSize }), result: z.object({}) },
  /**
   * Ends the shell with a hangup, and kills it when it has not ended 3 seconds later. Clients hear `terminal.exited`.
   * Closing one that has ended does nothing.
   */
  'terminal.close': { params: z.object({ id: Id }), result: z.object({}) },
  /**
   * What runs in a terminal now, before the user closes it with other tabs: the name of the program in front of its
   * shell, like `node` for `pnpm dev` or `vim`. `null` while the shell waits for a command, for a terminal that is not
   * open, and on Windows, whose terminals do not say. Older engines do not know it.
   */
  'terminal.running': { params: z.object({ id: Id }), result: z.object({ command: z.string().nullable() }) },
  /**
   * Puts what a task of a folder without git has changed into the folder: only the files it changed. A file that was
   * changed in the folder too is a conflict, and nothing is written while one is open: `keep` says for each which version
   * stays. The folder is kept in Vecdo's history before, and putting the same in again changes nothing.
   */
  'workspace.apply': {
    params: z.object({ id: Id, keep: z.record(z.string(), z.enum(['folder', 'task'])).optional() }),
    result: Applied,
  },
  /**
   * The files that such a task changed and that the folder does not have yet, so that a client can offer to put them in.
   * Not what was put in before and changed there since, which is the user's own.
   */
  'workspace.leftToApply': { params: z.object({ id: Id }), result: z.object({ files: z.array(z.string()) }) },
  /**
   * Takes the last `workspace.apply` of a task out of the folder again: the files it wrote or removed get back what they
   * were before. A file that was changed in the folder after it was put in is a conflict, and nothing is written while one
   * is open: `keep` says for each which version stays, the one in the folder or the one from `before`.
   */
  'workspace.unapply': {
    params: z.object({ id: Id, keep: z.record(z.string(), z.enum(['folder', 'before'])).optional() }),
    result: Applied,
  },
  'chat.create': { params: z.object({ id: Id, workspaceId: Id, title: Name }), result: Chat },
  /** Without `workspaceId` the chats of all projects. */
  'chat.list': { params: z.object({ workspaceId: Id.optional() }), result: z.array(Chat) },
  /** Gives a chat another title, and with its first chat its task. The branch and folder of it stay as they are. */
  'chat.rename': { params: z.object({ id: Id, title: Name }), result: Chat },
  /**
   * The same for many at once. `from`: only one that is still called so, like with "Undo" of `tasks.renamed`. Gives those
   * that have another title now.
   */
  'chat.renameMany': {
    params: z.object({
      chats: z
        .array(z.object({ id: Id, title: Name, from: z.string().optional() }))
        .min(1)
        .max(500),
    }),
    result: z.object({ renamed: z.array(Renamed) }),
  },
  /**
   * The user has seen a chat up to the event `seq`, like in its tab while the window was in front. What was seen never
   * goes back and never past the newest event, so asking again changes nothing. Watching clients hear the chat change.
   */
  'chat.read': { params: z.object({ id: Id, seq: z.int().min(0) }), result: Chat },
  /** Marks a chat as unread again so it stands out until seen again (moves readSeq behind lastSeq). */
  'chat.unread': { params: z.object({ id: Id }), result: Chat },
  /**
   * What was asked, answered or decided in the tasks, with all the words of `query`, the newest first. In one project, or
   * in all without `projectId`.
   */
  'chat.search': {
    params: z.object({ query: z.string().trim().min(1).max(200), projectId: Id.optional() }),
    result: z.array(FoundMessage),
  },
  /**
   * The part of a chat that ends with the event `until`: its newest one with the `lastSeq` of the chat, which
   * `chat.watch` after that event goes on with, and what is before a part with its `start`.
   */
  'chat.part': { params: z.object({ chatId: Id, until: z.int().min(0), wanted: PartWanted }), result: ChatPart },
  /** The pages that agents showed in a chat up to the event `until`, for the list of them beside a part of the chat. */
  'chat.pages': { params: z.object({ chatId: Id, until: z.int().min(0) }), result: KnownEvents },
  /** Sends every event after `afterSeq`, then keeps sending new ones. */
  'chat.watch': { params: z.object({ chatId: Id, afterSeq: z.int().min(0) }), result: z.object({}) },
  /**
   * Stops sending the events of a chat to this connection, also the old ones that a `chat.watch` still sends: a window
   * that does not show a chat any more does not read all that its agent writes. Nothing is lost: the events are stored,
   * and `chat.watch` after the last `seq` that came goes on without a gap. An engine from before this says `invalid`.
   */
  'chat.unwatch': { params: z.object({ chatId: Id }), result: z.object({}) },
  /**
   * Starts a turn. When the chat has a running turn, the message goes to its agent instead, which takes it in at its next
   * step without being stopped (`message.added` with this id), and the result is that turn. It goes on with its own
   * account, model and effort then.
   */
  'turn.start': {
    params: z.object({
      id: Id,
      chatId: Id,
      accountId: Id,
      model: z.string().min(1),
      /** Without it the CLI decides. */
      effort: Effort.nullable().optional(),
      text: z.string().min(1),
      /** A question about lines of a file. The agent is told which ones, and the chat shows them. */
      about: About.nullable().optional(),
      /** The message that it replies to. The agent gets its words, and the chat shows them (`Quote`). */
      replyTo: ReplyTo.optional(),
      /** Files that come with the message, like screenshots. Together at most `MESSAGE_ATTACHMENT_BYTES`. */
      attachments: z.array(AttachmentUpload).max(MESSAGE_FILES).optional(),
      /**
       * Folders on this computer that the agent reads where they are, by their whole paths, and files that are too large
       * or too many to come with the message. It gets no more rights by that: only where they are.
       */
      folders: z.array(z.string().min(1).max(4096)).max(MESSAGE_PLACES).optional(),
      /**
       * Where the words name these files and folders, a folder by the path it is given with here. One that is not of
       * this message, outside the words, or over another, is left out.
       */
      chips: z
        .array(TextChip)
        .max(MESSAGE_FILES + MESSAGE_PLACES)
        .optional(),
      /**
       * The earlier message that this one is, sent once more, by its id, like with /retry of the terminal. Only then an
       * agent that got neither of them reads it once, and only when both say the same to it: words that are alike say
       * nothing, since they can be about something else.
       */
      again: Id.optional(),
      /** The signature of the app over what the user wrote (`WORDS`), which `EngineClient` adds. */
      signed: Proof.optional(),
    }),
    result: Turn,
  },
  /** What is in a folder that the user adds to a message, or how large a file is that goes by its place, before Send. */
  'folder.describe': { params: z.object({ path: z.string().min(1).max(4096) }), result: SharedFolder },
  /**
   * What a folder is that the user chose for their work, before it is added as a project: whether it may be one, and the
   * folders in it when it is a place for many things. `null` when it is not there. It only looks.
   */
  'folder.look': { params: z.object({ path: z.string().min(1).max(4096) }), result: LookedFolder.nullable() },
  /** The content of a file that came with a message, like for a picture in the chat. */
  'attachment.read': {
    params: z.object({ id: Id }),
    result: z.object({ name: z.string(), mediaType: z.string(), data: z.string(), path: z.string().optional() }),
  },
  'turn.stop': { params: z.object({ id: Id }), result: Turn },
  /**
   * The user is satisfied with a chat, or wants nothing more of it: its checks, its review and its fixes end, and nobody
   * is woken for what is left. Where they have to be told something first, it is refused: `chat.done` says what. `on`:
   * false takes that back, and lets go on what they had stopped. `asked`: only the answer "Leave it as it is" to the
   * question of that time (`Chat.goOn`), which changes nothing else.
   */
  'chat.enough': { params: z.object({ id: Id, on: z.boolean(), asked: z.int().optional() }), result: Chat },
  /**
   * The user marks chats as done, each as `chat.enough` does: nobody goes on there, whatever is left or asked, and no agent
   * starts for it. What no Undo brings back they are told first, in `asks` of the answer, and then nothing is done yet: the
   * same request again says what they were told. `ends`: the turns that may end with it. `goOnChatIds`: those of tasks below
   * that go on without their main chat. One that is marked already stays so and is in no list of the answer.
   */
  'chat.done': {
    params: z.object({
      chatIds: z.array(Id).min(1).max(MOST_DONE),
      ends: z.array(Id).max(MOST_DONE).optional(),
      goOnChatIds: z.array(Id).max(MOST_DONE).optional(),
    }),
    result: MarkedDone,
  },
  /**
   * Takes that back, and nothing begins by it: what they were asked stands there again, and what had ended stays so until
   * they write. `at`: when it was ended, so that a late Undo never takes back what they did after that.
   */
  'chat.notDone': {
    params: z.object({
      chats: z
        .array(z.object({ id: Id, at: z.int() }))
        .min(1)
        .max(MOST_DONE),
    }),
    result: TakenBackDone,
  },
  /**
   * What the user says to the offer of a chat (`Chat.docs`), with the time of that offer. `yes` and `always` begin a turn
   * that does only that, `no` ends the offers in this chat, and `always` is kept for its project as well (`project.docs`).
   */
  'chat.docs': { params: z.object({ id: Id, answer: DocsAnswer, asked: z.int() }), result: Chat },
  /** What is paused now. Its changes come as a `change` of the kind `pause`. */
  'pause.get': { params: z.object({}), result: PauseState },
  /**
   * The tasks that work now and would pause, of `chatIds` or of all with `null`, each with the commands that its agent
   * runs in the background: those end when it pauses, so the user is told first and can leave such a task out.
   */
  'pause.look': {
    params: z.object({ chatIds: z.array(Id).nullable() }),
    result: z.object({ tasks: z.array(PauseLook) }),
  },
  /**
   * Pauses tasks, by hand only: the agent of each ends the step that runs, like a command, a file it writes or a git
   * operation, at most two minutes, and stops, so that no lock and no half-written file is left. What runs of its checks
   * and reviews stops at once and runs again when it goes on. A question or permission that waits is kept (`held`), and
   * so are the messages that its agent has not read. The answer comes at once, with the chats that are `pausing`.
   * `chatIds`: those tasks. `null`: every task that works, without `except`, and from then on nothing starts by itself
   * until `pause.resume` of all (`PauseState.all`). The same `id` pauses once.
   */
  'pause.start': {
    params: z.object({ id: Id, chatIds: z.array(Id).nullable(), except: z.array(Id).optional() }),
    result: PauseState,
  },
  /**
   * Goes on with paused tasks, each with the account, model and effort it had: of `chatIds`, or of all with `null`, which
   * also ends the hold of "Pause all". It first looks whether the internet is there (`Resumed.offline`), and asks once
   * before tasks go on with an API key that has no budget for a month (`Resumed.keys`): until the request says `offline`
   * and `keys`, nothing happens, and the same `id` can be sent again with them. The same `id` resumes once.
   */
  'pause.resume': {
    params: z.object({
      id: Id,
      chatIds: z.array(Id).nullable(),
      /** Whether the tasks go on too whose API key has no budget. Without it, they are asked about first. */
      keys: z.boolean().optional(),
      /** Go on although the internet does not seem to be there. */
      offline: z.boolean().optional(),
    }),
    result: Resumed,
  },
  /**
   * How the computer of the engine is now, and all of it with what uses it. Measured when it is asked, only by reading:
   * the first takes about a second, the second up to a few, and what was measured a moment ago is said again. An engine
   * from before it answers that it does not know this.
   */
  'computer.now': { params: z.object({}), result: ComputerNow },
  'computer.look': { params: z.object({}), result: ComputerLook },
  /**
   * The user stops what the work of a task left running, by the `id` of a `LeftProgram`, whatever the clock says and
   * whoever uses it. `data`: also where its data may be gone then, which is refused without this. The chat of each says
   * it. Refused too where it does not run any more, where somebody else has a part in it, and while the system does not
   * say what runs.
   */
  'leftRunning.stop': {
    params: z.object({ ids: z.array(z.string().min(1).max(200)).min(1).max(50), data: z.boolean().optional() }),
    result: z.object({ programs: z.array(LeftProgram) }),
  },
  /** Vecdo Bot with its board. An engine from before it answers that it does not know this. */
  'bot.get': { params: z.object({}), result: VecdoBot },
  /**
   * Turns Vecdo Bot on or off. The first time on, its chat is made in This computer, with these ids. Off: nothing
   * wakes it, what it does now ends, and its tasks work on as tasks of the user. Its chat and its notes stay. `answers`:
   * whether it answers the questions of its tasks (`BotSettings.answers`), which is part of turning it on. Without it,
   * that stays as it is.
   */
  'bot.switch': {
    params: z.object({ on: z.boolean(), projectId: Id, workspaceId: Id, chatId: Id, answers: z.boolean().optional() }),
    result: VecdoBot,
  },
  /**
   * The one button that stops Vecdo Bot and everything that it started: it is not woken, its tasks pause at a safe
   * point like with `pause.start`, and nothing of them starts by itself. What happens meanwhile is kept for it.
   */
  'bot.stop': { params: z.object({ id: Id }), result: VecdoBot },
  /**
   * Vecdo Bot goes on, with the tasks that `bot.stop` paused, and is told once what happened meanwhile. What the user
   * paused themselves stays paused. `resumed` is as from `pause.resume`: with `offline` or `keys` in it nothing happened
   * yet, and the same request can be sent again with the answer.
   */
  'bot.resume': {
    params: z.object({ id: Id, keys: z.boolean().optional(), offline: z.boolean().optional() }),
    result: z.object({ bot: VecdoBot, resumed: Resumed }),
  },
  /**
   * "Hand to Vecdo Bot": Vecdo Bot leads this task from now on, which the app of the user signs. `until`: only until then,
   * a week at most (`MOST_HANDED_MS`), else until the user takes it back. With `to: false` they take it back, or a task
   * that Vecdo Bot started. One that it leads with its project or its main chat they then keep (`Workspace.keptAt`).
   */
  'bot.hand': {
    params: z.object({ workspaceId: Id, to: z.boolean(), until: z.int().nullable().optional() }),
    result: Workspace,
  },
  /**
   * The same for a whole project: all its tasks, and those that begin in it later, whoever starts them. Asked again with
   * another `until`, only the time changes. With `to: false` every task of it is the user's again, also those that they
   * handed over one by one and those that Vecdo Bot started. Never This computer.
   */
  'bot.handProject': {
    params: z.object({ projectId: Id, to: z.boolean(), until: z.int().nullable().optional() }),
    result: Project,
  },
  /**
   * "Hand over everything, and stop asking me": the same for every project at once but This computer, with the tasks and
   * projects that begin later, which the app of the user signs. Meanwhile nothing that Vecdo Bot leads asks them. Asked
   * again with another `until`, only the time changes. When its time is over, what they handed over one by one goes on as
   * it was. With `to: false` ("Take everything back") all of it is theirs again, also that, but what Vecdo Bot started
   * itself. Turning Vecdo Bot off ends it for good.
   */
  'bot.handEverything': {
    params: z.object({ to: z.boolean(), until: z.int().nullable().optional() }),
    result: VecdoBot,
  },
  /**
   * Who manages the tasks of a main chat that Vecdo Bot leads. What the user chooses here stands until they choose again
   * or take the main chat back: Vecdo Bot does not change it.
   */
  'bot.manage': { params: z.object({ workspaceId: Id, who: Manages }), result: Workspace },
  /**
   * "Use it until 08:00": Vecdo Bot and its tasks may use this login also below what is kept for the user, until its
   * limit resets at `until`, which the app of the user signs. `null`: the user takes it back.
   */
  'bot.lend': { params: z.object({ accountId: Id, until: z.int().nullable() }), result: VecdoBot },
  /** The cards that Vecdo Bot prepared, the newest first: the last 200, and each older one that still waits. */
  'bot.cards': { params: z.object({}), result: z.array(BotCard) },
  /**
   * The user pressed the button of a card (`card.asked`). `words`: all that the card said when they pressed it, so that
   * the signature of their app covers what they saw, and it is refused when the engine has the card otherwise. `choice`:
   * what they chose on it, for a kind that lets them. The engine looks at everything again first, and does nothing when
   * something is not so any more. A card counts once: pressed again, the answer is how it stands. That comes at once when
   * the work takes longer, and its end as a change.
   */
  'bot.pressCard': {
    params: z.object({ id: Id, words: CardWords, choice: z.unknown().optional() }),
    result: BotCard,
  },
  /** "Not now": the card ends, and nothing was changed. */
  'bot.leaveCard': { params: z.object({ id: Id }), result: BotCard },
  /**
   * "Hand over": Vecdo Bot does this by itself from now on. The request says all of the rule, so that the signature of the
   * user's app covers exactly that, and it is refused when the engine has it otherwise by now.
   */
  'bot.handOver': {
    params: z.object({ id: Id, ...LearnedRule.pick(RULE).shape }),
    result: VecdoBot,
  },
  /** "Take back" and "Keep asking me": the user is asked again. A rule that was only offered is not offered again. */
  'bot.takeBack': { params: z.object({ id: Id }), result: VecdoBot },
  /** What Vecdo Bot did, the newest first: all, or only what is of these kinds and of this time. */
  'bot.log': {
    params: z.object({
      limit: z.int().min(1).max(500).optional(),
      kinds: z.array(z.string().max(40)).max(40).optional(),
      from: z.int().optional(),
      to: z.int().optional(),
    }),
    result: z.array(BotAction),
  },
  /**
   * What happened while everything was handed over (`VecdoBot.away`), counted by the engine now. `null`: there is no such
   * time, or the user has put it away.
   */
  'bot.away': { params: z.object({}), result: BotAway.nullable() },
  /**
   * The user does something in an app, which says so now and then and not what: what happened while they were away is
   * counted by it (`BotAway.from`). It is kept as the last times alone, and only while there is something to tell of that.
   */
  'user.here': { params: z.object({}), result: z.object({}) },
  /** "Got it": the user has seen what happened until `to`, so that the next one begins there. */
  'bot.awaySeen': { params: z.object({ to: z.int() }), result: VecdoBot },
  /**
   * The user does not want what a task asks them on their list (`BotBoard.left`). `at`: that of the entry as they saw it,
   * so that nothing goes that came there since. Not listed again until they write in that chat.
   */
  'bot.dropLeft': { params: z.object({ chatId: Id, at: z.int() }), result: VecdoBot },
  /**
   * What the last answer of a chat asks waits for the user until they answer it: nothing of it goes on with what its agent
   * recommends (`TaskState.goesOn`). `turnId`: of the answer that they saw. It only holds back, so nothing asks for more.
   */
  'asks.wait': { params: z.object({ chatId: Id, turnId: Id }), result: Chat },
  /**
   * The same goes on now, and not only at its time: as if that had come, so it answers nothing and allows nothing. What
   * waits for the user keeps waiting. Asked again, or once that answer is not the last any more, it does nothing.
   */
  'asks.goOn': { params: z.object({ chatId: Id, turnId: Id }), result: Chat },
  /** The notes that Vecdo Bot wrote for itself, which the user can read, change and empty. */
  'bot.notes': { params: z.object({}), result: z.array(BotNote) },
  /** Changes a note. An empty `text` deletes it. */
  'bot.note': {
    params: z.object({ name: z.string().max(80), text: z.string().max(60_000) }),
    result: z.array(BotNote),
  },
  /** The same entry by entry, with where each is from, and the orders that the user wrote for the bot alone. */
  'bot.memory': { params: z.object({}), result: BotMemory },
  /**
   * The user adds one entry to its memory or todo list (`was` is null), gives one other words, or has it forgotten (`now` is
   * null), and all else stays as it is. `under`, `was` and `twin`: the entry as `NoteEntry` has it. Where more or fewer of
   * them read the same by then, nothing is done. `now`: only its words, to which the engine gives its sign again. Of a plan,
   * `plans/<name>`, both are all of it, and `was` is null where there is none of that name.
   */
  'bot.changeNote': {
    params: z.object({
      note: z.string().max(80),
      // A heading can be as long as its note.
      under: z.string().max(12_000),
      was: z.string().max(60_000).nullable(),
      now: z.string().max(60_000).nullable(),
      twin: NoteTwin.nullable().optional(),
    }),
    result: BotMemoryChanged,
  },
  /** The same for the orders of the user for the bot alone, which it reads at every turn and never changes itself. */
  'bot.order': {
    params: z.object({
      was: z.string().max(20_000).nullable(),
      now: z.string().max(20_000).nullable(),
      twin: NoteTwin.nullable().optional(),
    }),
    result: BotMemoryChanged,
  },
  /** Takes back what became of entries (`NoteLately.ids`): each is again what it was, where it was. */
  'bot.undoNote': { params: z.object({ ids: z.array(Id).min(1).max(500) }), result: BotMemoryChanged },
  /**
   * Goes on with another account, model or effort while the turn runs: once the step that runs is done, so that no command
   * is cut off. Another agent does not have the conversation, and gets what was asked, said and done so far.
   */
  'turn.switch': {
    params: z.object({ id: Id, accountId: Id, model: z.string().min(1), effort: Effort.nullable() }),
    result: Turn,
  },
  /**
   * The same for many tasks at once, also for those that rest, as their user chose it: a task that works goes on with it
   * once the step that runs there is done, and one that rests with its next message. It starts none. `from`: what the task
   * goes on with now, as the user saw it. One that has something else by then stays, and so does one whose account does
   * not have the model. With `from` and `to` the other way round it is taken back. What new tasks start with stays.
   *
   * `when`: as in `tasks.switched`. `same`: had it already. `warning`: what it means for the accounts, as far as known.
   */
  'chat.switchMany': {
    params: z.object({
      chats: z
        .array(z.object({ chatId: Id, from: WorksWith, to: WorksWith }))
        .min(1)
        .max(1_000),
    }),
    result: z.object({
      switched: z.array(z.object({ chatId: Id, when: z.enum(['step', 'kept', 'soon', 'next']) })),
      same: z.array(Id),
      left: z.array(z.object({ chatId: Id, why: z.string() })),
      warning: z.string().nullable(),
    }),
  },
  /** "Undo" of `tasks.switched`: each task gets back what it had, but those that were changed again since. */
  'bot.switchBack': { params: z.object({ id: Id, switchId: Id }), result: z.object({}) },
  /** Puts the branch and the files of the workspace back to what they were before the turn. */
  'turn.undo': { params: z.object({ id: Id }), result: Turn },
  /** The files of a project or a task. Without both, those that count for all projects. */
  'context.read': {
    params: z.object({ projectId: Id.optional(), workspaceId: Id.optional() }),
    result: z.array(ContextFile),
  },
  /** Changes a file of a project, or one that counts for all projects. */
  'context.write': {
    params: z.object({ projectId: Id.optional(), name: z.string(), text: z.string().max(500_000) }),
    result: ContextFile,
  },
  /** The daily memory logs of a project, newest first. */
  'context.memoryDays': {
    params: z.object({ projectId: Id }),
    result: z.array(MemoryDay),
  },
  /** Reads one daily memory log of a project (`YYYY-MM-DD`). */
  'context.readMemoryDay': {
    params: z.object({ projectId: Id, day: z.string().regex(DAILY_DAY_RE) }),
    result: z.object({ day: z.string(), text: z.string() }),
  },
  /** The CLIs on this computer, with the login each one has in its own folder. Asks each CLI, so it takes a moment. */
  'agent.list': { params: z.object({ programsOnly: z.boolean().optional() }), result: z.array(Agent) },
  /**
   * Installs a CLI, or git where the computer has none, from its maker, as the owner chose on 2026-12-10 for the first
   * launch: the user clicked Install. Signing in stays in the CLI. `ok: false` with the end of
   * what the installer printed when it did not work, and in `help` what the user can do then, like the maker's command
   * to run in PowerShell themselves. An update (`update`) begins only while nothing runs that CLI: while its agents work,
   * it waits for them (`waiting`), and new turns of the CLI wait while it runs.
   */
  'agent.install': {
    params: z.object({ what: z.enum(['git', 'claude', 'codex', 'antigravity']), update: z.boolean().optional() }),
    result: z.object({
      ...{ ok: z.boolean(), output: z.string(), help: z.string().optional() },
      /** The update was not done yet: it waits until nothing runs this CLI (`Agent.update`), and then runs by itself. */
      waiting: z.boolean().optional(),
      /** The user cancelled it (`agent.cancelUpdate`): nothing failed, and the CLI is as it was before. */
      cancelled: z.boolean().optional(),
    }),
  },
  /**
   * Takes back an update of a CLI that waits, and ends an installation or an update of it that runs, with all that its
   * installer started. It answers once that has ended and the CLI is as it was before, so that the next one can begin at
   * once. What was done already in that moment stays, and `agent.install` says so.
   */
  'agent.cancelUpdate': {
    params: z.object({ what: z.enum(['claude', 'codex', 'antigravity']) }),
    result: z.object({}),
  },
  /**
   * Where git is. `null` when this computer has none, like a new Windows. `getting`: how far Vecdo is with getting one,
   * from 0 to 1, where 1 is the unpacking, and `null` when none comes. `offer`: the one that Vecdo gets once the user
   * says so (`agent.install`), with who it is from and how large the download is. Without it, one comes by itself, as on
   * Windows, or Vecdo has none for this system. `author`: also whose name git writes beside each version, as the user set
   * it or GitHub has it, `null` when nobody said it.
   */
  'git.find': {
    params: z.object({ author: z.boolean().optional() }),
    result: z.object({
      path: z.string().nullable(),
      getting: z.number().nullable().optional(),
      offer: z.object({ from: z.string(), bytes: z.int() }).optional(),
      author: z.string().nullable().optional(),
    }),
  },
  /** The git repositories that have chats of Claude Code or Codex, the most recent first. */
  'import.scan': { params: z.object({}), result: z.array(FoundProject) },
  /** The chats of the CLIs in a project and its worktrees, the newest first. */
  'import.chats': { params: z.object({ projectId: Id }), result: z.array(FoundChat) },
  /**
   * Continues a chat of a CLI as a task: a workspace of its own, and a chat whose first turn goes on with the
   * conversation. The chat of the CLI stays where it is.
   */
  'import.open': {
    params: z.object({
      chatId: Id,
      workspaceId: Id,
      projectId: Id,
      family: Family,
      sessionId: z.string().min(1),
    }),
    result: z.object({ chat: Chat, workspace: Workspace }),
  },
  /** The checks that run after an agent has changed something in a task of the project. */
  'checks.get': { params: z.object({ projectId: Id }), result: ProjectChecks },
  /** `null` finds them in the project again, an empty list runs none. */
  'checks.set': {
    params: z.object({ projectId: Id, checks: z.array(Check).max(20).nullable() }),
    result: ProjectChecks,
  },
  /** The CI of a project on this computer, see `LocalCi`. */
  'ci.get': { params: z.object({ projectId: Id }), result: LocalCi },
  /** `null` or none: the checks of its tasks count again. */
  'ci.set': {
    params: z.object({ projectId: Id, commands: z.array(CiCommand).max(10).nullable() }),
    result: LocalCi,
  },
  /** The skills of the user, and with `projectId` also those of the project. A project skill wins over one of the same name. */
  'skill.list': { params: z.object({ projectId: Id.optional() }), result: z.array(Skill) },
  /**
   * Looks for skills in a repository, a folder or a .skill or .zip file, before they are added. A repository is cloned
   * into Vecdo's own folder, a file unpacked there. `id`, made by the client, is what `skill.add` takes.
   */
  'skill.look': {
    params: z.object({ id: Id, source: SkillSource, projectId: Id.optional() }),
    result: z.object({ id: Id, from: z.string(), commit: z.string().nullable(), skills: z.array(FoundSkill) }),
  },
  /**
   * Adds skills that `skill.look` found: for every project in `~/.agents/skills`, or with `projectId` in `.agents/skills`
   * of its repository. Those of a repository are noted in the list of `npx skills`, so that both can update them. A
   * folder is linked, so that its changes count at once, unless `copy`.
   */
  'skill.add': {
    params: z.object({
      id: Id,
      names: z.array(z.string().min(1)).min(1).max(200),
      projectId: Id.optional(),
      copy: z.boolean().optional(),
    }),
    result: z.array(Skill),
  },
  /** A new skill, written in Vecdo: its name, when agents use it, and what they do then. */
  'skill.write': {
    params: z.object({
      name: SkillName,
      description: z.string().min(1).max(1_024),
      body: z.string().max(200_000),
      projectId: Id.optional(),
    }),
    result: Skill,
  },
  /** The whole SKILL.md of a skill and the names of its files, to read it before it is used or kept. */
  'skill.read': {
    params: z.object({ path: z.string().min(1) }),
    result: z.object({ text: z.string(), files: z.array(z.string()) }),
  },
  /** Takes a skill of the user or of a project away. Those of Vecdo and of other agents can only be turned off. */
  'skill.remove': { params: z.object({ path: z.string().min(1) }), result: z.object({}) },
  /**
   * Takes the newest version of a skill from its repository. Says whether there was one; `updated` false when it is up to
   * date.
   */
  'skill.update': {
    params: z.object({ path: z.string().min(1) }),
    result: z.object({ updated: z.boolean(), skill: Skill }),
  },
  'mcp.list': { params: z.object({}), result: z.array(McpServer) },
  /**
   * Adds a server with a command to start or an address. The values of `headers` are kept in the keychain. Answers when
   * the engine has tried to connect.
   */
  'mcp.add': {
    params: z
      .object({
        id: Id,
        name: McpName,
        command: z.array(z.string().min(1)).min(1).optional(),
        url: z.url({ protocol: /^https?$/ }).optional(),
        headers: z.record(z.string().regex(/^[\w-]+$/), Secret).optional(),
        /** For a program: what it gets in its environment, kept in the keychain like `headers`. */
        env: z.record(z.string().regex(/^[A-Za-z_]\w*$/), z.string().max(10_000)).optional(),
      })
      .refine((p) => Boolean(p.command) !== Boolean(p.url), 'Give either a command or an address'),
    result: McpServer,
  },
  /** The servers the user has set up in their CLIs and not in Vecdo yet. Reads the settings of the CLIs. */
  'mcp.found': { params: z.object({}), result: z.array(FoundMcpServer) },
  /**
   * Adds the servers of `mcp.found` that work in every project and in Vecdo, those `suggested`, except those the user has
   * removed from Vecdo before. The engine does this by itself when it starts, for a new login and now and then; the app
   * asks when it opens. Gives what it added.
   */
  'mcp.importFound': { params: z.object({}), result: z.array(McpServer) },
  /** Adds servers of `mcp.found`, each with the id the client made, with the values of their headers and environment. */
  'mcp.import': {
    params: z.object({
      servers: z
        .array(z.object({ key: z.string(), id: Id }))
        .min(1)
        .max(50),
    }),
    result: z.array(McpServer),
  },
  /**
   * Opens the sign-in page of the server in the browser and answers when the user is done. For a server that the CLIs
   * connect to themselves, like Figma: the sign-in of the login `accountId`, or else of each login that is not signed in
   * yet, one after the other. `logins` of the server says which one signs in now. One that `mcp.stopLogin` ends, or a
   * newer one to the same server, is no error: the answer has the server as it is then.
   */
  'mcp.login': { params: z.object({ id: Id, accountId: Id.optional() }), result: McpServer },
  /**
   * Stops waiting for the sign-in that is open in the browser, whose page counts no more then. For a server that the CLIs
   * connect to themselves with `all`, the logins after it do not sign in either; without it, the next one signs in.
   */
  'mcp.stopLogin': { params: z.object({ id: Id, all: z.boolean() }), result: z.object({}) },
  /**
   * Asks the CLI of each login again whether it is signed in to a server that the CLIs connect to themselves, like Figma.
   * Answers when all have answered.
   */
  'mcp.check': { params: z.object({ id: Id }), result: McpServer },
  'mcp.remove': { params: z.object({ id: Id }), result: z.object({}) },
  /** Whether to believe what a server says about its tools. */
  'mcp.trust': { params: z.object({ id: Id, trusted: z.boolean() }), result: McpServer },
  /** The folders, each a whole path, where a program may change files besides its own. It starts again with them. */
  'mcp.folders': { params: z.object({ id: Id, folders: z.array(z.string().min(1)).max(50) }), result: McpServer },
  /** All chats, oldest first. Without `status` also the old ones. */
  'decision.list': {
    /** Older engines do not know `chatId`, and give those of every chat. */
    params: z.object({ status: Decision.shape.status.optional(), chatId: Id.optional() }),
    result: z.array(Decision),
  },
  /**
   * What went on without a question, the newest first: in one project, in any of several (`projectIds`), in one chat or
   * in all. `before`: only what was done before that time, which is the `at` of the last one that the client has.
   * `search`: only what has all of these words, in its title, its command or its folder. What was done in the same moment
   * is never torn apart, so there can be a few more than `limit` (100 at first).
   */
  'passed.list': {
    params: z.object({
      projectId: Id.optional(),
      projectIds: z.array(Id).min(1).max(1_000).optional(),
      chatId: Id.optional(),
      before: z.int().optional(),
      search: z.string().trim().max(200).optional(),
      limit: z.int().min(1).max(500).optional(),
    }),
    result: z.object({ passed: z.array(Passed), more: z.boolean() }),
  },
  /** What the Decider thought, the newest first. */
  'decider.list': {
    params: z.object({ chatId: Id.optional(), decisionId: Id.optional(), limit: z.int().min(1).max(500).optional() }),
    result: z.array(DeciderRun),
  },
  /** What the Decider has learned from the user's 👎, the newest first. */
  'decider.lessons': { params: z.object({}), result: z.array(DeciderLesson) },
  /** Makes the Decider forget a lesson. */
  'decider.forget': { params: z.object({ id: Id }), result: z.object({}) },
  /** The kinds of questions, how often the Decider answered like the user, and which it answers by itself. */
  'decider.topics': { params: z.object({}), result: z.array(DeciderTopicState) },
  /** The user answers a kind of question again, or lets the Decider answer it again. */
  'decider.pause': { params: z.object({ topic: DeciderTopic, paused: z.boolean() }), result: DeciderTopicState },
  /**
   * What the user says of an answer of the Decider. With `down`, the answer they wanted goes to the agent when it already
   * went on with the Decider's, and the Decider learns from it, like from `why`.
   */
  'decider.rate': {
    params: z.object({
      id: Id,
      rating: z.enum(['up', 'down']),
      wanted: z.string().trim().min(1).max(4_000).nullable().optional(),
      why: z.string().trim().min(1).max(4_000).nullable().optional(),
    }),
    result: DeciderRun,
  },
  /** Every client may answer. The first answer counts. */
  /**
   * `grants`: what this answer grants beyond this once, as the decision named it for the option (`Decision.lasting`).
   * Only what the decision named counts.
   *
   * Also for what is set aside for the user (`Decision.aside`), with only two answers: `PERMISSION.once` lets its task do
   * exactly that, once, and tells it so, which needs an app; `PERMISSION.no` takes it off their list, and the same step of
   * that task is not done.
   */
  'decision.answer': {
    params: z.object({ id: Id, answer: z.string().trim().min(1), grants: z.array(Subject).max(100).optional() }),
    result: Decision,
  },
  /** The commands that are always allowed, in one project or in all. The oldest first. */
  'allowed.list': { params: z.object({ projectId: Id.optional() }), result: z.array(Allowed) },
  /** The command is asked again from now on. */
  'allowed.remove': { params: z.object({ id: Id }), result: z.object({}) },
  /** The automations, the first made first. */
  'automation.list': { params: z.object({}), result: z.array(Automation) },
  /**
   * Makes an automation, or changes the one with this id. Its times count from now, so a time that has passed already
   * does not run. Only a login runs it, never an API key, which costs money with every run.
   */
  'automation.save': {
    params: z.object({
      id: Id,
      projectId: Id,
      name: Name,
      prompt: z.string().trim().min(1).max(100_000),
      schedule: Schedule,
      /** Its times when not given. */
      trigger: AutomationTrigger.optional(),
      /** `ask` when not given. */
      mode: AutomationMode.optional(),
      from: BranchName.nullable().optional(),
      repositories: z.array(z.string().min(1)).max(20).optional(),
      accountId: Id,
      model: z.string().min(1).max(200),
      effort: Effort.nullable().optional(),
    }),
    result: Automation,
  },
  /** What the user keeps for later, the newest first. */
  'idea.list': { params: z.object({}), result: z.array(Idea) },
  /**
   * Keeps an idea, or changes the one with this id, with the files and folders that it has now. `since`: its `changedAt`
   * as whoever changes it read it, or 0 from who makes it, for when that comes once more because the answer was lost. What
   * was only added at its end since then stays there. When anything else was changed in it, nothing is written and the
   * error is `conflict`, so that nobody writes over the words of somebody else.
   */
  'idea.save': {
    params: IdeaWords.extend({ id: Id, projectId: Id.nullable(), since: z.int().optional() }),
    result: Idea,
  },
  /**
   * Adds to the end of an idea as it is at that moment, so that nothing of it is lost, whoever changes it meanwhile.
   * `id`: of what is added, made by the client: the same request adds it once, and once more after it was taken out. An
   * idea that had gone into a message waits again, because there is something new in it.
   */
  'idea.append': { params: IdeaWords.extend({ id: Id, ideaId: Id }), result: Idea },
  /**
   * Takes out again what was added, with the files and folders that came with it, and nothing else. Once its words were
   * changed there it stays, and the error is `conflict`.
   */
  'idea.undoAppend': { params: z.object({ id: Id, ideaId: Id }), result: Idea },
  /** It went into a message, or waits again. */
  'idea.use': { params: z.object({ id: Id, used: z.boolean() }), result: Idea },
  /** Deletes an idea with its files. */
  'idea.remove': { params: z.object({ id: Id }), result: z.object({}) },
  /** How the user likes to work, the first noticed first, also what was noticed once and what they took out. */
  'preference.list': { params: z.object({}), result: z.array(Preference) },
  /** Writes one down, changes one, or lets one that was only noticed count. */
  'preference.save': {
    params: z.object({ id: Id, text: z.string().trim().min(1).max(240) }),
    result: Preference,
  },
  /** Takes one out, and no agent learns it again. */
  'preference.remove': { params: z.object({ id: Id }), result: Preference },
  /** What Vecdo kept before commands took it away, the newest first, also what was put back and is still shown. */
  'backup.list': { params: z.object({}), result: z.array(Backup) },
  /**
   * What is in the way of an Undo now, like a branch of the same name with other commits, each in words: Undo keeps it
   * first, so that it can be undone too. Empty when nothing is.
   */
  'backup.inTheWay': { params: z.object({ id: Id }), result: z.object({ lines: z.array(z.string()) }) },
  /**
   * Puts back what a backup kept. Only a client can: no agent has a tool for it. What it writes over is kept first, as
   * a backup of its own. Again for one that was put back changes nothing.
   */
  'backup.undo': { params: z.object({ id: Id }), result: Backup },
  /** Removes a backup for good, or all of them without an `id`. Returns how many bytes it freed. */
  'backup.remove': { params: z.object({ id: Id.optional() }), result: z.object({ freed: z.int() }) },
  /** What a project has on this computer for its work. `look`: looked at again first, which takes a moment. */
  'local.list': { params: z.object({ projectId: Id, look: z.boolean().optional() }), result: LocalSetup },
  /**
   * Removes a database of the local setup, once the engine has kept it and proved the copy. What cannot be kept stays,
   * and the error says why. Only a client can: no agent has a tool for it.
   */
  'local.remove': { params: z.object({ id: Id }), result: LocalThing },
  /** What agents look at again later, the first due first: what waits or could not start, and the newest that ran. */
  'followup.list': { params: z.object({}), result: z.array(FollowUp) },
  /** Changes one that waits or could not start, which then waits for its time, or cancels it. */
  'followup.change': {
    params: z.object({
      id: Id,
      dueAt: z.int().optional(),
      prompt: z.string().trim().min(1).max(8_000).optional(),
      cancelled: z.literal(true).optional(),
    }),
    result: FollowUp,
  },
  /** Starts one now instead of at its time, or, while its chat works, by itself as soon as it can: then it still waits. */
  'followup.start': { params: z.object({ id: Id }), result: FollowUp },
  /** Turns an automation on, with its times counting from now, or off. */
  'automation.switch': { params: z.object({ id: Id, on: z.boolean() }), result: Automation },
  /** Removes an automation. The tasks of its runs stay, like other tasks. */
  'automation.remove': { params: z.object({ id: Id }), result: z.object({}) },
  /**
   * Starts a run now, also while the automation is off, and also while a run of it still works. Its next time stays. The
   * same `runId` starts it once.
   */
  'automation.run': { params: z.object({ id: Id, runId: Id }), result: AutomationRun },
  /** The runs of an automation, the newest first. */
  'automation.runs': { params: z.object({ id: Id }), result: z.array(AutomationRun) },
  /**
   * The notes of an automation: `notes`, what its runs wrote for the next ones and the user may change, and `decided`,
   * what the user answered in its runs, which Vecdo writes from its records.
   */
  'automation.notes': { params: z.object({ id: Id }), result: z.object({ notes: z.string(), decided: z.string() }) },
  /** The user changes the notes that the runs of an automation read. */
  'automation.writeNotes': {
    params: z.object({ id: Id, text: z.string().max(100_000) }),
    result: z.object({ notes: z.string(), decided: z.string() }),
  },
  /** The secrets of a task, or of all tasks, without their values, for the chat and Settings › Storage. */
  'secret.list': { params: z.object({ chatId: Id.optional() }), result: z.array(TaskSecret) },
  /**
   * The user gives a task a secret, like the password of a test server, which its agent reads from `path`. The value
   * goes only into the file. The same value keeps the name it has; another one with a taken name gets a number.
   */
  'secret.add': {
    params: z.object({
      chatId: Id,
      name: z.string().min(1).max(40),
      value: z.string().min(1).max(65_536),
      note: z.string().max(200).optional(),
    }),
    result: TaskSecret,
  },
  /** The value of a secret, which the app shows for a moment or copies, as the user asked. */
  'secret.reveal': { params: z.object({ chatId: Id, name: SecretName }), result: z.object({ value: z.string() }) },
  'secret.remove': { params: z.object({ chatId: Id, name: SecretName }), result: z.object({ removed: z.boolean() }) },
} as const

export type Method = keyof typeof methods
export type Params<M extends Method> = z.infer<(typeof methods)[M]['params']>
export type Result<M extends Method> = z.infer<(typeof methods)[M]['result']>

// ---- Wire format: one JSON object per WebSocket message ----

/** `conflict`: somebody else changed the same thing meanwhile, so nothing was written over it. */
export const ErrorCode = z.enum([
  'invalid',
  'unauthorized',
  'protocol_mismatch',
  'not_found',
  'busy',
  'conflict',
  'internal',
])
export type ErrorCode = z.infer<typeof ErrorCode>

/**
 * `proof`: the signature of the device of this connection over `requestText`, with a request that grants something.
 *
 * `once`: what makes it the same request when a client asks again, because its connection ended before the answer came. It
 * is done once, and the same answer comes again. An engine that does not know it does it once more, so it is only for what
 * does nothing twice.
 */
export const ClientMessage = z.object({
  id: z.int(),
  method: z.string(),
  params: z.unknown(),
  proof: Proof.optional(),
  once: Id.optional(),
})
export type ClientMessage = z.infer<typeof ClientMessage>

export const ServerMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('result'), id: z.int(), result: z.unknown() }),
  z.object({ type: z.literal('error'), id: z.int(), code: ErrorCode, message: z.string() }),
  /** The request of a terminal waits until the user says yes in an app. Its result or error comes after that. */
  z.object({ type: z.literal('confirming'), id: z.int() }),
  z.object({ type: z.literal('event'), event: ChatEvent }),
  /** A new or changed decision of any chat, for every client. */
  z.object({ type: z.literal('decision'), decision: Decision }),
  /** For a client that has sent `engine.watch`. */
  z.object({ type: z.literal('change'), change: Change }),
  /** What a terminal shows, for the clients that have opened it. */
  z.object({ type: z.literal('terminal.output'), id: Id, data: z.string() }),
  /** The shell of a terminal has ended. `exitCode` is `null` when it was closed with `terminal.close` or a signal ended it. */
  z.object({ type: z.literal('terminal.exited'), id: Id, exitCode: z.int().nullable() }),
  /** For the client that hosts the browser: what an agent does in the page of a task. `tab` is the id of the task. */
  z.object({ type: z.literal('browser.command'), id: Id, tab: Id, command: BrowserCommand }),
  /** For the client that opened the microphone with this `id`. */
  z.object({ type: z.literal('voice'), id: Id, event: VoiceEvent }),
])
export type ServerMessage = z.infer<typeof ServerMessage>

/** An error that is safe to show to a client. */
export class RequestError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode, message: string) {
    super(message)
    this.name = 'RequestError'
    this.code = code
  }
}

export * from './asks.ts'
export * from './away.ts'
export * from './cards.ts'
export * from './clean-up.ts'
export * from './computer.ts'
export * from './delivered.ts'
export * from './devices.ts'
export * from './docker.ts'
export * from './docs.ts'
export * from './enough.ts'
export * from './full-access.ts'
export * from './goal-stands.ts'
export * from './goals.ts'
export * from './goes-on.ts'
export * from './holding.ts'
export * from './leading.ts'
export * from './left.ts'
export * from './left-out.ts'
export * from './left-running.ts'
export * from './memory.ts'
export * from './not-answered.ts'
export * from './part.ts'
export * from './permission.ts'
export * from './phone.ts'
export * from './replies.ts'
export * from './review.ts'
export * from './schedule.ts'
export * from './secrets.ts'
export * from './state.ts'
export * from './status.ts'
export * from './task-links.ts'
export * from './voice.ts'
