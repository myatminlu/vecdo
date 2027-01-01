import { randomUUID } from 'node:crypto'
import { type DeciderItem, type DeciderRun, type TaskState, type WaitsWhy, whatIsLeft } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { asksBefore, noteDecided, standing } from '../src/asks.ts'
import { LateAsks, lateAnswer, whyItWaits } from '../src/late-asks.ts'
import { begunIn } from '../src/reports.ts'
import type { TurnBy } from '../src/store.ts'
import type { TaskStates } from '../src/task-states.ts'
import { askedIn } from '../src/wakes.ts'
import { DAY, FINISHED, HOUR, MINUTE, says, setup } from './states-setup.ts'

// What a task asks at the end of its answer and nobody answers (late-asks.ts), straight in a database with a clock of the
// test. That the engine really goes on this way is in late-asks-engine.test.ts.

const COLOUR = { text: 'Which colour for the button?', options: ['Blue', 'Green'], recommended: 'Blue' }
const FONT = { text: 'Which font for the headings?', options: ['Inter', 'Serif'], recommended: 'Serif' }
const RELEASE = { text: 'Release version 2 now?', options: ['Yes', 'Not yet'], recommended: 'Yes' }
const phase = (n: number) => ({ text: `Go on with phase ${n}?`, options: ['Yes', 'No'], recommended: 'Yes' })

function lateWorld({ minutes = 15 as number | null, full = true } = {}) {
  const world = setup()
  const { store, clock, accountId } = world
  store.changeSettings({ fullPermission: full, answerAfter: minutes })
  /** With what the tasks went on, and what their agents were told. */
  const went: { chatId: string; text: string; asks: string[]; stays: string[]; minutes: number; pressed?: true }[] = []
  /** The engine that runs, which a restart replaces. */
  let engine: { late: LateAsks; states: TaskStates } | null = null
  store.onEvent((event) => engine?.late.heard(event))
  const begin = () => {
    engine?.late.close()
    const late: LateAsks = new LateAsks({
      ...{ store, stateOf: (chat) => states.of(chat), changed: () => states.lookSoon() },
      goOn: ({ chatId }, text, wentOn) => {
        const { asks, ...how } = wentOn
        went.push({ chatId, text, asks: asks.map(({ text, answer }) => `${text} ${answer}`), ...how })
        const params = { id: randomUUID(), chatId, accountId, model: 'opus', text }
        store.startTurn(params as never, [], 'vecdo', [], [], [], null, null, null, [], null, wentOn)
        return true
      },
    })
    const states = world.states({ late: (chat, log) => late.stands(chat, log) })
    engine = { late, states }
    late.begin()
    states.begin()
    onTestFinished(() => late.close())
  }
  begin()
  const now = () => {
    if (!engine) throw new Error('It has not begun')
    return engine
  }
  const stands = (chatId: string): TaskState => {
    const [chat] = now().states.withStates([store.getChat(chatId)])
    if (!chat?.state) throw new Error('It has no state')
    return chat.state
  }
  return {
    ...{ ...world, went, begin, stands },
    late: () => now().late,
    /** The clock goes on, and the engine looks each minute. */
    after: (minutes: number) => {
      for (let n = 0; n < minutes; n++) {
        clock.now += MINUTE
        now().states.tick()
        now().late.tick()
      }
    },
    /** In how many minutes a task goes on by itself. `null`: it waits for the user. */
    goesOnIn: (chatId: string) => {
      const { goesOn } = stands(chatId)
      return goesOn ? (goesOn.at - clock.now) / MINUTE : null
    },
    /** Why each thing that a task asks waits for the user, by its number. */
    whys: (chatId: string): Record<number, WaitsWhy> =>
      Object.fromEntries((stands(chatId).stays?.asks ?? []).map(({ ask, why }) => [ask, why])),
    /** Somebody else than the user lets the agent go on. */
    lets: (chatId: string, by: TurnBy) => {
      const params = { id: randomUUID(), chatId, accountId, model: 'opus', text: 'Go on' }
      store.startTurn(params as never, [], by)
    },
    /** What the agent does in the turn with which its task went on. */
    does: (chatId: string, ...events: Parameters<typeof store.append>[1][]) => {
      const turn = store.getChat(chatId).lastTurn
      if (turn?.status !== 'running') throw new Error('It does not work')
      clock.now += MINUTE
      for (const event of events) store.append(turn, event)
    },
    /** What the Decider says of what a turn asks at its end. `undefined`: it thinks. */
    thinks: ({ id, chatId }: { id: string; chatId: string }, items?: DeciderItem[]): DeciderRun => {
      const status = !items ? 'thinking' : items.some(({ leftToUser }) => leftToUser === null) ? 'decided' : 'advised'
      return store.addDeciderRun({
        ...{ id: randomUUID(), chatId, turnId: id, kind: 'next', decisionId: null, mode: 'on', status, trace: null },
        ...{ topic: null, answer: null, confidence: null, reason: null, leftToUser: null, items: items ?? null },
        ...{ council: null, merge: null, userAnswer: null, agreed: null, accountId, model: 'opus', decidedAt: null },
      })
    },
    /** What stands on the list of the user of a task, by the log of Vecdo Bot. */
    list: (chatId: string) => (standing(store, clock.now, chatId).get(chatId)?.stays ?? []).map(({ text }) => text),
  }
}

/** What the Decider says of one question, by its own words for it. It leaves it to the user as theirs, unless `more` says else. */
const decides = (ask: string, more: Partial<DeciderItem> = {}): DeciderItem => ({
  ...{ ask, topic: 'other', answer: 'Yes', confidence: 50, reason: '', evidence: [], user: null, agreed: null },
  ...{ leftToUser: 'You decide this.', point: ask, ...more },
})

test('goes on with what the agent recommends once nobody has answered in time, and says so before', () => {
  const { did, stands, goesOnIn, after, went, store, chat } = lateWorld()
  const { chatId, turn } = did('Shop', says([COLOUR]), FINISHED)
  const at = store.getChat(chatId).lastTurn?.endedAt ?? 0
  expect(stands(chatId)).toMatchObject({
    ...{ is: 'needs', waitsFor: 'answer', until: at + 15 * MINUTE, asks: { count: 1 } },
    goesOn: { at: at + 15 * MINUTE, turnId: turn.id, asks: [1] },
  })
  expect(whatIsLeft({ ...chat(chatId), state: stands(chatId) })?.text).toBe(COLOUR.text)
  after(14)
  expect([went, goesOnIn(chatId)]).toEqual([[], 1])
  after(1)
  expect(went).toEqual([{ chatId, text: expect.any(String), asks: [`${COLOUR.text} Blue`], stays: [], minutes: 15 }])
  // It works now, with words of Vecdo and none of the user.
  const started = store.startOf(store.getChat(chatId).lastTurn?.id ?? '')
  expect(started).toMatchObject({ byVecdo: true, wentOn: { asks: [{ text: COLOUR.text, answer: 'Blue' }], stays: [] } })
  expect(store.userWroteSince(chatId, at)).toBe(false)
  expect(stands(chatId).is).toBe('works')
  after(60)
  expect(went).toHaveLength(1)
})

test('what is only the user’s waits for them, while the task does all the rest', () => {
  const { did, stands, whys, after, went, does } = lateWorld()
  const { chatId, turn } = did('Shop', says([COLOUR, RELEASE, FONT]), FINISHED)
  expect(stands(chatId)).toMatchObject({ asks: { count: 3 }, goesOn: { asks: [1, 3] }, stays: { turnId: turn.id } })
  expect(whys(chatId)).toEqual({ 2: 'yours' })
  // So it needs them, and the first line of it is what waits: no time stands there as if nothing did.
  expect(stands(chatId)).toMatchObject({ is: 'needs', detail: RELEASE.text })
  expect(stands(chatId).until).toBeUndefined()
  after(15)
  const [it] = went
  expect(it).toMatchObject({ asks: [`${COLOUR.text} Blue`, `${FONT.text} Serif`], stays: [RELEASE.text] })
  expect(it?.text).toContain('they wrote nothing, and it is no permission')
  expect(it?.text).toContain(`1. ${COLOUR.text} → Blue\n2. ${FONT.text} → Serif`)
  expect(it?.text).toMatch(/This stays theirs[^\n]+\n\n- Release version 2 now\?/)
  // Its agent forgets to ask it again: it is not lost.
  does(chatId, says([]), FINISHED)
  expect(stands(chatId)).toMatchObject({ is: 'needs', asks: { count: 1 }, detail: RELEASE.text })
  expect(stands(chatId).goesOn).toBeUndefined()
  after(5 * 60)
  expect(went).toHaveLength(1)
})

test.each<[string, object, WaitsWhy?]>([
  ['nothing is recommended', { text: 'Which colour?', options: ['Blue', 'Green'] }, 'open'],
  ['what is recommended is no choice', { text: 'Which one?', options: ['A', 'B'], recommended: 'C' }, 'open'],
  ['they want to choose it themselves', { ...COLOUR, theirs: true }, 'choose'],
  ['they have to do something', { text: 'Allow the dialog', waits: true }, 'hands'],
  ['they have to sign in', { text: 'Sign in to Figma', signIn: 'Figma' }, 'hands'],
  ['money without a choice', { text: 'How much may it cost?', options: ['$5', '$10'] }],
  ['money', { text: 'Buy the bigger plan?', options: ['Yes', 'No'], recommended: 'Yes' }],
  ['production', { text: 'Deploy it to production?', options: ['Yes', 'No'], recommended: 'No' }],
  ['a merge', { text: 'Merge #12?', options: ['Yes', 'No'], recommended: 'Yes' }],
  ['a merge as the choice', { text: 'What now?', options: ['Merge it', 'Leave it'], recommended: 'Merge it' }],
  ['what is deleted', { text: 'Delete the old folder?', options: ['Yes', 'No'], recommended: 'Yes' }],
  ['what reaches people', { text: 'Send it to the testers?', options: ['Yes', 'No'], recommended: 'Yes' }],
  ['a post', { text: 'Which day?', options: ['Post it on Friday', 'Monday'], recommended: 'Post it on Friday' }],
  ['what cannot be undone', { text: 'It cannot be undone. Go on?', options: ['Yes', 'No'], recommended: 'Yes' }],
  ['Burmese: delete', { text: 'ဖိုင်ဟောင်းတွေ ဖျက်မလား', options: ['ဖျက်', 'ထား'], recommended: 'ဖျက်' }],
  ['Burmese: money', { text: 'plan အကြီး ဝယ်မလား', options: ['ဝယ်', 'မဝယ်'], recommended: 'ဝယ်' }],
  ['Burmese: a message to people', { text: 'သူတို့ကို စာပို့မလား', options: ['ပို့', 'မပို့'], recommended: 'ပို့' }],
  ['letters that nobody sees in a word', { text: 'mer\u200bge #12?', options: ['Yes', 'No'], recommended: 'Yes' }],
  ['what is gone with all that is in it', { ...COLOUR, text: 'Clear out the old files?' }],
])('waits for the user and says why: %s', (_, ask, why = 'yours') => {
  const { did, stands, whys, after, went } = lateWorld()
  const { chatId } = did('Shop', says([ask]), FINISHED)
  expect(stands(chatId)).toMatchObject({ is: 'needs', asks: { count: 1 } })
  expect([stands(chatId).goesOn, whys(chatId)]).toEqual([undefined, { 1: why }])
  after(3 * 60)
  expect(went).toEqual([])
})

test.each([
  ['Which runner for the tests?', ['Vitest', 'Jest'], 'Vitest'],
  ['What about the old files?', ['Keep them', 'Delete them'], 'Keep them'],
  ['Where does the Send button go?', ['Left', 'Right'], 'Right'],
  ['Should I open a pull request?', ['Yes', 'No'], 'Yes'],
  ['ခလုတ်အရောင် ဘာထားမလဲ', ['အပြာ', 'အစိမ်း'], 'အပြာ'],
  ['နောက်အဆင့် ဆက်လုပ်မလား', ['ဆက်လုပ်', 'ရပ်'], 'ဆက်လုပ်'],
])('goes on: %s', (text, options, recommended) => {
  expect(lateAnswer({ text, options, recommended, signIn: null })).toBe(recommended)
})

const yesTo = (text: string) => whyItWaits({ text, options: ['Yes', 'No'], recommended: 'Yes', signIn: null })

test.each([
  ...['Remove the old uploads folder?', 'Clear out the old files?', 'Empty the trash?', 'Drop the branch?'],
  ...['Uninstall the app?', 'Discard the changes?', 'Should the folder be removed?', 'Clean up the branches?'],
  ...[
    'Reset the branch to main?',
    'Get rid of these accounts?',
    'Throw away the stash?',
    'Drop all rows and start again?',
  ],
  ...['ဖိုင်ဟောင်းတွေ ရှင်းမလား', 'folder ဟောင်းကို ဖယ်ရှားမလား', 'ပုံဟောင်းတွေ လွှင့်ပစ်မလား'],
])('what is removed with all that is in it waits for the user: %s', (text) => {
  expect(yesTo(text)).toBe('yours')
})

test.each([
  ...[
    'Remove the unused import?',
    'Remove the old button from the header?',
    'Clear the cache?',
    'Reset the zoom to 100%?',
  ],
  ...['Which empty state for the file list?', 'Should the drop zone take files?', 'Is the file list clear enough?'],
  ...['ဒီပြဿနာကို ဘယ်လို ဖြေရှင်းမလဲ', 'ခလုတ်ကို ဖြုတ်မလား', 'ဖိုင်စာရင်းကို ရှင်းပြမလား'],
])('a word that only sounds like that holds nothing up: %s', (text) => {
  expect(yesTo(text)).toBeNull()
})

test('nothing that was asked before it was turned on goes on, also once it is turned on again', () => {
  const { did, turn, store, after, went, goesOnIn, whys } = lateWorld({ minutes: null })
  const old = did('Old', says([COLOUR, RELEASE]), FINISHED)
  store.changeSettings({ answerAfter: 15 })
  after(60)
  // Nor does it say why it waits: nothing there went on without them.
  expect([went, goesOnIn(old.chatId), whys(old.chatId)]).toEqual([[], null, {}])
  const later = did('New', says([COLOUR]), FINISHED)
  after(3)
  expect(goesOnIn(later.chatId)).toBe(12)
  store.changeSettings({ fullPermission: false })
  after(1)
  store.changeSettings({ fullPermission: true })
  after(60)
  expect([went, goesOnIn(later.chatId)]).toEqual([[], null])
  // Its next answer does.
  turn(later.chatId, says([FONT]), FINISHED)
  after(15)
  expect(went.map(({ chatId }) => chatId)).toEqual([later.chatId])
})

test('waits when the user wants it to, for that answer', () => {
  const { did, turn, late, begin, after, went, goesOnIn, stands, whys } = lateWorld()
  const { chatId, turn: first } = did('Shop', says([COLOUR, RELEASE]), FINISHED)
  late().wait({ chatId, turnId: randomUUID() })
  expect(goesOnIn(chatId)).toBe(15)
  late().wait({ chatId, turnId: first.id })
  expect([goesOnIn(chatId), stands(chatId).is]).toEqual([null, 'needs'])
  after(DAY / MINUTE)
  // Also after a restart, and each device says so.
  begin()
  after(60)
  expect([went, whys(chatId)]).toEqual([[], { 1: 'said', 2: 'yours' }])
  turn(chatId, says([FONT]), FINISHED)
  expect(goesOnIn(chatId)).toBe(15)
})

test('what the user presses last counts, also on a device that did not know yet that it waits', () => {
  const { did, late, went } = lateWorld()
  const { chatId, turn } = did('Shop', says([COLOUR]), FINISHED)
  late().wait({ chatId, turnId: turn.id })
  late().goOn({ chatId, turnId: turn.id })
  expect(went).toMatchObject([{ asks: [`${COLOUR.text} Blue`], pressed: true }])
})

test('goes on at once when the user does not want to wait for the time, once and with nothing more', () => {
  const { did, does, late, after, went, stands } = lateWorld()
  const { chatId, turn } = did('Shop', says([COLOUR, RELEASE]), FINISHED)
  late().goOn({ chatId, turnId: randomUUID() })
  expect(went).toEqual([])
  for (const _ of [1, 2]) late().goOn({ chatId, turnId: turn.id })
  expect(went).toMatchObject([{ asks: [`${COLOUR.text} Blue`], stays: [RELEASE.text], pressed: true }])
  // The agent hears that it is no answer of theirs, and no permission.
  expect(went[0]?.text).toContain('they wrote nothing, and it is no permission. They did not answer')
  expect(went[0]?.text).toContain(`- ${RELEASE.text}`)
  // What waits for the user is not hurried by it.
  does(chatId, says([RELEASE]), FINISHED)
  expect(stands(chatId).goesOn).toBeUndefined()
  late().goOn({ chatId, turnId: stands(chatId).goesOn?.turnId ?? randomUUID() })
  after(60)
  expect(went).toHaveLength(1)
})

test('counts anew how often it goes on alone once the user let it go on themselves', () => {
  const { did, does, late, store, after, went, goesOnIn } = lateWorld()
  const { chatId } = did('Shop', says([phase(1)]), FINISHED)
  for (const n of [2, 3, 4, 5]) {
    after(15)
    does(chatId, says([phase(n)]), FINISHED)
  }
  late().goOn({ chatId, turnId: store.getChat(chatId).lastTurn?.id ?? '' })
  expect(went.map(({ pressed }) => pressed === true)).toEqual([false, false, false, false, true])
  does(chatId, says([phase(6)]), FINISHED)
  expect(goesOnIn(chatId)).toBe(15)
  // Also then not twice with the same.
  after(15)
  does(chatId, says([phase(5)]), FINISHED)
  expect(goesOnIn(chatId)).toBeNull()
})

test('nobody who reads the task takes it for words of the user', () => {
  const { did, after, store } = lateWorld()
  const { chatId, turn } = did('Shop', says([COLOUR]), FINISHED)
  after(15)
  const later = store.getChat(chatId).lastTurn
  if (!later) throw new Error('It did not go on')
  expect(later.id).not.toBe(turn.id)
  expect(begunIn(store.readTurn(later.id))).toBe('Vecdo, because nobody answered in time, not the user')
  expect(askedIn(store, later)).toMatchObject({ turn: { id: turn.id }, begun: 'wentOn' })
})

test('does not go on with an answer whose changes the user has undone, nor where they wrote meanwhile', () => {
  const { did, turn, store, after, went } = lateWorld()
  const undone = did('Undone', says([COLOUR]), FINISHED)
  store.append(undone.turn, { type: 'turn.undone' })
  const wrote = did('Wrote', says([COLOUR]), FINISHED)
  turn(wrote.chatId, says([]), FINISHED)
  after(60)
  expect(went).toEqual([])
})

test('only where agents ask nobody, and never in what Vecdo Bot leads or only reports', () => {
  const { store, clock, accountId, project, task, turn, handOver, after, went, goesOnIn } = lateWorld()
  const asks = project('asks')
  store.setFullPermission(asks, false)
  const first = task('Asks first', { projectId: asks })
  const [own, put, reports] = [task('Own'), task('Put away'), task('Reports')]
  const { id } = store.saveAutomation({
    ...{ id: randomUUID(), projectId: asks, name: 'Nightly', prompt: 'Look', accountId, model: 'opus', branch: null },
    ...{ schedule: { days: [1], times: ['09:00'] }, mode: 'report' },
  } as never)
  store.markRun(reports.workspaceId, id)
  for (const { chatId } of [first, own, put, reports]) turn(chatId, says([COLOUR]), FINISHED)
  expect([first, reports, own].map(({ chatId }) => goesOnIn(chatId) !== null)).toEqual([false, false, true])
  store.archiveWorkspace(put.workspaceId, clock.now)
  // What was asked while the user led it stays theirs once they take it back.
  handOver()
  expect(goesOnIn(own.chatId)).toBeNull()
  after(3)
  store.setEverything(null)
  store.switchBot(false, false)
  after(60)
  expect([went, goesOnIn(own.chatId)]).toEqual([[], null])
})

test('waits while everything is paused, and leaves time to answer once it goes on', () => {
  const { did, store, clock, after, went, goesOnIn, stands } = lateWorld()
  const { chatId } = did('Shop', says([COLOUR]), FINISHED)
  store.setPause({ all: clock.now, pausing: {} })
  after(60)
  expect([went, goesOnIn(chatId), stands(chatId).is]).toEqual([[], null, 'needs'])
  store.setPause({ all: null, pausing: {} })
  expect(goesOnIn(chatId)).toBe(5)
  after(4)
  expect(went).toEqual([])
  after(1)
  expect(went).toHaveLength(1)
})

test('leaves time to answer when the computer wakes up, the engine begins anew or the time is set', () => {
  const { did, begin, store, clock, after, went, goesOnIn, late } = lateWorld({ minutes: 60 })
  const { chatId } = did('Shop', says([COLOUR]), FINISHED)
  clock.now += 9 * HOUR
  late().tick()
  expect([went, goesOnIn(chatId)]).toEqual([[], 5])
  clock.now += 9 * HOUR
  begin()
  late().tick()
  expect([went, goesOnIn(chatId)]).toEqual([[], 5])
  after(4)
  store.changeSettings({ answerAfter: 2 })
  expect(goesOnIn(chatId)).toBe(2)
  after(2)
  expect(went).toMatchObject([{ minutes: 18 * 60 + 6 }])
})

test('goes on once with the same question, and five times in a row', () => {
  const { did, does, turn, after, went, goesOnIn, whys } = lateWorld()
  const { chatId } = did('Shop', says([COLOUR]), FINISHED)
  after(15)
  does(chatId, says([{ ...COLOUR, text: 'Which colour for the button ?' }, FONT]), FINISHED)
  expect(whys(chatId)).toEqual({ 1: 'again' })
  after(15)
  expect(went.map(({ asks }) => asks)).toEqual([[`${COLOUR.text} Blue`], [`${FONT.text} Serif`]])
  expect(went[1]?.stays).toEqual(['Which colour for the button ?'])
  for (const n of [3, 4, 5, 6]) {
    does(chatId, says([phase(n)]), FINISHED)
    after(15)
  }
  expect([went.length, goesOnIn(chatId), whys(chatId)]).toEqual([5, null, { 1: 'often' }])
  // A word of the user, and it does again, also with what it went on with before.
  turn(chatId, says([COLOUR]), FINISHED)
  after(15)
  expect(went).toHaveLength(6)
})

test('what the Decider left to the user as theirs waits, and what it was only not sure of does not', () => {
  const { did, thinks, after, went, stands, whys, clock } = lateWorld()
  const { chatId, turn } = did('Shop', says([COLOUR, FONT]), FINISHED)
  const unsure = decides(FONT.text, { unsure: true })
  thinks(turn, [decides(COLOUR.text), unsure])
  expect([stands(chatId).goesOn?.asks, whys(chatId)]).toEqual([[2], { 1: 'decider' }])
  clock.now += 1
  // It names something that is none of these questions: nobody can tell which one it means.
  thinks(turn, [decides('Something else'), unsure])
  expect(stands(chatId).goesOn).toBeUndefined()
  after(60)
  expect(went).toEqual([])
})

test('what the Decider answered with "not now" is not done after a while all the same', () => {
  const { did, thinks, after, went, whys } = lateWorld()
  const { chatId, turn } = did('Shop', says([COLOUR, FONT]), FINISHED)
  // What it answered besides, and what it found in the answer that is none of these questions, holds nothing up.
  const later = { leftToUser: null, answer: 'Not in this round' }
  thinks(turn, [decides(COLOUR.text, later), decides('Tidy the tests one day', { ...later, point: null })])
  expect(whys(chatId)).toEqual({ 1: 'later' })
  after(15)
  expect(went).toMatchObject([{ asks: [`${FONT.text} Serif`], stays: [COLOUR.text] }])
})

test('what the Decider answered in this work is not taken again without the user, and its turns count with these', () => {
  const { did, does, lets, thinks, store, after, went, whys, goesOnIn } = lateWorld()
  const { chatId, turn } = did('Shop', says([COLOUR]), FINISHED)
  /** It answers all of it, and its agent goes on with that. */
  const answers = (n: number) => {
    const last = store.getChat(chatId).lastTurn
    if (!last) throw new Error('It has no turn')
    thinks(last, [decides(n === 0 ? COLOUR.text : phase(n).text, { leftToUser: null })])
    lets(chatId, 'decider')
  }
  answers(0)
  does(chatId, says([{ ...COLOUR, text: 'Which colour for the button ?' }, phase(1)]), FINISHED)
  expect(whys(chatId)).toEqual({ 1: 'again' })
  expect(store.getChat(chatId).lastTurn?.id).not.toBe(turn.id)
  for (const n of [1, 2, 3, 4, 5]) {
    answers(n)
    does(chatId, says([phase(n + 1)]), FINISHED)
  }
  // Six of its turns by now, and four that went on because nobody answered.
  for (const n of [7, 8, 9]) {
    after(15)
    does(chatId, says([phase(n)]), FINISHED)
  }
  expect([went.length, goesOnIn(chatId)]).toEqual([3, 15])
  after(15)
  does(chatId, says([phase(10)]), FINISHED)
  expect([went.length, goesOnIn(chatId), whys(chatId)]).toEqual([4, null, { 1: 'often' }])
})

test('the user has five minutes once it stands there, however long somebody else looked at it first', () => {
  const { did, thinks, store, after, went, goesOnIn, stands } = lateWorld()
  const { chatId, turn } = did('Shop', says([COLOUR]), FINISHED)
  const run = thinks(turn)
  after(13)
  expect(stands(chatId)).toMatchObject({ is: 'watches', waitsFor: 'decider' })
  store.changeDeciderRun(run.id, { status: 'advised', items: [decides(COLOUR.text, { unsure: true })] })
  expect([stands(chatId).is, goesOnIn(chatId)]).toEqual(['needs', 5])
  after(4)
  expect([went, goesOnIn(chatId)]).toEqual([[], 1])
  after(1)
  expect(went).toMatchObject([{ minutes: 18 }])
})

test('what waited for a while says so for five minutes before it goes on', () => {
  const { did, store, accountId, clock, after, went, whys, goesOnIn } = lateWorld()
  const { chatId } = did('Shop', says([COLOUR]), FINISHED)
  store.pauseAccount(accountId, { from: clock.now, until: null })
  after(60)
  expect(whys(chatId)).toEqual({ 1: 'account' })
  store.pauseAccount(accountId, null)
  expect(goesOnIn(chatId)).toBe(5)
  after(4)
  expect(went).toEqual([])
  after(1)
  expect(went).toHaveLength(1)
})

test('what is answered or goes on later leaves the list of the user, and never what is only theirs', () => {
  const { did, does, lets, turn, store, after, went, list } = lateWorld()
  const open = (text: string) => ({ text, options: ['One', 'Two'], recommended: null, signIn: null })
  const [ORDER, PLACE, SIZE] = [open('In which order?'), open('In which place?'), open('In which size?')]
  const { chatId } = did('Shop', says([COLOUR, ORDER, PLACE, SIZE, RELEASE]), FINISHED)
  after(15)
  const [order, place, size] = [ORDER, PLACE, SIZE].map(({ text }) => `${text} (One · Two)`)
  const release = `${RELEASE.text} (Yes · Not yet)`
  expect(list(chatId)).toEqual([order, place, size, release])
  // The Decider answers two of them, one of which is never its own.
  noteDecided(store, chatId, [PLACE, { ...RELEASE, signIn: null }])
  expect(list(chatId)).toEqual([order, size, release])
  // Its agent asks the rest again, and its main chat writes to it: that answers what an agent may answer.
  does(chatId, says([SIZE, RELEASE]), FINISHED)
  asksBefore(store, store.getChat(chatId), 'task')()
  expect(list(chatId)).toEqual([order, release])
  // With a recommendation it goes on now.
  lets(chatId, 'task')
  does(chatId, says([{ ...ORDER, recommended: 'Two' }, RELEASE]), FINISHED)
  after(15)
  expect([went.at(-1)?.asks, list(chatId)]).toEqual([[`${ORDER.text} Two`], [release]])
  const said = store.listBotLog(10, { kinds: ['settled'], chatId }).map(({ text }) => text)
  expect(said.toReversed()).toEqual([
    `By the Decider: ${place}`,
    `In a message of another task: ${size}`,
    `Nobody had answered in time, so its task went on with what is recommended: ${order}`,
  ])
  // Once they write there, nothing of it is open.
  does(chatId, FINISHED)
  turn(chatId, says([FONT]), FINISHED)
  expect(list(chatId)).toEqual([])
})

test('promises nothing where its account cannot go on', () => {
  const { did, store, accountId, clock, after, went, goesOnIn, whys } = lateWorld()
  const { chatId } = did('Shop', says([COLOUR]), FINISHED)
  store.pauseAccount(accountId, { from: clock.now, until: null } as never)
  expect([goesOnIn(chatId), whys(chatId)]).toEqual([null, { 1: 'account' }])
  after(60)
  expect(went).toEqual([])
})
