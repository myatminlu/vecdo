import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type AgentEvent, type ChatEvent, CONTINUE, ENDED_HERE, MARKED_DONE } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { DocsOffers } from '../src/docs-offer.ts'
import { startEngine } from '../src/engine.ts'
import { ENDS_AFTER, ENDS_NOW, ENOUGH_INSTRUCTIONS, FINISH_HERE, seriousLeft } from '../src/enough-words.ts'
import { CHECKS_STOP } from '../src/instructions.ts'
import { ASKED_INSTRUCTIONS } from '../src/vecdo-bot-words.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from './helpers.ts'
import { agreed, does, endsWith, gate, PATIENTLY, restsWith, says, settled, tool } from './vecdo-bot-setup.ts'

// "Good, I like it, stop here" in the chat of a task (enough.ts): what Vecdo does after its agent ends at once, also what
// runs already, the work stays as it is, and it goes on only when the user asks for more there. The agents are pretended,
// and so is the independent check that reads what the user wrote: what it says is given in each test.

const LIKES = 'ဒီ version ကို ကြိုက်တယ်၊ ဒီမှာပဲ ရပ်တော့။ Review ထပ်မလုပ်နဲ့တော့။'
const STOPS = endsWith('ဒီမှာပဲ ရပ်တော့')

/** What an agent does in a run. */
interface Does {
  files?: Record<string, string>
  /** Lines for the echo agent, one after the other, like a tool that it uses or something that it asks. */
  uses?: string | string[]
  /** Then it wants to run this, and takes in nothing before it knows what became of that, as Claude does. */
  runs?: string
  say?: string
  /** It answers only once this is there, or once it is stopped. */
  until?: Promise<void>
  /** Whether it takes in what it is told while it waits, and ends when Vecdo says that the work is over. */
  hears?: boolean
  /** It has ended its answer, and waits for this command of its own. */
  rests?: string
  /** It breaks off in the place of an answer. */
  fails?: 'crashed' | 'limit'
  /** It is gone only once this is there, also after it was stopped. */
  lingers?: Promise<void>
}
const NEVER = new Promise<void>(() => {})

type Role = 'works' | 'reviews' | 'looks again' | 'fixes' | 'reads' | 'wants'
const roleOf = ({ instructions, readOnly, text }: TurnInput): Role => {
  if (instructions === ENOUGH_INSTRUCTIONS) return 'reads'
  if (instructions === ASKED_INSTRUCTIONS) return 'wants'
  if (readOnly) return text.includes('\nA reviewer found these problems') ? 'looks again' : 'reviews'
  return text.startsWith('A reviewer in a clean session') ? 'fixes' : 'works'
}

/**
 * `reads`: what the check says of what the user wrote, one after the other. `wants`: the same of whether they ask for work
 * where they had stopped it, which is a no when nothing is given.
 */
async function world(
  plan: Partial<Record<Exclude<Role, 'reads' | 'wants'>, Does | ((input: TurnInput) => Does)>>,
  {
    checks = [] as string[],
    reads = [] as (string | Does | ((input: TurnInput) => Does))[],
    wants = [] as (string | Does)[],
    /** Whether the computer is too busy for checks. */
    crowded = (): boolean => false,
  } = {},
) {
  const told: { role: Role; text: string; heard: string[] }[] = []
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    run(input) {
      const role = roleOf(input)
      const { promise: stopped, resolve: stop } = Promise.withResolvers<void>()
      const heard: string[] = []
      const taken: string[] = []
      told.push({ role, text: input.text, heard })
      const found =
        role === 'reads'
          ? (reads.shift() ?? 'Nobody told me.')
          : role === 'wants'
            ? (wants.shift() ?? says('no', 'They only thank.'))
            : plan[role]
      let isCut = false
      const it = typeof found === 'function' ? found(input) : typeof found === 'string' ? { say: found } : found
      const { files = {}, uses = [], say = role === 'works' ? 'Done.' : 'VERDICT: OK' } = it ?? {}
      const { until, hears, rests, fails, lingers } = it ?? {}
      return {
        stop: () => {
          isCut = true
          stop()
        },
        say({ id, text }) {
          if (!hears) return false
          heard.push(text)
          taken.push(id)
          if (text === FINISH_HERE) stop()
          return true
        },
        events: (async function* (): AsyncGenerator<AgentEvent> {
          yield { type: 'session.started', nativeSessionId: input.session?.id ?? randomUUID() }
          for (const [name, text] of Object.entries(files)) {
            mkdirSync(dirname(join(input.cwd, name)), { recursive: true })
            writeFileSync(join(input.cwd, name), text)
          }
          for (const line of [uses].flat())
            for await (const event of does(line)(input, stopped)) if (event.type !== 'turn.finished') yield event
          if (it?.runs) {
            const id = randomUUID()
            yield { type: 'tool.started', id, kind: 'command', title: it.runs }
            const ok = await input.permit(it.runs, undefined, null, 'sh', id).then(
              ({ allowed }) => allowed,
              () => false,
            )
            if (isCut) return
            yield { type: 'tool.finished', id, ok }
          }
          if (rests) yield { type: 'jobs', jobs: [{ id: 'job-1', title: rests, since: Date.now() }], waiting: true }
          if (until) await Promise.race([until, stopped])
          if (lingers) await lingers
          for (const id of taken) yield { type: 'message.read', id }
          if (fails) return yield { type: 'turn.failed', reason: fails, message: 'Pretended' }
          yield { type: 'text.delta', text: say }
          yield { type: 'turn.finished' }
        })(),
      }
    },
  }
  const data = join(temporaryFolder(), 'data')
  const secrets = memorySecrets()
  const open = () =>
    startEngine(
      data,
      { claude: adapter, codex: adapter, echo: adapter, antigravity: adapter },
      {
        ...{ guard: (command: string[]) => command, secrets, goOnRetryMs: 50, startLine: { gapMs: 0 } },
        ...{ pauseGraceMs: 2_000, checkQueue: { crowded, lookMs: 20 }, retryWait: () => 5 },
      },
    )
  let engine = await open()
  onTestFinished(() => engine.close())
  let client = await connect(engine)
  const accountId = await addAccount(client, 'claude', 'Worker', temporaryFolder())
  const { chat, project } = await newChat(client)
  await client.request('checks.set', {
    projectId: project.id,
    checks: checks.map((command, n) => ({ name: `check ${n + 1}`, command })),
  })
  const events = await collect(client, chat.id)
  const writes = (text: string) => client.write({ id: randomUUID(), chatId: chat.id, accountId, model: 'w1', text })
  const now = async () => {
    const found = (await client.request('chat.list', {})).find(({ id }) => id === chat.id)
    if (!found) throw new Error('The chat is gone')
    return found
  }
  /** As a client does it, once they said yes to what ends by it. */
  const press = async (on: boolean) => {
    if (!on) return client.request('chat.enough', { id: chat.id, on })
    const { lastTurn } = await now()
    await client.request('chat.done', { chatIds: [chat.id], ends: lastTurn ? [lastTurn.id] : [] })
    return now()
  }
  /** The user answers what waits for them there. Gives what it asks. */
  const answers = async (answer: string) => {
    const [asked] = await vi.waitFor(async () => {
      const found = await client.request('decision.list', { status: 'waiting' })
      expect(found).toHaveLength(1)
      return found
    }, PATIENTLY)
    await client.request('decision.answer', { id: asked?.id ?? '', answer })
    return asked?.title
  }
  const begins = (type: ChatEvent['event']['type'], times = 1) =>
    vi.waitFor(() => expect(events.filter(({ event }) => event.type === type)).toHaveLength(times), PATIENTLY)
  const roles = () => told.map(({ role }) => role)
  /** Until an agent does this. */
  const runs = (role: Role, times = 1) =>
    vi.waitFor(() => expect(roles().filter((one) => one === role)).toHaveLength(times), PATIENTLY)
  const restart = async () => {
    await engine.close()
    engine = await open()
    client = await connect(engine)
    events.length = 0
    await client.watch(chat.id, 0, (event) => events.push(event))
  }
  return {
    ...{ told, roles, runs, events, writes, answers, now, press, begins, restart, accountId, projectId: project.id },
    ...{ client: () => client, chatId: chat.id },
  }
}

/** What happened, in few words: what was looked at, what the user wrote, and what the chat says of the end. */
const kinds = (events: ChatEvent[]) =>
  events.flatMap(({ event }): string[] => {
    if (event.type === 'review.finished') return [event.ok ? 'no problems' : 'problems']
    if (event.type === 'check.finished') return [`check ${event.ok ? 'passed' : 'failed'}`]
    if (event.type === 'message.added') return ['wrote']
    if (event.type === 'message.read') return ['read']
    if (event.type === 'notice') return event.enough ? [event.enough.on ? 'ENDED' : 'OPENED'] : []
    const shown = ['check.started', 'review.started', 'turn.finished', 'turn.failed', 'turn.stopped', 'turn.paused']
    return shown.includes(event.type) ? [event.type] : []
  })
/** Until this is the last of it: the line of a press comes after the end of its turn. */
const isLast = (events: ChatEvent[], kind: string) =>
  vi.waitFor(() => expect(kinds(events).at(-1)).toBe(kind), PATIENTLY)
const leftIn = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'notice' && event.enough?.on ? [event.enough.left] : []))
const FOUND = 'VERDICT: CHANGES\n- code.txt:1 could be nicer'

test('a review that runs ends when the user says that it is enough, and only work that they ask for goes on', async () => {
  let hangs = true
  const { told, roles, runs, events, writes, now } = await world(
    {
      works: ({ text }) => (/Write|footer/.test(text) ? { files: { [`${randomUUID()}.txt`]: 'x' } } : {}),
      reviews: () => ({ say: FOUND, ...(hangs ? { until: NEVER } : {}) }),
    },
    { reads: [STOPS], wants: [says('no', 'They only thank.'), agreed('add a footer')] },
  )
  await writes('Write version 1')
  await runs('reviews')
  await writes(LIKES)
  await ended(events)
  // Nothing of the review is said, nothing is fixed, and their words go to no agent after it.
  expect(kinds(events)).toEqual(['review.started', 'wrote', 'read', 'ENDED', 'turn.finished'])
  expect(roles()).toEqual(['works', 'reviews', 'reads'])
  const left = ['its review was cut off', 'its changes are only in its branch', '1 file is not committed']
  expect(leftIn(events)).toEqual([left])
  const line = events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : [])).at(-1)
  expect(line).toBe(
    `You ended the work here. Left as it is: ${left.join('; ')}. It goes on only when you write here what you want.`,
  )
  expect(await now()).toMatchObject({ status: 'finished', enough: { left }, state: { is: 'done', what: ENDED_HERE } })
  // What the check was given: their words, what goes on there, and nothing of what an agent wants.
  const { text } = told[2] ?? { text: '' }
  expect(text).toContain(LIKES)
  expect(text).toContain('Its agent has done its work, and Vecdo has it checked, reviewed or fixed now.')

  // A "thanks" is no work: it is answered, and stays ended, with one line and no second one.
  await writes('ကျေးဇူး!')
  await ended(events, 2)
  expect(told[3]?.text).toContain('the user had ended the work here. This was left as it is')
  await vi.waitFor(async () => expect((await now()).enough?.left).toEqual(left), PATIENTLY)
  expect(roles().slice(3)).toEqual(['works', 'wants'])
  expect(leftIn(events)).toHaveLength(1)

  // Work that they ask for is work as always, with its review and its fixes.
  hangs = false
  await writes('Now add a footer')
  await ended(events, 3)
  expect(roles().slice(5)).toEqual(['works', 'wants', 'reviews', 'fixes', 'looks again'])
  expect((await now()).enough).toBeUndefined()
  expect(told[5]?.text).toContain('the user had ended the work here')
})

test('a question to work that they ended starts no check and no review, also when its agent did more than answer', async () => {
  const { roles, events, writes, press, now } = await world(
    { works: () => ({ files: { [`${randomUUID()}.txt`]: 'x' } }) },
    { checks: ['true'], wants: [says('no', 'They only ask.'), agreed('repair it')] },
  )
  await writes('Write it')
  await ended(events)
  await press(true)
  await isLast(events, 'ENDED')
  const [before, from] = [roles().length, kinds(events).length]
  await writes('Why did the check fail?')
  await ended(events, 2)
  expect(roles().slice(before)).toEqual(['works', 'wants'])
  // Its line says anew what is left, because that is more now.
  await isLast(events, 'ENDED')
  expect(kinds(events).slice(from)).toEqual(['turn.finished', 'ENDED'])
  expect(leftIn(events).at(-1)?.[0]).toBe('what changed last was neither checked nor reviewed')
  expect(await now()).toMatchObject({ enough: { left: expect.any(Array) }, state: { is: 'done', what: MARKED_DONE } })

  // What they ask for is checked and reviewed as always.
  await writes('Then repair it')
  await ended(events, 3)
  expect(roles().slice(before + 2)).toEqual(['works', 'wants', 'reviews'])
  expect(kinds(events).slice(from + 2)).toContain('check passed')
  expect((await now()).enough).toBeUndefined()
})

test('what answered them in a task that they marked as done is theirs to read, and the lines of it are nothing new', async () => {
  const { client, chatId, events, writes, press, now } = await world(
    { works: () => ({ files: { [`${randomUUID()}.txt`]: 'x' } }) },
    { wants: [says('no', 'They only ask.')] },
  )
  const isRead = async () => {
    const { lastSeq, readSeq = 0 } = await now()
    return readSeq >= lastSeq
  }
  await writes('Write it')
  await ended(events)
  expect(await isRead()).toBe(false)
  await press(true)
  await isLast(events, 'ENDED')
  await vi.waitFor(async () => expect(await isRead()).toBe(true), PATIENTLY)

  await writes('Why is it in two files?')
  await ended(events, 2)
  await isLast(events, 'ENDED')
  expect((await now()).enough).toMatchObject({ left: expect.arrayContaining(['2 files are not committed']) })
  expect(await isRead()).toBe(false)

  // Once they have read it, it stays read when they take the end back, also where something was new before that end.
  await client().request('chat.read', { id: chatId, seq: Number.MAX_SAFE_INTEGER })
  await press(false)
  await isLast(events, 'OPENED')
  expect(await isRead()).toBe(true)
})

test('checks that run or wait for their turn end too, and have neither passed nor failed', async () => {
  const crowded = { now: false }
  const { roles, events, writes, now, begins, press } = await world(
    { works: () => ({ files: { [`${randomUUID()}.txt`]: 'x' } }) },
    {
      ...{ checks: ['sleep 100', 'true'], reads: [STOPS], wants: [agreed('Write more')] },
      crowded: () => crowded.now,
    },
  )
  await writes('Write it')
  await begins('check.started')
  const began = Date.now()
  await writes(LIKES)
  await ended(events)
  expect(Date.now() - began).toBeLessThan(20_000)
  // The second one never began, and nothing reviewed it.
  expect(kinds(events)).toEqual(['check.started', 'wrote', 'read', 'ENDED', 'turn.finished'])
  expect(leftIn(events)).toEqual([
    [
      ...['its checks were cut off', 'nobody reviewed it', 'its changes are only in its branch'],
      '1 file is not committed',
    ],
  ])

  // The same with the button, for checks that only wait until the computer has room for them.
  crowded.now = true
  await writes('Write more')
  await begins('check.waiting')
  await press(true)
  await isLast(events, 'ENDED')
  expect(kinds(events).slice(5)).toEqual(['turn.finished', 'ENDED'])
  expect(leftIn(events).at(-1)?.[0]).toBe('its checks were cut off')
  expect(roles()).toEqual(['works', 'reads', 'works', 'wants'])
  expect(await now()).toMatchObject({ status: 'finished', state: { is: 'done', what: MARKED_DONE } })
})

test.each([
  ['takes in that it is to end', true],
  ['hears nothing while it works', false],
])('an agent that fixes what a review found, and %s, ends, and nothing looks at that again', async (_, hears) => {
  const { told, roles, runs, events, writes } = await world(
    {
      works: { files: { 'a.txt': 'x' } },
      reviews: { say: FOUND },
      fixes: { files: { 'a.txt': 'y' }, until: NEVER, hears },
    },
    { checks: ['true'], reads: [STOPS] },
  )
  await writes('Write it')
  await runs('fixes')
  await writes(LIKES)
  await ended(events)
  expect(roles()).toEqual(['works', 'reviews', 'fixes', 'reads'])
  expect(told[2]?.heard).toEqual(hears ? [LIKES, FINISH_HERE] : [])
  expect(kinds(events).slice(-4)).toEqual(['wrote', 'read', 'ENDED', 'turn.finished'])
  expect(leftIn(events)).toEqual([
    [
      ...['nobody looked again at what its review found', 'its changes are only in its branch'],
      '1 file is not committed',
    ],
  ])
})

test.each([
  ['', false],
  [', also once they took that back', true],
])('what they write while an agent still ends in work that they marked as done is begun anew%s', async (_, isBack) => {
  const { opened, open } = gate()
  const { told, roles, runs, events, writes, press, now } = await world(
    {
      works: ({ text }) => ({ files: { [text.includes('footer') ? 'footer.txt' : 'a.txt']: 'x' } }),
      reviews: ({ text }) => ({ say: text.includes('footer.txt') ? 'VERDICT: OK' : FOUND }),
      fixes: { until: NEVER, hears: true, lingers: opened },
    },
    { checks: ['true'], reads: [says('no', 'They want a footer.')], wants: [agreed('add a footer')] },
  )
  await writes('Write it')
  await runs('fixes')
  await press(true)
  if (isBack) await press(false)
  await writes('Now add a footer')
  open()
  await ended(events)
  // The one that ends is told nothing any more: it would be cut off in the middle of it, and nobody would do it.
  expect(told[2]?.heard).toEqual([])
  const does = roles().filter((role) => role !== 'reads' && role !== 'wants')
  expect(does).toEqual(['works', 'reviews', 'fixes', 'works', 'reviews'])
  expect(told.findLast(({ role }) => role === 'works')?.text).toContain('Now add a footer')
  expect(await now()).toMatchObject({ status: 'finished' })
  expect(await now()).not.toHaveProperty('enough')
})

test('something serious that its review found is told to them once when they end it, and nobody repairs it before they say so', async () => {
  const problem = 'orders.txt:1 loses every order'
  const { told, roles, runs, events, writes, now } = await world(
    {
      works: ({ text }) => (text.includes('Write') ? { files: { 'orders.txt': 'x' } } : {}),
      reviews: { say: `VERDICT: CHANGES\n- [serious] ${problem}\n- orders.txt:2 could be nicer` },
      fixes: { until: NEVER },
    },
    { reads: [STOPS] },
  )
  await writes('Write it')
  await runs('fixes')
  // The mark is for Vecdo: neither its agent nor the chat reads it.
  expect(told.at(-1)?.text).toContain(`- ${problem}`)
  expect(told.at(-1)?.text).not.toContain('[serious]')
  await writes(LIKES)
  await ended(events)
  const why = seriousLeft(problem)
  expect(await now()).toMatchObject({ goOn: { why }, state: { is: 'needs', detail: why } })
  const before = roles()
  await settled()
  expect(roles()).toEqual(before)
  // With "Go on" its agent hears what it is about.
  await writes(CONTINUE)
  await ended(events, 2)
  expect(told[before.length]?.text).toContain(problem)
  expect(await now()).not.toHaveProperty('goOn')
})

test('an agent whose tests wait for their turn hears at once that the work is over, and ends what is half done', async () => {
  const crowded = { now: false }
  const { events, writes, now } = await world(
    {
      works: { files: { 'a.txt': 'x' } },
      reviews: { say: FOUND },
      fixes: () => {
        crowded.now = true
        return { files: { 'a.txt': 'half' }, runs: 'pnpm exec vitest run', hears: true, say: 'It is as it was.' }
      },
    },
    { reads: [STOPS], crowded: () => crowded.now },
  )
  await writes('Write it')
  const held = { what: 'vitest', waitsFor: 'computer' }
  await vi.waitFor(async () => expect((await now()).held).toMatchObject(held), PATIENTLY)
  await writes(LIKES)
  await ended(events)
  // It was not cut off while it waited, so that nothing stays half done.
  expect(textOf(events)).toContain('It is as it was.')
  expect(kinds(events).slice(-3)).toEqual(['read', 'ENDED', 'turn.finished'])
  expect((await now()).held).toBeUndefined()
})

test('one more thing that they want with the same words is still done, and nothing after it', async () => {
  const words = 'No more review, just add the footer'
  const { told, roles, runs, events, writes, now } = await world(
    {
      works: ({ text }) => ({ files: { [text.includes('footer') ? 'footer.txt' : 'a.txt']: 'x' } }),
      reviews: { until: NEVER },
    },
    { checks: ['true'], reads: [endsWith('No more review', { more: true })] },
  )
  await writes('Write it')
  await runs('reviews')
  await writes(words)
  await ended(events)
  expect(roles()).toEqual(['works', 'reviews', 'reads', 'works'])
  expect(told[3]?.text).toContain(words)
  expect(kinds(events)).toEqual([
    ...['check.started', 'check passed', 'review.started', 'wrote', 'read', 'ENDED', 'turn.finished'],
  ])
  const left = ['its review was cut off', expect.any(String), '2 files are not committed']
  expect(await now()).toMatchObject({ enough: { left } })
})

/** An agent fixes what a review found and has heard that the footer is the last that they want of it. */
async function lastThing(fixes: Does) {
  const made = await world(
    {
      works: ({ text }) => ({ files: { [text.includes('Write it') ? 'a.txt' : 'footer.txt']: 'x' } }),
      reviews: { say: FOUND },
      fixes: { ...fixes, hears: true },
    },
    { checks: ['true'], reads: [endsWith('No more review', { more: true })] },
  )
  await made.writes('Write it')
  await made.runs('fixes')
  await made.writes('No more review, just add the footer')
  await made.runs('reads')
  await settled()
  return made
}
test.each([
  ['an error', 'crashed', []],
  ['a limit', 'limit', ['turn.failed']],
] as const)(
  'that one more thing is done after %s too, where an agent does it with what it fixes',
  async (_, fails, ends) => {
    const { opened, open } = gate()
    const { roles, events, now } = await lastThing({ until: opened, fails })
    open()
    await ended(events, ends.length + 1)
    expect(roles()).toEqual(['works', 'reviews', 'fixes', 'reads', 'works'])
    expect(kinds(events).slice(3)).toEqual(['problems', 'wrote', 'read', ...ends, 'ENDED', 'turn.finished'])
    expect(await now()).toMatchObject({ enough: { left: expect.any(Array) }, state: { is: 'done', what: ENDED_HERE } })
  },
)

test('Pause holds an agent at once also while it does that one more thing with what it fixes', async () => {
  const { roles, events, now, client, chatId } = await lastThing({ until: NEVER })
  await client().request('pause.start', { id: randomUUID(), chatIds: [chatId] })
  await ended(events)
  expect(kinds(events).at(-1)).toBe('turn.paused')
  expect(await now()).toMatchObject({ status: 'paused' })
  expect(roles()).toHaveLength(4)
})

test('neither Stop nor what they write next waits until Vecdo has read what they said before', async () => {
  const when = new Date(Date.now() + 48 * 60 * 60_000).toISOString().slice(0, 10)
  const { opened, open } = gate()
  const { told, roles, runs, events, writes, now, client } = await world(
    {
      works: ({ text }) =>
        text === 'Plan it' ? { uses: tool('follow_up', { when, title: 'Look', task: 'cat README.md' }) } : {},
    },
    { reads: [{ until: opened, say: says('no', 'They only thank.') }, says('no'), { until: NEVER }] },
  )
  await writes('Plan it')
  await ended(events)
  // Something goes on there later, so it is read before the turn has ended.
  await writes('Thanks')
  await runs('reads')
  await writes('Is it there?')
  await runs('works', 3)
  expect(told.at(-1)?.text).toContain('Is it there?')
  open()
  await ended(events, 2)

  await writes('Thank you')
  await runs('reads', roles().filter((role) => role === 'reads').length + 1)
  const began = Date.now()
  await client().request('turn.stop', { id: (await now()).lastTurn?.id ?? '' })
  await ended(events, 3)
  expect(Date.now() - began).toBeLessThan(10_000)
  // Its agent had answered, so that is done, and nobody goes on there but they themselves.
  expect(events.at(-1)?.event).toMatchObject({ type: 'turn.finished' })
  expect(await now()).toMatchObject({ status: 'finished', enough: { now: true } })
  expect(events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))).toEqual([])
})

test('a switch to another model ends no turn before Vecdo has read what they said in it', async () => {
  const when = new Date(Date.now() + 48 * 60 * 60_000).toISOString().slice(0, 10)
  const { opened, open } = gate()
  const { runs, events, writes, now, client, accountId } = await world(
    {
      works: ({ text }) =>
        text === 'Plan it' ? { uses: tool('follow_up', { when, title: 'Look', task: 'cat README.md' }) } : {},
    },
    { reads: [{ until: opened, say: STOPS }] },
  )
  await writes('Plan it')
  await ended(events)
  await writes(LIKES)
  await runs('reads')
  const id = (await now()).lastTurn?.id ?? ''
  await client().request('turn.switch', { id, accountId, model: 'w2', effort: null })
  await settled()
  expect((await now()).status).toBe('running')
  open()
  await ended(events, 2)
  expect(kinds(events)).toEqual(['turn.finished', 'ENDED', 'turn.finished'])
})

test('what they write while Vecdo still reads whether they want more there goes to its agent at once', async () => {
  const { opened, open } = gate()
  const { told, roles, runs, events, writes, press, now } = await world(
    { works: ({ text }) => (/Write|footer/.test(text) ? { files: { [`${randomUUID()}.txt`]: 'x' } } : {}) },
    {
      ...{ checks: ['true'], reads: [says('no', 'They want a footer.')] },
      wants: [{ until: opened, say: says('no', 'They only ask.') }, agreed('add a footer')],
    },
  )
  await writes('Write it')
  await ended(events)
  await press(true)
  await writes('What did you change?')
  await runs('wants')
  await writes('Then add a footer')
  await runs('works', 3)
  expect(told.at(-1)?.text).toContain('Then add a footer')
  open()
  await ended(events, 2)
  // It is checked and reviewed once that is done, and not for the question before it.
  expect(roles()).toEqual(['works', 'reviews', 'works', 'wants', 'works', 'wants', 'reads', 'reviews'])
  expect(await now()).not.toHaveProperty('enough')
})

test('what they write while Vecdo looks for keys in documents at the end is read in that turn', async () => {
  const { opened, open } = gate()
  let until = Promise.resolve()
  const looks = vi.spyOn(DocsOffers.prototype, 'secretsIn').mockImplementation(async () => {
    await until
    return []
  })
  onTestFinished(() => looks.mockRestore())
  const { told, roles, runs, events, writes, press, client, projectId } = await world(
    {},
    { reads: [says('no', 'They only ask.')] },
  )
  await client().request('project.docs', { id: projectId, docs: 'always' })
  await writes('Write it')
  await ended(events)
  await press(true)
  // Written before that line is there, it comes after the turn that reads it.
  await isLast(events, 'ENDED')
  until = opened
  const before = looks.mock.calls.length
  await writes('What did you change?')
  await vi.waitFor(() => expect(looks.mock.calls.length).toBeGreaterThan(before), PATIENTLY)
  await writes('And why?')
  await runs('reads')
  open()
  await ended(events, 2)
  await settled()
  expect(told.flatMap(({ role, text }) => (role === 'works' ? [text] : [])).at(-1)).toContain('And why?')
  expect(roles().filter((role) => role === 'works')).toHaveLength(3)
  expect(kinds(events).at(-1)).toBe('turn.finished')
})

test('"hold on" ends also what an agent only waits for, once it has answered them', async () => {
  const { roles, events, writes, now } = await world(
    {
      works: ({ text }) =>
        text.includes('ခဏနေဦး') ? { uses: tool('user_stops_work'), rests: 'the build', until: NEVER } : {},
    },
    { reads: [restsWith('ခဏနေဦး')] },
  )
  await writes('Write it')
  await ended(events)
  await writes('ခဏနေဦး')
  await ended(events, 2)
  expect(kinds(events).at(-1)).toBe('turn.paused')
  expect(await now()).toMatchObject({ status: 'paused', state: { is: 'paused' } })
  expect(roles()).toEqual(['works', 'works', 'reads'])
})

test('what they asked for during a review is still done when they end the work right after it, and nothing follows', async () => {
  const words = 'good, stop here'
  const { told, roles, runs, events, writes, now } = await world(
    {
      works: ({ text }) => ({ files: { [text.includes('footer') ? 'footer.txt' : 'a.txt']: 'x' } }),
      reviews: { until: NEVER },
    },
    {
      checks: ['true'],
      reads: [
        says('no', 'They ask for a footer.'),
        // As the check does it: what no agent has read yet they still want.
        ({ text }) => ({
          say: endsWith(words, { more: text.includes('so nothing of it is done: “Also add a footer”') }),
        }),
      ],
    },
  )
  await writes('Write it')
  await runs('reviews')
  await writes('Also add a footer')
  await runs('reads')
  await settled()
  await writes(words)
  await ended(events)
  expect(roles()).toEqual(['works', 'reviews', 'reads', 'reads', 'works'])
  expect(told.at(-1)?.text).toContain('Also add a footer')
  expect(kinds(events)).toEqual([
    ...['check.started', 'check passed', 'review.started', 'wrote', 'wrote', 'read', 'read', 'ENDED', 'turn.finished'],
  ])
  const left = ['its review was cut off', 'its changes are only in its branch', '2 files are not committed']
  expect(await now()).toMatchObject({ enough: { left }, state: { is: 'done', what: ENDED_HERE } })
})

test('what the check does not find in the words of the user changes nothing, and their agent reads them as always', async () => {
  const gates = [0, 1].map(() => gate())
  const words = 'The server stopped, start it again'
  let turn = 0
  const { told, roles, runs, events, writes, now } = await world(
    {
      works: ({ text }) => (text.includes('Write') ? { files: { [`${randomUUID()}.txt`]: 'x' } } : {}),
      reviews: () => ({ until: gates[turn]?.opened ?? NEVER }),
    },
    // A no, and no answer at all, like where the check could not be made: no doubt about their words.
    { reads: [says('no'), 'I think so.'] },
  )
  for (; turn < gates.length; turn++) {
    await writes('Write it')
    await runs('reviews', turn + 1)
    await writes(words)
    await runs('reads', turn + 1)
    await settled()
    expect(events.at(-1)?.event.type).toBe('message.added')
    gates[turn]?.open()
    await ended(events, turn + 1)
    expect(roles().slice(turn * 4)).toEqual(['works', 'reviews', 'reads', 'works'])
    expect(told.at(-1)?.text).toContain(words)
    expect((await now()).enough).toBeUndefined()
  }
  expect(kinds(events)).not.toContain('ENDED')
})

test('its agent says it with a tool, and is told what is left to do: nothing, or what they asked for with it', async () => {
  const { roles, events, writes, now } = await world(
    {
      works: ({ text }) => ({
        ...(text.includes('Write') ? { files: { [`${randomUUID()}.txt`]: 'x' } } : {}),
        ...(text.includes('review') ? { uses: tool('user_stops_work') } : {}),
      }),
    },
    {
      checks: ['true'],
      reads: [endsWith('no review of it', { more: true }), STOPS, says('no', 'They only thank.')],
      wants: [agreed('Write more')],
    },
  )
  await writes('Write it, and no review of it, please')
  await ended(events)
  expect(textOf(events)).toContain(ENDS_AFTER)
  expect(kinds(events)).toEqual(['ENDED', 'turn.finished'])
  expect(leftIn(events)).toEqual([
    [
      ...['what changed last was neither checked nor reviewed', 'its changes are only in its branch'],
      '1 file is not committed',
    ],
  ])

  // Said once more, about what stands there, it is one line and no second one.
  await writes(LIKES.replace('Review', 'review'))
  await ended(events, 2)
  expect(textOf(events)).toContain(ENDS_NOW)
  expect(kinds(events)).toEqual(['ENDED', 'turn.finished', 'turn.finished'])

  // An agent that says so without words of theirs changes nothing.
  await writes('Write more. Thanks for the review')
  await ended(events, 3)
  expect(textOf(events)).toContain(
    'Vecdo does not find in what the user wrote that the work here is to stop: They only thank.',
  )
  expect((await now()).enough).toBeUndefined()
  expect(roles()).toEqual(['works', 'reads', 'works', 'reads', 'works', 'reads', 'wants', 'reviews'])
})

const COLOUR = 'ask Which colour? | Red | Blue'

test('what they answer in words of their own ends the work as a message does, and what they only pick is just the answer', async () => {
  const words = 'အရောင် မလိုတော့ဘူး၊ ကြိုက်ပြီ ဒီမှာပဲ ရပ်တော့'
  const { told, roles, events, writes, answers, now } = await world(
    {
      works: ({ text }) => ({
        files: { [`${randomUUID()}.txt`]: 'x' },
        uses: text.includes('footer') ? [COLOUR, tool('user_stops_work')] : COLOUR,
      }),
    },
    { reads: [STOPS, STOPS] },
  )
  await writes('Write it')
  await answers('Red')
  await ended(events)
  expect(roles()).toEqual(['works', 'reviews'])

  // Its agent takes no notice of it, and Vecdo reads it before anything follows what that one did.
  await writes('Write more')
  await answers(words)
  await ended(events, 2)
  expect(roles().slice(2)).toEqual(['works', 'reads'])
  expect(told.at(-1)?.text).toContain(`[to this question of an agent: “Which colour?”] ${words}`)
  // So no review has begun.
  expect(kinds(events).slice(3)).toEqual(['ENDED', 'turn.finished'])
  expect(leftIn(events)[0]).toContain('what changed last was not reviewed')
  expect(await now()).toMatchObject({ enough: { left: expect.any(Array) }, state: { is: 'done', what: ENDED_HERE } })

  // Or that one says so itself, and is told that nothing is left to do.
  await writes('Now a footer')
  await answers(words)
  await ended(events, 3)
  expect(roles().slice(4)).toEqual(['works', 'reads'])
  expect(textOf(events)).toContain(ENDS_NOW)
  expect(leftIn(events)).toHaveLength(2)
})

test.each([
  ['ends', endsWith('ဒီမှာပဲ ရပ်တော့'), ['reads'], 'turn.finished'],
  ['rests', restsWith('ဒီမှာပဲ ရပ်တော့'), ['reads'], 'turn.paused'],
  // One more thing with it the agent that asked hears at once: it does that, and nobody looks at it again.
  ['ends after that', endsWith('ဒီမှာပဲ ရပ်တော့', { more: true }), ['reads'], 'turn.finished'],
])('an answer to an agent that fixes what a review found %s the work', async (how, reads, after, last) => {
  const { roles, runs, events, writes, answers, now } = await world(
    {
      works: { files: { 'a.txt': 'x' } },
      reviews: { say: FOUND },
      fixes: {
        ...{ files: { 'a.txt': 'y' }, uses: 'ask Shall I repair the old one too? | Yes | No' },
        ...(how === 'ends after that' ? {} : { until: NEVER }),
      },
    },
    { reads: [reads] },
  )
  await writes('Write it')
  await runs('fixes')
  await answers('မလုပ်နဲ့တော့၊ ဒီမှာပဲ ရပ်တော့')
  await ended(events)
  expect(roles().slice(0, 3)).toEqual(['works', 'reviews', 'fixes'])
  expect(
    roles()
      .slice(3)
      .filter((role) => role !== 'looks again'),
  ).toEqual(after)
  expect(events.at(-1)?.event.type).toBe(last)
  expect((await now()).state?.is).toBe(how === 'rests' ? 'paused' : 'done')
  const before = roles()
  await settled()
  expect(roles()).toEqual(before)
})

test('checks that go on failing are left as they are when they say so, in words of their own or with the button', async () => {
  const { roles, runs, events, writes, answers, now, restart } = await world(
    { works: () => ({ files: { [`${randomUUID()}.txt`]: 'x' } }) },
    { checks: ['false'], reads: [STOPS, says('no', 'They want it repaired.')], wants: [agreed('Write more')] },
  )
  const fails = /^The checks still fail after \d+ tries to fix them: check 1\. What now\?$/
  await writes('Write it')
  expect(await answers('ရပါတယ်၊ ဒီအတိုင်းပဲ ထားလိုက်၊ ဒီမှာပဲ ရပ်တော့')).toMatch(fails)
  await ended(events)
  // The work, three tries to fix it, and what reads their words. It ends as what they ended, not as a failure.
  expect(roles()).toEqual(['works', 'works', 'works', 'works', 'reads'])
  expect(kinds(events).slice(-2)).toEqual(['ENDED', 'turn.finished'])
  expect(leftIn(events).at(-1)?.[0]).toBe('“check 1” failed')

  // Words that want it repaired go to the agent as always. The button is a stop: nobody goes on but they themselves.
  await writes('Write more')
  await answers('Try a smaller change')
  expect(await answers(CHECKS_STOP)).toMatch(fails)
  await ended(events, 2)
  expect(roles().filter((role) => role === 'reads')).toHaveLength(2)
  expect(events.at(-1)?.event).toMatchObject({ type: 'turn.failed', reason: 'checks' })
  const before = roles()
  const stands = { enough: { now: true }, state: { is: 'paused' } }
  expect(await now()).toMatchObject(stands)
  await restart()
  await settled()
  expect(await now()).toMatchObject(stands)
  expect(roles()).toEqual(before)
  await writes(CONTINUE)
  await runs('works', before.filter((role) => role === 'works').length + 1)
  expect(await now()).not.toHaveProperty('enough')
})

test('the button ends it as their words do, once, and takes it back with what it had cancelled, and nothing begins', async () => {
  const when = new Date(Date.now() + 48 * 60 * 60_000).toISOString().slice(0, 10)
  const planned = tool('follow_up', { when, title: 'Look at the logs', task: 'cat README.md' })
  const { chatId, events, writes, now, press, begins, client } = await world(
    {
      works: ({ text }) => ({
        files: { [text === 'Plan it' ? 'later.txt' : 'a.txt']: 'x' },
        ...(text === 'Plan it' ? { uses: planned } : {}),
      }),
    },
    { checks: ['test -e later.txt || sleep 100'] },
  )
  const followUps = async () => (await client().request('followup.list', {})).map(({ status }) => status)
  // Taken back while the check still ends, nothing begins by that either. The chat has no word of it, but that it is open.
  await writes('Write it')
  await begins('check.started')
  const ends = [(await now()).lastTurn?.id ?? '']
  await Promise.all([client().request('chat.done', { chatIds: [chatId], ends }), press(false)])
  await ended(events)
  await settled()
  expect(kinds(events)).toEqual(['check.started', 'turn.finished'])
  expect(await now()).toMatchObject({ state: { is: 'problem', what: 'Its checks were cut off' } })
  expect(await now()).not.toHaveProperty('enough')

  await writes('Plan it')
  await ended(events, 2)
  expect(await followUps()).toEqual(['waiting'])
  const from = events.length
  expect(await press(true)).toMatchObject({ state: { is: 'done', what: MARKED_DONE } })
  await press(true)
  await vi.waitFor(() => expect(leftIn(events)).toHaveLength(1), PATIENTLY)
  expect(leftIn(events)).toEqual([
    [
      ...['its changes are only in its branch', '2 files are not committed'],
      'its follow-up “Look at the logs” is cancelled',
    ],
  ])
  expect(await followUps()).toEqual(['cancelled'])
  await press(false)
  await press(false)
  expect((await now()).enough).toBeUndefined()
  expect(await followUps()).toEqual(['waiting'])
  await settled()
  expect(kinds(events.slice(from))).toEqual(['ENDED', 'OPENED'])
})

test('it is still ended after a restart, also what was cut off by it', async () => {
  const { roles, runs, events, writes, now, press, restart } = await world({
    works: () => ({ files: { [`${randomUUID()}.txt`]: 'x' } }),
    reviews: { until: NEVER },
  })
  await writes('Write it')
  await runs('reviews')
  await restart()
  // The engine that ended cut the review off, and the next one would go on with it.
  await runs('reviews', 2)
  await press(true)
  await ended(events, 2)
  await vi.waitFor(() => expect(leftIn(events)).toHaveLength(1), PATIENTLY)
  const before = roles().length
  await restart()
  await settled()
  expect(roles()).toHaveLength(before)
  expect(await now()).toMatchObject({ enough: { left: expect.any(Array) }, state: { is: 'done', what: MARKED_DONE } })
})

test('what a restart cut off before its agent had read it ends the work once that goes on, and nothing follows', async () => {
  let runsOn = true
  const { told, roles, runs, events, writes, now, begins, restart } = await world(
    {
      works: () =>
        runsOn
          ? { files: { [`${randomUUID()}.txt`]: 'x' }, until: NEVER }
          : { uses: tool('user_stops_work'), say: 'I leave it as it is.' },
      reviews: {},
    },
    { reads: [STOPS] },
  )
  await writes('Write it')
  await runs('works')
  await writes(LIKES)
  await begins('message.added')
  runsOn = false
  await restart()
  await ended(events, 2)
  // Its agent got the words first, and what it said of them Vecdo found in them too.
  expect(told[1]?.text).toContain(LIKES)
  expect(textOf(events)).toContain(ENDS_NOW)
  await settled()
  expect(roles()).toEqual(['works', 'works', 'reads'])
  expect(leftIn(events)).toHaveLength(1)
  expect(await now()).toMatchObject({ enough: { left: expect.any(Array) }, state: { is: 'done', what: ENDED_HERE } })
})

test('"hold on" lets it rest: a question is only answered, "Resume all" and a restart leave it, and Resume goes on', async () => {
  const waits = 'ခဏနေဦး၊ ငါ အရင်ကြည့်ဦးမယ်'
  let hangs = true
  const { told, roles, runs, events, writes, now, restart, client, chatId } = await world(
    {
      works: ({ text }) => (text.includes('Write') ? { files: { [`${randomUUID()}.txt`]: 'x' } } : {}),
      reviews: () => (hangs ? { until: NEVER } : {}),
    },
    { reads: [restsWith('ခဏနေဦး')], wants: [says('no', 'They only ask.')] },
  )
  const resumes = (chatIds: string[] | null) => client().request('pause.resume', { id: randomUUID(), chatIds })
  await writes('Write it')
  await runs('reviews')
  await writes(waits)
  await ended(events)
  // These words have done what they should, so its agent does not take them for work once it goes on.
  expect(kinds(events)).toEqual(['review.started', 'wrote', 'read', 'turn.paused'])
  expect(events.at(-1)?.event).toMatchObject({ type: 'turn.paused', by: 'user', said: waits })
  expect((await now()).status).toBe('paused')

  // What they ask is answered, and it is paused as before.
  await writes('What did you write?')
  await ended(events, 2)
  expect(events.at(-1)?.event).toMatchObject({ type: 'turn.paused', by: 'user', still: 'paused' })
  expect(await now()).toMatchObject({ status: 'paused', answered: true, state: { is: 'paused' } })
  const all = ['works', 'reviews', 'reads', 'works', 'wants']
  expect(roles()).toEqual(all)

  // Nothing else lets it go on: not all of the rest, nor a new start of the engine.
  await client().request('pause.start', { id: randomUUID(), chatIds: null })
  expect(await resumes(null)).toMatchObject({ failed: [{ chatId, reason: 'own' }] })
  await restart()
  await settled()
  expect((await now()).status).toBe('paused')
  expect(roles()).toEqual(all)

  // Its name does, and then the review that was cut off runs.
  hangs = false
  expect(await resumes([chatId])).toMatchObject({ failed: [] })
  await vi.waitFor(async () => expect((await now()).status).toBe('finished'), PATIENTLY)
  expect(roles().slice(all.length)).toEqual(['works', 'reviews'])
  // What its agent hears: why it had stopped, that a question starts nothing, and then only that it goes on.
  const heard = told.flatMap(({ role, text }) => (role === 'works' ? [text] : []))
  expect(heard[1]).toContain(`because the user paused the task, with these words: “${waits}”`)
  expect(heard[1]).toContain('When this message only asks something, answer it, change nothing')
  expect(heard[2]).toBe(
    `(The user had paused the work here before your last turn, which only answered them.)\n\n${CONTINUE}`,
  )
  expect(await now()).not.toHaveProperty('enough')
})

test('work of which nobody can tell whether they want it to stop rests at a safe point, and they are asked once', async () => {
  let hangs = true
  const { roles, runs, events, writes, now, client, chatId, press } = await world(
    {
      works: ({ text }) => (text.includes('Write') ? { files: { [`${randomUUID()}.txt`]: 'x' } } : {}),
      reviews: () => (hangs ? { until: NEVER } : {}),
    },
    { reads: [says('unsure', 'It may be about the review alone.'), says('unsure')] },
  )
  await writes('Write it')
  await runs('reviews')
  await writes('ဒီ review ပြီးရင် ရပြီထင်တယ်')
  await ended(events)
  expect(kinds(events)).toEqual(['review.started', 'wrote', 'turn.paused'])
  const why = 'Vecdo is not sure whether you wanted it to stop: “ဒီ review ပြီးရင် ရပြီထင်တယ်”'
  const { goOn, state } = await now()
  expect([goOn?.why, state?.is, state?.detail]).toEqual([why, 'needs', why])
  // "Go on" resumes this one, as for any paused task, and all is as if nothing had been.
  hangs = false
  await client().request('pause.resume', { id: randomUUID(), chatIds: [chatId] })
  await vi.waitFor(async () => expect((await now()).status).toBe('finished'), PATIENTLY)
  expect(roles().slice(3)).toEqual(['works', 'reviews'])
  expect((await now()).goOn).toBeUndefined()

  // The other answer leaves it as it is, for good, and nobody asks again.
  hangs = true
  await writes('Write more')
  await runs('reviews', 3)
  await writes('ရပြီထင်တယ်')
  await ended(events, 3)
  const asked = (await now()).goOn
  expect(asked).toBeDefined()
  const { id } = await client().request('chat.enough', { id: chatId, on: true, asked: asked?.at ?? 0 })
  expect(id).toBe(chatId)
  expect(await now()).toMatchObject({ status: 'paused', state: { is: 'paused' } })
  expect((await now()).goOn).toBeUndefined()
  // Then they end it for good after all.
  await press(true)
  expect(await now()).toMatchObject({ enough: { left: expect.any(Array) }, state: { is: 'done', what: MARKED_DONE } })
})
