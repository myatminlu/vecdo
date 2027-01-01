import type { EngineClient } from '@vecdo/client'
import type { Confirmation, Device, Level, Unproven } from '@vecdo/protocol'
import type { DeviceBridge, OwnDevice } from '../../shared/device.ts'
import { timeOfDay } from '../task/transcript.ts'

// What the app shows of the devices, whose keys prove that an answer comes from the user, without React, so that tests
// can check it: the rows of Settings › Devices, the note on top of the window, what the terminal asks, and what the
// first app takes over once.

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const DAY_OF_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/** Like "Dec 19", or "Dec 19, 2025" in another year. */
export function dateOf(at: number, now = Date.now()): string {
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear()
  return (sameYear ? DAY : DAY_OF_YEAR).format(at)
}

/** Like "today 10:42 am", or the date on another day. */
export function whenAdded(at: number, now = Date.now()): string {
  const today = new Date(at).toDateString() === new Date(now).toDateString()
  return today ? `today ${timeOfDay(at)}` : dateOf(at, now)
}

/** What a button of a device asks of the engine. */
export type DeviceAction =
  | { label: 'Remove' | 'Remove it'; look: 'secondary'; method: 'device.remove'; params: { id: string } }
  | { label: 'It is mine'; look: 'primary'; method: 'device.accept'; params: { id: string; publicKey: string } }
  | { label: 'Remove' | 'Add again'; look: 'secondary'; method: 'device.terminal'; params: { on: boolean } }

/** Sends what a button of a device asks. The app signs what grants something by itself (`EngineClient.request`). */
export function sendAction(client: Pick<EngineClient, 'request'>, action: DeviceAction): Promise<unknown> {
  if (action.method === 'device.remove') return client.request('device.remove', action.params)
  if (action.method === 'device.accept') return client.request('device.accept', action.params)
  return client.request('device.terminal', action.params)
}

export const removeIt = ({ id }: Device): DeviceAction => ({
  ...{ label: 'Remove it', look: 'secondary' },
  ...{ method: 'device.remove', params: { id } },
})

/** "It is mine": with the key that this app saw, so that its signature covers exactly that one. */
export const itIsMine = ({ id, publicKey }: Device): DeviceAction => ({
  ...{ label: 'It is mine', look: 'primary' },
  ...{ method: 'device.accept', params: { id, publicKey } },
})

/** Settings › Devices: one row. */
export interface DeviceRow {
  key: string
  name: string
  /** Next to the name, like "this one". `warn`: in the colour of what waits. */
  chips: { text: string; warn?: boolean }[]
  detail: string
  actions: DeviceAction[]
}

const PENDING = 'Waits until you say it is yours. What it grants counts for nothing until then.'

/** What the row of this app says under its name. */
function ownDetail(device: Device, mac: boolean, now: number): string {
  if (device.state === 'pending') return PENDING
  if (device.tied) return `Its key is in the keychain, for the signed app alone. Added ${dateOf(device.addedAt, now)}.`
  return mac
    ? 'This build is not signed, so another program of yours could use its key. A release of Vecdo keeps it for the app alone.'
    : 'On this system another program of yours could use its key.'
}

/** What a phone may do, which is less than an app, and whether it is still used: one that was lost says so here. */
function phoneDetail({ addedAt, seenAt }: Device, now: number): string {
  const used = seenAt === null ? 'not used yet' : `last used ${whenAdded(seenAt, now)}`
  return `Writes to Vecdo Bot, reads what waits for you and stops it. Added ${dateOf(addedAt, now)}, ${used}.`
}

/**
 * The rows of Settings › Devices: this app, the terminal, also when it was removed, the other apps of the user, their
 * phones, and the apps that wait until the user says they are theirs. `ownId`: the device of this app, `null` without
 * one, like in a browser.
 */
export function deviceRows(
  devices: Device[],
  ownId: string | null,
  { mac, now = Date.now() }: { mac: boolean; now?: number },
): DeviceRow[] {
  const here = mac ? 'this Mac' : 'this computer'
  const rows: DeviceRow[] = []
  const own = devices.find(({ id, kind }) => kind === 'app' && id === ownId)
  if (own) {
    rows.push({
      key: own.id,
      name: `${mac ? 'This Mac' : 'This computer'} — Vecdo app`,
      chips: [{ text: 'this one' }, ...(own.tied ? [] : [{ text: 'not tied to the app', warn: true }])],
      detail: ownDetail(own, mac, now),
      actions: [],
    })
  }
  const terminal = devices.find(({ kind }) => kind === 'terminal')
  rows.push({
    key: terminal?.id ?? 'terminal',
    name: `Terminal on ${here}`,
    chips: [],
    detail: terminal
      ? `Answers from vecdo count once and are marked. Added ${dateOf(terminal.addedAt, now)}.`
      : 'Removed: vecdo in a terminal only reads.',
    actions: [
      {
        ...{ label: terminal ? 'Remove' : 'Add again', look: 'secondary' },
        ...{ method: 'device.terminal', params: { on: !terminal } },
      },
    ],
  })
  const others = devices.filter(({ id, kind }) => kind === 'app' && id !== ownId)
  const phones = devices.filter(({ kind }) => kind === 'phone')
  for (const device of others.filter(({ state }) => state === 'accepted')) {
    // The engine knows a phone only by the signature of the app that added it.
    const its = phones.filter(({ addedBy }) => addedBy === device.id).map(({ name }) => name)
    const goes = its.length > 0 ? ` Removing it also removes what it added: ${its.join(', ')}.` : ''
    rows.push({
      key: device.id,
      name: device.name,
      chips: [],
      detail: `Added ${dateOf(device.addedAt, now)}.${goes}`,
      actions: [{ label: 'Remove', look: 'secondary', method: 'device.remove', params: { id: device.id } }],
    })
  }
  for (const device of phones) {
    rows.push({
      key: device.id,
      name: device.name,
      chips: [{ text: 'phone' }, ...(device.tied ? [] : [{ text: 'not tied to the phone', warn: true }])],
      detail: phoneDetail(device, now),
      actions: [{ label: 'Remove', look: 'secondary', method: 'device.remove', params: { id: device.id } }],
    })
  }
  for (const device of others.filter(({ state }) => state === 'pending')) {
    rows.push({
      key: device.id,
      name: device.name,
      chips: [],
      detail: PENDING,
      actions: [removeIt(device), itIsMine(device)],
    })
  }
  return rows
}

/** The note on top of the window, until what it tells is settled. */
export type DeviceNote =
  /** An app came later, with the key of the terminal: it waits until this app says it is the user's. */
  | { kind: 'unknown'; title: string; text: string; device: Device }
  /** This app is the one that waits. */
  | { kind: 'waiting'; title: string; text: string }
  /** This app proved nothing, so it only reads. */
  | { kind: 'reads'; title: string; text: string }

/**
 * What the user has to know about the devices now, `null` when nothing. `level`: what this connection may do.
 * `wasAccepted`: the engine accepted this app before, as the app itself remembers.
 */
export function deviceNote(
  level: Level,
  ownId: string | null,
  devices: Device[],
  { wasAccepted, now = Date.now() }: { wasAccepted: boolean; now?: number },
): DeviceNote | null {
  if (level === 'read') {
    return {
      kind: 'reads',
      title: 'This app only reads',
      text: 'Vecdo has no key of the terminal that would bring this app in. Add the terminal again from an app that is accepted.',
    }
  }
  if (level === 'terminal') {
    return {
      kind: 'waiting',
      title: 'This app is not accepted as yours yet',
      text: wasAccepted
        ? 'Vecdo knew this app before and no longer does: another app started over. Until it is accepted, answers from here count once and settings cannot be changed.'
        : 'Another Vecdo app was added on this computer first. Say "It is mine" there, in Settings › Devices, or start over here.',
    }
  }
  // The one that waited longest first: the next one shows when it is settled.
  const device = devices.find(({ id, kind, state }) => kind === 'app' && state === 'pending' && id !== ownId)
  if (!device) return null
  return {
    kind: 'unknown',
    title: 'Vecdo knows a device that this app did not add',
    text: `"${device.name}", added ${whenAdded(device.addedAt, now)}. What it granted counts for nothing until you say it is yours.`,
    device,
  }
}

/**
 * Whether the engine says something else of the device of this app now than when it connected, like after another app
 * said "It is mine" or started over: connecting again then says anew what this app may do. `own`: the device as the
 * connection knows it. Never without a list, which an engine sends only to a device it knows.
 */
export function outdated(own: Device | null, devices: Device[]): boolean {
  if (!own || devices.length === 0) return false
  const now = devices.find(({ id }) => id === own.id)
  return !now || now.state !== own.state
}

/** The title of what the terminal asks, like "Give Shop Full access": the engine says it after "From the terminal:". */
export const askedTitle = ({ title }: Pick<Confirmation, 'title'>) =>
  `${title.charAt(0).toUpperCase()}${title.slice(1)}`

/** Whether the exact request is too long to show at once: more than three lines, which then open with a click. */
export const isLong = (detail: string) => detail.trimEnd().split('\n').length > 3

const GROUPS: { kind: Unproven['kind']; title: string }[] = [
  { kind: 'access', title: 'Full access' },
  { kind: 'allowed', title: 'Always allowed' },
  { kind: 'setting', title: 'Settings' },
  { kind: 'answer', title: 'For a task' },
]

/** What the app took over, by what it is, in the order the dialog shows it, without the groups that have nothing. */
export function takenOver(unproven: Unproven[]): { kind: Unproven['kind']; title: string; labels: string[] }[] {
  return GROUPS.map(({ kind, title }) => ({
    ...{ kind, title },
    labels: unproven.filter((each) => each.kind === kind).map(({ label }) => label),
  })).filter(({ labels }) => labels.length > 0)
}

/**
 * The first start of an app that the engine accepted: it remembers that it was accepted, and takes over once what was
 * allowed before the devices had keys, with its signature. Gives what it took over, for the dialog that says so once;
 * nothing when there was nothing or it was done before. When the engine refuses, nothing is remembered, so that the
 * next start tries again.
 */
export async function takeOver(
  client: Pick<EngineClient, 'level' | 'device' | 'request'>,
  device: Pick<DeviceBridge, 'own' | 'note'>,
): Promise<Unproven[]> {
  // Only as the user, and only where the engine knows this device: an engine before the devices had keys knows none.
  if (client.level !== 'app' || !client.device) return []
  const own: OwnDevice = await device.own()
  if (!own.wasAccepted) await device.note({ wasAccepted: true })
  if (own.adopted) return []
  // Only the first app takes over, as the engine has it: one that another app accepted later starts with nothing.
  if (client.device.addedBy !== null) {
    await device.note({ adopted: true })
    return []
  }
  const unproven = await client.request('grant.unproven', {})
  if (unproven.length > 0) {
    await client.request('grant.adopt', { subjects: unproven.map(({ what, value }) => ({ what, value })) })
  }
  await device.note({ adopted: true })
  return unproven
}
