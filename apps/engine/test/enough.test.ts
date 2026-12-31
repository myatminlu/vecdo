import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONTINUE, type FollowUp, PERMISSION, type Turn, type TurnEvent, withNote } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { dropLeft, leftToThem } from '../src/asks.ts'
import type { AskedCheck, EndsCheck } from '../src/checker.ts'
import { SaidEnough } from '../src/enough.ts'
import { ENDS_NOW } from '../src/enough-words.ts'
import { CHECKS_AGAIN, CHECKS_STOP, checksStillFail } from '../src/instructions.ts'
import type { NewDecision, TurnBy } from '../src/store.ts'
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

type Says = Partial<Omit<EndsCheck, 'from'>>

function world() {
  const made = setup()
  const { store, clock, accountId, bot, task } = made
  /** What the check says next: of whether they stopped it, and of whether they ask for work there. */
  const says = { ends: [] as Says[], asked: [] as Partial<AskedCheck>[] }
  /** What it was given each time. */
  const read = { ends: [] as { task: string; words: string[]; told: string }[], asked: [] as string[][] }
  /** What the engine was told to do. */
  const did: string[] = []
  const rounds = new Set<string>()
  const files = { now: 'a', before: 'a' }
  const trees = async () => new Map([['', files.now]])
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
          read.ends.push({ task: told.task, words: words.map(({ text }) => text), told: JSON.stringify(told) })
          const found = says.ends.shift()
          const nobody = {
            says: 'unsure',
            how: null,
            more: false,
            all: false,
            failed: true,
            why: '',
            from: null,
          } as const
          return found ? { ...nobody, says: 'yes', how: 'good', failed: false, ...found } : nobody
        },
        asked: async (_turn, { words }) => {
          read.asked.push(words.map(({ text }) => text))
          return { says: 'no', why: 'They ask for nothing there.', from: null, ...says.asked.shift() }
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
        ...{ trees, head: async () => 'h', hasWork: async () => false },
        saved: async () => new Map([['', files.before]]),
      },
      pulls: { of: (id) => made.github.list.filter(({ workspaceId }) => workspaceId === id) },
      followUps: {
        waiting: (id) => store.listFollowUps().filter(({ chatId, status }) => chatId === id && status === 'waiting'),
        change: ({ id }) => store.changeFollowUp(id, { status: 'cancelled' }),
      },
      letDo: { closeAll: () => [] },
      waits: { list: () => [], drop: () => {} },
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
    { wake = false, byHand = by === 'user' || by === 'correction' || by === 'resume', again = '' } = {},
  ): Turn | null => {
    if (enough.holds(chatId, wake ? 'wake' : by, byHand)) return null
    clock.now += MINUTE
    const step = by === 'letDo' ? { decisionId: randomUUID(), what: 'Push it', asks: false } : null
    const params = { id: randomUUID(), chatId, accountId, model: 'opus', text, ...(again ? { again } : {}) }
    return store.startTurn(params, [], by, [], [], [], null, null, step)
  }
  const wrote = (chatId: string, text: string, by: TurnBy = 'user') => {
    const turn = begins(chatId, by, text)
    if (!turn) throw new Error('It was not let in')
    return turn
  }
  /** Its agent has answered, and the turn ends as the runner ends it. `does`: it changed files. */
  const ends = async (turn: Turn, { does = false } = {}) => {
    clock.now += MINUTE
    files.before = files.now
    if (does) files.now = randomUUID()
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
    ...{ ...made, says, read, did, rounds, files, begins, wrote, ends, answers, after, mayBegin, followUp, worked },
    ...{ lines, restart, settled, asked, enough: () => enough, botId: bot.chatId },
  }
}
type World = ReturnType<typeof world>
const ALL = [...OTHERS, 'follow-up', 'wake']

// ---- Each way to stop ----

const good: Says = { says: 'yes', how: 'good' }
const now: Says = { says: 'yes', how: 'now' }
/** The user writes to Vecdo Bot, and it says so of a task. */
async function toTheBot({ says, wrote, enough, botId, ends }: World, chatId: string, what: Says, cuts = false) {
  says.ends.push(what)
  const turn = wrote(botId, 'Shop ကို ရပ်ထားလိုက်')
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
  ['words for which Vecdo Bot stops its agent', (world, chatId) => toTheBot(world, chatId, now, true)],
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
  ['work that they ask for there', ({ answers }, chatId) => answers(chatId, 'Now add a footer', { does: true })],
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
    'words to Vecdo Bot that ask for work there',
    async ({ says, wrote, enough, botId, ends, answers }, chatId) => {
      says.asked.push({ says: 'yes' })
      const turn = wrote(botId, 'Shop ကို footer ထည့်ခိုင်းလိုက်')
      expect(await enough().mayGoOn(turn, chatId, 'Add a footer')).toBeNull()
      await answers(chatId, 'Add a footer', { does: true, by: 'bot' })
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

const LEAVES: [string, (world: World, chatId: string) => Promise<unknown>][] = [
  ['a question of theirs there', ({ answers }, chatId) => answers(chatId, 'ဘာတွေ ပြင်ခဲ့လဲ?')],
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
    'leaving it as it is',
    async ({ enough, store }, chatId) => {
      expect(enough().wants(chatId, 'Something broke.')).toBe('asked')
      enough().press(chatId, true, store.getChat(chatId).goOn?.at)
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
  const { worked, enough, pull, store, clock, mayBegin, stands, github, answers, lines } = made
  const { chatId, workspaceId } = await worked()
  const goOn = () => store.getChat(chatId).goOn
  expect(enough().wants(chatId, 'It broke.')).toBeNull()
  // Red already when they stopped it: that they knew, or could see.
  enough().pullEnded(pull(workspaceId, 12, 'red'), chatId)
  clock.now += MINUTE
  enough().press(chatId, true)
  enough().pullEnded(pull(workspaceId, 12, 'red', { since: clock.now - MINUTE }), chatId)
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
  await answers(chatId, 'Repair it', { does: true })
  enough().press(chatId, true)
  expect(enough().asksUser(chatId, 'Vecdo Bot', 'The shop is down')).toContain('Vecdo asks the user once')
  expect(goOn()?.why).toBe('Vecdo Bot says that it has to go on: “The shop is down”')
  // Its agent hears why, when they let it.
  enough().resumed(chatId)
  expect(enough().note(chatId, 'resume', { text: '' })).toContain('The shop is down')
  await answers(chatId, 'Go on')
  expect(enough().note(chatId, 'user', { text: 'And more' })).toBe('')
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
  await answers(chatId, 'Repair it', { by: 'task', does: true })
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
