import { EventEmitter } from 'node:events'
import type { NotificationConstructorOptions } from 'electron'
import { expect, test, vi } from 'vitest'
import { type Shown, ShownNotes } from '../src/main/shown-notes.ts'
import type { Note } from '../src/shared/notes.ts'

class Fake extends EventEmitter {
  readonly options: NotificationConstructorOptions
  show = vi.fn()
  close = vi.fn()

  constructor(options: NotificationConstructorOptions) {
    super()
    this.options = options
  }
}

function setup(platform: NodeJS.Platform) {
  const made: Fake[] = []
  const notes = new ShownNotes((options) => {
    const fake = new Fake(options)
    made.push(fake)
    return fake as unknown as Shown
  }, platform)
  return { notes, made }
}

const note = (id: string): Note => ({
  ...{ id, title: 'Shop', body: 'May it push?', sound: true, actions: ['Allow', 'Deny'], reply: false, group: 'task' },
})

test('on Windows a notification that went to the Action Center is still pressed there, and is taken away once it is answered', () => {
  const { notes, made } = setup('win32')
  const answered = vi.fn()
  notes.show(note('question'), answered)
  const [shown] = made
  expect(shown?.show).toHaveBeenCalledOnce()
  // Windows says "close" when it only leaves the screen.
  shown?.emit('close')
  notes.takeAway('question')
  expect(shown?.close).toHaveBeenCalledOnce()

  notes.show(note('question'), answered)
  made[1]?.emit('close')
  made[1]?.emit('action', { actionIndex: 0 })
  expect(answered).toHaveBeenCalledExactlyOnceWith({ id: 'question', kind: 'action', index: 0 })
  // Pressed, it is gone: nothing is left to take away.
  notes.takeAway('question')
  expect(made[1]?.close).not.toHaveBeenCalled()
})

test('elsewhere one that closed is gone, and is not closed once more', () => {
  const { notes, made } = setup('darwin')
  notes.show(note('question'), vi.fn())
  made[0]?.emit('close')
  notes.takeAway('question')
  expect(made[0]?.close).not.toHaveBeenCalled()
})

test('a newer one takes the place of the one before, whose late "close" does not forget it', () => {
  const { notes, made } = setup('darwin')
  notes.show(note('count'), vi.fn())
  notes.show(note('count'), vi.fn())
  expect(made[0]?.close).toHaveBeenCalledOnce()
  made[0]?.emit('close')
  notes.takeAway('count')
  expect(made[1]?.close).toHaveBeenCalledOnce()
})

test('Windows never says that one has left the Action Center, so only the newest are kept', () => {
  const { notes, made } = setup('win32')
  for (let n = 0; n < 60; n++) notes.show(note(`note-${n}`), vi.fn())
  notes.takeAway('note-0')
  expect(made[0]?.close).not.toHaveBeenCalled()
  notes.takeAway('note-59')
  expect(made[59]?.close).toHaveBeenCalledOnce()
})
