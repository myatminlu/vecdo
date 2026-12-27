// @vitest-environment jsdom
import { RequestError, type VoiceAction, type VoiceHere } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Place } from '../src/renderer/voice/talk-control.ts'
import { app, box, engine, microphone, player, voice } from './voice-setup.ts'

// Talk in the window, without a microphone, a loudspeaker, an engine or Google: what the user sees of it, and what the
// engine hears of the user.

const HERE: VoiceHere = {
  ...{ workspaceId: crypto.randomUUID(), projectId: crypto.randomUUID() },
  start: { accountId: crypto.randomUUID(), model: 'claude-opus-5-6', effort: null },
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

/** Lets everything happen that waits for nothing. */
const settle = () => vi.advanceTimersByTimeAsync(0)

const action = (changes: Partial<VoiceAction> = {}): VoiceAction => ({
  ...{ id: 'one', what: 'message', task: 'Login page', workspaceId: crypto.randomUUID(), project: 'shop' },
  ...{ question: null, words: 'Fix the button', state: 'asks', wait: null, why: null, ...changes },
})

/** A place on the screen, as long as it is there. */
function place() {
  const element = document.createElement('section')
  const field = element.appendChild(document.createElement('textarea'))
  document.body.append(element)
  const made: Place = { element: () => element }
  return { made, element, focus: () => field.focus() }
}

/** A window in which the user talks already. */
async function talking({ hint = '1234' as string | null, refuse = {} as Record<string, Error> } = {}) {
  const [here, mic, speaker, openTask] = [engine(refuse), microphone(), player(), vi.fn()]
  const control = voice(app({ hint }), mic.open, { speaker, openTask })
  const stop = control.use(here.client)
  control.talk.at(HERE)
  control.talk.toggle()
  await settle()
  const now = () => control.talk.state().talk
  return { control, talk: control.talk, now, engine: here, mic, speaker, openTask, stop }
}

test('the user hears the voice and sees the last things that were said, in their order', async () => {
  const { talk, now, engine, mic, speaker } = await talking()
  // Google may take a moment. What is said meanwhile goes to the engine, which keeps it.
  expect(now()).toMatchObject({ phase: 'connecting', muted: false, lines: [], act: null, problem: null })
  expect(engine.of('voice.start')).toMatchObject([{ kind: 'talk', here: HERE }])
  mic.hears('AAAA')
  expect(engine.of('voice.sound')).toMatchObject([{ data: 'AAAA' }])
  engine.says({ kind: 'ready' })
  expect(now()?.phase).toBe('listening')
  engine.says({ kind: 'said', n: 1, who: 'voice', text: 'Invoice PDF' })
  engine.says({ kind: 'sound', data: 'BBBB' })
  expect(speaker.play).toHaveBeenCalledWith('BBBB')
  // Google writes down what the user said only after the voice has begun.
  engine.says({ kind: 'said', n: 0, who: 'user', text: 'Invoice PDF ဘယ်ရောက်ပြီလဲ' })
  engine.says({ kind: 'said', n: 1, who: 'voice', text: 'Invoice PDF ပြီးပါပြီ။' })
  expect(now()?.lines).toEqual([
    { n: 0, who: 'user', text: 'Invoice PDF ဘယ်ရောက်ပြီလဲ' },
    { n: 1, who: 'voice', text: 'Invoice PDF ပြီးပါပြီ။' },
  ])
  engine.says({ kind: 'said', n: 2, who: 'user', text: 'ဟုတ်ပြီ' })
  engine.says({ kind: 'said', n: 3, who: 'voice', text: '…' })
  expect(now()?.lines.map(({ n }) => n)).toEqual([1, 2, 3])
  engine.says({ kind: 'hush' })
  expect(speaker.hush).toHaveBeenCalled()

  talk.toggle()
  expect(mic.close).toHaveBeenCalled()
  expect(speaker.close).toHaveBeenCalled()
  expect(engine.methods().at(-1)).toBe('voice.done')
  expect(now()).toBeNull()
  // Nothing that comes after its end is played or shown.
  engine.says({ kind: 'said', n: 4, who: 'user', text: 'late' })
  engine.says({ kind: 'sound', data: 'CCCC' })
  expect(now()).toBeNull()
  expect(speaker.play).toHaveBeenCalledTimes(1)
})

test('"this task" is the one on the screen, also after the user went to another', async () => {
  const { talk, engine, openTask } = await talking()
  const other = { ...HERE, workspaceId: crypto.randomUUID() }
  talk.at(other)
  expect(engine.of('voice.here')).toEqual([{ id: engine.of('voice.start')[0]?.id, here: other }])
  engine.says({ kind: 'open', workspaceId: 'the-task' })
  expect(openTask).toHaveBeenCalledWith('the-task')
  talk.end()
  talk.at(HERE)
  expect(engine.of('voice.here')).toHaveLength(1)
  talk.toggle()
  await settle()
  expect(engine.of('voice.start').at(-1)).toMatchObject({ here: HERE })
})

test('what the user presses while another task comes to the screen by itself reaches nothing', async () => {
  const { engine, openTask } = await talking()
  const allow = document.body.appendChild(document.createElement('button'))
  const pressed = vi.fn()
  for (const press of ['pointerdown', 'click', 'keydown']) allow.addEventListener(press, pressed)
  // The browser counts the clicks at one place, and none for a click that comes of the keys.
  const press = (type: string, detail = type === 'click' ? 1 : 0) =>
    allow.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail })) &&
    pressed.mock.calls.length > 0
  const key = (name: string) =>
    allow.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
  engine.says({ kind: 'open', workspaceId: 'asks-for-a-permission' })
  expect(openTask).toHaveBeenCalledWith('asks-for-a-permission')
  expect(press('pointerdown') || press('click')).toBe(false)
  expect([key('Enter'), key(' ')]).toEqual([false, false])
  expect(pressed).not.toHaveBeenCalled()
  // What the user writes goes on.
  expect(key('a')).toBe(true)
  pressed.mockClear()
  // The click of a press that began in that time is of the same press.
  await vi.advanceTimersByTimeAsync(400)
  press('pointerdown')
  await vi.advanceTimersByTimeAsync(200)
  press('click')
  expect(pressed).not.toHaveBeenCalled()
  // The one of the keys is not.
  key('Enter')
  press('click', 0)
  expect(pressed).toHaveBeenCalledTimes(2)
  pressed.mockClear()
  press('pointerdown')
  press('click')
  key('Enter')
  expect(pressed).toHaveBeenCalledTimes(3)
  // The one that is on the screen already changes nothing there.
  engine.says({ kind: 'open', workspaceId: HERE.workspaceId ?? '' })
  press('click')
  expect(pressed).toHaveBeenCalledTimes(4)
  // A program that presses for the user may give no time, which is not one of long ago.
  const timeless = new MouseEvent('click', { bubbles: true, cancelable: true })
  Object.defineProperty(timeless, 'timeStamp', { value: 0 })
  allow.dispatchEvent(timeless)
  expect(pressed).toHaveBeenCalledTimes(5)
})

test('a task that takes long to come to the screen takes no press either until the user could see it', async () => {
  const { talk, engine } = await talking()
  const button = document.body.appendChild(document.createElement('button'))
  const pressed = vi.fn()
  button.addEventListener('click', pressed)
  const press = () => {
    for (const type of ['pointerdown', 'click'])
      button.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: type === 'click' ? 1 : 0 }))
    return pressed.mock.calls.length
  }
  engine.says({ kind: 'open', workspaceId: 'long' })
  await vi.advanceTimersByTimeAsync(600)
  // The one from before is still there, and this is for it, as is what the user chooses there.
  expect(press()).toBe(1)
  talk.at({ ...HERE, start: null })
  talk.at({ ...HERE, workspaceId: 'long' })
  expect(press()).toBe(1)
  await vi.advanceTimersByTimeAsync(450)
  // What the user chose there meanwhile, like another model, brings nothing else to the screen.
  talk.at({ ...HERE, workspaceId: 'long', start: null })
  expect(press()).toBe(1)
  await vi.advanceTimersByTimeAsync(100)
  expect(press()).toBe(2)
  // Where the user goes themselves they press at once, also when Talk had opened something that never came.
  engine.says({ kind: 'open', workspaceId: 'gone' })
  await vi.advanceTimersByTimeAsync(600)
  talk.at(HERE)
  expect(press()).toBe(3)
  talk.at({ ...HERE, workspaceId: 'gone' })
  expect(press()).toBe(4)
  // So it is on a page without a task, where they may write at once.
  talk.at({ ...HERE, workspaceId: null })
  expect(press()).toBe(5)
  expect(button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))).toBe(true)
})

test('a press that the user holds while another task comes to the screen is for the one before', async () => {
  const { talk, engine } = await talking()
  const stop = document.body.appendChild(document.createElement('button'))
  const pressed = vi.fn()
  stop.addEventListener('click', pressed)
  const tell = (type: string, detail = 0) =>
    stop.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail }))
  // Longer than what an earlier test may have left of its time. What the user pressed before that says nothing.
  await vi.advanceTimersByTimeAsync(60_000)
  tell('pointerdown')
  tell('click', 1)
  expect(pressed).toHaveBeenCalledTimes(1)
  tell('pointerdown')
  engine.says({ kind: 'open', workspaceId: 'other' })
  talk.at({ ...HERE, workspaceId: 'other' })
  await vi.advanceTimersByTimeAsync(2_000)
  tell('click', 1)
  expect(pressed).toHaveBeenCalledTimes(1)
  tell('pointerdown')
  tell('click', 1)
  expect(pressed).toHaveBeenCalledTimes(2)
})

test('what it wants to do shows until something came of it, and that for a while', async () => {
  const { talk, now, engine } = await talking()
  engine.says({ kind: 'action', action: action() })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(now()?.act).toMatchObject({ action: { state: 'asks', wait: null }, others: 0 })
  talk.answer('one', 'seen')
  expect(engine.of('voice.answer')).toEqual([{ id: engine.of('voice.start')[0]?.id, actionId: 'one', say: 'seen' }])
  engine.says({ kind: 'action', action: action({ wait: 5 }) })
  expect(now()?.act).toMatchObject({ action: { wait: 5 }, at: Date.now() })
  engine.says({ kind: 'action', action: action({ state: 'doing' }) })
  engine.says({ kind: 'action', action: action({ state: 'done' }) })
  await vi.advanceTimersByTimeAsync(3_900)
  expect(now()?.act?.action.state).toBe('done')
  await vi.advanceTimersByTimeAsync(200)
  expect(now()).toMatchObject({ act: null })

  // What waited behind it, and was never on the screen, went with it.
  engine.says({ kind: 'action', action: action({ id: 'two' }) })
  engine.says({ kind: 'action', action: action({ id: 'two', state: 'cancelled' }) })
  engine.says({ kind: 'action', action: action({ id: 'three', state: 'cancelled' }) })
  expect(now()?.act).toMatchObject({ action: { id: 'two', state: 'cancelled' }, others: 1 })
  // The next one does not wait until that has gone.
  engine.says({ kind: 'action', action: action({ id: 'four' }) })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(now()?.act).toMatchObject({ action: { id: 'four' }, others: 0 })
  // What did not work is there for longer.
  engine.says({ kind: 'action', action: action({ id: 'four', state: 'failed', why: 'It is archived.' }) })
  await vi.advanceTimersByTimeAsync(11_000)
  expect(now()?.act?.action.why).toBe('It is archived.')
  await vi.advanceTimersByTimeAsync(1_100)
  expect(now()?.act).toBeNull()
})

test('after the end the user still sees what came of what was on the screen', async () => {
  const first = await talking()
  first.engine.says({ kind: 'action', action: action({ state: 'doing' }) })
  first.talk.end()
  expect(first.now()).toMatchObject({ phase: 'over', act: { action: { state: 'doing' } } })
  first.engine.says({ kind: 'ended', why: 'done' })
  first.engine.says({ kind: 'action', action: action({ state: 'done' }) })
  expect(first.now()?.act?.action.state).toBe('done')
  // It hears no answers any more.
  first.talk.answer('one', 'yes')
  expect(first.engine.of('voice.answer')).toEqual([])
  await vi.advanceTimersByTimeAsync(4_100)
  expect(first.now()).toBeNull()

  // What did not work stays then until the user has read it.
  const second = await talking()
  second.engine.says({ kind: 'action', action: action({ state: 'doing' }) })
  second.engine.says({ kind: 'ended', why: 'spent' })
  second.engine.says({ kind: 'action', action: action({ state: 'failed', why: 'It is paused.' }) })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(second.now()).toMatchObject({
    ...{ phase: 'over', act: { action: { why: 'It is paused.' } } },
    problem: { text: 'The minutes that you allow in a day are used up.' },
  })
  second.talk.dismiss()
  expect(second.now()).toBeNull()
})

test('it ends when the user goes away from the computer', async () => {
  const { control, now, engine, mic, speaker } = await talking()
  engine.says({ kind: 'ready' })
  control.away()
  expect(mic.close).toHaveBeenCalled()
  expect(speaker.close).toHaveBeenCalled()
  // The engine does nothing of what waited then.
  expect(engine.methods().at(-1)).toBe('voice.done')
  expect(now()).toBeNull()
})

test('a talk that does not begin, or ends by itself, says why', async () => {
  const none = await talking({ hint: null })
  expect(none.now()).toMatchObject({ phase: 'over', problem: { help: { do: 'settings' } } })
  expect(none.engine.methods()).toEqual([])
  expect(none.mic.open).not.toHaveBeenCalled()
  expect(none.speaker.close).toHaveBeenCalled()

  const quiet = await talking()
  quiet.engine.says({ kind: 'ready' })
  quiet.engine.says({ kind: 'ended', why: 'quiet' })
  expect(quiet.now()?.problem?.text).toBe('Talk ended after 30 quiet seconds.')
  expect(quiet.mic.close).toHaveBeenCalled()
  // Nothing is wrong with that, so nobody has to close it.
  await vi.advanceTimersByTimeAsync(10_100)
  expect(quiet.now()).toBeNull()

  const lost = await talking()
  lost.engine.says({ kind: 'ready' })
  lost.engine.says({ kind: 'action', action: action({ state: 'doing' }) })
  lost.engine.lose()
  await settle()
  expect(lost.now()).toMatchObject({
    ...{ phase: 'over', act: null, problem: { text: 'The connection to the engine was lost.' } },
  })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(lost.now()).not.toBeNull()

  const busy = await talking({ refuse: { 'voice.start': new RequestError('busy', 'Another window') } })
  expect(busy.now()?.problem?.text).toBe('Another window of Vecdo is listening now.')
  busy.talk.begin()
  expect(busy.now()).toMatchObject({ phase: 'opening', problem: null })
})

test('there is one microphone: what is dictated goes in before a talk, which ends when the user dictates', async () => {
  const [here, mic, one] = [engine(), microphone(), box()]
  const control = voice(app(), mic.open)
  control.use(here.client)
  control.enter(one.box)
  control.toggle(one.box)
  await settle()
  here.says({ kind: 'hearing', text: 'half a' })
  control.talk.toggle()
  await settle()
  expect(control.talk.state().talk?.phase).toBe('connecting')
  // Google is talked to once the last words of the message are there.
  expect(here.methods()).toEqual(['voice.start', 'voice.done'])
  here.says({ kind: 'words', text: 'half a sentence' })
  here.says({ kind: 'ended', why: 'done' })
  await settle()
  expect(one.words).toEqual(['half a sentence'])
  expect(control.state().dictating).toEqual([])
  control.toggle(one.box)
  await settle()
  expect(control.talk.state().talk).toBeNull()
  expect(control.state().dictating).toMatchObject([{ phase: 'listening' }])
  expect(here.methods()).toEqual([...['voice.start', 'voice.done', 'voice.start', 'voice.done', 'voice.start']])
  expect(here.of('voice.start').map(({ kind }) => kind)).toEqual(['dictate', 'talk', 'dictate'])
})

test('Mute lets it hear nothing, and tells the engine, also when it was pressed before the microphone was open', async () => {
  const { talk, now, mic, engine: here } = await talking()
  talk.mute()
  expect(mic.mute).toHaveBeenLastCalledWith(true)
  expect(now()?.muted).toBe(true)
  talk.mute()
  expect(mic.mute).toHaveBeenLastCalledWith(false)
  // Nobody would hear a "no" meanwhile, so nothing is done by itself.
  const { id } = here.of('voice.start')[0] ?? {}
  const muted = [true, false].map((so) => ({ id, muted: so }))
  expect(here.of('voice.mute')).toEqual(muted)
  talk.end()
  talk.mute()
  expect(here.of('voice.mute')).toHaveLength(2)

  let opened = () => {}
  const slow = microphone(new Promise((resolve) => (opened = resolve)))
  const control = voice(app(), slow.open)
  const later = engine()
  control.use(later.client)
  control.talk.toggle()
  control.talk.mute()
  expect(later.methods()).toEqual([])
  opened()
  await settle()
  expect(slow.mute).toHaveBeenLastCalledWith(true)
  expect(later.methods()).toEqual(['voice.start', 'voice.mute'])
  expect(later.of('voice.mute')).toMatchObject([{ muted: true }])
  // It ends before it began: the microphone closes as soon as it is open.
  const late = microphone(new Promise((resolve) => (opened = resolve)))
  const other = engine()
  const quick = voice(app(), late.open)
  quick.use(other.client)
  quick.talk.toggle()
  await settle()
  quick.talk.end()
  expect(quick.talk.state().talk).toBeNull()
  expect(other.methods()).toEqual(['voice.start', 'voice.stop'])
  opened()
  await settle()
  expect(late.close).toHaveBeenCalledTimes(1)
})

test('it shows over the message box where it was begun, else over the newest one on the screen', async () => {
  const { talk } = await talking()
  const where = () => talk.state().place
  expect(where()).toBeNull()
  const [left, right] = [place(), place()]
  const leaveLeft = talk.stand(left.made)
  expect(where()).toBe(left.made)
  const leaveRight = talk.stand(right.made)
  expect(where()).toBe(right.made)
  talk.end()
  talk.toggle(left.made)
  expect(where()).toBe(left.made)
  // Under a panel over the whole window nobody sees it there.
  left.element.checkVisibility = () => false
  talk.look()
  expect(where()).toBe(right.made)
  left.element.checkVisibility = () => true
  talk.look()
  expect(where()).toBe(left.made)
  leaveLeft()
  expect(where()).toBe(right.made)
  leaveRight()
  expect(where()).toBeNull()
  // The keys of the app: where the cursor is.
  talk.end()
  talk.stand(left.made)
  talk.stand(right.made)
  left.focus()
  talk.toggle()
  expect(where()).toBe(left.made)
})
