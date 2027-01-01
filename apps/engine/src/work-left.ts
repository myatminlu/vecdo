import type { Chat } from '@vecdo/protocol'
import { pullWords } from './pull-moves.ts'
import type { KnownPull, Store } from './store.ts'
import { count } from './vecdo-bot-lines.ts'
import { isOver, nameOf } from './vecdo-bot-pulls.ts'

// What is left of the work of a task whose pull requests are all over, for how it stands (task-states.ts). One that was
// stopped or cut off after its work had gone in stood under "Stopped" for ever, as the owner saw on 2027-01-01, and nobody
// could tell it from one of which half is only in its folder. So the engine looks itself, with git in the folders of the
// task and never by what an agent says of it. What it cannot read, or what somebody asked for after that, is not done.
//
// It is read in the background, one task after the other: once for each end of a turn and each state of its pull requests,
// and again after a while only where something was left, because that may have gone in since.

/** What was left is looked at again after so long, because it may be in the main branch by now. */
const AGAIN_MS = 6 * 60 * 60_000

export interface Left {
  /** Commits that did not go in, as far as the repository on this computer knows. */
  commits: number
  /** Files that are not committed. */
  files: number
  /** All of its folders could be read. */
  read: boolean
  /** Somebody asked for something in its chat after the last of its pull requests was over. */
  asked: boolean
}

/** Whether all of the work went in, as far as its folders could be read. */
export const isAllIn = ({ commits, files, read }: Left): boolean => read && commits + files === 0

/** What became of the last pull request of a task, with what of its work is not in it, in a few words. */
export function leftWords(pull: KnownPull, left: Left | null): string {
  const words = pullWords(pull)
  if (!isOver(pull) || !left) return words
  const { commits, files, read, asked } = left
  if (isAllIn(left)) {
    const went = pull.state === 'closed' ? `${nameOf(pull)} was closed, and its work went in another way` : words
    return asked ? `${went}, and something was asked after that` : went
  }
  const more = [
    files > 0 && `${count(files, 'file')} ${files === 1 ? 'is' : 'are'} not committed`,
    commits > 0 && `${count(commits, 'commit')} did not go in`,
    !read && 'not all of its folders can be read',
  ].filter((part) => part !== false)
  return `${[words, ...more.slice(0, -1)].join(', ')}, and ${more.at(-1)}`
}

type Shas = { merged: readonly string[]; closed: readonly string[] }

export class WorkLeft {
  readonly #store: Pick<Store, 'askedLast'>
  readonly #read: (workspaceId: string, shas: Shas) => Promise<Omit<Left, 'asked'> | null>
  readonly #changed: () => void
  readonly #now: () => number
  /** What was found, by the task, and for what of it: another end of a turn or another pull request is looked at anew. */
  readonly #found = new Map<string, { of: string; at: number; left: Left }>()
  /** What is read now or comes after that, by the task. */
  readonly #waiting = new Map<string, string>()
  #reading: Promise<void> = Promise.resolve()

  constructor(parts: {
    store: Pick<Store, 'askedLast'>
    /** `null`: the engine ends, and nothing is read any more. */
    read: (workspaceId: string, shas: Shas) => Promise<Omit<Left, 'asked'> | null>
    /** What is known of a task is otherwise now. */
    changed: () => void
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#read = parts.read
    this.#changed = parts.changed
    this.#now = parts.now ?? Date.now
  }

  /** What is left of a task with these pull requests. `null`: one is open, there is none, or nobody knows it yet. */
  of(chat: Pick<Chat, 'id' | 'workspaceId' | 'lastSeq'>, pulls: readonly KnownPull[]): Left | null {
    if (pulls.length === 0 || !pulls.every(isOver)) return null
    const { workspaceId, lastSeq } = chat
    const of = `${lastSeq} ${pulls.map(({ url, sha, state }) => `${url} ${sha} ${state}`).join(' ')}`
    const known = this.#found.get(workspaceId)
    const isOfNow = known?.of === of
    const isOld = known !== undefined && !isAllIn(known.left) && this.#now() - known.at >= AGAIN_MS
    if ((!isOfNow || isOld) && this.#waiting.get(workspaceId) !== of) this.#look(chat, pulls, of)
    return isOfNow ? known.left : null
  }

  #look({ id, workspaceId }: Pick<Chat, 'id' | 'workspaceId'>, pulls: readonly KnownPull[], of: string): void {
    this.#waiting.set(workspaceId, of)
    const shas = (is: KnownPull['state']) => [
      ...new Set(pulls.flatMap(({ state, sha }) => (state === is ? [sha] : []))),
    ]
    const over = Math.max(...pulls.map(({ endedAt, since }) => endedAt ?? since))
    this.#reading = this.#reading.then(async () => {
      // Something happened there since, for which it is looked at anew.
      if (this.#waiting.get(workspaceId) !== of) return
      const found = await this.#read(workspaceId, { merged: shas('merged'), closed: shas('closed') }).catch(() => ({
        ...{ commits: 0, files: 0, read: false },
      }))
      if (this.#waiting.get(workspaceId) !== of) return
      this.#waiting.delete(workspaceId)
      if (!found) return
      const before = this.#found.get(workspaceId)
      const left = { ...found, asked: (this.#store.askedLast(id) ?? 0) > over }
      this.#found.set(workspaceId, { of, at: this.#now(), left })
      if (before?.of !== of || JSON.stringify(before.left) !== JSON.stringify(left)) this.#changed()
    })
  }
}
