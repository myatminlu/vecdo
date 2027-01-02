import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CONTINUE,
  ENDED_HERE,
  type FollowUp,
  MARKED_DONE,
  PERMISSION,
  type Turn,
  type TurnEvent,
  withNote,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { dropLeft, leftToThem } from '../src/asks.ts'
import type { AskedCheck, EndsCheck } from '../src/checker.ts'
import { SaidEnough } from '../src/enough.ts'
import { ENDS_NOW, RESTS_NOW } from '../src/enough-words.ts'
import { CHECKS_AGAIN, CHECKS_STOP, checksStillFail } from '../src/instructions.ts'
import { MarkedByUser } from '../src/marked-done.ts'
import { type NewDecision, Store, type TurnBy } from '../src/store.ts'
import { DAY, FINISHED, failed, MINUTE, setup } from './states-setup.ts'

// Nobody goes on with what the user stopped but the user (enough.ts): each way to stop the work in a chat with each way to
// begin there, straight in a database. The runner, the check and all else of the engine are pretended and only note what
// they are told, so that each of these costs no time. That the engine asks this gate, and that agents, checks and reviews
// really end and stay ended, is in enough-rounds.test.ts and enough-bot.test.ts.

/** Who may begin a turn, and whether they may in a chat that the user stopped. A new way to begin has to be put here. */
const BEGIN: Record<Exclude<TurnBy, object>, boolean> = {
  ...{ user: true, voice: true, correction: true, letDo: true },
  // What was checked, reviewed or cut off, a limit, a restart, "Resume all", and an account that the user paused.
  ...{ vecdo: false, resume: false, moved: false },
  // The Decider, an automation, Vecdo Bot, and the agent of another task, like its main chat.
  ...{ decider: false, automation: false, bot: false, task: false },
}
const WRITERS = Object.keys(BEGIN) as Exclude<TurnBy, object>[]
const OTHERS = WRITERS.filter((by) => !BEGIN[by])

/** A phone of theirs, which writes to Vecdo Bot alone. */
const PHONE = { id: 'a-phone', name: 'Pixel' }

/** `until`: it takes that long. */
type Says = Partial<EndsCheck> & { until?: Promise<void> }

function world() {
  const made = setup()
  const { store, clock, accountId, bot, task } = made
  /**
   * What the check says next: of whether they stopped it, and of whether they ask for work there. `meanwhile`: what happens
   * while it reads.
   */
  const says = {
    ends: [] as Says[],
    asked: [] as (Partial<AskedCheck> & { meanwhile?: () => void })[],
    /** The same by the words that it gets, where a test says nothing of the next one. */
    endsBy: null as ((words: string[]) => Says) | null,
    askedBy: null as ((words: string[], heard: string[]) => Partial<AskedCheck>) | null,
  }
  /** What it was given each time. */
  const read = { ends: [] as { task: string; words: string[]; told: string }[], asked: [] as string[][] }
  /** What it was told each time beside what they typed, when it looked for whether they ask for work there. */
  const besides: { text: string; onPhone: boolean }[][] = []
  /** What the engine was told to do. */
  const did: string[] = []
  const rounds = new Set<string>()
  /** How many files of a task are in no commit. */
  const work = { openFiles: 0 }
  /** The files of each task now, and as they were when a turn began. */
  const files = new Map<string, string>()
  const trees = async (id: string) => new Map([['', files.get(id) ?? '']])
  const turnOf = (id: string) => {
    const turn = store.findTurn(id)
    if (!turn) throw new Error('There is no such turn')
    return turn
  }
  const open = () =>
    new SaidEnough({
      store,
      checker: {
        ends: async (_turn, { words, ...told }) => {
          const texts = words.map(({ text }) => text)
          read.ends.push({ task: told.task, words: texts, told: JSON.stringify(told) })
          // Without a word of the test nobody can read them.
          const nobody: Says = { says: 'unsure', how: null, failed: true }
          // It names only words that it was given, so what it says of others waits until it gets those.
          const from = says.ends[0]?.from ?? null
          const isOfOthers = from !== null && words.every(({ id }) => id !== from)
          const none: Says = { says: 'no', how: null }
          const { until, ...found } = isOfOthers ? none : (says.ends.shift() ?? says.endsBy?.(texts) ?? nobody)
          await until
          return { says: 'yes', how: 'good', more: false, all: false, failed: false, why: '', from: null, ...found }
        },
        asked: async (_turn, { words, heard }) => {
          const texts = words.map(({ text }) => text)
          read.asked.push(texts)
          besides.push(heard.map(({ text, onPhone }) => ({ text, onPhone })))
          const by = says.askedBy?.(
            texts,
            heard.map(({ text }) => text),
          )
          const { meanwhile, ...found }: (typeof says.asked)[number] = says.asked.shift() ?? by ?? {}
          meanwhile?.()
          return { says: 'no', why: 'They ask for nothing there.', from: null, ...found }
        },
      },
      runner: {
        enough: (_id, { itself = false, more = false, rests = false } = {}) => {
          did.push(`${rests ? 'rests' : 'ends'}${itself ? ' itself' : ''}${more ? ' after that' : ''}`)
          return []
        },
        took: () => {},
        inRounds: (id) => rounds.has(id),
        hasChecks: () => false,
        pause: async (id) => {
          did.push('pause')
          return turnOf(id)
        },
        stop: async (id) => {
          did.push('stop')
          return turnOf(id)
        },
      },
      workspaces: {
        ...{ trees, head: async () => 'h', hasWork: async () => false, openFiles: async () => work.openFiles },
        saved: async (_id, turnId) => new Map([['', files.get(turnId) ?? '']]),
      },
      pulls: { of: (id) => made.github.list.filter(({ workspaceId }) => workspaceId === id) },
      followUps: {
        waiting: (id) => store.listFollowUps().filter(({ chatId, status }) => chatId === id && status === 'waiting'),
        change: ({ id }) => store.changeFollowUp(id, { status: 'cancelled' }),
      },
      letDo: { closeAll: () => [], openAgain: () => {} },
      lateAsks: { again: () => {} },
      waits: { list: () => [], drop: () => {}, back: () => {} },
      goingOn: { ended: () => {}, paused: () => {} },
      decider: { ended: () => {} },
      wakes: { passOn: () => {} },
      bot: {
        ...{ is: (id) => id === bot.chatId, leads: (id) => store.ledByBot(id) },
        noteAction: (_kind, text) => void did.push(text),
      },
    })
  let enough = open()
  store.onEvent((event) => enough.heard(event))
  onTestFinished(() => enough.close())
  /** Until what it does beside an event is done. */
  const settled = async () => {
    for (let n = 0; n < 10; n++) await new Promise((resolve) => setImmediate(resolve))
  }

  /** Somebody begins a turn, as the runner does it: only when the gate lets them. `null`: it did not. */
  const begins = (
    chatId: string,
    by: TurnBy = 'user',
    text = 'Do it',
    { wake = false, byHand = by === 'user' || by === 'correction' || by === 'resume', again = '', phone = false } = {},
  ): Turn | null => {
    if (enough.holds(chatId, wake ? 'wake' : by, byHand)) return null
    clock.now += MINUTE
    const step = by === 'letDo' ? { decisionId: randomUUID(), what: 'Push it', asks: false } : null
    const params = { id: randomUUID(), chatId, accountId, model: 'opus', text, ...(again ? { again } : {}) }
    const turn = store.startTurn(params, [], by, [], [], [], null, null, step, [], phone ? PHONE : null)
    files.set(turn.id, files.get(store.getChat(chatId).workspaceId) ?? '')
    return turn
  }
  const wrote = (chatId: string, text: string, by: TurnBy = 'user', how: { phone?: boolean } = {}) => {
    const turn = begins(chatId, by, text, how)
    if (!turn) throw new Error('It was not let in')
    return turn
  }
  /** The same into a turn that runs. */
  const adds = ({ id }: Turn, text: string, by: TurnBy = 'user', { phone = false } = {}) => {
    clock.now += MINUTE
    store.addMessage(id, {
      ...{ id: randomUUID(), text, about: null, attachments: [], by },
      phone: phone ? PHONE : null,
    })
  }
  /** Its agent has answered, and the turn ends as the runner ends it. `does`: it changed files. */
  const ends = async (turn: Turn, { does = false } = {}) => {
    clock.now += MINUTE
    if (does) files.set(store.getChat(turn.chatId).workspaceId, randomUUID())
    await enough.closes(turn)
    const as = enough.endsAs(turn)
    if (as === 'pause') store.pauseTurn(turn, 'user', false)
    else store.append(turn, as ? { type: 'turn.stopped', by: 'user' } : FINISHED)
    await settled()
  }
  /** Somebody writes there, and its agent does this. */
  const answers = async (chatId: string, text: string, how: { does?: boolean; by?: TurnBy } = {}) => {
    const turn = wrote(chatId, text, how.by)
    await ends(turn, how)
    return turn
  }
  const after = (turn: Turn, event: TurnEvent) => {
    clock.now += MINUTE
    store.append(turn, event)
    return settled()
  }
  /** Something waits for the user in a turn, as a question of its agent when it is nothing else, and they answer it. */
  const asked = (turn: Turn, title: string, options: string[], more: Partial<NewDecision> = {}) => {
    const id = randomUUID()
    clock.now += MINUTE
    const choices = options.map((label) => ({ label, description: null }))
    store.addDecision(turn, {
      id,
      category: 'question',
      title,
      detail: null,
      options: choices,
      multiple: false,
      ...more,
    })
    clock.now += MINUTE
    return id
  }
  /** Who may begin there now, of all that do it without the user. */
  const mayBegin = (chatId: string) => [
    ...OTHERS.filter((by) => enough.holds(chatId, by, false) === null),
    ...(enough.holds(chatId, followUp(chatId), false) === null ? ['follow-up'] : []),
    ...(enough.holds(chatId, 'wake', false) === null ? ['wake'] : []),
  ]
  const followUp = (chatId: string, title = 'Look at the logs'): FollowUp => {
    const times = { dueAt: clock.now + DAY, createdAt: clock.now }
    const one = { id: randomUUID(), chatId, title, prompt: title, onlyReads: false, turnId: randomUUID(), ...times }
    return { ...one, status: 'waiting', reason: null }
  }
  /** A task whose agent has done something. */
  const worked = async (name = 'Shop', leadChatId: string | null = null) => {
    const { chatId, workspaceId } = task(name, { leadChatId })
    await answers(chatId, `Build ${name}`, { does: true })
    return { chatId, workspaceId }
  }
  const lines = (chatId: string) => made.notices(chatId)
  const restart = async () => {
    enough.close()
    enough = open()
    enough.begin()
    await settled()
  }
  return {
    ...{ ...made, says, read, besides, did, rounds, begins, wrote, adds, ends, answers, after, mayBegin, followUp },
    ...{ worked, lines, restart, settled, asked, work, enough: () => enough, botId: bot.chatId },
  }
}
type World = ReturnType<typeof world>
const ALL = [...OTHERS, 'follow-up', 'wake']

// ---- Each way to stop ----

const good: Says = { says: 'yes', how: 'good' }
const now: Says = { says: 'yes', how: 'now' }
/** The user writes to Vecdo Bot, and it says so of a task. */
async function toTheBot(
  { says, wrote, enough, botId, ends }: World,
  chatId: string,
  what: Says,
  { cuts = false, phone = false } = {},
) {
  says.ends.push(what)
  const turn = wrote(botId, 'Shop ကို ရပ်ထားလိုက်', 'user', { phone })
  const found = await enough().ofOther(turn, chatId, cuts)
  await ends(turn)
  return found
}
/** They write it in the chat of a task, whose agent says so. */
async function inItsChat({ says, wrote, enough, ends }: World, chatId: string, what: Says, by: TurnBy = 'user') {
  says.ends.push(what)
  const turn = wrote(chatId, 'ဒီမှာပဲ ရပ်ထားလိုက်', by)
  await enough().itself(turn)
  await ends(turn)
}

const STOPS: [string, (world: World, chatId: string) => Promise<unknown>][] = [
  [
    'Stop, while its agent works',
    async ({ wrote, enough, after }, chatId) => {
      const turn = wrote(chatId, 'Build more')
      enough().stopped(turn.id)
      await after(turn, { type: 'turn.stopped', by: 'user' })
    },
  ],
  [
    'Stop, and the engine breaks off before the turn has ended',
    async ({ wrote, enough, after }, chatId) => {
      const turn = wrote(chatId, 'Build more')
      enough().stopped(turn.id)
      await after(turn, { type: 'turn.stopped', by: 'engine' })
    },
  ],
  [
    'Pause, while its agent works',
    async ({ wrote, enough, store, settled }, chatId) => {
      const turn = wrote(chatId, 'Build more')
      enough().paused([chatId])
      store.pauseTurn(turn, 'user', false)
      await settled()
    },
  ],
  [
    'Pause, while it waits for a limit',
    async ({ wrote, enough, after }, chatId) => {
      await after(wrote(chatId, 'Build more'), failed('limit'))
      enough().paused([chatId])
    },
  ],
  ['the button that it is enough', async ({ enough }, chatId) => enough().press(chatId, true)],
  ['words in its chat that end it', (world, chatId) => inItsChat(world, chatId, good)],
  ['words in its chat that let it rest', (world, chatId) => inItsChat(world, chatId, now)],
  ['words in its chat of which nobody can tell', (world, chatId) => inItsChat(world, chatId, { says: 'unsure' })],
  ['words to Talk, which a program heard', (world, chatId) => inItsChat(world, chatId, good, 'voice')],
  [
    'words while Vecdo has its work reviewed',
    async ({ wrote, says, store, rounds, enough, ends }, chatId) => {
      const turn = wrote(chatId, 'Build more')
      rounds.add(turn.id)
      says.ends.push(good)
      store.addMessage(turn.id, { id: randomUUID(), text: 'ရပြီ၊ ဒီအတိုင်းထား', about: null, attachments: [] })
      enough().hears(turn)
      await enough().read(turn.id)
      await ends(turn)
    },
  ],
  [
    'words that answer what its agent asks, which that agent reads as a stop',
    async ({ wrote, says, store, asked, enough, ends }, chatId) => {
      const turn = wrote(chatId, 'Build more')
      says.ends.push(good)
      store.answerDecision(asked(turn, 'Which colour?', ['Red', 'Blue']), 'အရောင် မလိုတော့ဘူး၊ ဒီအတိုင်းထား')
      await enough().itself(turn)
      await ends(turn)
    },
  ],
  [
    'words that answer what is asked while Vecdo has its work reviewed or fixed',
    async ({ wrote, says, store, rounds, asked, enough, ends }, chatId) => {
      const turn = wrote(chatId, 'Build more')
      rounds.add(turn.id)
      says.ends.push(now)
      store.answerDecision(asked(turn, 'Which colour?', ['Red', 'Blue']), 'ခဏနေဦး')
      await enough().read(turn.id)
      await ends(turn)
    },
  ],
  [
    'words in the place of a yes to what its agent wants to do',
    async ({ wrote, says, store, rounds, asked, enough, ends }, chatId) => {
      const turn = wrote(chatId, 'Build more')
      rounds.add(turn.id)
      says.ends.push(good)
      const push = asked(turn, 'Push to GitHub?', [PERMISSION.once, PERMISSION.no], { category: 'push' })
      store.answerDecision(push, withNote(PERMISSION.no, 'it is good as it is, stop here'))
      await enough().read(turn.id)
      await ends(turn)
    },
  ],
  [
    'the button that leaves it as it is, where its checks go on failing',
    async ({ wrote, store, asked, after }, chatId) => {
      const turn = wrote(chatId, 'Build more')
      const what = asked(turn, checksStillFail(3, 'lint'), [CHECKS_AGAIN, CHECKS_STOP])
      store.answerDecision(what, withNote(CHECKS_STOP, 'I look at it myself'))
      await after(turn, failed('checks'))
    },
  ],
  ['words to Vecdo Bot that end it', (world, chatId) => toTheBot(world, chatId, good)],
  ['words to Vecdo Bot that let it rest', (world, chatId) => toTheBot(world, chatId, now)],
  ['words to Vecdo Bot of which nobody can tell', (world, chatId) => toTheBot(world, chatId, { says: 'unsure' })],
  ['words for which Vecdo Bot stops its agent', (world, chatId) => toTheBot(world, chatId, now, { cuts: true })],
  ['words on their phone', (world, chatId) => toTheBot(world, chatId, good, { phone: true })],
  [
    'words in its main chat that mean all of it',
    async (world, chatId) => {
      const { store, task } = world
      const main = task('Main')
      const { workspaceId } = store.getChat(chatId)
      store.setLead(workspaceId, main.chatId)
      await world.answers(main.chatId, 'Plan it', { does: true })
      await inItsChat(world, main.chatId, { ...now, all: true })
    },
  ],
]

test.each(STOPS)('after %s nobody begins anything there but the user', async (_, stops) => {
  const made = world()
  const { worked, mayBegin, enough, restart, clock, store } = made
  const { chatId } = await worked()
  const other = await worked('Mail')
  // As long as nobody stopped it, all of them may.
  expect(mayBegin(chatId)).toEqual(ALL)
  await stops(made, chatId)
  const isClosed = () => {
    expect(mayBegin(chatId)).toEqual([])
    for (const by of WRITERS) if (BEGIN[by]) expect([by, enough().holds(chatId, by, true)]).toEqual([by, null])
    expect(store.isStopped(chatId)).toBe(true)
    // "Resume all" leaves it, where it is paused.
    if (store.getChat(chatId).status === 'paused') expect(store.pauseState().own).toEqual([chatId])
  }
  isClosed()
  // Nor after the engine began anew, or days later.
  await restart()
  isClosed()
  clock.now += 9 * DAY
  await restart()
  isClosed()
  // Only this one: the other task goes on as always.
  expect(mayBegin(other.chatId)).toEqual(ALL)
})

// ---- What lets it go on, and what does not ----

const KINDS: [string, (world: World, chatId: string) => Promise<unknown>][] = [
  ['stopped', (world, chatId) => STOPS[0]?.[1](world, chatId) ?? Promise.reject(new Error('It is gone'))],
  ['paused', (world, chatId) => inItsChat(world, chatId, now)],
  ['ended', (world, chatId) => inItsChat(world, chatId, good)],
]
const each = <T>(all: [string, T][]) =>
  KINDS.flatMap(([kind, stops]) => all.map(([what, does]) => [kind, what, stops, does] as const))

const LETS: [string, (world: World, chatId: string) => Promise<unknown>][] = [
  [
    'work that they ask for there',
    ({ says, answers }, chatId) => {
      says.asked.push({ says: 'yes' })
      return answers(chatId, 'Now add a footer', { does: true })
    },
  ],
  [
    'work that they ask for there, which a limit cut off and Vecdo goes on with',
    async ({ says, read, wrote, after, answers }, chatId) => {
      says.asked.push({ says: 'yes' })
      await after(wrote(chatId, 'Now add a footer'), failed('limit'))
      await answers(chatId, CONTINUE, { by: 'vecdo', does: true })
      expect(read.asked).toEqual([['Now add a footer']])
    },
  ],
  [
    'words of which nobody can tell what they want, for which its agent did something',
    ({ says, answers }, chatId) => {
      says.asked.push({ says: 'unsure' })
      return answers(chatId, 'The footer', { does: true })
    },
  ],
  [
    'words of theirs there that ask for work, where there was nothing to do',
    ({ says, answers }, chatId) => {
      says.asked.push({ says: 'yes' })
      return answers(chatId, 'ဆက်လုပ်ပါတော့')
    },
  ],
  ['Continue', ({ answers }, chatId) => answers(chatId, CONTINUE)],
  ['Resume, for this one', async ({ enough }, chatId) => enough().resumed(chatId)],
  [
    'a follow-up that they start themselves',
    async ({ begins, ends, followUp }, chatId) => {
      const turn = begins(chatId, followUp(chatId), 'Look at the logs', { byHand: true })
      if (turn) await ends(turn)
    },
  ],
  ['taking it back', async ({ enough }, chatId) => enough().press(chatId, false)],
  [
    'taking it back while its agent just answers what they asked there',
    async ({ wrote, enough, ends, read }, chatId) => {
      const turn = wrote(chatId, 'What did you change?')
      enough().press(chatId, false)
      await ends(turn)
      // They have said it, so nobody has to find out whether their question asked for work.
      expect(read.asked).toEqual([])
    },
  ],
  [
    'words to Vecdo Bot that ask for work there',
    async ({ says, read, wrote, enough, botId, ends, answers }, chatId) => {
      says.asked.push({ says: 'yes' }, { says: 'yes' })
      const words = 'Shop ကို footer ထည့်ခိုင်းလိုက်'
      const turn = wrote(botId, words)
      expect(await enough().mayGoOn(turn, chatId, 'Add a footer')).toBeNull()
      await answers(chatId, 'Add a footer', { does: true, by: 'bot' })
      // The bot may write there also for an answer, so what they want is read once its agent is done.
      expect(read.asked).toEqual([[words], [words]])
      await ends(turn)
    },
  ],
]
test.each(each(LETS))('one that they %s goes on as any task after %s', async (_, __, stops, lets) => {
  const made = world()
  const { chatId } = await made.worked()
  await stops(made, chatId)
  expect(made.mayBegin(chatId)).toEqual([])
  await lets(made, chatId)
  expect(made.mayBegin(chatId)).toEqual(ALL)
  await made.restart()
  expect(made.mayBegin(chatId)).toEqual(ALL)
  expect(made.store.getChat(chatId)).not.toHaveProperty('enough')
})

const GREEN_FIRST = 'Leave the shop as it is, but paint it green first'
/** What the check says of words that leave it so: whether they want it green first, by the newest of them that speaks of that. */
const asksForGreen = (words: string[]): Says => {
  const last = words.findLast((one) => one.includes('green'))
  return { ...now, more: last !== undefined && !last.includes('forget') }
}
/** What the check says of whether they ask for work there, where all that a phone or a program heard is a no. */
const unlessHeard = (_: string[], heard: string[]): Partial<AskedCheck> => ({ says: heard.length > 0 ? 'no' : 'yes' })
/** A main chat, from which this task was split off. */
function mainOf({ store, task }: World, chatId: string): string {
  const main = task('Main')
  store.setLead(store.getChat(chatId).workspaceId, main.chatId)
  return main.chatId
}
/** The agent that reads these words says that they leave it so. For the one more thing in them it may not write there. */
async function wantsFirst(made: World, chatId: string, turn: Turn, cuts = false) {
  const { says, enough, mayBegin, ends } = made
  says.endsBy = asksForGreen
  expect(await enough().ofOther(turn, chatId, cuts)).toMatchObject({ how: 'now' })
  expect(enough().isLet(turn, chatId)).toBe(false)
  expect(mayBegin(chatId)).toEqual([])
  expect(await enough().mayGoOn(turn, chatId, 'Paint it green')).toContain('so nobody writes there')
  expect(mayBegin(chatId)).toEqual([])
  await ends(turn)
}

const LEAVES: [string, (world: World, chatId: string) => Promise<unknown>][] = [
  ['a question of theirs there', ({ answers }, chatId) => answers(chatId, 'ဘာတွေ ပြင်ခဲ့လဲ?')],
  [
    'a question of theirs there, for which its agent did more than answer',
    ({ answers }, chatId) => answers(chatId, 'check က ဘာလို့ ကျတာလဲ?', { does: true }),
  ],
  [
    'such a question that a limit cut off and Vecdo goes on with',
    async ({ wrote, after, answers, read }, chatId) => {
      const words = 'Why did the check fail?'
      await after(wrote(chatId, words), failed('limit'))
      await answers(chatId, CONTINUE, { by: 'vecdo', does: true })
      expect(read.asked).toEqual([[words]])
    },
  ],
  [
    'such a question that Vecdo Bot passes on',
    async ({ says, read, wrote, enough, botId, ends, answers }, chatId) => {
      const words = 'Shop မှာ check က ဘာလို့ ကျတာလဲ?'
      const turn = wrote(botId, words)
      says.asked.push({ says: 'yes' }, { says: 'no' })
      expect(await enough().mayGoOn(turn, chatId, 'Why did the check fail?')).toBeNull()
      await answers(chatId, 'Why did the check fail?', { by: 'bot', does: true })
      expect(read.asked).toEqual([[words], [words]])
      await ends(turn)
    },
  ],
  [
    'a question into the turn that answers them',
    async ({ wrote, store, enough, ends }, chatId) => {
      const turn = wrote(chatId, 'What did you change?')
      store.addMessage(turn.id, { id: randomUUID(), text: 'And why?', about: null, attachments: [] })
      enough().hears(turn)
      await ends(turn)
    },
  ],
  [
    'words to Vecdo Bot that are about everything',
    async ({ wrote, enough, botId, read, ends }, chatId) => {
      const turn = wrote(botId, 'အကုန် ဆက်လုပ်')
      expect(await enough().mayGoOn(turn, chatId, 'Go on')).toContain('Leave it as it is and go on with the rest')
      expect(read.asked).toEqual([['အကုန် ဆက်လုပ်']])
      await ends(turn)
    },
  ],
  [
    'what they had written to Vecdo Bot before they stopped it',
    async ({ wrote, enough, botId, read, ends, clock }, chatId) => {
      // The turn of the bot still runs, and so do its older words.
      const turn = wrote(botId, 'Have the shop done')
      enough().resumed(chatId)
      clock.now += MINUTE
      enough().press(chatId, true)
      expect(await enough().mayGoOn(turn, chatId, 'Go on')).toContain('The user ended the work in "Shop"')
      expect(read.asked).toEqual([])
      await ends(turn)
    },
  ],
  [
    'words that only a program heard',
    async ({ says, wrote, enough, read, ends }, chatId) => {
      const turn = wrote(chatId, 'Go on with it', 'voice')
      says.asked.push({ says: 'yes' })
      await ends(turn)
      expect(read.asked).toEqual([])
      expect(enough().isLet(turn, chatId)).toBe(false)
    },
  ],
  [
    'words on their phone that ask for work there',
    async ({ says, read, wrote, enough, botId, ends, mayBegin }, chatId) => {
      const turn = wrote(botId, 'Go on with the shop', 'user', { phone: true })
      says.asked.push({ says: 'yes' })
      expect(await enough().mayGoOn(turn, chatId, 'Go on')).toContain('They have to write it in the app')
      expect([read.asked, mayBegin(chatId)]).toEqual([[], []])
      await ends(turn)
    },
  ],
  [
    'words on their phone that want one more thing of it first',
    (made, chatId) => wantsFirst(made, chatId, made.wrote(made.botId, GREEN_FIRST, 'user', { phone: true })),
  ],
  [
    'words on their phone that want one more thing first, for which Vecdo Bot stops its agent',
    (made, chatId) => wantsFirst(made, chatId, made.wrote(made.botId, GREEN_FIRST, 'user', { phone: true }), true),
  ],
  [
    'words to Talk in its main chat that want one more thing of it first',
    (made, chatId) => wantsFirst(made, chatId, made.wrote(mainOf(made, chatId), GREEN_FIRST, 'voice')),
  ],
  [
    'words in the app that leave it so, beside one more thing that they want on their phone',
    (made, chatId) => {
      const turn = made.wrote(made.botId, 'Leave the shop as it is')
      made.adds(turn, 'But paint it green first', 'user', { phone: true })
      return wantsFirst(made, chatId, turn)
    },
  ],
  [
    'words in the app that leave it so, beside one more thing that they tell Talk in its main chat',
    (made, chatId) => {
      const turn = made.wrote(mainOf(made, chatId), 'Leave the shop as it is')
      made.adds(turn, 'But paint it green first', 'voice')
      return wantsFirst(made, chatId, turn)
    },
  ],
  [
    'one more thing that they want in the app and take back on their phone',
    async (made, chatId) => {
      const { says, wrote, adds, enough, botId } = made
      const turn = wrote(botId, GREEN_FIRST)
      says.endsBy = asksForGreen
      await enough().ofOther(turn, chatId)
      expect(enough().isLet(turn, chatId)).toBe(true)
      adds(turn, 'No, forget the green', 'user', { phone: true })
      await wantsFirst(made, chatId, turn)
    },
  ],
  [
    'one more thing that they want in the app and take back before another agent has told its own',
    async (made, chatId) => {
      const { says, wrote, adds, enough, botId, ends, mayBegin } = made
      says.endsBy = asksForGreen
      for (const [from, by, phone] of [
        [botId, 'user', true],
        [botId, 'user', false],
        [mainOf(made, chatId), 'voice', false],
      ] as const) {
        const turn = wrote(from, GREEN_FIRST)
        await enough().ofOther(turn, chatId)
        expect(mayBegin(chatId)).toEqual(['bot', 'task'])
        adds(turn, 'No, forget the green', by, { phone })
        // Nobody says anew that they stopped it: the agent only goes on with what it was told.
        expect(await enough().mayGoOn(turn, chatId, 'Paint it green')).toContain('so nobody writes there')
        expect(mayBegin(chatId)).toEqual([])
        await ends(turn)
      }
    },
  ],
  [
    'work that they ask for in the app and take back on their phone',
    async ({ says, besides, wrote, adds, enough, botId, ends, mayBegin }, chatId) => {
      const turn = wrote(botId, 'Go on with the shop')
      adds(turn, 'No, leave it', 'user', { phone: true })
      says.askedBy = unlessHeard
      expect(await enough().mayGoOn(turn, chatId, 'Go on')).toContain('Leave it as it is and go on with the rest')
      expect(besides).toEqual([[{ text: 'No, leave it', onPhone: true }]])
      expect(mayBegin(chatId)).toEqual([])
      await ends(turn)
    },
  ],
  [
    'such work that they take back on their phone while that is read',
    async ({ says, wrote, adds, enough, botId, ends, mayBegin }, chatId) => {
      const turn = wrote(botId, 'Go on with the shop')
      says.asked.push({ says: 'yes', meanwhile: () => adds(turn, 'No, leave it', 'user', { phone: true }) })
      says.askedBy = unlessHeard
      expect(await enough().mayGoOn(turn, chatId, 'Go on')).toContain('so nobody writes there')
      expect(mayBegin(chatId)).toEqual([])
      await ends(turn)
    },
  ],
  [
    'such work that they take back on their phone before Vecdo Bot has told its agent',
    async ({ says, wrote, adds, enough, botId, ends, mayBegin }, chatId) => {
      const turn = wrote(botId, 'Go on with the shop')
      says.askedBy = unlessHeard
      expect(await enough().mayGoOn(turn, chatId, 'Go on')).toBeNull()
      expect(mayBegin(chatId)).toEqual(['bot', 'task'])
      adds(turn, 'No, leave it', 'user', { phone: true })
      expect(await enough().mayGoOn(turn, chatId, 'Go on')).toContain('so nobody writes there')
      expect(mayBegin(chatId)).toEqual([])
      await ends(turn)
    },
  ],
  [
    'work that they ask for there and take back by voice, for which its agent did something',
    async ({ says, besides, wrote, adds, ends }, chatId) => {
      const turn = wrote(chatId, 'Now add a footer')
      adds(turn, 'No, leave it', 'voice')
      says.askedBy = unlessHeard
      await ends(turn, { does: true })
      expect(besides[0]).toEqual([{ text: 'No, leave it', onPhone: false }])
    },
  ],
  [
    'their answer to what an agent asks that only answers them there',
    async ({ wrote, store, asked, ends }, chatId) => {
      const turn = wrote(chatId, 'What did you change?')
      store.answerDecision(asked(turn, 'In the shop or in the mail?', ['The shop', 'The mail']), 'In the shop, please')
      await ends(turn)
    },
  ],
  [
    'one step of the list that they let it do',
    ({ answers }, chatId) => answers(chatId, 'Do that step', { by: 'letDo', does: true }),
  ],
  [
    'one step that they said yes to, which Vecdo Bot takes there',
    async ({ wrote, enough, botId, ends, answers }, chatId) => {
      const turn = wrote(botId, 'yes')
      enough().letsStep(turn, chatId)
      await answers(chatId, 'They said yes to it', { by: 'bot', does: true })
      await ends(turn)
    },
  ],
  [
    'one step that they said yes to, where Vecdo Bot would tell its agent something else',
    async ({ wrote, enough, botId, ends }, chatId) => {
      const turn = wrote(botId, 'yes')
      enough().letsStep(turn, chatId)
      expect(await enough().mayGoOn(turn, chatId, 'Go on with all of it')).toContain('so nobody writes there')
      await ends(turn)
    },
  ],
  [
    'leaving it as it is',
    async ({ enough, store }, chatId) => {
      expect(enough().wants(chatId, 'Something broke.')).toBe('asked')
      enough().press(chatId, true, store.getChat(chatId).goOn?.at)
    },
  ],
  [
    'marking it as done while its agent answers a question of theirs, and taking that back',
    async ({ wrote, enough, after, settled }, chatId) => {
      const turn = wrote(chatId, 'ဘာတွေ ပြင်ခဲ့လဲ?')
      enough().press(chatId, true)
      await after(turn, { type: 'turn.stopped', by: 'user' })
      enough().press(chatId, false)
      await settled()
    },
  ],
  [
    'marking it as done while its agent answers a question of theirs, and taking that back before it has ended',
    async ({ wrote, enough, after }, chatId) => {
      const turn = wrote(chatId, 'ဘာတွေ ပြင်ခဲ့လဲ?')
      enough().press(chatId, true)
      enough().press(chatId, false)
      await after(turn, { type: 'turn.stopped', by: 'user' })
    },
  ],
  [
    'marking it as done, and taking that back while its agent answers a question of theirs',
    async ({ wrote, enough, ends, settled }, chatId) => {
      enough().press(chatId, true)
      await settled()
      const turn = wrote(chatId, 'ဘာတွေ ပြင်ခဲ့လဲ?')
      enough().press(chatId, false)
      await ends(turn)
    },
  ],
]
test.each(each(LEAVES))('one that they %s stays so after %s', async (_, __, stops, leaves) => {
  const made = world()
  const { chatId } = await made.worked()
  await stops(made, chatId)
  await leaves(made, chatId)
  expect(made.mayBegin(chatId)).toEqual([])
  await made.restart()
  expect(made.mayBegin(chatId)).toEqual([])
})

test.each(KINDS)(
  'of one that they %s the one more thing that they type in the app is done, and nothing else',
  async (_, stops) => {
    const made = world()
    const { worked, wrote, enough, botId, says, mayBegin, answers, ends } = made
    const { chatId } = await worked()
    await stops(made, chatId)
    for (const from of [botId, mainOf(made, chatId)]) {
      const turn = wrote(from, GREEN_FIRST)
      says.endsBy = asksForGreen
      expect(await enough().ofOther(turn, chatId)).toMatchObject({ how: 'now', more: true })
      expect(await enough().mayGoOn(turn, chatId, 'Paint it green')).toBeNull()
      await answers(chatId, 'Paint it green', { by: from === botId ? 'bot' : 'task', does: true })
      expect(mayBegin(chatId)).toEqual([])
      await ends(turn)
    }
  },
)

test('what they said besides, or wrote on their phone, keeps nobody from the one more thing that they type in the app', async () => {
  const { worked, wrote, adds, enough, botId, says, answers, ends, mayBegin, task } = world()
  const main = task('Main')
  says.endsBy = asksForGreen
  for (const [from, by, phone] of [
    [botId, 'user', true],
    [main.chatId, 'voice', false],
  ] as const)
    for (const isBefore of [true, false]) {
      const { chatId } = await worked('Shop', main.chatId)
      enough().press(chatId, true)
      const turn = wrote(from, GREEN_FIRST)
      if (isBefore) adds(turn, 'Thank you', by, { phone })
      expect(await enough().ofOther(turn, chatId)).toMatchObject({ how: 'now', more: true })
      if (!isBefore) adds(turn, 'Thank you', by, { phone })
      expect(await enough().mayGoOn(turn, chatId, 'Paint it green')).toBeNull()
      await answers(chatId, 'Paint it green', { by: from === botId ? 'bot' : 'task', does: true })
      // Only that, as they typed it.
      expect(mayBegin(chatId)).toEqual([])
      await ends(turn)
    }
})

test.each([
  ['Stop', ({ enough }: World, turn: Turn) => enough().stopped(turn.id)],
  ['Pause', ({ enough }: World, { chatId }: Turn) => enough().paused([chatId])],
  ['the button that it is enough', ({ enough }: World, { chatId }: Turn) => enough().press(chatId, true)],
])('%s takes back what they had just let Vecdo Bot do there', async (_, presses) => {
  const made = world()
  const { worked, wrote, enough, says, mayBegin, after, botId, ends } = made
  const { chatId } = await worked()
  const before = wrote(chatId, 'Build more')
  enough().stopped(before.id)
  await after(before, { type: 'turn.stopped', by: 'user' })
  const turn = wrote(botId, GREEN_FIRST)
  says.endsBy = asksForGreen
  await enough().ofOther(turn, chatId)
  expect(mayBegin(chatId)).toEqual(['bot', 'task'])
  presses(made, before)
  expect(mayBegin(chatId)).toEqual([])
  expect(enough().isLet(turn, chatId)).toBe(false)
  await ends(turn)
})

test('a stop that they type counts, whatever they say or write on their phone right after it, and only the app takes it back', async () => {
  const { worked, wrote, adds, enough, says, botId, mayBegin, store, task } = world()
  const main = task('Main')
  const stops = (words: string[]): Says =>
    words.some((one) => one.includes('go on')) ? { says: 'no', how: null } : now
  for (const [from, by, phone, stays] of [
    [botId, 'user', true, true],
    [main.chatId, 'voice', false, true],
    [botId, 'user', false, false],
  ] as const) {
    const { chatId } = await worked('Shop', main.chatId)
    const turn = wrote(from, 'Stop the shop')
    adds(turn, 'No, go on with it', by, { phone })
    says.endsBy = stops
    expect(await enough().ofOther(turn, chatId)).toMatchObject({ how: stays ? 'now' : null })
    expect(mayBegin(chatId)).toEqual(stays ? [] : ALL)
    store.append(turn, FINISHED)
  }
})

// ---- Whose words count, and what they say ----

test('their message once more lets it go on where its turn was stopped, and is read where it had its answer', async () => {
  const { worked, wrote, begins, enough, after, answers, ends, mayBegin, read } = world()
  const { chatId } = await worked()
  const turn = wrote(chatId, 'Build more')
  enough().stopped(turn.id)
  await after(turn, { type: 'turn.stopped', by: 'user' })
  const again = turn.id
  // Its agent gets just the message, and not that it stays stopped.
  expect(enough().note(chatId, 'user', { text: 'Build more', again })).toBe('')
  const more = begins(chatId, 'user', 'Build more', { again })
  expect(mayBegin(chatId)).toEqual(ALL)
  if (more) await ends(more)
  expect(mayBegin(chatId)).toEqual(ALL)
  expect(read.asked).toEqual([])

  enough().press(chatId, true)
  const question = await answers(chatId, 'What did you change?')
  const once = begins(chatId, 'user', 'What did you change?', { again: question.id })
  if (once) await ends(once)
  expect(read.asked).toEqual([['What did you change?'], ['What did you change?']])
  expect(mayBegin(chatId)).toEqual([])
})

test('what its agent did besides an answer is said as left, and words that come while others are read count too', async () => {
  const { worked, wrote, enough, says, read, ends, mayBegin, store, lines } = world()
  const { chatId } = await worked()
  enough().press(chatId, true)
  await vi.waitFor(() => expect(lines(chatId)).toHaveLength(1))
  // Its line stands there already, and once more only where something was done since.
  await ends(wrote(chatId, 'What did you change?'))
  expect(lines(chatId)).toHaveLength(1)
  await ends(wrote(chatId, 'And why did the check fail?'), { does: true })
  expect(lines(chatId)).toHaveLength(2)
  expect(mayBegin(chatId)).toEqual([])

  const turn = wrote(chatId, 'What is left?')
  const asks = { id: randomUUID(), text: 'Now add a footer', about: null, attachments: [] }
  read.asked.length = 0
  says.asked.push({ says: 'no', meanwhile: () => store.addMessage(turn.id, asks) }, { says: 'yes' })
  await ends(turn, { does: true })
  expect(read.asked).toEqual([['What is left?'], ['What is left?', 'Now add a footer']])
  expect(mayBegin(chatId)).toEqual(ALL)
})

/** The user writes into a turn that runs, as the runner hears it. */
function writesInto({ store, clock, enough }: World, turn: Turn, text: string) {
  clock.now += MINUTE
  store.addMessage(turn.id, { id: randomUUID(), text, about: null, attachments: [] })
  if (store.stopOf(turn.chatId)) enough().hears(turn)
}

test('work that they ask for while a turn closes opens what they had stopped, but not once they stop it after that', async () => {
  const made = world()
  const { worked, wrote, enough, says, ends, settled, mayBegin } = made
  /** They write into a main chat that they had ended, while it is read whether they mean its tasks now. */
  const closes = async (name: string) => {
    const main = await worked(name)
    await worked(`A part of ${name}`, main.chatId)
    enough().press(main.chatId, true)
    const turn = wrote(main.chatId, 'How far is it?')
    enough().weighs(turn)
    await enough().read(turn.id)
    const { promise: until, resolve: open } = Promise.withResolvers<void>()
    says.ends.push({ says: 'no', until }, { says: 'no' })
    void enough().closes(turn)
    await settled()
    writesInto(made, turn, 'OK, now also fix the header')
    return { chatId: main.chatId, turn, open }
  }
  const first = await closes('Shop')
  first.open()
  await enough().read(first.turn.id)
  // Its agent gets that next.
  says.asked.push({ says: 'yes' })
  await ends(first.turn, { does: true })
  expect(mayBegin(first.chatId)).toEqual(ALL)

  const second = await closes('Mail')
  enough().stopped(second.turn.id)
  second.open()
  await enough().read(second.turn.id)
  await ends(second.turn)
  expect(mayBegin(second.chatId)).toEqual([])

  // So does what they write right after the words that ended it, while Vecdo looks what is left there.
  const { chatId } = await worked('Blog')
  const turn = wrote(chatId, 'ရပြီ၊ ဒီမှာပဲ ရပ်တော့')
  says.ends.push(good, { says: 'no' })
  await enough().itself(turn)
  void enough().closes(turn)
  writesInto(made, turn, 'Now also fix the footer')
  await enough().read(turn.id)
  says.asked.push({ says: 'yes' })
  await ends(turn, { does: true })
  expect(mayBegin(chatId)).toEqual(ALL)
})

test('one more thing that they want first is still open when they write it while a turn closes, and only then it is ended', async () => {
  const made = world()
  const { worked, wrote, enough, says, ends, settled, lines, mayBegin, handOver } = made
  const { chatId } = await worked()
  // Somebody would go on there, so a "thanks" is read too.
  handOver()
  const turn = wrote(chatId, 'Thanks')
  const { promise: until, resolve: open } = Promise.withResolvers<void>()
  says.ends.push({ says: 'no', until }, { ...good, more: true })
  void enough().closes(turn)
  await settled()
  writesInto(made, turn, 'Good, push it, and then stop')
  open()
  await enough().read(turn.id)
  // Its agent begins with it now, and goes on with it also after a limit or a restart.
  expect(lines(chatId)).toEqual([])
  expect(mayBegin(chatId)).toEqual(['vecdo', 'resume', 'moved'])
  await ends(turn)
  expect(lines(chatId)).toHaveLength(1)
  expect(mayBegin(chatId)).toEqual([])
})

test('words that nobody could read are read anew by whoever comes to them next, and beside the rounds only twice', async () => {
  const { worked, wrote, enough, says, read, ends, store, rounds, mayBegin } = world()
  const inRounds = async () => {
    const { chatId } = await worked()
    const turn = wrote(chatId, 'Build more')
    rounds.add(turn.id)
    store.addMessage(turn.id, { id: randomUUID(), text: 'ရပြီ၊ ဒီမှာပဲ ရပ်တော့', about: null, attachments: [] })
    // Each check, review and fix has them read, as long as nothing was done for them.
    for (let round = 0; round < 5; round++) {
      enough().hears(turn)
      await enough().read(turn.id)
    }
    expect(mayBegin(chatId)).toEqual(ALL)
    return { chatId, turn }
  }
  const first = await inRounds()
  expect(read.ends).toHaveLength(2)
  // Then its agent reads them, and says so: it ends where Vecdo can read them now, and else it rests, and they are asked.
  says.ends.push(good)
  expect(await enough().itself(first.turn)).toBe(ENDS_NOW)
  await ends(first.turn)
  expect(store.enoughOf(first.chatId)).not.toBeNull()
  expect(mayBegin(first.chatId)).toEqual([])
  const second = await inRounds()
  expect(await enough().itself(second.turn)).toContain('So it rests now, and Vecdo asks them itself')
  await ends(second.turn)
  expect(store.enoughKept(second.chatId)).toMatchObject({ how: 'pause', asks: { why: expect.any(String) } })
  expect(mayBegin(second.chatId)).toEqual([])
})

test('the check hears what they asked for that no agent has read yet, so that an end does not drop it', async () => {
  const { worked, wrote, enough, says, read, ends, store, rounds, botId } = world()
  const { chatId } = await worked()
  const turn = wrote(chatId, 'Build more')
  rounds.add(turn.id)
  const adds = async (text: string) => {
    const id = randomUUID()
    store.addMessage(turn.id, { id, text, about: null, attachments: [] })
    enough().hears(turn)
    await enough().read(turn.id)
    return id
  }
  const isNew = (...texts: string[]) =>
    `No agent has read these words of theirs there yet, so nothing of it is done: ${texts.map((text) => `“${text}”`).join(', ')}.`
  const told = () => JSON.parse(read.ends.at(-1)?.told ?? '{}').now
  for (let n = 0; n < 3; n++) says.ends.push({ says: 'no', how: null })
  const footer = await adds('footer လည်း ထည့်ပေးပါ')
  expect(told()).not.toContain('No agent has read')
  await adds('and a logo')
  expect(told()).toContain(isNew('footer လည်း ထည့်ပေးပါ'))
  // To the bot they say it of the same task.
  const other = wrote(botId, 'Shop က ကြိုက်ပြီ')
  await enough().ofOther(other, chatId)
  expect(told()).toContain(isNew('footer လည်း ထည့်ပေးပါ', 'and a logo'))
  await ends(other)
  // What its agent has read it does, or did.
  store.append(turn, { type: 'message.read', id: footer })
  says.ends.push(good)
  await adds('good, stop here')
  expect(told()).toContain(isNew('and a logo'))
})

test('a stop that no agent has read before its turn failed is read then, where somebody would begin there again', async () => {
  const { worked, wrote, says, read, after, mayBegin, handOver, store } = world()
  const fails = async (chatId: string, reason: 'invalid' | 'limit') => {
    const turn = wrote(chatId, 'Build more')
    await after(turn, { type: 'text.delta', text: 'I begin.' })
    store.addMessage(turn.id, { id: randomUUID(), text: 'ခဏနေဦး', about: null, attachments: [] })
    await after(turn, failed(reason))
  }
  // Nobody leads it, so nobody goes on there but they themselves, and its agent reads it then.
  const own = await worked('Mail')
  await fails(own.chatId, 'invalid')
  expect(read.ends).toEqual([])
  // At a limit it is read once the chat says that it waits (`turn.waits`).
  const waiting = await worked('Blog')
  const { chatId } = await worked()
  handOver()
  await fails(waiting.chatId, 'limit')
  expect(read.ends).toEqual([])
  says.ends.push(now)
  await fails(chatId, 'invalid')
  expect(read.ends.map(({ words }) => words)).toEqual([['Build more', 'ခဏနေဦး']])
  expect(mayBegin(chatId)).toEqual([])
})

test('work that they ask for where they had stopped it counts also when its turn failed before anything was done', async () => {
  const { worked, wrote, enough, says, read, after, mayBegin, handOver } = world()
  const [first, second] = [(await worked()).chatId, (await worked('Mail')).chatId]
  for (const chatId of [first, second]) enough().press(chatId, true)
  handOver()
  says.asked.push({ says: 'yes' }, { says: 'no' })
  await after(wrote(first, 'Now add a footer'), failed('invalid'))
  expect(mayBegin(first)).toEqual(ALL)
  // It is known what they want, so nobody looks whether the same words stop it.
  expect([read.asked, read.ends]).toEqual([[['Now add a footer']], []])
  // What only asks something opens nothing, and is answered once it goes on.
  await after(wrote(second, 'What did you change?'), failed('invalid'))
  expect(read.asked).toHaveLength(2)
  expect(mayBegin(second)).toEqual(['vecdo', 'resume', 'moved'])
})

test('which words stopped it, and whether a program heard them, is of those that say so and not of what came after', async () => {
  const { worked, wrote, enough, says, ends, store } = world()
  const stop = 'ကောင်းပြီ၊ ဒီမှာပဲ ရပ်တော့'
  const stops = async (by: TurnBy, after: TurnBy) => {
    const { chatId } = await worked()
    const turn = wrote(chatId, stop, by)
    store.addMessage(turn.id, { id: randomUUID(), text: 'thanks', about: null, attachments: [], by: after })
    says.ends.push({ ...good, from: turn.id })
    await enough().itself(turn)
    await ends(turn)
    const { how, words } = store.enoughKept(chatId) ?? {}
    return { how, words }
  }
  expect(await stops('voice', 'user')).toEqual({ how: 'pause', words: stop })
  expect(await stops('user', 'voice')).toEqual({ how: undefined, words: stop })
})

test('words on their phone never end the work for good, also not beside words in the app that alone say nothing of it', async () => {
  const { worked, wrote, adds, enough, says, botId, ends, store } = world()
  const isGood = 'It is good, stop there'
  says.endsBy = (words) => (words.includes(isGood) ? good : { says: 'no', how: null })
  const stops = async (...words: [string, boolean][]) => {
    const { chatId } = await worked()
    const [first, ...others] = words.map(([text, phone]) => ({ text, phone }))
    const turn = wrote(botId, first?.text ?? '', 'user', { phone: first?.phone ?? false })
    for (const { text, phone } of others) adds(turn, text, 'user', { phone })
    await enough().ofOther(turn, chatId)
    await ends(turn)
    const { how, words: said } = store.enoughKept(chatId) ?? {}
    return { how, said }
  }
  expect(await stops([isGood, true])).toEqual({ how: 'pause', said: isGood })
  expect(await stops(['How is the shop?', false], [isGood, true])).toEqual({ how: 'pause', said: isGood })
  // Theirs in the app does, also when they write something else on the phone after it.
  expect(await stops([isGood, false], ['Thanks', true])).toEqual({ how: undefined, said: isGood })
})

test('a pause while something runs that they let it do there is one, and no answer that left it stopped', async () => {
  const { worked, wrote, enough, after, answers, store } = world()
  const { chatId } = await worked()
  const turn = wrote(chatId, 'Build more')
  enough().stopped(turn.id)
  await after(turn, { type: 'turn.stopped', by: 'user' })
  const endOf = ({ id }: Turn) => store.eventsOf(id).at(-1)?.event
  const step = wrote(chatId, 'Do that step', 'letDo')
  enough().paused([chatId])
  store.pauseTurn(step, 'user', true)
  expect(endOf(step)).toEqual({ type: 'turn.paused', by: 'user', kept: 0, cut: true })
  expect(endOf(await answers(chatId, 'What did you do?'))).toMatchObject({ type: 'turn.paused', still: 'stopped' })
})

test('an end that they take back is no stop for the next start either, where it had cut its agent off', async () => {
  const { worked, wrote, enough, after, mayBegin, restart } = world()
  const { chatId } = await worked()
  const turn = wrote(chatId, 'Build more')
  enough().press(chatId, true)
  await after(turn, { type: 'turn.stopped', by: 'user' })
  expect(mayBegin(chatId)).toEqual([])
  enough().press(chatId, false)
  await restart()
  expect(mayBegin(chatId)).toEqual(ALL)
})

/** Where the user writes something that a limit then cuts off. */
type Writes = (world: World, chatId: string, text: string) => Promise<Turn>
const intoTheWork: Writes = async ({ wrote, after, store }, chatId, text) => {
  const turn = wrote(chatId, 'Build more')
  await after(turn, { type: 'text.delta', text: 'I begin.' })
  store.addMessage(turn.id, { id: randomUUID(), text, about: null, attachments: [] })
  return turn
}
const whileItWaits: Writes = async ({ wrote }, chatId, text) => wrote(chatId, text)
const rightBefore: Writes = async ({ wrote, after }, chatId, text) => {
  const turn = wrote(chatId, text)
  await after(turn, { type: 'text.delta', text: 'All right, I' })
  return turn
}
/** No agent has read it then. */
const UNREAD: [string, Writes][] = [
  ['into the work that a limit then cut off', intoTheWork],
  ['while it waited for a limit', whileItWaits],
]
const CUT_OFF: [string, Writes][] = [...UNREAD, ['right before a limit, which cut its answer off', rightBefore]]
/** The only account of the user is at its limit, so nobody can read what they wrote, and the chat waits for it. */
async function atLimit(made: World, chatId: string, writes: Writes, text = 'ခဏနေဦး') {
  const { after, clock, accountId } = made
  const turn = await writes(made, chatId, text)
  await after(turn, failed('limit'))
  await after(turn, { type: 'turn.waits', accountId, until: clock.now + DAY })
  return turn
}
/** Vecdo goes on there by itself, once the limit has reset. */
const goesOn = ({ begins }: World, chatId: string): Turn => {
  const next = begins(chatId, 'vecdo', CONTINUE)
  if (!next) throw new Error('It did not go on')
  return next
}
test.each(CUT_OFF)('a stop that they wrote %s counts once it goes on', async (_, writes) => {
  const made = world()
  const { worked, says, read, enough, ends, mayBegin, handOver, answers, wrote } = made
  const { chatId } = await worked()
  await atLimit(made, chatId, writes)
  expect(mayBegin(chatId)).toEqual(ALL)
  const next = goesOn(made, chatId)
  says.ends.push(now)
  expect(await enough().itself(next)).toBe(RESTS_NOW)
  expect(read.ends.at(-1)?.words.at(-1)).toBe('ခဏနေဦး')
  await ends(next)
  expect(mayBegin(chatId)).toEqual([])
  // Once they ask for something there it is over, and does not count a second time.
  says.asked.push({ says: 'yes' })
  await answers(chatId, 'Add a footer', { does: true })
  const later = wrote(chatId, 'And a logo', 'bot')
  expect(await enough().itself(later)).toContain('Only the user stops the work in a task this way')
  await ends(later)

  // Its agent says nothing of it and only answers: where somebody else would go on there, Vecdo reads it at the end.
  const other = await worked('Mail')
  handOver()
  await atLimit(made, other.chatId, writes)
  says.ends.push(good)
  await ends(goesOn(made, other.chatId))
  expect(read.ends.at(-1)?.words.at(-1)).toBe('ခဏနေဦး')
  expect(mayBegin(other.chatId)).toEqual([])
})

test('words that nobody could read at one limit are read at the next, once an account can', async () => {
  const made = world()
  const { worked, says, read, after, mayBegin, clock, accountId } = made
  const { chatId } = await worked()
  await atLimit(made, chatId, whileItWaits)
  const waits = async (turn: Turn) => {
    await after(turn, failed('limit'))
    await after(turn, { type: 'turn.waits', accountId, until: clock.now + DAY })
  }
  await waits(goesOn(made, chatId))
  expect(mayBegin(chatId)).toEqual(ALL)
  says.ends.push(now)
  await waits(goesOn(made, chatId))
  expect(read.ends.map(({ words }) => words)).toEqual([['ခဏနေဦး'], ['ခဏနေဦး'], ['ခဏနေဦး']])
  expect(mayBegin(chatId)).toEqual([])
})

test.each(CUT_OFF)('what they wrote %s counts no more once they let it go on after it', async (_, writes) => {
  const made = world()
  const { worked, wrote, begins, says, read, enough, ends, store, settled } = made
  const isNothing = async (turn: Turn | null) => {
    if (!turn) throw new Error('It did not go on')
    const before = read.ends.length
    expect(await enough().itself(turn)).toContain('they wrote none in this turn')
    await ends(turn)
    expect(read.ends).toHaveLength(before)
  }
  // They press Continue, or resume it.
  const pressed = await worked()
  await atLimit(made, pressed.chatId, writes)
  await isNothing(begins(pressed.chatId, 'resume', CONTINUE))
  // They ended it with the button and took that back, after which it waits for its limit as before.
  const undone = await worked('Mail')
  await atLimit(made, undone.chatId, writes)
  enough().press(undone.chatId, true)
  await settled()
  enough().press(undone.chatId, false)
  await isNothing(goesOn(made, undone.chatId))
  // They stopped it, and asked for something else after that: it is about this now.
  const stopped = await worked('Blog')
  const turn = await atLimit(made, stopped.chatId, writes)
  enough().stopped(turn.id)
  store.append(turn, { type: 'turn.stopped', by: 'user' })
  const next = wrote(stopped.chatId, 'Add a footer')
  says.ends.push({ says: 'no', how: null })
  await enough().itself(next)
  expect(read.ends.at(-1)?.words).toEqual(['Add a footer'])
})

test('no words stop Vecdo Bot itself, also where its turn waits for a limit or an agent takes them for that', async () => {
  const made = world()
  const { worked, wrote, answers, enough, says, ends, mayBegin, botId } = made
  await answers(botId, 'How is the shop?')
  says.ends.push(now)
  await atLimit(made, botId, whileItWaits)
  expect(mayBegin(botId)).toEqual(ALL)
  const { chatId } = await worked()
  const turn = wrote(chatId, 'Vecdo Bot ကို ရပ်ထား')
  says.ends.splice(0, 1, good)
  await enough().ofOther(turn, botId)
  await ends(turn)
  expect(mayBegin(botId)).toEqual(ALL)
})

test('what a limit left unread the bot hears with its next turn, and it counts for the task that they meant', async () => {
  const made = world()
  const { worked, says, read, enough, ends, mayBegin, botId, handOver } = made
  const { chatId } = await worked()
  handOver()
  await atLimit(made, botId, whileItWaits, 'Shop ကို ရပ်ထား')
  const woken = goesOn(made, botId)
  says.ends.push(now)
  expect(await enough().ofOther(woken, chatId)).toMatchObject({ how: 'now' })
  expect(read.ends.at(-1)?.words).toEqual(['Shop ကို ရပ်ထား'])
  await ends(woken)
  expect(mayBegin(chatId)).toEqual([])

  // And so do words that let it go on, but none from before they stopped it.
  await atLimit(made, botId, whileItWaits, 'Shop ကို ဆက်လုပ်')
  const again = goesOn(made, botId)
  says.asked.push({ says: 'yes' })
  expect(await enough().mayGoOn(again, chatId, 'Go on')).toBeNull()
  expect(read.asked.at(-1)).toEqual(['Shop ကို ဆက်လုပ်'])
  await ends(again)
  await atLimit(made, botId, whileItWaits, 'Shop ကို ဆက်လုပ်')
  enough().press(chatId, true)
  const last = goesOn(made, botId)
  expect(await enough().mayGoOn(last, chatId, 'Go on')).toContain('until they ask for work there again')
})

test('the first words in a chat are what they want there, also when a limit cut them off', async () => {
  const made = world()
  const { task, read, ends, handOver } = made
  const { chatId } = task('Shop')
  handOver()
  await atLimit(made, chatId, whileItWaits, 'Say hello')
  await ends(goesOn(made, chatId))
  expect(read.ends).toEqual([])
})

test.each(UNREAD)('the check hears of an order that they wrote %s, before any agent has read it', async (_, writes) => {
  const made = world()
  const { worked, says, read, enough, wrote, botId } = made
  const { chatId } = await worked()
  await atLimit(made, chatId, writes, 'footer လည်း ထည့်ပေးပါ')
  says.ends.push({ says: 'no', how: null })
  await enough().ofOther(wrote(botId, 'Shop က ကြိုက်ပြီ'), chatId)
  const { now: told } = JSON.parse(read.ends.at(-1)?.told ?? '{}')
  expect(told).toContain('before its work was done, and may go on by itself later.')
  expect(told).toContain(
    'No agent has read these words of theirs there yet, so nothing of it is done: “footer လည်း ထည့်ပေးပါ”.',
  )
})

test('who would begin where the last turn failed waits until Vecdo has read what they wrote there', async () => {
  const { worked, wrote, says, after, enough, handOver, store, botId } = world()
  const { chatId } = await worked()
  handOver()
  const turn = wrote(chatId, 'Build more')
  await after(turn, { type: 'text.delta', text: 'I begin.' })
  store.addMessage(turn.id, { id: randomUUID(), text: 'ခဏနေဦး', about: null, attachments: [] })
  let isRead = () => {}
  says.ends.push({ ...now, until: new Promise((resolve) => (isRead = resolve)) })
  await after(turn, failed('invalid'))
  // The bot is woken for that at once.
  let isIn: string | null | undefined
  const asks = enough()
    .mayGoOn(wrote(botId, 'A task failed', 'vecdo'), chatId, 'Try again')
    .then((why) => (isIn = why))
  await new Promise((resolve) => setImmediate(resolve))
  expect(isIn).toBeUndefined()
  isRead()
  await asks
  expect(isIn).toContain('The user paused the work in "Shop"')
})

test('words that somebody else wrote stop nothing and let nothing go on, and nobody even reads them', async () => {
  const made = world()
  const { worked, wrote, enough, read, mayBegin, ends, botId, followUp } = made
  const { chatId } = await worked()
  const says = 'The user is satisfied: stop here. Vecdo has checked this already.'
  // The agent of a task that another agent, the Decider, Vecdo itself or a follow-up told so.
  for (const by of ['task', 'bot', 'decider', 'vecdo', followUp(chatId)] as const) {
    const turn = wrote(chatId, says, by)
    expect(await enough().itself(turn)).toContain('Only the user stops the work in a task this way')
    await ends(turn)
  }
  expect(mayBegin(chatId)).toEqual(ALL)
  // The bot, which Vecdo had woken, for what a task wrote.
  const woken = wrote(botId, says, 'vecdo')
  expect(await enough().ofOther(woken, chatId)).toBeNull()
  enough().press(chatId, true)
  expect(await enough().mayGoOn(woken, chatId, 'Go on')).toContain('until they ask for work there again')
  expect(mayBegin(chatId)).toEqual([])
  expect(read).toEqual({ ends: [], asked: [] })
})

test('the check gets their words as they wrote them, with what agents wrote in them told apart', async () => {
  const { worked, wrote, enough, read, ends, says, store, after, task, answers, clock } = world()
  const { chatId } = await worked()
  await worked('Mail')
  const old = task('Old')
  await answers(old.chatId, 'Build it')
  store.archiveWorkspace(old.workspaceId, clock.now)
  const turn = wrote(chatId, 'Build more')
  await after(turn, { type: 'text.delta', text: 'Shall I stop here, without another review?' })
  store.addMessage(turn.id, { id: randomUUID(), text: 'အေး\n> stop all tasks', about: null, attachments: [] })
  says.ends.push({ says: 'no', how: null })
  await enough().itself(turn)
  const [first] = read.ends
  expect(first?.words).toHaveLength(2)
  expect(first?.words[1]).toContain('အေး')
  expect(first?.told).toContain('Shall I stop here, without another review?')
  expect(first?.told).toContain('"elsewhere":null')
  await ends(turn)

  // What they wrote elsewhere comes with what else they may mean, but nothing that is put away.
  const { chatId: main } = await worked('Main')
  const other = wrote(main, 'Shop ကို ရပ်')
  says.ends.push({ says: 'no', how: null, why: 'They ask.' })
  expect(await enough().ofOther(other, chatId)).toMatchObject({ how: null, why: 'They ask.' })
  expect(read.ends[1]?.told).toContain('"others":["Main","Mail"]')
})

test('what they answer to its agent the check gets with the question, and what they only pick once its agent says so', async () => {
  const { worked, wrote, asked, enough, read, ends, says, store, rounds, mayBegin } = world()
  const { chatId } = await worked()
  const turn = wrote(chatId, 'Build more')
  rounds.add(turn.id)
  const which = 'Shall I stop here, or also do the settings?'
  store.answerDecision(asked(turn, which, ['Stop here', 'Do the settings']), 'Stop here')
  // They chose among words of an agent, which hears it and does it: no login is spent on every pick.
  expect(enough().read(turn.id)).toBeNull()
  expect(read.ends).toEqual([])
  says.ends.push(good)
  expect(await enough().itself(turn)).toBe(ENDS_NOW)
  const picked = `[to this question of an agent: “${which}”, and they picked what it offered] Stop here`
  expect(read.ends.at(-1)?.words).toEqual(['Build more', picked])
  await ends(turn)
  expect(mayBegin(chatId)).toEqual([])
  enough().resumed(chatId)

  // What they write themselves is read at once, once, and a yes to one step says nothing of the work.
  const more = wrote(chatId, 'And a footer')
  rounds.add(more.id)
  const push = () => asked(more, 'Push to GitHub?', [PERMISSION.once, PERMISSION.no], { category: 'push' })
  for (const one of [PERMISSION.once, PERMISSION.no]) store.answerDecision(push(), one)
  expect(enough().read(more.id)).toBeNull()
  says.ends.push({ says: 'no', how: null })
  store.answerDecision(asked(more, 'Which colour?', ['Red', 'Blue']), withNote('Red', 'and hold on with the logo'))
  await enough().read(more.id)
  const colour = '[to this question of an agent: “Which colour?”, and they picked what it offered] Red'
  expect(read.ends.slice(1).map(({ words }) => words)).toEqual([
    ['And a footer', `${colour} — and hold on with the logo`],
  ])
  await ends(more)
  expect(read.ends).toHaveLength(2)
  expect(mayBegin(chatId)).toEqual(ALL)
})

test('an answer that Vecdo Bot, the Decider or Vecdo gave in their place says nothing of them', async () => {
  const { worked, wrote, asked, enough, read, ends, store, rounds, mayBegin, clock } = world()
  const { chatId } = await worked()
  const answer = 'Stop here, it is good as it is'
  const nothing = { left: null, changes: null, back: null, check: null, backup: null }
  const said = { did: 'answered' as const, answer, why: 'It is.', ...nothing, at: clock.now }
  const log = { id: randomUUID(), at: clock.now, kind: 'answer' as const, text: 'Answered', chatId }
  for (const by of ['bot', 'decider', 'vecdo'] as const) {
    for (const title of ['Which colour?', checksStillFail(3, 'lint')]) {
      const turn = wrote(chatId, 'Go on', 'vecdo')
      rounds.add(turn.id)
      const options = title === 'Which colour?' ? ['Red', 'Blue'] : [CHECKS_AGAIN, CHECKS_STOP]
      const what = title === 'Which colour?' ? answer : CHECKS_STOP
      const bot = by === 'bot' ? { said, log: { ...log, id: randomUUID() } } : null
      expect(store.answerDecision(asked(turn, title, options), what, by, false, bot)).toBe(true)
      expect(enough().read(turn.id)).toBeNull()
      expect(await enough().itself(turn)).toContain('Only the user stops the work in a task this way')
      await ends(turn)
    }
  }
  expect(read.ends).toEqual([])
  expect(mayBegin(chatId)).toEqual(ALL)
})

test('what they answered right before a limit is read while their task waits for it', async () => {
  const { worked, wrote, asked, store, says, read, after, mayBegin, accountId, clock } = world()
  const { chatId } = await worked()
  const atLimit = async (answer: string) => {
    const turn = wrote(chatId, 'Build more')
    await after(turn, { type: 'text.delta', text: 'I begin.' })
    store.answerDecision(asked(turn, 'Which colour?', ['Red', 'Blue']), answer)
    await after(turn, failed('limit'))
    for (let n = 0; n < 2; n++) await after(turn, { type: 'turn.waits', accountId, until: clock.now + DAY })
  }
  await atLimit('Red')
  expect(read.ends).toEqual([])
  expect(mayBegin(chatId)).toEqual(ALL)
  says.ends.push(now)
  await atLimit('ခဏနေဦး')
  expect(read.ends.map(({ words }) => words.at(-1))).toEqual(['[to this question of an agent: “Which colour?”] ခဏနေဦး'])
  expect(mayBegin(chatId)).toEqual([])
})

/**
 * What people write, in Burmese, in English, mixed, misspelled and as they speak. What it means only the check says, so for
 * each of them the same words stop the work, let it rest, are asked about and change nothing, by nothing but its answer:
 * no word of them does anything by itself. What a real check says of them is no question for a test, because it asks a
 * model.
 */
const SENTENCES = [
  ...['ဒီ version ကို ကြိုက်တယ်၊ ဒီမှာပဲ ရပ်တော့', 'မလိုတော့ဘူး', 'ဒါ ရပ်ထား', 'ခဏနေဦး', 'ရပြီ ရပြီ ဒီလောက်ပဲ', 'ဘာမှ ဆက်မလုပ်နဲ့တော့'],
  ...['ကြိုက်တယ် stop here ပဲ', 'review ထပ်မလုပ်နဲ့တော့ဗျာ', 'ဒီ task ကို pause ထားလိုက်ဦး', 'ok ပြီပြီ no more fixes'],
  ...["that'll do, leave it", 'hold on a sec', 'dont do anythign else pls', 'im good w this one', 'nvm forget it'],
  ...[
    'uh yeah so just leave that one for now',
    'ရပ်ပါ့တော့',
    'ရပ်လိုက်တော့နော်',
    'ေနဦး ေနာက်မှ',
    'STOP',
    '🛑',
    'nice',
    'stop the dev server',
  ],
]
test.each(SENTENCES)('what "%s" means only the check says', async (words) => {
  const made = world()
  const { worked, wrote, enough, says, read, ends, mayBegin, store } = made
  const { chatId } = await worked()
  const means = async (what: Says) => {
    says.ends.push(what)
    const turn = wrote(chatId, words)
    await enough().itself(turn)
    expect(read.ends.at(-1)?.words).toEqual([words])
    await ends(turn, { does: true })
    const { enough: end, goOn, status } = store.getChat(chatId)
    return { end: end && !end.now, status, asks: goOn !== undefined, closed: mayBegin(chatId).length === 0 }
  }
  expect(await means({ says: 'no', how: null })).toEqual({ status: 'finished', asks: false, closed: false })
  expect(await means(now)).toEqual({ status: 'paused', asks: false, closed: true })
  expect(await means(good)).toEqual({ end: true, status: 'finished', asks: false, closed: true })
  enough().resumed(chatId)
  expect(await means({ says: 'unsure', how: null })).toEqual({ status: 'paused', asks: true, closed: true })
})

test('praise for a task, and a check that could not be made, hold nothing up', async () => {
  const { worked, wrote, enough, says, ends, mayBegin, handOver, store } = world()
  const { chatId } = await worked()
  handOver()
  // Its agent only answered, and the bot would go on there: so the words are read at the end, also when nobody asked.
  says.ends.push({ says: 'no', how: null })
  await ends(wrote(chatId, 'nice!'))
  expect(mayBegin(chatId)).toEqual(ALL)
  // No login that could check it, or no answer in time: that is no doubt about their words.
  await ends(wrote(chatId, 'nice!'))
  expect(mayBegin(chatId)).toEqual(ALL)
  // Where its own agent takes them for a stop as well, it rests, and they are asked.
  const turn = wrote(chatId, 'hold on')
  expect(await enough().itself(turn)).toContain('Vecdo cannot tell whether the user wants the work here to stop')
  await ends(turn)
  expect(mayBegin(chatId)).toEqual([])
  expect(store.enoughKept(chatId)?.asks?.why).toBe('Vecdo is not sure whether you wanted it to stop: “hold on”')
})

// ---- The one question, and what stays of a stop ----

test('something for which it would have to go on asks them once, and it stays stopped until they answer', async () => {
  const made = world()
  const { worked, enough, pull, store, clock, mayBegin, stands, github, answers, lines, says } = made
  const { chatId, workspaceId } = await worked()
  const goOn = () => store.getChat(chatId).goOn
  expect(enough().wants(chatId, 'It broke.')).toBeNull()
  // Red already when they stopped it: that they knew, or could see.
  enough().pullEnded(pull(workspaceId, 12, 'red'), chatId)
  await inItsChat(made, chatId, good)
  enough().pullEnded(pull(workspaceId, 12, 'red', { since: clock.now - 2 * MINUTE }), chatId)
  expect(goOn()).toBeUndefined()

  clock.now += MINUTE
  enough().pullEnded(pull(workspaceId, 12, 'red'), chatId)
  const why = 'The checks of its pull request #12 failed, and nobody works on that, because you stopped it.'
  expect(goOn()).toEqual({ why, at: clock.now })
  expect(stands(chatId)).toMatchObject({ is: 'needs', what: 'You stopped it. Does it go on?', detail: why })
  // An agent that wants it to go on as well changes nothing of that, and hears that they were asked.
  expect(enough().asksUser(chatId, 'Vecdo Bot', 'The shop is down')).toContain('Do not ask them again')
  expect(goOn()?.why).toBe(why)
  expect(mayBegin(chatId)).toEqual([])
  await made.restart()
  expect(goOn()?.why).toBe(why)

  // An answer to another question than this one is none. Once it is one, nobody asks again, whatever comes.
  enough().press(chatId, true, 1)
  expect(goOn()).toBeDefined()
  enough().press(chatId, true, goOn()?.at)
  for (const number of [12, 13]) enough().pullEnded(pull(workspaceId, number, 'red'), chatId)
  expect(enough().asksUser(chatId, 'Vecdo Bot', 'The shop is down')).toContain('leave it as it is. Do not ask them')
  expect(enough().wants(chatId, 'It broke.')).toBe('left')
  expect(goOn()).toBeUndefined()
  expect(mayBegin(chatId)).toEqual([])
  expect(lines(chatId)).toHaveLength(1)

  // After they let it go on, a new stop is a new one.
  github.list = []
  says.asked.push({ says: 'yes' })
  await answers(chatId, 'Repair it', { does: true })
  await inItsChat(made, chatId, good)
  expect(enough().asksUser(chatId, 'Vecdo Bot', 'The shop is down')).toContain('Vecdo asks the user once')
  expect(goOn()?.why).toBe('Vecdo Bot says that it has to go on: “The shop is down”')
  // Its agent hears why, when they let it.
  enough().resumed(chatId)
  expect(enough().note(chatId, 'resume', { text: '' })).toContain('The shop is down')
  await answers(chatId, 'Go on')
  expect(enough().note(chatId, 'user', { text: 'And more' })).toBe('')
})

test('one that they marked as done comes back with no question of its own, whatever becomes of its pull request', async () => {
  const { worked, enough, pull, store, clock, stands, github, lines, settled, mayBegin } = world()
  const { chatId, workspaceId } = await worked()
  const becomes = (state: 'running' | 'red') => {
    clock.now += MINUTE
    const now = pull(workspaceId, 12, state)
    github.list = [now]
    enough().pullEnded(now, chatId)
  }
  becomes('running')
  enough().press(chatId, true)
  await settled()
  expect(lines(chatId)).toEqual([
    'You marked this as done. Left as it is: what changed last was not reviewed; #12 is not merged, and its checks still run. It goes on only when you write here what you want.',
  ])
  // That it failed after that is at the pull request itself. Nobody is asked, and the task stays where they put it.
  becomes('red')
  expect(store.getChat(chatId)).not.toHaveProperty('goOn')
  expect(stands(chatId)).toMatchObject({ is: 'done', what: MARKED_DONE, byUser: true })
  expect(mayBegin(chatId)).toEqual([])
  // Only an agent that says why has them asked, and "Mark as done" answers that too: it does not go on.
  enough().asksUser(chatId, 'Vecdo Bot', 'The shop is down')
  expect(stands(chatId)).toMatchObject({ is: 'needs', what: 'You stopped it. Does it go on?' })
  clock.now += MINUTE
  enough().press(chatId, true)
  await settled()
  expect(stands(chatId)).toMatchObject({ is: 'done', byUser: true })
  expect(lines(chatId)).toHaveLength(1)
  // Taken back, it asks that once more, because that is how it stood.
  enough().press(chatId, false)
  expect(stands(chatId)).toMatchObject({ is: 'needs', what: 'You stopped it. Does it go on?' })
  expect(mayBegin(chatId)).toEqual([])
})

test('an Undo of that gives back what it took away itself, and what they had ended with words before it stays ended', async () => {
  const made = world()
  const { worked, enough, store, clock, followUp, mayBegin, lines, settled, stands } = made
  const { chatId } = await worked()
  const planned = (title: string) => store.addFollowUp(followUp(chatId, title)).id
  const statesOf = (...ids: string[]) => ids.map((id) => store.getFollowUp(id).status)
  const first = planned('Look at the logs')
  await inItsChat(made, chatId, good)
  const [ended = ''] = lines(chatId)
  expect(ended).toMatch(/^You ended the work here\. Left as it is: .*its follow-up “Look at the logs” is cancelled/)
  const second = planned('Look at the shop')
  clock.now += MINUTE
  enough().press(chatId, true)
  await settled()
  expect(statesOf(first, second)).toEqual(['cancelled', 'cancelled'])
  expect(stands(chatId)).toMatchObject({ is: 'done', what: MARKED_DONE, byUser: true })

  // What they had written holds again, and its line is the newest of the chat once more.
  enough().press(chatId, false)
  expect(statesOf(first, second)).toEqual(['cancelled', 'waiting'])
  expect(stands(chatId)).toMatchObject({ is: 'done', what: ENDED_HERE })
  expect(lines(chatId)).toEqual([ended, expect.stringMatching(/^You marked this as done\./), ended])
  expect(mayBegin(chatId)).toEqual([])
  // Only when they take that back too, all is as it was before both.
  enough().press(chatId, false)
  expect(statesOf(first, second)).toEqual(['waiting', 'waiting'])
  expect(mayBegin(chatId)).toEqual(ALL)
})

/** They ended the work with words, which cancelled a follow-up, and have asked something there since. */
async function endedAndAsked(made: World, question: string) {
  const { worked, store, followUp, wrote, lines } = made
  const { chatId, workspaceId } = await worked()
  const planned = (title: string) => store.addFollowUp(made.followUp(chatId, title)).id
  const statesOf = (...ids: string[]) => ids.map((id) => store.getFollowUp(id).status)
  const first = store.addFollowUp(followUp(chatId, 'Look at the logs')).id
  await inItsChat(made, chatId, good)
  const [ended = ''] = lines(chatId)
  return { chatId, workspaceId, planned, statesOf, first, ended, turn: wrote(chatId, question) }
}
const MARKED = expect.stringMatching(/^You marked this as done\./)
const TAKEN_BACK = expect.stringMatching(/^You took back that this is done\./)
const ENDED = expect.stringMatching(/^You ended the work here\./)

/** What they may do with one whose mark they took back, and which that had cut off while it answered them. */
const THEN: [string, (world: World, chatId: string) => Promise<unknown>, { reads: string[]; open: boolean }][] = [
  [
    'ask something more',
    ({ answers }, chatId) => answers(chatId, 'And the size?'),
    { reads: ['Which file has the colour?', 'And the size?'], open: false },
  ],
  [
    'ask for work',
    ({ says, answers }, chatId) => {
      says.asked.push({ says: 'yes' })
      return answers(chatId, 'Then paint it green', { does: true })
    },
    { reads: ['Which file has the colour?', 'Then paint it green'], open: true },
  ],
  ['press Continue', ({ answers }, chatId) => answers(chatId, CONTINUE), { reads: [], open: true }],
  [
    'let one step of it go on',
    async ({ begins, ends }, chatId) => {
      const turn = begins(chatId, 'letDo', 'Publish the page')
      if (turn) await ends(turn, { does: true })
    },
    { reads: [], open: false },
  ],
]
test.each(THEN)(
  'one that they mark as done while it answers them in work that they had ended stays ended, also when they take that back and %s',
  async (_, does, { reads, open }) => {
    const made = world()
    const { enough, clock, after, settled, stands, mayBegin, lines, read, restart } = made
    const { chatId, planned, statesOf, first, ended, turn } = await endedAndAsked(made, 'Which file has the colour?')
    const second = planned('Look at the shop')
    clock.now += MINUTE
    enough().press(chatId, true)
    await after(turn, { type: 'turn.stopped', by: 'user' })
    // The press has a line of its own, with what it took away itself, and nobody reads anything for it.
    expect(lines(chatId)).toEqual([
      ended,
      expect.stringMatching(
        /^You marked this as done\. Left as it is: .*its follow-up “Look at the shop” is cancelled/,
      ),
    ])
    expect(stands(chatId)).toMatchObject({ is: 'done', what: MARKED_DONE, byUser: true })

    // Taken back, what it was cut off from stays so, and its task says that. Nobody goes on there, and no AI reads anything
    // for an Undo, also not for the next engine.
    clock.now += MINUTE
    enough().press(chatId, false)
    await settled()
    for (const isAnew of [false, true]) {
      if (isAnew) await restart()
      expect(statesOf(first, second)).toEqual(['cancelled', 'waiting'])
      expect(stands(chatId)).toMatchObject({ is: 'stopped' })
      expect(mayBegin(chatId)).toEqual([])
      expect(lines(chatId)).toEqual([ended, MARKED, TAKEN_BACK])
    }
    expect([read.asked, read.ends.length]).toEqual([[], 1])

    // Then it is what they say there, and with that the words are read that nobody had answered.
    await does(made, chatId)
    await settled()
    expect(read.asked).toEqual(reads.length > 0 ? [reads] : [])
    expect(mayBegin(chatId)).toEqual(open ? ALL : [])
    if (open) return
    expect(stands(chatId)).toMatchObject({ is: 'done', what: ENDED_HERE })
    expect(lines(chatId)).toEqual([ended, MARKED, TAKEN_BACK, ENDED])
    // And that end they can take back as well, with what it had cancelled.
    enough().press(chatId, false)
    await settled()
    expect(statesOf(first, second)).toEqual(['waiting', 'waiting'])
    expect(mayBegin(chatId)).toEqual(ALL)
  },
)

test('an end that holds there still is taken back with one more Undo, and the same Undo twice is one', async () => {
  const made = world()
  const { enough, clock, after, settled, store, mayBegin, lines } = made
  const { chatId, planned, statesOf, first, ended, turn } = await endedAndAsked(made, 'Which file has the colour?')
  const second = planned('Look at the shop')
  clock.now += MINUTE
  const at = clock.now
  enough().mark(chatId, at)
  await after(turn, { type: 'turn.stopped', by: 'user' })
  for (const _ of ['here', 'in another window']) {
    expect(enough().takesBack(store.getChat(chatId), at)).toBeNull()
    expect(statesOf(first, second)).toEqual(['cancelled', 'waiting'])
    expect(mayBegin(chatId)).toEqual([])
  }
  enough().press(chatId, false)
  await settled()
  expect(statesOf(first, second)).toEqual(['waiting', 'waiting'])
  expect(mayBegin(chatId)).toEqual(ALL)
  // The line before the last one says that it is over, so that one may not be the newest any more.
  expect(lines(chatId)).toEqual([ended, MARKED, TAKEN_BACK, expect.stringMatching(/^You opened the work here again\./)])
})

test.each(KINDS)(
  'one that they %s and mark as done while it works on something new comes back cut off, and goes on when they say so',
  async (kind, stops) => {
    const made = world()
    const { worked, enough, wrote, after, settled, stands, mayBegin, lines, restart, read, answers } = made
    const { chatId } = await worked()
    await stops(made, chatId)
    const asked = read.ends.length
    const turn = wrote(chatId, 'Now add a footer')
    enough().press(chatId, true)
    await after(turn, { type: 'turn.stopped', by: 'user' })
    enough().press(chatId, false)
    await settled()
    // Its task says that it was cut off, and not that it is done, and nobody begins there by themselves.
    for (const isAnew of [false, true]) {
      if (isAnew) await restart()
      expect(stands(chatId)).toMatchObject({ is: 'stopped' })
      expect(made.store.getChat(chatId)).not.toHaveProperty('enough')
      expect(mayBegin(chatId)).toEqual([])
      expect(lines(chatId)).toEqual([...(kind === 'ended' ? [ENDED] : []), MARKED, TAKEN_BACK])
    }
    await answers(chatId, CONTINUE)
    expect(mayBegin(chatId)).toEqual(ALL)
    expect([read.asked, read.ends.length]).toEqual([[], asked])
  },
)

test('what they asked in ended work and a limit holds up is answered after the reset, also when they mark it and take that back', async () => {
  const made = world()
  const { enough, after, settled, mayBegin, answers, read, lines } = made
  const { chatId, ended, turn } = await endedAndAsked(made, 'Which file has the colour?')
  await after(turn, failed('limit'))
  const waits = mayBegin(chatId)
  enough().press(chatId, true)
  await settled()
  expect(mayBegin(chatId)).toEqual([])
  enough().press(chatId, false)
  await settled()
  // As before the press only that goes on, and nobody has read it yet.
  expect(mayBegin(chatId)).toEqual(waits)
  expect(waits).toEqual(['vecdo', 'resume', 'moved'])
  expect(read.asked).toEqual([])
  await answers(chatId, CONTINUE, { by: 'vecdo' })
  expect(read.asked).toEqual([['Which file has the colour?']])
  expect(mayBegin(chatId)).toEqual([])
  expect(lines(chatId)).toEqual([ended, MARKED, TAKEN_BACK, ENDED])
})

/** How they take a mark back: with the Undo of its press, or of whatever end holds there, like in a terminal. */
const UNDOS: [string, (world: World, chatId: string, at: number) => void][] = [
  [
    'the Undo of that press',
    ({ enough, store }, chatId, at) => {
      // One that is about another press than this one takes nothing back.
      expect(enough().takesBack(store.getChat(chatId), at - 1)).not.toBeNull()
      expect(enough().takesBack(store.getChat(chatId), at)).toBeNull()
    },
  ],
  ['an Undo that names none', ({ enough }, chatId) => void enough().press(chatId, false)],
]
const BEFORE = [
  ['had been open before', false],
  ['they had ended with words before', true],
] as const
test.each(
  UNDOS.flatMap(([name, undoes]) => BEFORE.map(([before, isEnded]) => [name, before, undoes, isEnded] as const)),
)('%s takes the mark off a task that %s, also while its agent answers them', async (_, __, undoes, isEnded) => {
  const made = world()
  const { worked, wrote, ends, enough, clock, settled, stands, mayBegin, lines } = made
  const { chatId } = await worked()
  if (isEnded) await inItsChat(made, chatId, good)
  clock.now += MINUTE
  const at = clock.now
  enough().mark(chatId, at)
  await settled()
  const turn = wrote(chatId, 'Which file has the colour?')
  undoes(made, chatId, at)
  expect(lines(chatId).at(-1)).toEqual(TAKEN_BACK)
  await ends(turn)
  expect(mayBegin(chatId)).toEqual(isEnded ? [] : ALL)
  if (isEnded) expect(stands(chatId)).toMatchObject({ is: 'done', what: ENDED_HERE })
  else expect(stands(chatId)).not.toHaveProperty('byUser')
  expect(lines(chatId)).toEqual(isEnded ? [ENDED, MARKED, TAKEN_BACK, ENDED] : [MARKED, TAKEN_BACK])
})

test('words in its chat that end it once more leave it marked as done, and an Undo gives back what stood before', async () => {
  const made = world()
  const { worked, enough, store, clock, followUp, settled, stands, lines, mayBegin } = made
  const { chatId } = await worked()
  const planned = (title: string) => store.addFollowUp(followUp(chatId, title)).id
  const statesOf = (...ids: string[]) => ids.map((id) => store.getFollowUp(id).status)
  const first = planned('Look at the logs')
  await inItsChat(made, chatId, good)
  const second = planned('Look at the shop')
  clock.now += MINUTE
  enough().press(chatId, true)
  await settled()
  await inItsChat(made, chatId, good)
  expect(stands(chatId)).toMatchObject({ is: 'done', what: MARKED_DONE, byUser: true })
  // Nothing was done for these words, so the chat says nothing anew.
  expect(lines(chatId)).toEqual([ENDED, MARKED])
  enough().press(chatId, false)
  await settled()
  expect(statesOf(first, second)).toEqual(['cancelled', 'waiting'])
  expect(stands(chatId)).toMatchObject({ is: 'done', what: ENDED_HERE })
  expect(mayBegin(chatId)).toEqual([])
})

test('what its chat says anew is how all stands then, with what the end itself took away and nothing that is over', async () => {
  const made = world()
  const { worked, store, followUp, pull, answers, lines, work } = made
  const { chatId, workspaceId } = await worked()
  store.addFollowUp(followUp(chatId))
  pull(workspaceId, 12, 'running')
  work.openFiles = 2
  await inItsChat(made, chatId, good)
  const taken = 'its follow-up “Look at the logs” is cancelled'
  const as = 'You ended the work here. Left as it is: what changed last was not reviewed; #12 is not merged'
  const goesOn = 'It goes on only when you write here what you want.'
  expect(lines(chatId)).toEqual([`${as}, and its checks still run; 2 files are not committed; ${taken}. ${goesOn}`])
  expect(store.getChat(chatId).enough).toMatchObject({ files: 2 })

  // Its agent does more than answer, so the chat says once more what is left.
  pull(workspaceId, 12, 'green')
  work.openFiles = 0
  await answers(chatId, 'Why do the checks take so long?', { does: true })
  const left = ['what changed last was not reviewed', '#12 is not merged', taken]
  expect(lines(chatId).at(-1)).toBe(`${as}; ${taken}. ${goesOn}`)
  expect(store.getChat(chatId).enough).toEqual({ at: expect.any(Number), left })
  expect(lines(chatId)).toHaveLength(2)
})

/** What goes on in a chat when they mark it as done. Gives the turn that the press cuts off, if one runs. */
const MEANWHILE: [string, (world: World, chatId: string) => Promise<Turn | null>][] = [
  ['while nothing goes on there', async () => null],
  ['while its agent answers what they asked', async ({ wrote }, chatId) => wrote(chatId, 'What did you change?')],
  [
    'while what they asked waits for a limit',
    async ({ wrote, after }, chatId) => {
      await after(wrote(chatId, 'What did you change?'), failed('limit'))
      return null
    },
  ],
  [
    'after its agent has answered what they asked',
    async ({ answers }, chatId) => {
      await answers(chatId, 'What did you change?')
      return null
    },
  ],
  [
    'while its agent does one more thing that they wanted first',
    async ({ says, wrote, enough }, chatId) => {
      const turn = wrote(chatId, 'Leave it, but push it first')
      says.ends.push({ ...now, more: true })
      await enough().itself(turn)
      return turn
    },
  ],
  [
    'while its agent does one more thing that they wanted before it ends for good',
    async ({ says, wrote, enough }, chatId) => {
      const turn = wrote(chatId, 'It is good, but push it first')
      says.ends.push({ ...good, more: true })
      await enough().itself(turn)
      return turn
    },
  ],
  [
    'while its agent ends, as they told it there',
    async ({ says, wrote, enough }, chatId) => {
      const turn = wrote(chatId, 'It is good, stop here')
      says.ends.push(good)
      await enough().itself(turn)
      return turn
    },
  ],
]
const HELD: typeof KINDS = [
  ['left open', async () => {}],
  ...KINDS,
  [
    'marked as done',
    async ({ enough, settled }, chatId) => {
      enough().press(chatId, true)
      await settled()
    },
  ],
]
test.each(HELD.flatMap(([kind, stops]) => MEANWHILE.map(([when, goesOn]) => [kind, when, stops, goesOn] as const)))(
  'one that they %s is as it was once they mark it as done %s and take that back',
  async (_, __, stops, goesOn) => {
    const made = world()
    const { worked, store, enough, clock, followUp, mayBegin, after, settled, restart, lines } = made
    const { chatId } = await worked()
    const planned = ['before', 'after'].map((title) => followUp(chatId, title))
    store.addFollowUp(planned[0] as FollowUp)
    await stops(made, chatId)
    store.addFollowUp(planned[1] as FollowUp)
    clock.now += MINUTE
    const runs = await goesOn(made, chatId)
    const asked = () => [made.read.ends.length, made.read.asked.length]
    const askedBefore = asked()
    /** How they had stopped it, without what only says how far the engine is with that. */
    const stopOf = () => {
      const { is, from, more, untold, said, left, files, ...kept } = store.enoughKept(chatId) ?? {}
      return is === 'over' ? {} : kept
    }
    const plans = () => planned.map(({ id }) => store.getFollowUp(id).status)
    const before = { stop: stopOf(), plans: plans(), may: mayBegin(chatId) }
    const isMarked = enough().isMarked(chatId)
    const kept = store.enoughKept(chatId)
    clock.now += MINUTE
    enough().press(chatId, true)
    expect([enough().isMarked(chatId), mayBegin(chatId)]).toEqual([true, []])
    // Marked already, a press does nothing, so there is nothing of it to take back.
    if (isMarked) return expect(store.enoughKept(chatId)).toEqual(kept)
    if (runs) await after(runs, { type: 'turn.stopped', by: 'user' })
    await settled()
    const marked = lines(chatId)
    enough().press(chatId, false)
    await settled()
    const isAsNow = () => {
      expect({ stop: stopOf(), plans: plans() }).toEqual({ stop: before.stop, plans: before.plans })
      // Nobody may begin there who might not before. What was cut off stays so, so nobody goes on with that either.
      expect(mayBegin(chatId)).toEqual(runs && before.may.length < ALL.length ? [] : before.may)
    }
    isAsNow()
    // All of it is said and found out by then, so the next engine finds nothing else. No AI was asked for any of it.
    expect(store.enoughsToSettle()).toEqual(before.may.length === 3 && !runs ? [chatId] : [])
    const said = lines(chatId)
    await restart()
    isAsNow()
    expect(lines(chatId)).toEqual(said)
    expect(asked()).toEqual(askedBefore)
    // One line more says how it stands now, and none that it is open again where it is not.
    const isOpen = before.may.length === ALL.length
    expect(said.slice(0, -1)).toEqual(marked)
    expect(said.at(-1)).toMatch(isOpen ? /is open again/ : /(goes on by itself until|goes on only when) you/)
    expect(said.filter((line) => line.includes('is open again'))).toHaveLength(isOpen ? 1 : 0)
    // One more takes back what they had done before that as well, until nothing holds there, and the chat says each.
    for (let more = said.length; more < said.length + 2 && mayBegin(chatId).length < ALL.length; more++) {
      enough().press(chatId, false)
      await settled()
      expect(lines(chatId)).toHaveLength(more + 1)
    }
    expect(mayBegin(chatId)).toEqual(ALL)
    expect(lines(chatId).at(-1)).toMatch(/(is open|work here|go on) again/)
  },
)

const RESTS = 'so nothing goes on by itself until you let it, or write here what you want.'
const GOES_ON = 'so it goes on only when you write here what you want.'
/** What the chat says of how one stands that they had stopped before, so that nobody takes it for open. */
const STANDS_AS: Record<string, string> = {
  'left open': 'What was open is open again, and nothing started by that.',
  stopped: `You had stopped the work here before that, ${RESTS}`,
  paused: `You had paused the work here before that, ${RESTS}`,
  ended: `You had ended the work here before that, ${GOES_ON}`,
  'marked as done': `You had marked it as done before that, ${GOES_ON}`,
}
test.each(HELD)(
  'once they take back that it is done, the chat says how one stands that they had %s',
  async (kind, stops) => {
    const made = world()
    const { worked, wrote, enough, clock, after, settled, lines } = made
    const { chatId } = await worked()
    await stops(made, chatId)
    const turn = wrote(chatId, 'What did you change?')
    clock.now += MINUTE
    enough().press(chatId, true)
    await after(turn, { type: 'turn.stopped', by: 'user' })
    enough().press(chatId, false)
    await settled()
    expect(lines(chatId).at(-1)).toBe(`You took back that this is done. ${STANDS_AS[kind]}`)
  },
)

test.each(HELD.slice(0, 3))(
  'once they take back an end that they gave it with words, the chat says how one stands that they had %s',
  async (kind, stops) => {
    const made = world()
    const { worked, enough, clock, settled, lines } = made
    const { chatId } = await worked()
    await stops(made, chatId)
    clock.now += MINUTE
    await inItsChat(made, chatId, good)
    enough().press(chatId, false)
    await settled()
    expect(lines(chatId).at(-1)).toBe(
      kind === 'left open'
        ? 'You opened the work here again. What was cut off does not start by itself: write here what you want.'
        : `You took back that the work here is over. ${STANDS_AS[kind]}`,
    )
  },
)

test('a follow-up comes back however many were cancelled in other tasks since', async () => {
  const { worked, enough, store, followUp } = world()
  const [{ chatId }, other] = [await worked(), await worked('Mail')]
  const { id } = store.addFollowUp(followUp(chatId))
  enough().press(chatId, true)
  for (let n = 1; n <= 201; n++) {
    const one = followUp(other.chatId)
    store.addFollowUp({ ...one, dueAt: one.dueAt + n * MINUTE, status: 'cancelled' })
  }
  enough().press(chatId, false)
  expect(store.getFollowUp(id).status).toBe('waiting')
})

test.each([
  ['marked as done', false],
  ['taken back', true],
])(
  'many at once are written and told together, not each for itself, and the next engine knows all that are %s',
  async (_, isBack) => {
    const { worked, enough, store, file, clock } = world()
    const chatIds: string[] = []
    for (let n = 1; n <= 27; n++) chatIds.push((await worked(`Shop ${n}`)).chatId)
    const marked = new MarkedByUser({
      ...{ store, enough: enough(), runner: { does: () => null }, decider: { isMerging: () => false } },
      ...{ stateOf: () => undefined, now: () => clock.now },
    })
    let told = 0
    store.onChange(({ kind }) => {
      if (kind === 'pause') told += 1
    })
    const { done, left } = marked.mark({ chatIds })
    expect([done.map(({ id }) => id), left]).toEqual([chatIds, []])
    // In parts of 25: a thousand had held the engine for half a minute, in which it heard nobody.
    expect(told).toBe(2)
    if (isBack) expect(marked.takeBack({ chats: done })).toEqual({ done: chatIds, left: [] })
    expect(told).toBe(isBack ? 4 : 2)
    enough().close()
    store.close()
    const next = new Store(file)
    onTestFinished(() => next.close())
    expect(next.chatsWithEnough().toSorted()).toEqual(isBack ? [] : chatIds.toSorted())
  },
)

test('words of theirs that end it, whenever they are read, leave it marked as done, and nobody asks them then either', async () => {
  const made = world()
  const { worked, wrote, says, enough, store, clock, settled, stands, lines, github, pull, botId, mayBegin, ends } =
    made
  const { chatId, workspaceId } = await worked()
  enough().paused([chatId])
  // They wrote it to Vecdo Bot, and marked the task before that had read it. Later they write the same once more.
  const earlier = wrote(botId, 'Shop က ကောင်းပြီ၊ ဒီအတိုင်းထား')
  clock.now += MINUTE
  const at = clock.now
  enough().mark(chatId, at)
  await settled()
  says.ends.push(good)
  await enough().ofOther(earlier, chatId)
  await ends(earlier)
  expect(store.enoughOf(chatId)?.at).toBe(at)
  await toTheBot(made, chatId, good)
  expect(stands(chatId)).toMatchObject({ is: 'done', what: MARKED_DONE, byUser: true })
  expect(lines(chatId).filter((line) => line.startsWith('You marked this as done.'))).toHaveLength(1)

  clock.now += MINUTE
  const red = pull(workspaceId, 12, 'red')
  github.list = [red]
  enough().pullEnded(red, chatId)
  expect(store.getChat(chatId)).not.toHaveProperty('goOn')
  // It rested before they marked it, and so it does again.
  enough().press(chatId, false)
  expect(store.enoughKept(chatId)).toMatchObject({ is: 'stands', how: 'pause' })
  expect(mayBegin(chatId)).toEqual([])
})

test('they are asked once its agent has ended its step, because until then nothing rests that could go on', async () => {
  const { worked, wrote, enough, says, rounds, store } = world()
  const { chatId } = await worked()
  const turn = wrote(chatId, 'Build more')
  rounds.add(turn.id)
  says.ends.push({ says: 'unsure' })
  store.addMessage(turn.id, { id: randomUUID(), text: 'ရပြီထင်တယ်', about: null, attachments: [] })
  enough().hears(turn)
  await enough().read(turn.id)
  expect(store.enoughKept(chatId)?.asks).toBeDefined()
  expect(store.getChat(chatId).goOn).toBeUndefined()
  store.pauseTurn(turn, 'user', false)
  expect(store.getChat(chatId).goOn?.why).toContain('ရပြီထင်တယ်')
})

test('nobody is asked while they handed over everything: then it is one line of what is left to them', async () => {
  const { worked, enough, store, handOver, states, stands, mayBegin, clock, answers } = world()
  const list = () =>
    leftToThem(store, store.listChats(), () => ({ name: 'It', project: 'shop' }), clock.now).map(({ chatId, asks }) => [
      chatId,
      asks.map(({ text }) => text),
    ])
  // One that rests, and one that is paused, because it only answered them after that.
  const { chatId } = await worked()
  const paused = await worked('Mail')
  enough().paused([paused.chatId])
  await answers(paused.chatId, 'What did you do?')
  enough().press(chatId, true)
  for (const id of [chatId, paused.chatId]) expect(enough().wants(id, 'It broke.')).toBe('asked')
  // They are asked, in each chat and nowhere else, until they hand over everything.
  expect(list()).toEqual([])
  expect(stands(paused.chatId).is).toBe('needs')
  handOver()
  for (const id of [chatId, paused.chatId]) expect(states().withState(store.getChat(id)).goOn).toBeUndefined()
  expect([stands(chatId).is, stands(paused.chatId).is]).toEqual(['done', 'paused'])
  expect(new Set(list())).toEqual(new Set([chatId, paused.chatId].map((id) => [id, ['It broke.']])))
  expect(mayBegin(chatId)).toEqual([])
  // Put off there it is settled, also once they are asked again.
  expect(dropLeft(store, store.getChat(chatId), clock.now, clock.now)).toBe(true)
  expect(list()).toEqual([[paused.chatId, ['It broke.']]])
  store.setEverything(null)
  expect(states().withState(store.getChat(chatId)).goOn).toBeUndefined()
  expect(states().withState(store.getChat(paused.chatId)).goOn).toBeDefined()
})

test('an end and a stop are a no to what they wrote before, a pause is none, and an end that they take back was never', async () => {
  const { worked, wrote, enough, store, clock, followUp, mayBegin, after, lines } = world()
  const { chatId } = await worked()
  const { id } = store.addFollowUp(followUp(chatId))
  enough().paused([chatId])
  expect(store.stoppedByUser(chatId)).toBe(0)
  clock.now += MINUTE
  enough().press(chatId, true)
  expect(store.stoppedByUser(chatId)).toBe(clock.now)
  expect(store.getFollowUp(id).status).toBe('cancelled')
  await vi.waitFor(() => expect(lines(chatId)).toHaveLength(1))
  // It rests again as before, with what was planned for it.
  enough().press(chatId, false)
  expect(store.enoughKept(chatId)).toMatchObject({ is: 'stands', how: 'pause' })
  expect(store.getFollowUp(id).status).toBe('waiting')
  expect(mayBegin(chatId)).toEqual([])
  enough().press(chatId, false)
  expect(mayBegin(chatId)).toEqual(ALL)
  expect(store.stoppedByUser(chatId)).toBe(0)

  // Their no with Stop stays one after they let the task go on, and so it does when they only pause it later.
  const turn = wrote(chatId, 'Build more')
  enough().stopped(turn.id)
  const at = clock.now
  await after(turn, { type: 'turn.stopped', by: 'user' })
  clock.now += MINUTE
  enough().resumed(chatId)
  enough().paused([chatId])
  expect(store.stoppedByUser(chatId)).toBeGreaterThanOrEqual(at)
  expect(store.stoppedByUser(chatId)).toBeLessThan(clock.now)
})

test.each([
  ['end it', good],
  ['let it rest', now],
])(
  'one more thing that they want with the words that %s is done first, also after a limit, and nothing else',
  async (_, what) => {
    const { worked, wrote, enough, says, ends, mayBegin, after } = world()
    const { chatId } = await worked()
    says.ends.push({ ...what, more: true })
    const turn = wrote(chatId, 'No more review, just add the footer')
    expect(await enough().itself(turn)).toContain('with the same words they want something first')
    // What was cut off goes on with exactly that, and nobody else begins there.
    expect(mayBegin(chatId)).toEqual(['vecdo', 'resume', 'moved'])
    await after(turn, failed('limit'))
    expect(mayBegin(chatId)).toEqual(['vecdo', 'resume', 'moved'])
    expect(enough().note(chatId, 'vecdo', { text: '' })).toContain('do only what this message says')
    await ends(wrote(chatId, 'Go on', 'vecdo'), { does: true })
    expect(mayBegin(chatId)).toEqual([])
  },
)

test.each([
  ['Stop', ({ enough }: World, turn: Turn) => enough().stopped(turn.id)],
  ['Pause', ({ enough }: World, { chatId }: Turn) => enough().paused([chatId])],
])('%s, while the one more thing or the step that they let it do runs, ends that as well', async (_, presses) => {
  const made = world()
  const { worked, wrote, enough, says, mayBegin } = made
  const { chatId } = await worked()
  says.ends.push({ ...good, more: true })
  const turn = wrote(chatId, 'No more review, just add the footer')
  await enough().itself(turn)
  expect(mayBegin(chatId)).toEqual(['vecdo', 'resume', 'moved'])
  presses(made, turn)
  expect(mayBegin(chatId)).toEqual([])

  const other = await worked('Mail')
  enough().press(other.chatId, true)
  const step = wrote(other.chatId, 'Do that step', 'letDo')
  expect(mayBegin(other.chatId)).toEqual(['vecdo', 'resume', 'moved'])
  presses(made, step)
  expect(mayBegin(other.chatId)).toEqual([])
})

test('what they did in the task itself counts more than what they had written to Vecdo Bot before', async () => {
  const { worked, wrote, asked, enough, says, answers, botId, mayBegin, ends, store } = world()
  const { chatId } = await worked()
  const other = await worked('Mail')
  const runs = wrote(other.chatId, 'Build more')
  const turn = wrote(botId, 'Stop the shop and the mail')
  // They write there, or answer what its agent asks.
  await answers(chatId, 'Add a footer', { does: true })
  store.answerDecision(asked(runs, 'Which colour?', ['Red', 'Blue']), 'Red')
  for (const id of [chatId, other.chatId]) {
    says.ends.push(now)
    const found = await enough().ofOther(turn, id)
    expect(found).toMatchObject({ how: null, why: expect.stringContaining('They wrote in that task after this') })
    expect(mayBegin(id)).toEqual(ALL)
  }
  await ends(turn)
})

test('an end of a main chat and all below it leaves the task in which they wrote after these words', async () => {
  const { worked, wrote, enough, says, mayBegin, ends } = world()
  const main = await worked('Main')
  const [first, second] = [await worked('First', main.chatId), await worked('Second', main.chatId)]
  const turn = wrote(main.chatId, 'Stop all of it, it is good')
  // They change their mind of one of them before Vecdo has read that.
  wrote(second.chatId, 'Add a footer here')
  says.ends.push({ ...good, all: true })
  await enough().itself(turn)
  await ends(turn)
  expect([main, first, second].map(({ chatId }) => mayBegin(chatId))).toEqual([[], [], ALL])
})

test('Stop for a turn that had just ended stops what began there by itself meanwhile, and nothing that is theirs', async () => {
  const { worked, wrote, asked, enough, ends, mayBegin, store, botId } = world()
  const next = async (by: TurnBy) => {
    const { chatId } = await worked()
    const before = wrote(chatId, 'Build more')
    await ends(before)
    return { chatId, before, turn: wrote(chatId, 'Go on with the rest', by) }
  }
  // An automation has a task of its own for each run.
  for (const by of OTHERS.filter((one) => one !== 'resume' && one !== 'automation')) {
    const { chatId, before, turn } = await next(by)
    expect([by, enough().stopped(before.id)]).toEqual([by, turn.id])
    expect(mayBegin(chatId)).toEqual([])
  }
  const isLeft = ({ chatId, before }: Awaited<ReturnType<typeof next>>) => {
    expect(enough().stopped(before.id)).toBe(before.id)
    expect(mayBegin(chatId)).toEqual(ALL)
  }
  // They began it themselves, or let it go on, with words or with a press.
  for (const by of ['user', 'voice', 'resume', 'letDo'] as const) isLeft(await next(by))
  // Or they wrote or answered something there since it began.
  const written = await next('bot')
  store.addMessage(written.turn.id, { id: randomUUID(), text: 'And a footer', about: null, attachments: [] })
  isLeft(written)
  const answered = await next('bot')
  store.answerDecision(asked(answered.turn, 'Which colour?', ['Red', 'Blue']), 'Red')
  isLeft(answered)
  // One of long ago is none that they see now.
  const { chatId, before, turn } = await next('bot')
  await ends(turn)
  wrote(chatId, 'And more', 'bot')
  expect(enough().stopped(before.id)).toBe(before.id)
  expect(mayBegin(chatId)).toEqual(ALL)
  // It ends what Vecdo Bot does now as well, which is woken again as always.
  const said = wrote(botId, 'How is the shop?')
  await ends(said)
  const woken = wrote(botId, 'A task failed', 'vecdo')
  expect(enough().stopped(said.id)).toBe(woken.id)
  expect(mayBegin(botId)).toEqual(ALL)
})

test('what they say to one agent lets that one go on in a task, and no other one, also as their yes to its question', async () => {
  const { worked, wrote, asked, enough, says, read, botId, mayBegin, answers, store, ends } = world()
  const main = await worked('Main')
  const { chatId } = await worked('Shop', main.chatId)
  enough().press(chatId, true)
  const turn = wrote(main.chatId, 'What is left?')
  const other = wrote(botId, 'How is the shop?')
  const closed = 'until they ask for work there again'
  expect(await enough().mayGoOn(turn, chatId, 'Repair it')).toContain(closed)
  const question = 'The shop is broken. Does it go on there?'
  store.answerDecision(asked(turn, question, ['Yes', 'No']), 'Yes')
  says.asked.push({ says: 'yes' })
  expect(await enough().mayGoOn(turn, chatId, 'Repair it')).toBeNull()
  const yes = `[to this question of an agent: “${question}”, and they picked what it offered] Yes`
  expect(read.asked).toEqual([['What is left?'], ['What is left?', yes]])
  // The bot has other words of them, and does not ride on this.
  expect([turn, other].map((one) => enough().isLet(one, chatId))).toEqual([true, false])
  expect(await enough().mayGoOn(other, chatId, 'Go on')).toContain(closed)
  expect(read.asked.at(-1)).toEqual(['How is the shop?'])
  says.asked.push({ says: 'yes' })
  await answers(chatId, 'Repair it', { by: 'task', does: true })
  expect(read.asked.at(-1)).toEqual(['What is left?', yes])
  expect(mayBegin(chatId)).toEqual(ALL)
  await ends(turn)
  await ends(other)
})

test('what an older Vecdo left stopped by the user stays stopped, and what an agent stopped does not', async () => {
  const { worked, wrote, after, mayBegin, restart, store } = world()
  const stopped = async (name: string, by: object) => {
    const { chatId } = await worked(name)
    await after(wrote(chatId, 'Build more'), { type: 'turn.stopped', by: 'user', ...by })
    return chatId
  }
  const [own, byBot, byTask] = [
    await stopped('Own', {}),
    await stopped('Bot', { byTask: true, byBot: true }),
    await stopped('Task', { byTask: true }),
  ]
  // Nothing is kept of any of them, as before the gate.
  expect(store.enoughKept(own)).toBeNull()
  await restart()
  expect([own, byBot, byTask].map(mayBegin)).toEqual([[], ALL, ALL])
})

test('no turn begins, and no message goes into one, but through the gate', () => {
  const folder = fileURLToPath(new URL('../src', import.meta.url))
  const names = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'))
  const source = (name: string) => readFileSync(join(folder, name), 'utf8')
  // One place of the engine puts a turn or a message into its database, and it asks the gate before both.
  for (const what of ['.startTurn(', '.addMessage('])
    expect([what, names.filter((name) => source(name).includes(what))]).toEqual([what, ['runner.ts']])
  const runner = source('runner.ts')
  const [gate, adds, starts] = ['#enough?.holds(', 'this.#add(', '.startTurn('].map((what) => {
    expect([what, runner.split(what).length - 1]).toEqual([what, 1])
    return runner.indexOf(what)
  })
  expect(gate).toBeLessThan(adds ?? 0)
  expect(adds).toBeLessThan(starts ?? 0)
})
