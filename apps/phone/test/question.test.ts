import { beforeEach, expect, test, vi } from 'vitest'

// What only the phone can show, and whether Vecdo is closed there.
const phone = vi.hoisted(() => ({
  ...{ lock: true, state: 'active', since: { opened: null as number | null, left: null } },
  told: [] as { title: string; press: () => void; dismiss: () => void }[],
}))
vi.mock('react-native', () => ({
  Alert: {
    alert(title: string, _why: string, [button]: { onPress: () => void }[], options: { onDismiss: () => void }) {
      phone.told.push({ title, press: () => button?.onPress(), dismiss: options.onDismiss })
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

interface Telling {
  ask(question: { title: string; why: string; cancel: string; yes: string; act: () => void }): void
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

beforeEach(() => {
  Object.assign(phone, { lock: true, state: 'active', told: [] })
  phone.since.opened = Date.now()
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
  phone.told[1]?.press()
  expect(titles()).toEqual(['Not kept', 'Too large', 'Not kept'])
  phone.told[2]?.press()
  tellUnread()
  expect(titles()).toHaveLength(3)
})

test('a question stands there once for a double tap, and again for the next press', async () => {
  const { ask } = await on('ios')
  vi.useFakeTimers()
  const press = () => ask({ title: 'Stop everything', why: '', cancel: 'Cancel', yes: 'Stop', act() {} })
  press()
  vi.advanceTimersByTime(200)
  press()
  expect(titles()).toEqual(['Stop everything'])
  vi.advanceTimersByTime(600)
  press()
  expect(titles()).toHaveLength(2)
  vi.useRealTimers()
})
