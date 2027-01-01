import { resolve } from 'node:path'
import {
  type ChatEvent,
  type Decision,
  type DidStep,
  didText,
  type LeftStep,
  leftOutText,
  type Passed,
  type SaidSo,
  type Turn,
} from '@vecdo/protocol'
import { repositoryOf } from './github.ts'
import { endOfPassed } from './log-lines.ts'
import { concernsOf, OWN_PUSH } from './policy.ts'
import type { Push } from './pushes.ts'
import { repositoryNamed } from './remotes.ts'
import { MOST_SHOWN, saysUnseen, TOO_LONG, unseenIn } from './seen-lines.ts'
import type { ShownStep, Store } from './store.ts'
import { clock } from './vecdo-bot-board.ts'
import { inLine, shortId } from './vecdo-bot-lines.ts'
import { isOwners } from './whose-words.ts'

// What was left out with full permission, told to the user once, by Vecdo itself, as they asked on 2026-12-29: they had
// said yes to an agent, and to Vecdo Bot, and in the chat of a task, and each time heard another reason. So Vecdo shows
// them the step itself, at the end of the turn that wanted it: the whole command as the engine read it, the real reason,
// and the one way that gets it done (`DoneBy`). It shows it where they lead the work: in the chat of Vecdo Bot, for what
// that leads, and else in the chat of the task. What they answer there counts for exactly that step, once
// (`TheirWords.#shownTo`), and Vecdo Bot takes their yes to its task without a word of its own. What went on because they
// had asked for it they hear there too, with Undo (`did`). What an attack on it would try, and what stands against it:
//
// - An agent words what they say yes to. Nothing here is of an agent but the command itself, which is what would run: the
//   title, the reason and the way are the engine's. What is too long to show whole, has letters that nobody sees or that
//   look like others, or has a part that Vecdo hides itself, takes no yes (`agent`, seen-lines.ts).
// - It does more than its title says. Whatever else the line does stands in the reason.
// - A yes to one step lets another one go on. Only the same line in the same folder of the same task counts, asked as the
//   same question. Of the same pull request with another commit the check decides (their-words.ts).
// - It asks again and again until they press on. Each step is shown once, and again only when words of theirs reached its
//   task since, and it was left out all the same: then the reason is another one.
// - Nothing of it calls them: while they handed over everything, it stands there until they come.

/** How long a step that was shown counts, as the words of the user do in their-words.ts. */
const SHOWN_MS = 7 * 24 * 60 * 60_000
/** How many steps one message shows at most, the newest. The others the log has. */
const MOST = 8

/** How many of the newest steps of a task are looked through for one that went on in this turn. */
const MOST_PASSED = 200

/** With these an agent works no more in a turn. */
const ENDS: ReadonlySet<ChatEvent['event']['type']> = new Set([
  ...(['turn.finished', 'turn.failed', 'turn.paused', 'turn.stopped'] as const),
])

export class LeftSteps {
  readonly #store: Store
  readonly #now: () => number

  constructor({ store, now = Date.now }: { store: Store; now?: (() => number) | undefined }) {
    this.#store = store
    this.#now = now
  }

  /** Every event that the engine has stored: at the end of a turn the user is shown what was left out in it. */
  heard({ chatId, turnId, event }: ChatEvent): void {
    if (!ENDS.has(event.type) || this.#store.getBot().chatId === chatId) return
    const turn = this.#store.findTurn(turnId)
    if (!turn) return
    // Of what went on and hides how it ended nobody hears more than now.
    for (const step of this.#store.shownSteps({ chatId }, this.#since())) this.#done(step, true)
    this.#went(turn)
    // What they stopped they know.
    if (event.type !== 'turn.stopped') this.#show(turn)
  }

  /** How something that was left out stands now: once it went on and has ended, the user hears it where they said yes. */
  changed({ id, chatId, aside }: Decision): void {
    if (aside?.state !== 'used' || aside.ended === undefined) return
    const step = this.#store.shownSteps({ chatId }, this.#since()).findLast((one) => one.id === id)
    if (step) this.#done(step, false)
  }

  /**
   * The steps that were shown in a chat, that a yes there still counts for, and that were not done, the oldest first:
   * each once, where it was shown last.
   */
  open(shownIn: string): ShownStep[] {
    const those = this.#store
      .shownSteps({ shownIn }, this.#since())
      .filter(({ id, ofChat, asks }) => asks && this.#store.isLeftOut(id) && this.#store.fullPermissionIn(ofChat))
    return those.filter((step, n) => !those.slice(n + 1).some((later) => isSame(later, step)))
  }

  /** Of the steps `ids`, which a reply to such a message is about, those that a yes still counts for, as `open` has them. */
  meant(shownIn: string, ids: readonly string[]): ShownStep[] {
    const those = this.#store.shownSteps({ shownIn }, this.#since()).filter(({ id }) => ids.includes(id))
    return this.open(shownIn).filter((step) => those.some((one) => isSame(one, step)))
  }

  #since(): number {
    return this.#now() - SHOWN_MS
  }

  #show(turn: Turn): void {
    const { chatId } = turn
    if (!this.#store.fullPermissionIn(chatId)) return
    this.#leaveTold(turn)
    const shown = this.#store.shownSteps({ chatId }, this.#since())
    const left = this.#store
      .asidesOf(chatId, ['left'])
      .filter(({ aside }) => aside && aside.at >= turn.createdAt)
      .filter((decision) => !this.#isTold(decision, shown))
      .slice(-MOST)
    const where = left.length > 0 ? this.#where(turn) : null
    if (!where) return
    const steps = left.map((decision) => this.#stepOf(decision))
    const asks = steps.flatMap(({ id, by }) => (by === 'words' ? [id] : []))
    this.#store.append(where, { type: 'notice', text: leftOutText(steps), steps, asks })
  }

  /**
   * A push that its agent was told to do in another way, once in the turn, and that did not go on until the end of it
   * either, was left out like any other step: so they see it the first time that it was refused, and one yes is enough.
   * While they handed over everything nobody asks them, and it stays as it was told.
   */
  #leaveTold(turn: Turn): void {
    if (this.#store.withoutAsking(turn.chatId)) return
    for (const decision of this.#store.toldAnotherWay(turn, 'own')) {
      const { bot, authority, doneBy } = decision
      // One that was wanted once more after that stands there already.
      const isThere = this.#store.triesAside(decision).here > 0
      if (doneBy !== 'words' || isThere || this.#wentOn(turn, decision)) continue
      this.#store.leaveTold(decision, bot?.left ?? authority?.theirs ?? authority?.why ?? '')
    }
  }

  /** Whether such a push went on after it was refused: its agent pushed its own branch, as it was told, or the same again. */
  #wentOn({ id: turnId, chatId }: Turn, { id, detail, createdAt }: Decision): boolean {
    const later = this.#store
      .listPassed({ chatId, limit: MOST_PASSED })
      .passed.filter((one) => one.turnId === turnId && one.category === 'push' && one.at >= createdAt)
    if (later.length === 0) return false
    const { path, repositories } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    const folders = [path, ...repositories.map((repository) => repository.path)]
    const pushesOf = ({ detail, folder }: Pick<Passed, 'detail' | 'folder'>): Push[] =>
      concernsOf(detail ?? '', folders, resolve(path, folder ?? '.')).flatMap(({ pushes }) => pushes ?? [])
    const told = pushesOf({ detail, folder: this.#store.teachesOf(id)?.folder ?? null })
    const isAsTold = told.every(({ isOfTask }) => isOfTask) && later.some(({ title }) => title === OWN_PUSH)
    return isAsTold || areWritten(told, later.flatMap(pushesOf))
  }

  /**
   * What went on in a turn at once, because the user had asked for it in their own words: told where they lead its task,
   * with Undo for what was kept first. The chat of the task itself lists it at the end of its turn anyway (`passed`).
   */
  #went(turn: Turn): void {
    const where = this.#where(turn)
    if (!where || where.chatId === turn.chatId) return
    const rows = this.#store.passedByWords(turn.createdAt).filter(({ turnId }) => turnId === turn.id)
    if (rows.length === 0) return
    const told = new Set(this.#store.toldDone(where.chatId, turn.createdAt).map(({ log }) => log))
    const did = rows
      .filter(({ id }) => !told.has(id))
      .slice(0, MOST)
      .toReversed()
      .map((row): DidStep => {
        const { id, chatId, title, detail, backupId } = row
        const ended = endOfPassed(this.#store, row, rows)
        return {
          ...{ id, chatId, ...this.#whose(chatId), title: inLine(title, 200), detail },
          ...{ ended: ended === 'unknown' ? null : ended, byWords: true, log: id },
          ...saidSoOf(row),
          ...(backupId ? { backupId } : {}),
        }
      })
    if (did.length > 0) this.#store.append(where, { type: 'notice', text: didText(did), did })
  }

  /** Where the user leads this work: with Vecdo Bot, unless they wrote in the chat of the task in this turn themselves. */
  #where(turn: Turn): Turn | null {
    const { chatId: bot } = this.#store.getBot()
    const isHere = this.#store.eventsOf(turn.id).some(({ event }) => isOwners(event))
    if (isHere || bot === null || !this.#store.ledByBot(turn.chatId)) return turn
    return this.#store.findChat(bot)?.lastTurn ?? turn
  }

  /** Whether the user was shown this already, and nothing that they wrote reached its task since then and before it. */
  #isTold({ chatId, title, detail, aside }: Decision, shown: readonly ShownStep[]): boolean {
    const last = shown.findLast((one) => isSame(one, { ofChat: chatId, title, detail, folder: aside?.folder }))
    if (!last || !aside) return false
    const written = [
      ...this.#store.ownerWords(chatId, 1),
      ...this.#store.passedOn(chatId, last.at).filter(({ at }) => at > last.at),
    ].map(({ at }) => at)
    return !written.some((at) => at > last.at && at <= aside.at)
  }

  #stepOf({ id, chatId, title, detail, also, aside, bot, doneBy }: Decision): LeftStep {
    const reason = aside?.why ?? bot?.left ?? ''
    // All of it has to be seen by who says yes to it, also the arguments of a tool and what a script in it runs.
    const isCut = this.#store.teachesOf(id)?.cut === true
    const unseen =
      unseenIn([title, aside?.folder, detail].filter(Boolean).join('\n')) ??
      (isCut ? (saysUnseen(reason) ? '' : TOO_LONG) : null)
    const takesNoYes = doneBy === 'words' && unseen !== null
    const more = also.map((one) => `“${inLine(bare(one.title), 120)}”`).join(', ')
    const why = [reason, more && `The same line does more: ${more}.`, takesNoYes && unseen]
    const isLong = (detail?.length ?? 0) > MOST_SHOWN
    return {
      ...{ id, chatId, ...this.#whose(chatId), title: inLine(title, 200) },
      detail:
        detail && isLong ? `${detail.slice(0, MOST_SHOWN)}… (${detail.length - MOST_SHOWN} more letters)` : detail,
      ...(aside?.folder ? { folder: aside.folder } : {}),
      why: why.filter(Boolean).join(' '),
      by: takesNoYes ? 'agent' : (doneBy ?? 'agent'),
    }
  }

  #whose(chatId: string): Pick<LeftStep, 'workspaceId' | 'task' | 'project'> {
    const { id: workspaceId, name, projectId } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    const project = this.#store.getProject(projectId).name
    return { workspaceId, task: inLine(name, 80), project: inLine(project, 80) }
  }

  /** Tells what became of a step that was shown, once, in the chat where it was. `isOver`: its turn has ended. */
  #done({ id, ofChat, chatId, at, title, detail }: ShownStep, isOver: boolean): void {
    const { aside } = this.#store.getDecision(id)
    if (aside?.state !== 'used' || (aside.ended === undefined && !isOver)) return
    const { lastTurn } = this.#store.getChat(chatId)
    if (!lastTurn || this.#store.toldDone(chatId, at).some((one) => one.id === id)) return
    // As the log has it: by whose word it went on, and what was kept of it first.
    const ran = this.#store
      .passedByWords(at)
      .find((one) => one.chatId === ofChat && one.title === title && (one.detail ?? '').startsWith(beginOf(detail)))
    const did: DidStep = {
      ...{ id, chatId: ofChat, ...this.#whose(ofChat), title: inLine(title, 200), detail },
      ...{ ended: aside.ended ?? null, byWords: ran !== undefined },
      ...(ran ? { log: ran.id } : {}),
      ...(ran ? saidSoOf(ran) : {}),
      ...(ran?.backupId ? { backupId: ran.backupId } : {}),
    }
    this.#store.append(lastTurn, { type: 'notice', text: didText([did]), did: [did] })
  }
}

/** Whether others wrote all that these pushes write, in the same repositories. What nobody can tell any of them may have done. */
function areWritten(pushes: readonly Push[], others: readonly Push[]): boolean {
  const refsOf = (some: readonly Push[]) =>
    some.flatMap(({ to, writes }) =>
      (to ?? []).flatMap((address) => {
        const where = repositoryNamed(repositoryOf(address) ?? address)
        return (writes ?? []).map(({ name, isTag = false }) => JSON.stringify([where, name, isTag]))
      }),
    )
  const isKnown = pushes.length > 0 && pushes.every(({ to, writes }) => to !== null && writes !== null)
  const written = new Set(refsOf(others))
  return isKnown ? refsOf(pushes).every((ref) => written.has(ref)) : others.length > 0
}

/** What a question about a step says that it is, to stand in a sentence, like “Deploy” of “Deploy?”. */
const bare = (title: string) => title.replace(/^Run this\? |[?.]$/g, '')
/** What they had written that asked for it, as the log has it. */
const saidSoOf = ({ words, wordsTo }: SaidSo): SaidSo => ({
  ...(words ? { words } : {}),
  ...(wordsTo ? { wordsTo } : {}),
})
/** The log keeps only the beginning of a long command. */
const beginOf = (detail: string | null) => (detail ?? '').slice(0, 1_000)

const isSame = (
  one: Pick<ShownStep, 'ofChat' | 'title' | 'detail' | 'folder'>,
  other: Pick<ShownStep, 'ofChat' | 'title' | 'detail' | 'folder'>,
): boolean =>
  one.ofChat === other.ofChat &&
  one.title === other.title &&
  one.detail === other.detail &&
  (one.folder ?? null) === (other.folder ?? null)

/**
 * The steps that the user may say yes to, for Vecdo Bot: which there are and how it hands their yes on, without a word of
 * what they do. That is the text of an agent, and the bot reads it with read_task where it has to.
 */
export function stepsForBot(store: Store, steps: readonly ShownStep[]): string {
  if (steps.length === 0) return ''
  const newest = Math.max(...steps.map(({ seq }) => seq))
  const lines = steps.map(({ id, ofChat, seq, at, title }) => {
    const { name, projectId } = store.getWorkspace(store.getChat(ofChat).workspaceId)
    const project = store.getProject(projectId).name
    return `- step ${shortId(id)}, shown at ${clock(at)}: "${inLine(title.replace(/\?$/, ''), 120)}" in ${shortId(ofChat)} "${inLine(name, 70)}" · ${inLine(project, 40)}${seq === newest ? ' (in the newest message)' : ''}`
  })
  return [
    'Vecdo showed the owner in this chat what these tasks could not do without them, each with its whole command, the reason, and that a yes here is enough. When what they write now, or wrote since then, says yes to one, call do_left_step with its id, for each that they mean, and with nothing else: Vecdo tells its task, with their words and none of yours. A yes that says nothing more is one to all steps of the newest message, and to no other, unless you asked them something else beside it. "Not yet", a question, or a yes to something else is no yes. When you cannot tell which one they mean, ask that.',
    ...lines,
  ].join('\n')
}

/**
 * What Vecdo Bot reads of a reply to such a message, in place of its words, because the commands in it are of agents:
 * which steps it is about. `open`: those that a yes still counts for.
 */
export function stepsRepliedTo(open: readonly ShownStep[]): string {
  const which = open.map(({ id }) => `step ${shortId(id)}`).join(', ')
  const then = which
    ? `and so to exactly this, and to nothing else that stands in this chat: ${which}. When they say yes, call do_left_step for each of these and for no other step.`
    : 'of which nothing waits for a yes any more: it was done, or does not count any more. Say so, and look with read_task how it stands.'
  return `# ENGINE: what the owner replies to\nTheir words below are a reply to a message in which Vecdo showed them what was left out, ${then}\n\n`
}

/** What the task is told when the user said yes to a step of it, in the name of Vecdo Bot and in words of the engine. */
export function stepWords({ title, detail, folder }: Pick<ShownStep, 'title' | 'detail' | 'folder'>): string {
  const what = [title, ...(detail ? [detail] : [])].join('\n').replace(/\r\n?|\n/g, '\n> ')
  return `This step of yours was left out, and Vecdo, the app, showed it to the user in the chat of Vecdo Bot as it stands here. What stands above is their answer to it:

> ${what}
${folder ? `\nIt was to run in the folder ${folder} of the task.` : ''}
Where their words say yes to it, do exactly this again now, in the same way as you wanted it then: the same tool, the same command, the same folder, and nothing else in the line. Vecdo reads their words itself and lets it go on once. Where they do not mean it, or it does not fit any more, leave it and say so. Then go on with what is left.`
}

/**
 * The same for the agent of a task in whose own chat Vecdo showed the steps, before what the user writes there.
 * `isReply`: they reply to exactly these.
 */
export function stepsForAgent(steps: readonly ShownStep[], isReply = false): string {
  if (steps.length === 0) return ''
  const lines = steps.map(
    ({ title, detail }) => `- ${title}${detail ? `: ${detail.replace(/\r\n?|\n/g, '\n  ')}` : ''}`,
  )
  const shown = isReply
    ? 'the user replies to what Vecdo showed them here as left out, and so to exactly this and nothing else, with its command as it stands here. A yes to it is enough:'
    : 'under your last answer the user was shown what was left out, each step with its command as it stands here, and that a yes in this chat is enough for it:'
  return `(Vecdo, the app: ${shown}
${lines.join('\n')}
When what they write below says yes to one of these, do exactly that again first, as it stands: Vecdo reads their words itself and lets it go on once. When it says no, not yet, or something else, leave it.)

`
}
