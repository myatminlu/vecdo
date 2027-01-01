import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// What only the phone can show, and whether Vecdo is closed there.
const phone = vi.hoisted(() => ({
  ...{ lock: true, state: 'active', since: { opened: null as number | null, left: null } },
  told: [] as { title: string; press: (button?: number) => void; dismiss: () => void }[],
  /** Covers the page that is there. */
  shield: vi.fn<() => void>(),
}))
vi.mock('react-native', () => ({
  Alert: {
    alert(title: string, _why: string, buttons: { onPress: () => void }[], options: { onDismiss: () => void }) {
      phone.told.push({ title, press: (button = 0) => buttons[button]?.onPress(), dismiss: options.onDismiss })
    },
  },
  AppState: {
    get currentState() {
      return phone.state
    },
  },
}))
vi.mock('@/data/kept', () => ({ kept: () => ({ lock: phone.lock }) }))
vi.mock('@/lock/ask', () => ({ since: phone.since }))
vi.mock('@/parts/shield', () => ({ shield: phone.shield }))

interface Telling {
  ask(question: { title: string; why: string; cancel: string; yes: string; stops?: boolean; act: () => void }): void
  tell(title: string, why: string): void
  tellUnread(): void
  wereClosed(): void
}
function on(system: 'ios' | 'android') {
  vi.stubEnv('EXPO_OS', system)
  vi.resetModules()
  return vi.importActual<Telling>('@/lock/question')
}
const titles = () => phone.told.map(({ title }) => title)
/** Until the user can have read what stands there. */
const read = () => vi.advanceTimersByTime(900)

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(phone, { lock: true, state: 'active', told: [] })
  phone.since.opened = Date.now()
})
afterEach(() => {
  vi.useRealTimers()
})

test('what the user has to know waits while Vecdo is closed or out of sight', async () => {
  const { tell, tellUnread } = await on('android')
  phone.since.opened = null
  tell('Not kept', 'The phone is full')
  tellUnread()
  expect(titles()).toEqual([])
  Object.assign(phone, { state: 'background' })
  phone.since.opened = Date.now()
  tellUnread()
  expect(titles()).toEqual([])
  phone.state = 'active'
  tellUnread()
  expect(titles()).toEqual(['Not kept'])
})

test('without a lock it is told at once', async () => {
  const { tell } = await on('ios')
  Object.assign(phone, { lock: false, state: 'background' })
  tell('Not kept', 'The phone is full')
  expect(titles()).toEqual(['Not kept'])
})

test('on an iPhone, which closes it when the app goes out of sight, it comes again until the user pressed it away', async () => {
  const { tell, tellUnread, wereClosed } = await on('ios')
  tell('Not kept', 'The phone is full')
  // It is still there, so it is not told twice.
  tellUnread()
  expect(titles()).toEqual(['Not kept'])
  wereClosed()
  tellUnread()
  expect(titles()).toEqual(['Not kept', 'Not kept'])
  read()
  phone.told[1]?.press()
  wereClosed()
  tellUnread()
  expect(titles()).toHaveLength(2)
})

test('on Android it stays where it is, and comes again only after another one took its place', async () => {
  const { tell, tellUnread, wereClosed } = await on('android')
  tell('Not kept', 'The phone is full')
  wereClosed()
  tellUnread()
  expect(titles()).toEqual(['Not kept'])
  tell('Too large', 'A film')
  phone.told[0]?.dismiss()
  expect(titles()).toEqual(['Not kept', 'Too large'])
  read()
  phone.told[1]?.press()
  expect(titles()).toEqual(['Not kept', 'Too large', 'Not kept'])
  read()
  phone.told[2]?.press()
  tellUnread()
  expect(titles()).toHaveLength(3)
})

test('a press that nobody can have meant for it takes no word away from the user', async () => {
  const { tell } = await on('android')
  tell('Not kept', 'The phone is full')
  vi.advanceTimersByTime(200)
  phone.told[0]?.press()
  expect(titles()).toEqual(['Not kept', 'Not kept'])
  read()
  phone.told[1]?.press()
  expect(titles()).toHaveLength(2)
})

const act = vi.fn<() => void>()
const stop = { title: 'Stop everything', why: '', cancel: 'Cancel', yes: 'Stop', act }

test('a question stands there once for a double tap, and again for the next press', async () => {
  const { ask } = await on('ios')
  ask(stop)
  vi.advanceTimersByTime(200)
  ask(stop)
  expect(titles()).toEqual(['Stop everything'])
  read()
  ask(stop)
  expect(titles()).toHaveLength(2)
})

test('until a question is there, the page below takes no press that was meant for its answer', async () => {
  const { ask } = await on('android')
  phone.shield.mockClear()
  ask(stop)
  expect(phone.shield).toHaveBeenCalledTimes(1)
})

test('who is in a hurry to stop everything is heard as soon as they can have read the question', async () => {
  const { ask } = await on('ios')
  act.mockClear()
  ask({ ...stop, stops: true })
  vi.advanceTimersByTime(500)
  phone.told.at(-1)?.press(1)
  expect(act).not.toHaveBeenCalled()
  vi.advanceTimersByTime(500)
  phone.told.at(-1)?.press(1)
  expect(act).toHaveBeenCalledTimes(1)
  expect(titles()).toHaveLength(2)
})

test('the second tap neither answers a question nor takes it away before it was read', async () => {
  const { ask } = await on('android')
  act.mockClear()
  ask(stop)
  // Beside it, by a slow finger, and then on it.
  vi.advanceTimersByTime(530)
  phone.told.at(-1)?.dismiss()
  vi.advanceTimersByTime(700)
  phone.told.at(-1)?.press(1)
  expect(act).not.toHaveBeenCalled()
  expect(titles()).toHaveLength(3)
  read()
  phone.told[2]?.press(1)
  expect(act).toHaveBeenCalledTimes(1)
  // Once it was read, a touch beside it is a no.
  ask(stop)
  read()
  phone.told[3]?.dismiss()
  expect(titles()).toHaveLength(4)
  expect(act).toHaveBeenCalledTimes(1)
})
