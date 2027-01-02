import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  accessSubject,
  allowedSubject,
  answerSubject,
  canonical,
  challengeText,
  covers,
  type Device,
  deviceSubject,
  fullPermissionSubject,
  introductionText,
  isGoverning,
  type Level,
  methods,
  type Params,
  PERMISSION,
  PHONE_DAYS,
  type PhoneParams,
  type Proof,
  phoneSubject,
  phoneText,
  RequestError,
  type Result,
  requestText,
  type Subject,
  settingSubjects,
  type Unproven,
} from '@vecdo/protocol'
import { settingInWords } from './confirmations.ts'
import { isPhoneKey, newTerminalKey, phoneSigned, publicOf, signed, signText, TERMINAL_KEY } from './device-key.ts'
import { createOwn, renameOver } from './own-files.ts'
import type { Store, StoredDevice, StoredProof } from './store.ts'
import { sealClosed } from './windows-helper.ts'

// What proves that an answer comes from the user, as the owner decided on 2026-12-19.
//
// The key in `engine.json` alone only reads. Every app of the user has a key of its own, which it made and keeps itself,
// like in the keychain: the engine knows only the public half. `vecdo` in a terminal has a key among Vecdo's own files
// (`terminal.key`), which no guard lets read: it proves less, because every program of the user outside a guard can
// read it. So a terminal starts and continues tasks and answers once, and what grants more waits for a yes in an app;
// only where the engine knows no app, like on a server, the terminal stands in for it.
//
// The engine keeps the signed request with what it granted (`granted`), and a row that grants something without one
// grants nothing: Full access of a project, a command that is always allowed, a setting of what agents may do, an answer
// for a whole task, a device. So writing the database file grants nothing either.
//
// A phone of the user is known here too, as the owner chose on 2026-12-23, but it is no app: an app adds it with its
// signature, it comes in by a door of its own (`phones.ts`) and may do only what that door has, and nothing that it
// signs grants anything. It ends with the app that added it, when that one is forgotten, and by itself when nobody used
// it for `PHONE_DAYS`.
//
// What this does not close, honestly: a program of the user outside every guard can read the key of the terminal and
// start over as the first app (`startOver`), which every app that was known says to the user; and whoever kept an old
// copy of the database can put back what was granted then.

/** The answers that count for a whole task, also the one of older versions. */
const FOR_TASK = [PERMISSION.forTask, PERMISSION.everything, 'Allow everything in this task'] as const

/** The file with the key of the terminal: the key, or after the user took it away only its public half. */
interface TerminalFile {
  id: string
  publicKey: string
  privateKey: string | null
}

/** What a setting that waits to be taken over does, in the words of the settings where they have some. */
function settingLabel(key: string, subject: Subject): string {
  const raw = `${subject.what.slice('setting '.length)}: ${subject.value}`
  const part = subject.what.slice(`setting ${key}.`.length)
  let words: string | undefined
  try {
    const value: unknown = JSON.parse(subject.value)
    words = settingInWords(key, part ? { [part]: value } : value)[0]
  } catch {}
  // Without words of its own, the setting as it is kept says more.
  if (!words || /^(change the setting|set) /.test(words)) return raw.length > 200 ? `${raw.slice(0, 199)}…` : raw
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

const same = (a: Subject, b: Subject) => a.what === b.what && a.value === b.value

const PHONE_MS = PHONE_DAYS * 24 * 60 * 60_000
/** Whether nobody has used a phone for so long that it is forgotten. */
const isIdle = ({ kind, addedAt, seenAt }: StoredDevice) =>
  kind === 'phone' && Date.now() - Math.max(addedAt, seenAt ?? 0) > PHONE_MS

/** What granted that a device is one, by its kind. */
const subjectOf = ({ id, kind, publicKey }: StoredDevice): Subject =>
  kind === 'phone' ? phoneSubject(id, publicKey) : deviceSubject(id, publicKey)

/**
 * Whether what the user wrote on a phone is still from one of theirs: not once they removed it, like a lost one, or when
 * nobody used it for long. By its id, never by its name, which another phone of theirs may have as well.
 */
export const isTheirPhone = (store: Pick<Store, 'listDevices' | 'isGranted'>, id: string | null): boolean =>
  store
    .listDevices()
    .some((one) => one.id === id && one.kind === 'phone' && !isIdle(one) && store.isGranted(subjectOf(one)))

export class Devices {
  readonly #store: Store
  readonly #file: string
  readonly #listeners = new Set<(devices: Device[]) => void>()
  /** The key of the terminal, which the engine makes itself. */
  #terminal: TerminalFile
  /** The devices that are what their rows say, by id: an app is here only with how it came. */
  #known = new Map<string, StoredDevice>()
  /** The signatures that were checked already, which never change. */
  readonly #checked = new Map<string, boolean>()

  constructor(store: Store, dataDir: string) {
    this.#store = store
    this.#file = join(dataDir, TERMINAL_KEY)
    this.#terminal = this.#readTerminal() ?? this.#newTerminal()
    this.#load()
    store.useGrants((subject) => this.granted(subject))
  }

  /** Calls `listener` with all devices, each time one changed. */
  onChange(listener: (devices: Device[]) => void): void {
    this.#listeners.add(listener)
  }

  /** What a connection signs to prove its device: new for each one, so that no signature counts twice. */
  challenge(): string {
    return randomBytes(32).toString('base64url')
  }

  /** The devices that the engine knows, the first added first. */
  list(): Device[] {
    return [...this.#known.values()]
      .filter((device) => !isIdle(device))
      .sort((a, b) => a.addedAt - b.addedAt)
      .map(({ introduction: _, ...device }) => device)
  }

  /**
   * What the connection of a device may do now. An accepted app: everything. The terminal, and an app that waits to be
   * accepted: tasks and answers that count once; where the engine knows no app at all, the terminal stands in for one.
   * Never a phone, which has a door of its own.
   */
  levelOf(deviceId: string | null): Level {
    const device = deviceId === null ? undefined : this.#known.get(deviceId)
    if (!device || device.kind === 'phone') return 'read'
    if (device.kind === 'terminal') return this.#apps().length === 0 ? 'app' : 'terminal'
    return device.state === 'accepted' ? 'app' : 'terminal'
  }

  /** Whether this is the terminal where the engine knows no app. */
  standsIn(deviceId: string | null): boolean {
    return deviceId !== null && this.#known.get(deviceId)?.kind === 'terminal' && this.#apps().length === 0
  }

  /**
   * The device of a connection, when it signed the challenge of that connection. An app that the engine does not know
   * comes in with the signature of the key of the terminal: as the first app it is accepted, else it waits until an
   * accepted app says it is the user's. Whoever proves nothing only reads.
   */
  prove(challenge: string, params: Params<'device.prove'>): Result<'device.prove'> {
    const nothing = { level: 'read' as const, device: null, standsIn: false }
    const { id, kind, name, publicKey, tied, signature, introduction } = params
    let device = this.#known.get(id)
    if (device && (device.kind !== kind || (kind === 'app' && device.publicKey !== publicKey))) return nothing
    const key = device?.publicKey ?? publicKey
    if (!signed(key, challengeText(id, challenge), signature)) return nothing
    if (!device) {
      // Only the key of the terminal brings in an app, and never a second terminal.
      if (kind !== 'app' || !introduction) return nothing
      if (!signed(this.#terminal.publicKey, introductionText(id, publicKey), introduction)) return nothing
      const state = this.#apps().length === 0 ? 'accepted' : 'pending'
      device = {
        id,
        kind,
        name,
        publicKey,
        state,
        tied,
        addedAt: Date.now(),
        addedBy: null,
        introduction,
        seenAt: null,
      }
      this.#store.putDevice(device)
    } else if (kind === 'app' && (device.name !== name || device.tied !== tied)) {
      // How it calls itself, and whether its key is tied to its app, is what it says: neither decides anything.
      this.#store.putDevice({ ...device, name, tied })
    }
    this.#store.seenDevice(id, Date.now())
    this.#load()
    this.#changed()
    const now = this.#known.get(id)
    if (!now) return nothing
    const { introduction: _, ...known } = now
    return { level: this.levelOf(id), device: known, standsIn: this.standsIn(id) }
  }

  /** An accepted app says that a pending one is the user's. Its signed request is kept as how the device came. */
  accept(id: string, publicKey: string, by: string): Device {
    const device = this.#stored(id)
    if (device.kind !== 'app' || device.publicKey !== publicKey) {
      throw new RequestError('invalid', 'This is not the device that was shown')
    }
    this.#store.putDevice({ ...device, state: 'accepted', addedBy: by })
    return this.#reloaded(id)
  }

  /** An accepted app adds a phone of the user, with the key that the phone showed it. Its signed request is kept. */
  add({ id, kind, name, publicKey, tied }: Params<'device.add'>, by: string): Device {
    if (this.#store.listDevices().some((device) => device.id === id)) {
      throw new RequestError('invalid', 'This device is known already')
    }
    if (!isPhoneKey(publicKey)) throw new RequestError('invalid', 'This is not the key of a phone')
    this.#store.putDevice({
      ...{ id, kind, name, publicKey, state: 'accepted', tied },
      ...{ addedAt: Date.now(), addedBy: by, introduction: null, seenAt: null },
    })
    return this.#reloaded(id)
  }

  /** A phone that the engine knows now, `null` when it was removed, or forgotten because nobody used it. */
  phone(id: string): Device | null {
    const known = this.#known.get(id)
    if (known?.kind !== 'phone' || isIdle(known)) return null
    const { introduction: _, ...phone } = known
    return phone
  }

  /** The phone of a line, when it signed the challenge of that line. `null` for every other, whatever is wrong. */
  provePhone(challenge: string, { id, signature }: PhoneParams<'phone.prove'>): Device | null {
    const phone = this.phone(id)
    if (!phone || !phoneSigned(phone.publicKey, phoneText(id, challenge), signature)) return null
    this.#store.seenDevice(id, Date.now())
    this.#load()
    this.#changed()
    return this.phone(id)
  }

  /** Whether this device is the terminal, and not an app that waits to be accepted. */
  isTerminal(deviceId: string | null): boolean {
    return deviceId !== null && this.#known.get(deviceId)?.kind === 'terminal'
  }

  /** Forgets a device. What only it had granted grants nothing from now on. Never the device that asks. */
  remove(id: string, by: string): void {
    if (id === by) throw new RequestError('invalid', 'A device cannot remove itself')
    const device = this.#store.listDevices().find((each) => each.id === id)
    if (!device) return
    if (device.kind === 'terminal') {
      this.terminal(false)
      return
    }
    this.#forget(device)
    this.#load()
    // The phones that only this one had added are gone for good, also when it comes back one day.
    for (const row of this.#store.listDevices()) {
      if (row.kind === 'phone' && !this.#known.has(row.id)) this.#forget(row)
    }
    this.#changed()
  }

  /**
   * A pending app becomes the first app, and every other app is forgotten: for when no accepted app of the user is left,
   * like after the keychain lost its key. It came with the key of the terminal, which is all this needs, so every app
   * that was known before tells the user that it is no longer the one. The phones go with the apps that added them.
   */
  startOver(by: string): Device {
    const device = this.#known.get(by)
    if (device?.kind !== 'app' || !device.introduction) {
      throw new RequestError('unauthorized', 'Only an app that came with the key of the terminal can start over')
    }
    for (const other of this.#store.listDevices()) if (other.kind !== 'terminal' && other.id !== by) this.#forget(other)
    this.#store.putDevice({ ...device, state: 'accepted', addedBy: null, addedAt: Date.now() })
    console.error(`The devices were started over by the app "${device.name}" (${by})`)
    return this.#reloaded(by)
  }

  /** Takes the key of the terminal away, after which `vecdo` in a terminal only reads, or makes a new one. */
  terminal(on: boolean): Device[] {
    if (on === (this.#terminal.privateKey !== null)) return this.list()
    const before = this.#terminal
    this.#terminal = on ? this.#newTerminal() : this.#writeTerminal({ ...before, privateKey: null })
    this.#store.removeDevice(before.id)
    if (on) {
      // The apps that came with the key of before came with the engine's word, which it gives again with the new key.
      for (const device of this.#known.values()) {
        if (device.kind !== 'app' || !device.introduction) continue
        const introduction = signText(
          this.#terminal.privateKey as string,
          introductionText(device.id, device.publicKey),
        )
        this.#store.putDevice({ ...device, introduction })
      }
    }
    this.#load()
    this.#changed()
    return this.list()
  }

  /** Whether `proof` is the signature of this device on exactly this request, as it came. */
  verified(deviceId: string, proof: Proof, method: string, params: unknown): boolean {
    const device = this.#known.get(deviceId)
    return !!device && signed(device.publicKey, requestText(deviceId, proof.at, method, params), proof.signature)
  }

  /**
   * Does `work`, the request of a device, with what it grants kept beside its signature. What it grants is there before
   * the work reads it, and is as before when the work fails.
   */
  async keeping<T>(
    deviceId: string,
    proof: Proof,
    method: string,
    params: unknown,
    subjects: readonly Subject[],
    work: () => T | Promise<T>,
  ): Promise<T> {
    const before = subjects.map(({ what }) => ({ what, was: this.#store.findGranted(what) }))
    const kept: StoredProof = { id: randomUUID(), deviceId, method, params: canonical(params), ...proof }
    this.#store.keepGranted(kept, subjects)
    try {
      return await work()
    } catch (error) {
      for (const { what, was } of before) {
        // Work can take minutes: what another request granted meanwhile stays.
        if (this.#store.findGranted(what)?.proof.id !== kept.id) continue
        if (was) this.#store.keepGranted(was.proof, [{ what, value: was.value }])
        else this.#store.removeGranted(what)
      }
      throw error
    } finally {
      // A device may have come or gone with it.
      this.#load()
    }
  }

  /**
   * Whether a device of the user granted exactly this: a request is kept that says so, signed by an accepted app, or by
   * the terminal where the engine knows no app. Never by a phone. The store asks this for every row that grants
   * something.
   */
  granted(subject: Subject, devices: ReadonlyMap<string, StoredDevice> = this.#known): boolean {
    const row = this.#store.findGranted(subject.what)
    if (!row || row.value !== subject.value) return false
    const { proof } = row
    const device = devices.get(proof.deviceId)
    if (!device || device.kind === 'phone') return false
    const apps = [...devices.values()].filter(({ kind }) => kind === 'app')
    const counts = device.kind === 'app' ? device.state === 'accepted' : apps.length === 0
    if (!counts) return false
    let params: unknown
    try {
      params = JSON.parse(proof.params)
    } catch {
      return false
    }
    const key = `${device.publicKey} ${proof.at} ${proof.method} ${proof.params} ${proof.signature}`
    let good = this.#checked.get(key)
    if (good === undefined) {
      good = signed(device.publicKey, requestText(device.id, proof.at, proof.method, params), proof.signature)
      if (this.#checked.size > 5_000) this.#checked.clear()
      this.#checked.set(key, good)
    }
    if (!good) return false
    // As the engine read the request then: what it does not know in it never counted.
    const schema = Object.hasOwn(methods, proof.method) ? methods[proof.method as keyof typeof methods].params : null
    const read = schema?.safeParse(params)
    return covers(proof.method, read?.success ? read.data : params).some((each) => same(each, subject))
  }

  /**
   * What grants something in the database without the signature of a device that counts: what was allowed before the
   * devices had keys, which the first app takes over once and shows to the user.
   */
  unproven(): Unproven[] {
    const found: Unproven[] = []
    const store = this.#store
    for (const { id, name } of store.storedFullAccess()) {
      const subject = accessSubject(id)
      if (!this.granted(subject)) found.push({ ...subject, kind: 'access', label: `Full access for ${name}` })
    }
    for (const { id, name } of store.storedFullPermission()) {
      const subject = fullPermissionSubject(id, true)
      if (!this.granted(subject)) found.push({ ...subject, kind: 'setting', label: `Full permission in ${name}` })
    }
    const names = new Map(store.listProjects().map(({ id, name }) => [id, name]))
    const seen = new Set<string>()
    for (const row of store.listAllowed(undefined, true)) {
      const subject = allowedSubject(row.projectId, row)
      if (seen.has(subject.what) || this.granted(subject)) continue
      seen.add(subject.what)
      const where = names.get(row.projectId) ?? 'a project'
      found.push({ ...subject, kind: 'allowed', label: `Always allowed in ${where}: ${row.detail ?? row.title}` })
    }
    const stored = store.storedSettings() as Record<string, unknown>
    const counting = store.getSettings() as Record<string, unknown>
    for (const [key, value] of Object.entries(stored)) {
      if (!isGoverning(key)) continue
      const now = new Set(settingSubjects(key, counting[key]).map(({ what, value: each }) => `${what}=${each}`))
      for (const subject of settingSubjects(key, value)) {
        if (now.has(`${subject.what}=${subject.value}`)) continue
        found.push({ ...subject, kind: 'setting', label: settingLabel(key, subject) })
      }
    }
    for (const { id, answer, title } of store.answersWith(FOR_TASK)) {
      const subject = answerSubject(id, answer)
      if (!this.granted(subject)) found.push({ ...subject, kind: 'answer', label: `${answer}: ${title}` })
    }
    return found
  }

  /** Of these, what an app may take over: only what grants something in the database now without a signature. */
  adoptable(subjects: readonly Subject[], by: string): Subject[] {
    // Only the first app, which came with the key of the terminal, or the terminal where it stands in: an app that
    // another one accepted later takes over nothing, so that a row written in between never comes in with it.
    const device = this.#known.get(by)
    const first = device?.kind === 'app' ? device.state === 'accepted' && !device.addedBy : this.standsIn(by)
    if (!device || !first) return []
    const open = this.unproven()
    return subjects.filter((subject) => open.some((each) => same(each, subject)))
  }

  /** Whether an answer that counts for a whole task is one that a device of the user gave. */
  answered(decisionId: string, answer: string): boolean {
    return this.granted(answerSubject(decisionId, answer))
  }

  #apps(): StoredDevice[] {
    return [...this.#known.values()].filter(({ kind }) => kind === 'app')
  }

  /** Takes a device out of the database, with what said that it is one. */
  #forget(device: StoredDevice): void {
    this.#store.removeDevice(device.id)
    this.#store.removeGranted(subjectOf(device).what)
  }

  #stored(id: string): StoredDevice {
    const device = this.#store.listDevices().find((each) => each.id === id)
    if (!device) throw new RequestError('not_found', 'Vecdo does not know this device')
    return device
  }

  #reloaded(id: string): Device {
    this.#load()
    this.#changed()
    const device = this.#known.get(id)
    if (!device) throw new RequestError('invalid', 'The device did not prove how it came')
    const { introduction: _, ...known } = device
    return known
  }

  /**
   * Reads the devices again, and keeps only those that are what their rows say: the terminal as its file says, an app
   * that came with the signature of the terminal's key, and an app or a phone whose row an accepted app signed. So a row
   * that something wrote into the database is no device.
   */
  #load(): void {
    const terminal = this.#terminal
    const rows = this.#store.listDevices()
    const known = new Map<string, StoredDevice>()
    if (terminal.privateKey !== null) {
      const row = rows.find((each) => each.id === terminal.id)
      const device: StoredDevice = {
        ...{ id: terminal.id, kind: 'terminal', name: 'Terminal on this computer', publicKey: terminal.publicKey },
        ...{ state: 'accepted', tied: false, addedAt: row?.addedAt ?? Date.now(), addedBy: null, introduction: null },
        seenAt: row?.seenAt ?? null,
      }
      if (!row || row.publicKey !== device.publicKey || row.kind !== 'terminal') this.#store.putDevice(device)
      known.set(device.id, device)
    }
    const apps = rows.filter((row) => row.kind === 'app' && row.id !== terminal.id)
    let first = false
    for (const row of apps) {
      const came =
        row.introduction !== null &&
        signed(terminal.publicKey, introductionText(row.id, row.publicKey), row.introduction)
      if (!came) continue
      // The first app that came with the key of the terminal is accepted by that alone. Every other one waits until an
      // accepted app says it is the user's, whatever its row claims.
      const alone = row.state === 'accepted' && !row.addedBy && !first
      if (alone) first = true
      known.set(row.id, { ...row, state: alone ? 'accepted' : 'pending' })
    }
    // Then the apps whose rows an accepted app signed, each of which may have signed others.
    for (let more = true; more; ) {
      more = false
      for (const row of apps) {
        if (!row.addedBy || row.state !== 'accepted' || known.get(row.id)?.state === 'accepted') continue
        if (!this.granted(deviceSubject(row.id, row.publicKey), known)) continue
        known.set(row.id, row)
        more = true
      }
    }
    // The phones last, when it is known whose signature counts. One that nobody used for long goes for good.
    for (const row of rows) {
      if (row.kind !== 'phone' || known.has(row.id)) continue
      if (isIdle(row)) this.#forget(row)
      else if (this.granted(phoneSubject(row.id, row.publicKey), known)) known.set(row.id, row)
    }
    this.#known = known
  }

  #changed(): void {
    const devices = this.list()
    for (const listener of this.#listeners) listener(devices)
  }

  #readTerminal(): TerminalFile | null {
    try {
      const { id, privateKey, publicKey } = JSON.parse(readFileSync(this.#file, 'utf8')) as Partial<TerminalFile>
      if (typeof id !== 'string') return null
      if (typeof privateKey === 'string') return { id, privateKey, publicKey: publicOf(privateKey) }
      return typeof publicKey === 'string' ? { id, privateKey: null, publicKey } : null
    } catch {
      return null
    }
  }

  #newTerminal(): TerminalFile {
    return this.#writeTerminal(newTerminalKey())
  }

  /** Written like `engine.json`: under another name that no guard lets read either, then moved into place. */
  #writeTerminal(key: TerminalFile): TerminalFile {
    const part = `${this.#file}.new`
    rmSync(part, { force: true })
    createOwn(part, JSON.stringify(key), 0o600, 0, () => sealClosed([part]))
    renameOver(part, this.#file)
    return key
  }
}
