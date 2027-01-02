import type { EngineClient } from '@vecdo/client'
import type {
  BotGoal,
  BotMemory,
  BotMemoryChanged,
  NoteEntry,
  NoteKind,
  NoteLately,
  NoteSaid,
  StandsIs,
} from '@vecdo/protocol'

// What Vecdo Bot remembers, made up for the tests of its screen, and an engine that has it.

export const NOW = new Date(2027, 0, 2, 16, 5).getTime()
export const HOUR = 3_600_000
export const DAY = 24 * HOUR

const SAID: NoteSaid = { chatId: 'bot', seq: 12, at: NOW - DAY, text: 'QR first, the card next week' }

/** An entry that the bot noted itself yesterday, and what a test says of it besides. */
export const entry = (words: string, more: Partial<NoteEntry> = {}): NoteEntry => ({
  ...{ under: '', text: `- ${words}`, twin: null, words, noted: { at: NOW - DAY, isDay: false }, changed: null },
  ...{ by: 'bot', said: null },
  ...more,
})
/** One that it noted right after words of the user. */
export const said = (words: string, text = SAID.text, more: Partial<NoteEntry> = {}): NoteEntry =>
  entry(words, { by: 'said', said: { ...SAID, text }, ...more })
/** One of which nobody knows any more where it is from. */
export const old = (words: string, more: Partial<NoteEntry> = {}): NoteEntry =>
  entry(words, { by: null, noted: null, ...more })

const NAMES: Record<NoteKind['is'], string> = {
  ...{ orders: 'Your orders', decided: 'You decided', facts: 'Facts', project: 'Shop', other: 'Everything else' },
}
export const kind = (is: NoteKind['is'], entries: NoteEntry[], more: Partial<NoteKind> = {}): NoteKind => {
  const under = { orders: '', decided: 'The owner decided', facts: 'Facts', project: 'Shop (p1)', other: '' }[is]
  return {
    ...{ id: is === 'project' ? 'project:p1' : is === 'other' ? 'heading:' : is, is, name: NAMES[is], under },
    ...more,
    entries: entries.map((one) => ({ ...one, under: one.under || (more.under ?? under) })),
  }
}

export const goal = (
  words: string,
  steps: [words: string, ticked: boolean | null][] = [],
): BotMemory['todo'][number] => ({
  goal: entry(words, { text: `# ${words}`, by: 'said' }),
  steps: steps.map(([step, ticked]) => ({
    ...entry(step, { text: `- [${ticked ? 'x' : ' '}] ${step}`, under: words }),
    ticked,
  })),
})

export const lately = (more: Partial<NoteLately>): NoteLately => ({
  ...{ ids: ['1'], at: NOW - HOUR, byUser: false, note: 'memory', where: 'Facts', was: null, now: null, steps: 0 },
  ...more,
})

export const memory = (more: Partial<BotMemory> = {}): BotMemory => ({
  ...{ rev: 1, kinds: [kind('orders', []), kind('decided', []), kind('facts', [])], todo: [], plans: [], lately: [] },
  ...more,
})

/** A goal as the engine has it beside the list, and a step of it. */
export const known = (title: string, steps: BotGoal['steps'] = [], now?: Partial<BotGoal['now']>): BotGoal =>
  ({
    title,
    steps,
    ...(now ? { now: { id: title, since: NOW, why: null, stuck: null, reported: false, ...now } } : {}),
  }) as BotGoal
export const knownStep = (text: string, done = false, now?: Partial<BotGoal['steps'][number]['now']>) =>
  ({
    text,
    done,
    task: null,
    ...(now ? { now: { what: '', at: null, until: null, pull: null, ...now } } : {}),
  }) as BotGoal['steps'][number]
/** Who or what has to do something next in it, as the engine says it. */
export const stands = (is: StandsIs, what = `It ${is}`) =>
  ({
    stands: {
      is,
      what,
      detail: null,
      at: null,
      until: null,
      opens: null,
      step: null,
      also: null,
      works: null,
      next: null,
    },
  }) as Partial<BotGoal['now']>

// ---- An engine that has these notes ----

interface Asked {
  note: string
  under: string
  was: string | null
  now: string | null
}

/** How the real one says that somebody else was faster (`ANOTHER` of bot-notes.ts). */
export const ANOTHER = 'This has changed since you saw it, so nothing was done. The list has what stands there now.'

/** A list with one more, with one in other words or without one, by what the user saw of it. */
function put<T extends { text: string }>(all: readonly T[], was: string | null, next: T | null, last = false): T[] {
  const at = all.findIndex(({ text }) => text === was)
  if (was !== null && at < 0) throw new Error(ANOTHER)
  const mine = next ? [next] : []
  return was !== null ? all.toSpliced(at, 1, ...mine) : last ? [...all, ...mine] : [...mine, ...all]
}

/** The notes once the user has changed one of them, as the real engine has them then. */
export function changedIn(all: BotMemory, { note, under, was, now }: Asked): BotMemory {
  const byUser = (sign: string, old?: NoteEntry): Partial<NoteEntry> => ({
    ...{ text: `${sign}${now}`, under, by: 'user' as const },
    ...(old ? { noted: old.noted, said: old.said, changed: NOW } : { noted: { at: NOW, isDay: false } }),
  })
  if (note.startsWith('plans/')) {
    const plans = put(all.plans, was, now === null ? null : { name: note, text: now, changed: NOW })
    return { ...all, plans }
  }
  if (note === 'todo') {
    const todo = all.todo.flatMap(({ goal, steps }) => {
      if (under === '' && goal?.text === was)
        return now === null ? [] : [{ goal: entry(now, byUser('# ', goal)), steps }]
      if (goal?.words !== under) return [{ goal, steps }]
      const old = steps.find(({ text }) => text === was)
      const next =
        now === null
          ? null
          : { ...entry(now, byUser(old?.ticked ? '- [x] ' : '- [ ] ', old)), ticked: old?.ticked ?? false }
      return [{ goal, steps: put(steps, was, next, true) }]
    })
    return { ...all, todo }
  }
  const kinds = all.kinds.flatMap((kind) => {
    if (note === 'orders' ? kind.id !== 'orders' : kind.id === 'orders' || kind.under !== under) return [kind]
    const old = kind.entries.find(({ text }) => text === was)
    const next = now === null ? null : entry(now, byUser(note === 'orders' ? '' : '- ', old))
    const entries = put(kind.entries, was, next)
    // The list of a project or of a heading goes with the last of it.
    return entries.length > 0 || ['orders', 'decided', 'facts'].includes(kind.id) ? [{ ...kind, entries }] : []
  })
  return { ...all, kinds }
}

/** An engine that has these notes, and does with them what the real one does. Each test has its own. */
export function notesEngine(first: BotMemory) {
  let [all, count] = [first, 0]
  let refuses: string | null = null
  let gate: Promise<void> | null = null
  const before = new Map<string, BotMemory>()
  /** All that it was asked to change, in its order. */
  const asked: { method: string; params: unknown }[] = []
  const becomes = (next: BotMemory): BotMemoryChanged => {
    const id = `${++count}`
    before.set(id, all)
    all = { ...next, rev: all.rev + 1 }
    return { memory: all, ids: [id] }
  }
  const answer = (method: string, params: never) => {
    if (method === 'bot.changeNote') return becomes(changedIn(all, params))
    if (method === 'bot.order') return becomes(changedIn(all, { ...(params as Asked), note: 'orders', under: '' }))
    if (method === 'bot.undoNote') return becomes(before.get((params as { ids: string[] }).ids[0] ?? '') ?? all)
    throw new Error(`Nobody asks for ${method} here`)
  }
  const request = async (method: string, params: never) => {
    if (method !== 'bot.memory') asked.push({ method, params })
    await gate
    if (refuses !== null) throw new Error(refuses)
    return method === 'bot.memory' ? all : answer(method, params)
  }
  return {
    ...{ client: { request } as unknown as EngineClient, request, asked },
    now: () => all,
    /** The bot wrote something itself, or the user did so in another window. */
    writes: (next: Partial<BotMemory>) => void becomes({ ...all, ...next }),
    /** It says no to all that it is asked, with why, until it does not any more. */
    refuses: (why: string | null) => {
      refuses = why
    },
    /** It answers nothing until what this gives is called. */
    holds: () => {
      const { promise, resolve } = Promise.withResolvers<void>()
      gate = promise
      return () => {
        gate = null
        resolve()
      }
    },
  }
}
