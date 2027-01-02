// @vitest-environment jsdom
import { RequestError } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { VoiceControl } from '../src/renderer/voice/control.ts'
import type { Lent } from '../src/shared/voice.ts'
import { app, box, engine, microphone, voice } from './voice-setup.ts'

// Dictate in the window, without a microphone, an engine or Google: what the user says always arrives in the box that
// they spoke to, or in its draft, and never twice, whatever ends it.

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

/** Lets everything happen that waits for nothing. */
const settle = () => vi.advanceTimersByTimeAsync(0)

/** What the user dictated last, while it is not over. */
const now = (control: VoiceControl) => control.state().dictating.at(-1)

/** A window that listens to a box already. */
async function listening(options: { kept?: boolean; refuse?: Record<string, Error> } = {}) {
  const [here, mic, one] = [engine(options.refuse), microphone(), box(options)]
  const control = voice(app(), mic.open)
  const stop = control.use(here.client)
  const leave = control.enter(one.box)
  control.toggle(one.box)
  await settle()
  return { control, engine: here, mic, one, leave, stop }
}

test('what is said shows while it is heard, and goes into the box once the user finished', async () => {
  const { control, engine, mic, one } = await listening()
  expect(now(control)).toMatchObject({ box: one.box, phase: 'listening', heard: '' })
  expect(document.activeElement?.tagName).toBe('TEXTAREA')
  expect(engine.of('voice.start')).toMatchObject([
    { kind: 'dictate', here: { workspaceId: null, projectId: null, start: null } },
  ])
  const louds: number[] = []
  const quiet = control.onLevel((loud) => louds.push(loud))
  mic.hears('AAAA', 0.2)
  engine.says({ kind: 'ready' })
  engine.says({ kind: 'hearing', text: 'login page ကို' })
  expect(now(control)?.heard).toBe('login page ကို')
  expect(one.words).toEqual([])
  control.toggle(one.box)
  expect(now(control)?.phase).toBe('finishing')
  // The last word is still said while the button is pressed.
  mic.hears('BBBB', 0.3)
  expect(mic.close).not.toHaveBeenCalled()
  expect(engine.methods()).not.toContain('voice.done')
  await vi.advanceTimersByTimeAsync(250)
  expect(mic.close).toHaveBeenCalled()
  expect(engine.of('voice.sound').map(({ data }) => data)).toEqual(['AAAA', 'BBBB'])
  expect(engine.methods().at(-1)).toBe('voice.done')
  engine.says({ kind: 'words', text: ' login page ကို ပြင်ပေး ' })
  engine.says({ kind: 'ended', why: 'done' })
  expect(one.words).toEqual(['login page ကို ပြင်ပေး'])
  expect(control.state()).toEqual({ dictating: [], problem: null })
  expect(louds).toEqual([0.2, 0.3])
  quiet()
  // What comes after the end is nothing any more.
  engine.says({ kind: 'words', text: 'again' })
  expect(one.words).toHaveLength(1)
})

test('the first word is heard although the engine does not know of it yet, and nothing is lost of a quick one', async () => {
  const [here, mic, one] = [engine(), microphone(), box()]
  const bridge = app()
  let lend = (_: Lent) => {}
  bridge.lendKey.mockImplementation(() => new Promise((resolve) => (lend = resolve)))
  const control = voice(bridge, mic.open)
  control.use(here.client)
  control.enter(one.box)
  control.toggle(one.box)
  await settle()
  mic.hears('AAAA')
  mic.hears('BBBB')
  control.finish()
  await vi.advanceTimersByTimeAsync(300)
  // The microphone is closed, and the engine still did not hear of anything.
  expect(mic.close).toHaveBeenCalled()
  expect(here.methods()).toEqual([])
  lend('lent')
  await settle()
  expect(here.methods()).toEqual(['voice.start', 'voice.sound', 'voice.sound', 'voice.done'])
  here.says({ kind: 'words', text: 'yes' })
  here.says({ kind: 'ended', why: 'done' })
  expect(one.words).toEqual(['yes'])
})

test('only Cancel throws away what was said', async () => {
  const { control, engine, mic, one } = await listening()
  engine.says({ kind: 'hearing', text: 'delete everything' })
  control.cancel()
  expect(mic.close).toHaveBeenCalled()
  expect(engine.methods().at(-1)).toBe('voice.stop')
  expect(control.state()).toEqual({ dictating: [], problem: null })
  engine.says({ kind: 'words', text: 'delete everything' })
  expect([...one.words, ...one.draft]).toEqual([])
})

test('the microphone closes when the user goes away, and what was said until then goes into the box', async () => {
  const { control, engine, mic, one } = await listening()
  engine.says({ kind: 'ready' })
  engine.says({ kind: 'hearing', text: 'Fix the login page' })
  control.away()
  await vi.advanceTimersByTimeAsync(250)
  expect(mic.close).toHaveBeenCalled()
  expect(engine.methods().at(-1)).toBe('voice.done')
  engine.says({ kind: 'words', text: 'Fix the login page' })
  engine.says({ kind: 'ended', why: 'done' })
  expect(one.words).toEqual(['Fix the login page'])
  // Nobody speaks now.
  control.away()
  expect(engine.methods().filter((method) => method === 'voice.done')).toHaveLength(1)
})

test('without a key nobody is asked for the microphone, and a refused microphone says where to allow it', async () => {
  const [here, mic, one] = [engine(), microphone(), box()]
  const bridge = app({ hint: null })
  const control = voice(bridge, mic.open)
  control.use(here.client)
  control.enter(one.box)
  control.toggle(one.box)
  await settle()
  expect(control.state().problem).toMatchObject({ box: one.box, help: { do: 'settings', label: 'Open Settings' } })
  expect(bridge.microphone).not.toHaveBeenCalled()
  control.dismiss()
  expect(control.state().problem).toBeNull()

  const refused = voice(app({ access: 'denied' }), mic.open)
  refused.use(here.client)
  refused.enter(one.box)
  refused.toggle(one.box)
  await settle()
  expect(refused.state().problem).toMatchObject({ help: { do: 'system' } })
  expect(mic.open).not.toHaveBeenCalled()
  expect(here.methods()).toEqual([])
})

test('a mistake keeps what was heard until then, and says why', async () => {
  // Google ends it.
  const google = await listening()
  google.engine.says({ kind: 'words', text: 'half of it' })
  google.engine.says({ kind: 'ended', why: 'network' })
  expect(google.one.words).toEqual(['half of it'])
  expect(google.control.state().problem?.text).toBe('The connection was lost. What you said is in the box.')
  // The connection to the engine itself is gone, which then says nothing any more.
  const gone = await listening()
  gone.engine.says({ kind: 'hearing', text: 'still here' })
  gone.engine.lose()
  await settle()
  expect(gone.one.words).toEqual(['still here'])
  expect(gone.mic.close).toHaveBeenCalled()
  expect(gone.control.state().problem?.text).toContain('What you said is in the box.')
  // Nothing was heard at all.
  const nothing = await listening()
  nothing.control.finish()
  await vi.advanceTimersByTimeAsync(300)
  nothing.engine.says({ kind: 'ended', why: 'done' })
  expect(nothing.control.state().problem?.text).toBe('Nothing was heard.')
  // The engine or the browser refuses.
  const busy = await listening({ refuse: { 'voice.start': new RequestError('busy', 'Another window') } })
  expect(busy.control.state().problem?.text).toBe('Another window of Vecdo is listening now.')
  expect(busy.mic.close).toHaveBeenCalled()
  const [here, one] = [engine(), box()]
  const none = voice(app(), async () => {
    throw new DOMException('Requested device not found', 'NotFoundError')
  })
  none.use(here.client)
  none.enter(one.box)
  none.toggle(one.box)
  await settle()
  expect(none.state().problem?.text).toBe('No microphone was found.')
  expect(here.methods().at(-1)).toBe('voice.stop')
})

test("an app that the engine does not know as the user's yet, and one that cannot reach it, say so", async () => {
  const [here, mic, one] = [engine(), microphone(), box()]
  const bridge = app()
  const control = voice(bridge, mic.open)
  control.use(here.client)
  control.enter(one.box)
  bridge.lendKey.mockResolvedValueOnce('stranger')
  control.toggle(one.box)
  await settle()
  expect(control.state().problem?.text).toContain('not accepted as yours yet')
  expect(mic.close).toHaveBeenCalledTimes(1)
  bridge.lendKey.mockRejectedValueOnce(new Error('The engine could not be started'))
  control.toggle(one.box)
  await settle()
  expect(control.state().problem?.text).toBe('The connection to the engine was lost.')
  expect(mic.close).toHaveBeenCalledTimes(2)
  expect(here.of('voice.start')).toEqual([])
})

test('what was said to a chat goes to its draft when the user went to another one meanwhile', async () => {
  const { control, engine, mic, one, leave } = await listening()
  engine.says({ kind: 'hearing', text: 'for the first chat' })
  leave()
  const second = box()
  control.enter(second.box)
  // The microphone is off for the user, and what they said is still written down.
  expect(control.state().dictating).toEqual([])
  await vi.advanceTimersByTimeAsync(300)
  expect(mic.close).toHaveBeenCalled()
  engine.says({ kind: 'words', text: 'for the first chat.' })
  engine.says({ kind: 'ended', why: 'done' })
  expect(one.words).toEqual([])
  expect(one.draft).toEqual(['for the first chat.'])
  expect(second.words).toEqual([])
  // A box that keeps nothing takes its words with it.
  const loose = await listening({ kept: false })
  loose.leave()
  expect(loose.engine.methods().at(-1)).toBe('voice.stop')
})

test('speaking to another box finishes with the first one, whose last words still come', async () => {
  const { control, engine, mic, one } = await listening()
  engine.says({ kind: 'hearing', text: 'the first' })
  const second = box()
  control.enter(second.box)
  control.toggle(second.box)
  await settle()
  // Both show where they belong: one is written, and the other listens.
  expect(control.state().dictating).toMatchObject([
    { box: one.box, phase: 'finishing', heard: 'the first' },
    { box: second.box, phase: 'listening', heard: '' },
  ])
  mic.hears('CCCC')
  expect(engine.methods()).toEqual(['voice.start', 'voice.done'])
  engine.says({ kind: 'words', text: 'the first one' })
  engine.says({ kind: 'ended', why: 'done' })
  await settle()
  expect(one.words).toEqual(['the first one'])
  // Only now the engine hears of the second, from its first word on.
  expect(engine.methods().slice(2)).toEqual(['voice.start', 'voice.sound'])
  expect(control.state().dictating).toMatchObject([{ box: second.box, phase: 'listening' }])
  engine.says({ kind: 'words', text: 'the second' })
  expect(second.words).toEqual(['the second'])
  expect(one.words).toEqual(['the first one'])
})

test('the keys of the app speak into the box with the cursor, else into the newest, and finish', async () => {
  const [here, mic] = [engine(), microphone()]
  const control = voice(app(), mic.open)
  control.use(here.client)
  control.toggleHere()
  await settle()
  expect(here.methods()).toEqual([]) // nowhere to put words
  const [left, right] = [box(), box()]
  control.enter(left.box)
  const leaveRight = control.enter(right.box)
  control.toggleHere()
  expect(now(control)?.box).toBe(right.box)
  await settle()
  control.toggleHere()
  expect(now(control)?.phase).toBe('finishing')
  control.cancel()
  left.element.querySelector('textarea')?.focus()
  control.toggleHere()
  expect(now(control)?.box).toBe(left.box)
  control.cancel()
  leaveRight()
  ;(document.activeElement as HTMLElement).blur()
  control.toggleHere()
  expect(now(control)?.box).toBe(left.box)
})

test('while the last words still come, the next press begins the next thing, and loses none of them', async () => {
  for (const again of ['toggle', 'toggleHere'] as const) {
    const { control, engine, mic, one } = await listening()
    engine.says({ kind: 'hearing', text: 'the first' })
    control.finish()
    expect(now(control)?.phase).toBe('finishing')
    control[again](one.box)
    await settle()
    expect(now(control)).toMatchObject({ phase: 'listening', heard: '' })
    mic.hears('CCCC')
    // Finished before the first one is over, and also that one still says all.
    control.finish()
    await vi.advanceTimersByTimeAsync(300)
    expect(engine.of('voice.start')).toHaveLength(1)
    engine.says({ kind: 'words', text: 'the first sentence' })
    engine.says({ kind: 'ended', why: 'done' })
    await settle()
    expect(engine.methods().slice(-3)).toEqual(['voice.start', 'voice.sound', 'voice.done'])
    engine.says({ kind: 'words', text: 'the second' })
    engine.says({ kind: 'ended', why: 'done' })
    expect(one.words).toEqual(['the first sentence', 'the second'])
    expect(control.state()).toEqual({ dictating: [], problem: null })
    document.body.replaceChildren()
  }
})

test('the next thing does not wait long when the last words do not come', async () => {
  const { control, engine, one } = await listening()
  engine.says({ kind: 'hearing', text: 'the first' })
  const [first] = engine.of('voice.start')
  control.finish()
  control.toggle(one.box)
  await vi.advanceTimersByTimeAsync(3_900)
  expect(engine.of('voice.start')).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(200)
  // The engine listens to one thing at a time, so that this ends the first one.
  expect(engine.of('voice.start')).toHaveLength(2)
  engine.says({ kind: 'ended', why: 'cancelled' }, first?.id as string)
  expect(one.words).toEqual(['the first'])
  expect(control.state()).toMatchObject({ dictating: [{ phase: 'listening' }], problem: null })
})

test('Cancel throws away only what was said last, and what went wrong before the next thing is not said', async () => {
  const { control, engine, one } = await listening()
  engine.says({ kind: 'hearing', text: 'the first' })
  control.finish()
  control.toggle(one.box)
  await settle()
  control.cancel(one.box)
  expect(now(control)).toMatchObject({ phase: 'finishing', heard: 'the first' })
  control.toggle(one.box)
  await settle()
  engine.says({ kind: 'ended', why: 'network' })
  await settle()
  expect(one.words).toEqual(['the first'])
  expect(control.state()).toMatchObject({ dictating: [{ phase: 'listening' }], problem: null })
  // The one that was cancelled never came to the engine.
  expect(engine.of('voice.start')).toHaveLength(2)
  // Finishing in one box says nothing of the other.
  const other = box()
  control.enter(other.box)
  control.finish(other.box)
  expect(now(control)?.phase).toBe('listening')
  control.cancel()
  expect(control.state().dictating).toEqual([])
})

test('nobody speaks to a box that a panel went over: what was said until then goes in', async () => {
  const { control, engine, mic, one } = await listening()
  engine.says({ kind: 'hearing', text: 'before the panel' })
  control.look()
  expect(now(control)?.phase).toBe('listening')
  one.element.checkVisibility = () => false
  control.look()
  expect(now(control)?.phase).toBe('finishing')
  await vi.advanceTimersByTimeAsync(300)
  expect(mic.close).toHaveBeenCalled()
  engine.says({ kind: 'words', text: 'before the panel' })
  engine.says({ kind: 'ended', why: 'done' })
  expect(one.words).toEqual(['before the panel'])
})

test('what was heard is in the draft when the window ends, and when the engine ends it without the last words', async () => {
  const quit = await listening()
  quit.engine.says({ kind: 'hearing', text: 'before I quit' })
  quit.control.close()
  expect(quit.one.draft).toEqual(['before I quit'])
  expect(quit.one.words).toEqual([])
  expect(quit.mic.close).toHaveBeenCalled()

  // The user turned it off in the settings, or took the key away.
  const off = await listening()
  off.engine.says({ kind: 'hearing', text: 'still mine' })
  off.engine.says({ kind: 'ended', why: 'cancelled' })
  expect(off.one.words).toEqual(['still mine'])
  expect(off.control.state()).toEqual({ dictating: [], problem: null })
})

test('to keep what is written while the user speaks into it only finishes, and only there', async () => {
  const { control, engine } = await listening()
  const [part, other] = [document.body, document.body.appendChild(document.createElement('aside'))]
  expect(control.finishIn(other)).toBe(false)
  expect(control.finishIn(null)).toBe(false)
  expect(now(control)?.phase).toBe('listening')
  expect(control.finishIn(part)).toBe(true)
  expect(now(control)?.phase).toBe('finishing')
  // The words are not there yet.
  expect(control.finishIn(part)).toBe(true)
  await vi.advanceTimersByTimeAsync(300)
  engine.says({ kind: 'words', text: 'all of it' })
  engine.says({ kind: 'ended', why: 'done' })
  expect(control.finishIn(part)).toBe(false)
})

test('letting go before the microphone is open says nothing, and closes it as soon as it is', async () => {
  let opened = () => {}
  const mic = microphone(new Promise((resolve) => (opened = resolve)))
  const [here, one] = [engine(), box()]
  const control = voice(app(), mic.open)
  control.use(here.client)
  control.enter(one.box)
  control.toggle(one.box)
  await settle()
  expect(now(control)?.phase).toBe('opening')
  control.finish()
  expect(control.state()).toEqual({ dictating: [], problem: null })
  expect(here.methods().at(-1)).toBe('voice.stop')
  opened()
  await settle()
  expect(mic.close).toHaveBeenCalledTimes(1)
  // A headset that is taken away finishes like the button.
  const taken = await listening()
  taken.mic.goes()
  await vi.advanceTimersByTimeAsync(300)
  expect(taken.engine.methods().at(-1)).toBe('voice.done')
})

test('a new connection to the engine hears what comes next, and the old one nothing', async () => {
  const { control, engine: old, one, stop } = await listening()
  old.says({ kind: 'hearing', text: 'before' })
  stop()
  expect(one.words).toEqual(['before'])
  const next = engine()
  control.use(next.client)
  control.toggle(one.box)
  await settle()
  expect(next.of('voice.start')).toHaveLength(1)
  const id = next.of('voice.start')[0]?.id as string
  old.says({ kind: 'words', text: 'from the old one' }, id)
  next.says({ kind: 'words', text: 'from the new one' }, id)
  expect(one.words).toEqual(['before', 'from the new one'])
})
