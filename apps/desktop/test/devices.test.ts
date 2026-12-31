// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type ChatEvent,
  type Confirmation,
  type Decision,
  type Device,
  type Level,
  PERMISSION,
  type TurnEvent,
  type Unproven,
} from '@vecdo/protocol'
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { countedOnce, FROM_TERMINAL, resultOf } from '../src/renderer/decisions/plan.ts'
import { DeviceBanner } from '../src/renderer/devices/DeviceBanner.tsx'
import { DeviceNotes } from '../src/renderer/devices/DeviceNotes.tsx'
import {
  askedTitle,
  dateOf,
  deviceNote,
  deviceRows,
  isLong,
  outdated,
  takenOver,
  takeOver,
  whenAdded,
} from '../src/renderer/devices/plan.ts'
import { TerminalAsks } from '../src/renderer/devices/TerminalAsks.tsx'
import { DevicesPage } from '../src/renderer/settings/DevicesPage.tsx'
import {
  applyChange,
  applyDecision,
  type EngineData,
  type EngineState,
  NO_DATA,
} from '../src/renderer/state/engine-state.ts'
import { Conversation } from '../src/renderer/task/Conversation.tsx'
import { type Block, transcript } from '../src/renderer/task/transcript.ts'
import type { DeviceBridge, OwnDevice } from '../src/shared/device.ts'

// The devices, whose keys prove that an answer comes from the user: what Settings › Devices shows and asks of the engine,
// the note on top of the window, what the terminal asks, what the first app takes over once, and the mark of an answer
// from the terminal.
;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

const ADDED = new Date(2026, 11, 3, 10, 42).getTime()

const device = (fields: Partial<Device> = {}): Device => ({
  ...{ id: crypto.randomUUID(), kind: 'app', name: 'Vecdo on a MacBook', publicKey: 'key-of-it', state: 'accepted' },
  ...{ tied: true, addedAt: ADDED, addedBy: null, seenAt: null },
  ...fields,
})

const OWN = device({ name: 'Vecdo' })
const TERMINAL = device({ kind: 'terminal', name: 'vecdo', publicKey: 'key-of-terminal' })
const LATER = device({ name: 'Vecdo on a Mac mini', state: 'pending', publicKey: 'key-of-later' })

/** A client that remembers what it was asked. An `Error` among the answers is what the engine refuses. */
function fakeClient(level: Level, own: Device | null, answers: Record<string, unknown> = {}) {
  const asked: [string, unknown][] = []
  const signed: [string, unknown][] = []
  const client = {
    level,
    device: own,
    standsIn: false,
    request: async (method: string, params: unknown) => {
      asked.push([method, params])
      const answer = answers[method]
      if (answer instanceof Error) throw answer
      return answer ?? {}
    },
    signFor: async (method: string, params: unknown) => {
      signed.push([method, params])
      return { at: 7, signature: `signed ${method}` }
    },
  } as unknown as EngineClient
  return { client, asked, signed }
}

async function show(element: ReactElement) {
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(element))
  return { again: (next: ReactElement) => act(async () => root.render(next)) }
}

const text = () => document.body.textContent ?? ''

function button(words: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find(({ textContent }) => textContent?.trim() === words)
  if (!found) throw new Error(`no button "${words}" in: ${text()}`)
  return found
}

const press = (words: string) => act(async () => button(words).click())

/** The rows of a list of Settings, each as its words. */
const rows = () => [...document.querySelectorAll('section > div')].map(({ textContent }) => textContent ?? '')

test('a change of the devices or of what the terminal asks brings the whole list', () => {
  const asked: Confirmation = {
    ...{ id: crypto.randomUUID(), method: 'project.access', params: { id: 'p', access: 'full' } },
    ...{ title: 'give Shop Full access', detail: null, proven: true, at: 1 },
  }
  const before = { ...NO_DATA, devices: [OWN, LATER], confirmations: [asked] }
  const devices = applyChange(before, { kind: 'devices', devices: [OWN, TERMINAL] })
  expect(devices.devices).toEqual([OWN, TERMINAL])
  expect(devices.confirmations).toEqual([asked])
  const confirmations = applyChange(devices, { kind: 'confirmations', confirmations: [] })
  expect(confirmations.confirmations).toEqual([])
  expect(confirmations.devices).toEqual([OWN, TERMINAL])
})

test('Settings › Devices: this app, the terminal, the other apps and those that wait, with what each button asks', () => {
  const other = device({ name: 'Vecdo on an iMac' })
  const now = new Date(2026, 11, 19).getTime()
  const shown = deviceRows([OWN, TERMINAL, LATER, other], OWN.id, { mac: true, now })
  expect(
    shown.map(({ name, chips, detail, actions }) => [name, chips, detail, actions.map(({ label }) => label)]),
  ).toEqual([
    [
      'This Mac — Vecdo app',
      [{ text: 'this one' }],
      'Its key is in the keychain, for the signed app alone. Added Dec 3.',
      [],
    ],
    ['Terminal on this Mac', [], 'Answers from vecdo count once and are marked. Added Dec 3.', ['Remove']],
    ['Vecdo on an iMac', [], 'Added Dec 3.', ['Remove']],
    [
      'Vecdo on a Mac mini',
      [],
      'Waits until you say it is yours. What it grants counts for nothing until then.',
      ['Remove it', 'It is mine'],
    ],
  ])
  expect(shown.flatMap(({ actions }) => actions.map(({ method, params }) => [method, params]))).toEqual([
    ['device.terminal', { on: false }],
    ['device.remove', { id: other.id }],
    ['device.remove', { id: LATER.id }],
    ['device.accept', { id: LATER.id, publicKey: 'key-of-later' }],
  ])

  // A build that is not signed says so, on a Mac and elsewhere, and a terminal that was removed can come back.
  const untied = { ...OWN, tied: false }
  const [mac, noTerminal] = deviceRows([untied], OWN.id, { mac: true, now })
  expect(mac?.chips).toEqual([{ text: 'this one' }, { text: 'not tied to the app', warn: true }])
  expect(mac?.detail).toBe(
    'This build is not signed, so another program of yours could use its key. A release of Vecdo keeps it for the app alone.',
  )
  expect([noTerminal?.name, noTerminal?.detail, noTerminal?.actions]).toEqual([
    'Terminal on this Mac',
    'Removed: vecdo in a terminal only reads.',
    [{ label: 'Add again', look: 'secondary', method: 'device.terminal', params: { on: true } }],
  ])
  const [elsewhere, itsTerminal] = deviceRows([untied, TERMINAL], OWN.id, { mac: false, now })
  expect(elsewhere?.name).toBe('This computer — Vecdo app')
  expect(elsewhere?.detail).toBe('On this system another program of yours could use its key.')
  expect(itsTerminal?.name).toBe('Terminal on this computer')

  // Without a device of its own, like in a browser, no row is this app.
  expect(deviceRows([OWN], null, { mac: true, now }).map(({ name }) => name)).toEqual(['Terminal on this Mac', 'Vecdo'])
  expect(dateOf(new Date(2025, 11, 31).getTime(), now)).toBe('Dec 31, 2025')
})

test('Settings › Devices: a phone says what it may do and when it was used, and can only be removed', async () => {
  const now = new Date(2026, 11, 19, 12, 0).getTime()
  const today = new Date(2026, 11, 19, 9, 5).getTime()
  const phone = device({ kind: 'phone', name: 'iPhone', addedBy: OWN.id, seenAt: today })
  const other = device({ name: 'Vecdo on an iMac' })
  const unused = device({ kind: 'phone', name: 'Old Pixel', addedBy: other.id, tied: false })
  const shown = deviceRows([phone, OWN, TERMINAL, unused, LATER, other], OWN.id, { mac: true, now })
  // After the apps of the user, and before what waits for a word of them.
  expect(shown.map(({ name }) => name)).toEqual([
    ...[
      'This Mac — Vecdo app',
      'Terminal on this Mac',
      'Vecdo on an iMac',
      'iPhone',
      'Old Pixel',
      'Vecdo on a Mac mini',
    ],
  ])
  // The phones of an app go with it, which it says before.
  expect(shown[2]?.detail).toBe('Added Dec 3. Removing it also removes what it added: Old Pixel.')
  const what = 'Writes to Vecdo Bot, reads what waits for you and stops it.'
  const remove = (id: string) => [{ label: 'Remove', look: 'secondary', method: 'device.remove', params: { id } }]
  expect(shown.slice(3, 5)).toEqual([
    {
      ...{ key: phone.id, name: 'iPhone', chips: [{ text: 'phone' }], actions: remove(phone.id) },
      detail: `${what} Added Dec 3, last used today 9:05 am.`,
    },
    {
      ...{ key: unused.id, name: 'Old Pixel', actions: remove(unused.id) },
      chips: [{ text: 'phone' }, { text: 'not tied to the phone', warn: true }],
      detail: `${what} Added Dec 3, not used yet.`,
    },
  ])
  // A phone never stands for this app, and nobody has to say that it is theirs.
  expect(deviceRows([phone], phone.id, { mac: true, now }).map(({ name }) => name)).toEqual([
    ...['Terminal on this Mac', 'iPhone'],
  ])
  expect(deviceNote('app', OWN.id, [OWN, TERMINAL, phone, unused], { wasAccepted: true, now })).toBeNull()

  const { client, asked } = fakeClient('app', OWN)
  await show(createElement(DevicesPage, { client, devices: [OWN, phone] }))
  expect(rows()[2]).toContain('iPhonephoneWrites to Vecdo Bot')
  await act(async () => [...document.querySelectorAll('button')].at(-1)?.click())
  expect(asked).toEqual([['device.remove', { id: phone.id }]])
})

test('the page of the devices sends what its buttons say, and asks for the list again', async () => {
  const { client, asked } = fakeClient('app', OWN)
  const changed = vi.fn()
  await show(createElement(DevicesPage, { client, devices: [OWN, TERMINAL, LATER], onChanged: changed }))
  expect(text()).toContain('What proves that an answer comes from you.')
  expect(text()).toContain('A phone is added here later, from this app.')
  expect(rows()).toEqual([
    `This Mac — Vecdo appthis oneIts key is in the keychain, for the signed app alone. Added ${dateOf(ADDED)}.`,
    `Terminal on this MacAnswers from vecdo count once and are marked. Added ${dateOf(ADDED)}.Remove`,
    'Vecdo on a Mac miniWaits until you say it is yours. What it grants counts for nothing until then.Remove itIt is mine',
  ])

  await press('It is mine')
  await press('Remove it')
  await press('Remove')
  expect(asked).toEqual([
    ['device.accept', { id: LATER.id, publicKey: 'key-of-later' }],
    ['device.remove', { id: LATER.id }],
    ['device.terminal', { on: false }],
  ])
  expect(changed).toHaveBeenCalledTimes(3)
})

test('a terminal that was removed is added again, and what the engine refuses is said', async () => {
  const { client, asked } = fakeClient('app', OWN, { 'device.terminal': new Error('The key could not be written') })
  await show(createElement(DevicesPage, { client, devices: [{ ...OWN, tied: false }] }))
  expect(rows()[0]).toContain('This Mac — Vecdo appthis onenot tied to the appThis build is not signed')
  expect(rows()[1]).toBe('Terminal on this MacRemoved: vecdo in a terminal only reads.Add again')
  await press('Add again')
  expect(asked).toEqual([['device.terminal', { on: true }]])
  expect(text()).toContain('The key could not be written')
})

test('an app that is not accepted changes no device', async () => {
  const waiting = { ...OWN, state: 'pending' as const }
  const first = device({ name: 'Vecdo on an iMac' })
  const { client, asked } = fakeClient('terminal', waiting)
  await show(createElement(DevicesPage, { client, devices: [waiting, TERMINAL, first] }))
  expect(rows()[0]).toBe(
    'This Mac — Vecdo appthis oneWaits until you say it is yours. What it grants counts for nothing until then.',
  )
  const buttons = [...document.querySelectorAll('button')]
  expect(buttons.map(({ textContent, disabled }) => [textContent, disabled])).toEqual([
    ['Remove', true],
    ['Remove', true],
  ])
  for (const each of buttons) await act(async () => each.click())
  expect(asked).toEqual([])
})

test('the note on top says what waits: an app that came later, this app itself, or one that only reads', () => {
  const now = new Date(2026, 11, 3, 15, 0).getTime()
  expect(deviceNote('app', OWN.id, [OWN, TERMINAL], { wasAccepted: true, now })).toBeNull()
  expect(deviceNote('app', OWN.id, [OWN, TERMINAL, LATER], { wasAccepted: true, now })).toEqual({
    kind: 'unknown',
    title: 'Vecdo knows a device that this app did not add',
    text: '"Vecdo on a Mac mini", added today 10:42 am. What it granted counts for nothing until you say it is yours.',
    device: LATER,
  })
  expect(whenAdded(ADDED, new Date(2026, 11, 19).getTime())).toBe('Dec 3')

  const waiting = { ...OWN, state: 'pending' as const }
  expect(deviceNote('terminal', OWN.id, [waiting, LATER], { wasAccepted: false, now })).toEqual({
    kind: 'waiting',
    title: 'This app is not accepted as yours yet',
    text: 'Another Vecdo app was added on this computer first. Say "It is mine" there, in Settings › Devices, or start over here.',
  })
  expect(deviceNote('terminal', OWN.id, [waiting], { wasAccepted: true, now })?.text).toBe(
    'Vecdo knew this app before and no longer does: another app started over. Until it is accepted, answers from here count once and settings cannot be changed.',
  )
  expect(deviceNote('read', null, [OWN, LATER], { wasAccepted: false, now })).toEqual({
    kind: 'reads',
    title: 'This app only reads',
    text: 'Vecdo has no key of the terminal that would bring this app in. Add the terminal again from an app that is accepted.',
  })
})

test('the note of an app that came later accepts it with the key this app saw, or removes it', async () => {
  const { client, asked } = fakeClient('app', OWN)
  const changed = vi.fn()
  const props = { client, wasAccepted: true, onChanged: changed, onStartOver: null }
  const shown = await show(createElement(DeviceBanner, { ...props, devices: [OWN, TERMINAL, LATER] }))
  expect(text()).toContain('Vecdo knows a device that this app did not add')
  expect(text()).toContain(`"Vecdo on a Mac mini", added ${whenAdded(ADDED)}.`)
  await press('It is mine')
  await press('Remove it')
  expect(asked).toEqual([
    ['device.accept', { id: LATER.id, publicKey: 'key-of-later' }],
    ['device.remove', { id: LATER.id }],
  ])
  expect(changed).toHaveBeenCalledTimes(2)

  // Settled: nothing is left to say.
  await shown.again(createElement(DeviceBanner, { ...props, devices: [OWN, TERMINAL] }))
  expect(text()).toBe('')
})

test('an app that waits starts over only after the user said so, and one that only reads has no button', async () => {
  const waiting = { ...OWN, state: 'pending' as const }
  const { client, asked } = fakeClient('terminal', waiting)
  const startOver = vi.fn(async () => {})
  const props = { devices: [waiting, TERMINAL], wasAccepted: false, onStartOver: startOver }
  const shown = await show(createElement(DeviceBanner, { ...props, client }))
  expect(text()).toContain('This app is not accepted as yours yet')
  await press('Start over here')
  expect(text()).toContain('Every other app is forgotten, and this one takes over what you allowed before.')
  expect(startOver).not.toHaveBeenCalled()
  await press('Cancel')
  expect(text()).not.toContain('Every other app is forgotten')
  await press('Start over here')
  await press('Start over')
  expect(startOver).toHaveBeenCalledOnce()
  expect(asked).toEqual([])

  await shown.again(createElement(DeviceBanner, { ...props, client: fakeClient('read', null).client }))
  expect(text()).toContain('This app only reads')
  expect(document.querySelectorAll('button')).toHaveLength(0)
})

const asks = (fields: Partial<Confirmation> = {}): Confirmation => ({
  ...{ id: crypto.randomUUID(), method: 'project.access', params: { id: 'p', access: 'full' } },
  ...{ title: 'give Shop Full access', detail: 'vecdo access Shop full', proven: true, at: 1 },
  ...fields,
})

test('yes to what the terminal asks carries the signature of this app over that request, and no carries none', async () => {
  const [first, second] = [asks(), asks({ title: 'allow git push always', method: 'settings.set', params: { a: 1 } })]
  const { client, asked, signed } = fakeClient('app', OWN)
  await show(createElement(TerminalAsks, { client, confirmations: [first, second] }))
  expect(text()).toContain('From the terminalGive Shop Full accessvecdo access Shop full')
  expect(text()).toContain('From the terminalAllow git push always')

  const yes = [...document.querySelectorAll('button')].filter(({ textContent }) => textContent === 'Yes')
  await act(async () => yes[0]?.click())
  expect(signed).toEqual([['project.access', { id: 'p', access: 'full' }]])
  expect(asked).toEqual([
    ['confirmation.answer', { id: first.id, yes: true, proof: { at: 7, signature: 'signed project.access' } }],
  ])
  // What was answered goes at once.
  expect(text()).not.toContain('Give Shop Full access')

  await press('No')
  expect(signed).toHaveLength(1)
  expect(asked.at(-1)).toEqual(['confirmation.answer', { id: second.id, yes: false }])
  expect(text()).toBe('')
})

test('what they asked Vecdo Bot for in a message of this window is signed at once, without a card', async () => {
  const words = 'Give Shop Full access'
  const [here, elsewhere] = ['written here', 'written elsewhere'].map((messageId) =>
    asks({ asked: { messageId, words } }),
  ) as [Confirmation, Confirmation]
  const { client, asked, signed } = fakeClient('app', OWN)
  const wrote = (messageId: string) => messageId === 'written here'
  const shown = await show(
    createElement(TerminalAsks, { client: { ...client, wrote } as never, confirmations: [here] }),
  )
  expect(text()).toBe('')
  expect(signed).toHaveLength(1)
  const yes = { id: here.id, yes: true, proof: { at: 7, signature: 'signed project.access' } }
  expect(asked).toEqual([['confirmation.answer', yes]])
  // Only once, however often the list comes, and another window shows a card with their words.
  await shown.again(
    createElement(TerminalAsks, { client: { ...client, wrote } as never, confirmations: [here, elsewhere] }),
  )
  expect(asked).toHaveLength(1)
  expect(text()).toContain('From Vecdo Bot')
  expect(text()).toContain(`You asked for it: “${words}”`)

  // What cannot be signed at once is asked with a card.
  const refuses = fakeClient('app', OWN, { 'confirmation.answer': new Error('It is no longer asked') })
  const again = { ...here, id: crypto.randomUUID() }
  await shown.again(
    createElement(TerminalAsks, { client: { ...refuses.client, wrote } as never, confirmations: [again] }),
  )
  await vi.waitFor(() => expect(text()).toContain('From Vecdo Bot'))
})

test('a long request of the terminal opens with a click, and only an accepted app is asked', async () => {
  const detail = ['one', 'two', 'three', 'four'].join('\n')
  expect(isLong(detail)).toBe(true)
  expect(isLong('one\ntwo\nthree\n')).toBe(false)
  expect(askedTitle({ title: 'change the settings' })).toBe('Change the settings')

  const confirmations = [asks({ detail })]
  const { client, asked } = fakeClient('app', OWN, { 'confirmation.answer': new Error('It is no longer asked') })
  const shown = await show(createElement(TerminalAsks, { client, confirmations }))
  expect(text()).not.toContain('four')
  await press('Show the request')
  expect(document.querySelector('pre')?.textContent).toBe(detail)

  // What the engine refuses is said, and the card stays.
  await press('Yes')
  expect(asked).toHaveLength(1)
  expect(text()).toContain('It is no longer asked')

  const waiting = fakeClient('terminal', { ...OWN, state: 'pending' })
  await shown.again(createElement(TerminalAsks, { client: waiting.client, confirmations }))
  expect(text()).toBe('')
})

const UNPROVEN: Unproven[] = [
  { what: 'access p', value: 'full', kind: 'access', label: 'Full access for Shop' },
  { what: 'allowed a', value: 'yes', kind: 'allowed', label: 'Always allowed in Shop: git push' },
  { what: 'allowed b', value: 'yes', kind: 'allowed', label: 'Always allowed in Shop: gh pr merge' },
  { what: 'setting review', value: 'false', kind: 'setting', label: 'review: false' },
  { what: 'answer d', value: PERMISSION.forTask, kind: 'answer', label: 'Allow for this task: Push to GitHub' },
]

function fakeBridge(own: Partial<OwnDevice> = {}) {
  const kept: OwnDevice = {
    ...{ id: OWN.id, name: 'Vecdo', publicKey: OWN.publicKey, tied: true, adopted: false, wasAccepted: false },
    ...own,
  }
  const noted: object[] = []
  const bridge: DeviceBridge = {
    own: async () => ({ ...kept }),
    prove: async () => ({ signature: 's', introduction: null }),
    sign: async () => 's',
    note: async (what) => {
      noted.push(what)
      Object.assign(kept, what)
    },
  }
  return { bridge, noted }
}

test('the first start takes over once what was allowed before, and remembers it', async () => {
  const { client, asked } = fakeClient('app', OWN, { 'grant.unproven': UNPROVEN, 'grant.adopt': { adopted: 5 } })
  const { bridge, noted } = fakeBridge()
  expect(await takeOver(client, bridge)).toEqual(UNPROVEN)
  expect(asked).toEqual([
    ['grant.unproven', {}],
    ['grant.adopt', { subjects: UNPROVEN.map(({ what, value }) => ({ what, value })) }],
  ])
  expect(noted).toEqual([{ wasAccepted: true }, { adopted: true }])

  // The next start asks nothing again.
  expect(await takeOver(client, bridge)).toEqual([])
  expect(asked).toHaveLength(2)
  expect(noted).toHaveLength(2)

  expect(takenOver(UNPROVEN).map(({ title, labels }) => [title, labels.length])).toEqual([
    ['Full access', 1],
    ['Always allowed', 2],
    ['Settings', 1],
    ['For a task', 1],
  ])
  expect(takenOver(UNPROVEN.slice(0, 1)).map(({ title }) => title)).toEqual(['Full access'])
})

test('with nothing to take over it is only remembered, and what the engine refuses is tried again', async () => {
  const nothing = fakeClient('app', OWN, { 'grant.unproven': [] })
  const first = fakeBridge({ wasAccepted: true })
  expect(await takeOver(nothing.client, first.bridge)).toEqual([])
  expect(nothing.asked).toEqual([['grant.unproven', {}]])
  expect(first.noted).toEqual([{ adopted: true }])

  const refused = fakeClient('app', OWN, { 'grant.unproven': UNPROVEN, 'grant.adopt': new Error('Not signed') })
  const second = fakeBridge()
  await expect(takeOver(refused.client, second.bridge)).rejects.toThrow('Not signed')
  expect(second.noted).toEqual([{ wasAccepted: true }])

  // An app that is not accepted takes nothing over, nor one that the engine does not know.
  for (const { client, asked } of [fakeClient('terminal', { ...OWN, state: 'pending' }), fakeClient('app', null)]) {
    const none = fakeBridge()
    expect(await takeOver(client, none.bridge)).toEqual([])
    expect(asked).toEqual([])
    expect(none.noted).toEqual([])
  }
})

/** The state of a connection as `DeviceNotes` uses it. */
function fakeState(client: EngineClient) {
  const reconnect = vi.fn()
  const state = { client, reconnect, refreshDevices: async () => {} } as unknown as EngineState
  return { state, reconnect }
}

test('what the app took over is said once, by what it is', async () => {
  const { client, asked } = fakeClient('app', OWN, { 'grant.unproven': UNPROVEN })
  const { state } = fakeState(client)
  const { bridge, noted } = fakeBridge()
  const data = { ...NO_DATA, loaded: true, devices: [OWN, TERMINAL] }
  const shown = await show(createElement(DeviceNotes, { state, data, device: bridge }))
  expect(text()).toContain('Vecdo now proves your answers with a key of this app')
  expect(text()).toContain('It took over what you had allowed before:')
  expect([...document.querySelectorAll('[role="alertdialog"] section')].map(({ textContent }) => textContent)).toEqual([
    'Full access 1Full access for Shop',
    'Always allowed 2Always allowed in Shop: git pushAlways allowed in Shop: gh pr merge',
    'Settings 1review: false',
    'For a task 1Allow for this task: Push to GitHub',
  ])
  expect(noted).toEqual([{ wasAccepted: true }, { adopted: true }])

  await press('OK')
  expect(text()).toBe('')
  // Drawn again, and connected again: it is neither asked nor said a second time.
  await shown.again(createElement(DeviceNotes, { state, data: { ...data }, device: bridge }))
  const next = fakeClient('app', OWN, { 'grant.unproven': UNPROVEN })
  await shown.again(createElement(DeviceNotes, { state: fakeState(next.client).state, data, device: bridge }))
  expect(asked.map(([method]) => method)).toEqual(['grant.unproven', 'grant.adopt'])
  expect(next.asked).toEqual([])
  expect(text()).toBe('')
})

test('with nothing to take over nothing is said, and a page in a browser does nothing', async () => {
  const { client, asked } = fakeClient('app', OWN, { 'grant.unproven': [] })
  const { bridge, noted } = fakeBridge({ wasAccepted: true })
  const data = { ...NO_DATA, loaded: true, devices: [OWN, TERMINAL] }
  const shown = await show(createElement(DeviceNotes, { state: fakeState(client).state, data, device: bridge }))
  expect(asked).toEqual([['grant.unproven', {}]])
  expect(noted).toEqual([{ adopted: true }])
  expect(text()).toBe('')

  const browser = fakeClient('read', null)
  await shown.again(createElement(DeviceNotes, { state: fakeState(browser.client).state, data, device: null }))
  expect(browser.asked).toEqual([])
  expect(text()).toContain('This app only reads')
  expect(document.querySelectorAll('button')).toHaveLength(0)
})

test('starting over forgets the other apps, takes over again and connects anew', async () => {
  const waiting = { ...OWN, state: 'pending' as const }
  const { client, asked } = fakeClient('terminal', waiting)
  const { state, reconnect } = fakeState(client)
  const { bridge, noted } = fakeBridge({ adopted: true, wasAccepted: true })
  const data = { ...NO_DATA, loaded: true, devices: [waiting, TERMINAL] }
  await show(createElement(DeviceNotes, { state, data, device: bridge }))
  expect(text()).toContain('Vecdo knew this app before and no longer does: another app started over.')
  expect(asked).toEqual([])

  await press('Start over here')
  await press('Start over')
  expect(asked).toEqual([['device.startOver', {}]])
  // What the forgotten apps had signed is taken over by this one at the next connection.
  expect(noted).toEqual([{ adopted: false }])
  expect(reconnect).toHaveBeenCalledOnce()
})

test('the app connects again when the engine says something else of its device', async () => {
  const waiting = { ...OWN, state: 'pending' as const }
  expect(outdated(waiting, [waiting, TERMINAL])).toBe(false)
  // Another app said "It is mine" of this one, or forgot it by starting over.
  expect(outdated(waiting, [OWN, TERMINAL])).toBe(true)
  expect(outdated(OWN, [TERMINAL, LATER])).toBe(true)
  // Without a device, or without a list, there is nothing to compare.
  expect(outdated(null, [OWN])).toBe(false)
  expect(outdated(OWN, [])).toBe(false)

  const { state, reconnect } = fakeState(fakeClient('terminal', waiting).client)
  const { bridge } = fakeBridge()
  const data = { ...NO_DATA, loaded: true, devices: [waiting, TERMINAL] }
  const shown = await show(createElement(DeviceNotes, { state, data, device: bridge }))
  expect(reconnect).not.toHaveBeenCalled()
  await shown.again(createElement(DeviceNotes, { state, data: { ...data, devices: [OWN, TERMINAL] }, device: bridge }))
  expect(reconnect).toHaveBeenCalledOnce()
})

const decision = (fields: Partial<Decision>): Decision => ({
  ...{ id: crypto.randomUUID(), chatId: crypto.randomUUID(), turnId: crypto.randomUUID(), accountId: 'a' },
  ...{ category: 'push', title: 'Push login-copy to GitHub', detail: null, about: null, options: [], multiple: false },
  ...{ status: 'answered', answer: PERMISSION.once, createdAt: 0, answeredAt: 0, byVecdo: false },
  ...{ byDecider: false, deciding: false, trash: null, also: [], consequence: null },
  ...fields,
})

test('a yes from the terminal says that it counted once, and other answers stay as they are', () => {
  expect(countedOnce(decision({ fromTerminal: true }))).toBe('Allow — counted once')
  expect(resultOf(decision({ fromTerminal: true }))).toBe('Allow — counted once')
  expect(resultOf(decision({}))).toBe('Allowed')
  expect(countedOnce(decision({}))).toBeNull()
  expect(countedOnce(decision({ fromTerminal: true, answer: PERMISSION.no }))).toBeNull()
  expect(resultOf(decision({ fromTerminal: true, answer: PERMISSION.no }))).toBe('Not allowed')
  // "Allow" as the answer to a question, a sign-in or money is the user's own word.
  for (const category of ['question', 'signIn', 'spend'] as const) {
    expect(countedOnce(decision({ fromTerminal: true, category }))).toBeNull()
  }
  expect(resultOf(decision({ fromTerminal: true, category: 'question' }))).toBe('Answered “Allow”')
})

test('answers from the terminal are kept when they come, and the chat marks them', async () => {
  const fromTerminal = decision({ fromTerminal: true })
  const question = decision({ fromTerminal: true, category: 'question', answer: 'Blue' })
  const own = decision({})
  const waiting = decision({ status: 'waiting', answer: null, answeredAt: null })
  let data: EngineData = { ...NO_DATA, waiting: [{ ...fromTerminal, status: 'waiting', answer: null }] }
  for (const each of [fromTerminal, own, waiting, question]) data = applyDecision(data, each)
  expect(data.fromTerminal).toEqual([fromTerminal, question])
  expect(data.waiting).toEqual([waiting])

  const answer = (key: string, of: Decision, question: string): Block => ({
    ...{ type: 'answer', key, decisionId: of.id, question, answer: of.answer ?? '', at: 1 },
  })
  // An answer by itself, a text between, then two answers that follow each other in one card.
  const blocks: Block[] = [
    answer('1', fromTerminal, 'Push login-copy to GitHub'),
    { type: 'text', key: '2', text: 'Pushed.', at: 2 } as Block,
    answer('3', question, 'Which colour?'),
    answer('4', own, 'Deploy the preview'),
  ]
  await show(
    createElement(Conversation, {
      ...{ blocks, nameOf: () => ({ name: 'Claude A', account: null }), turn: null, folder: null },
      ...{ onContinue: null, skills: [], onOpenSkill: () => {}, fromTerminal: data.fromTerminal },
    }),
  )
  expect(text()).toContain('Allow — counted once')
  expect(text().split(FROM_TERMINAL)).toHaveLength(3)
  // The user's own yes in the app is neither marked nor counted once.
  expect(text()).toContain(`1Which colour?Blue${FROM_TERMINAL}`)
  expect(text()).toMatch(/2Deploy the previewAllow$/)
})

test('what the user wrote on their phone says so in the chat, and nothing else does', async () => {
  const turnId = crypto.randomUUID()
  const event = (seq: number, fields: TurnEvent): ChatEvent => ({ chatId: 'bot', seq, turnId, at: seq, event: fields })
  const blocks = transcript([
    event(1, { type: 'turn.started', accountId: 'a', model: 'opus', text: 'How is it going?', fromPhone: 'Pixel' }),
    event(2, { type: 'message.added', id: 'm1', text: 'And the tests?', fromPhone: 'Pixel' }),
    event(3, { type: 'message.added', id: 'm2', text: 'I am back' }),
  ])
  await show(
    createElement(Conversation, {
      ...{ blocks, nameOf: () => ({ name: 'Claude A', account: null }), turn: null, folder: null },
      ...{ onContinue: null, skills: [], onOpenSkill: () => {} },
    }),
  )
  const marked = [...document.querySelectorAll('[title="You wrote this on Pixel"]')]
  expect(marked.map(({ textContent }) => textContent)).toEqual(['from your phone', 'from your phone'])
  expect(text()).toMatch(
    /How is it going\?from your phone.*And the tests\?from your phone.*I am back(?!from your phone)/,
  )
})
