import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { VoiceKeyState } from '@vecdo/protocol'
import type { VoiceKey } from '../shared/voice.ts'
import type { Keeper } from './device-store.ts'

// Where the app keeps the user's key of Google AI Studio (`voice.ts`): in a file of its own beside the key of its device,
// among Vecdo's own files, which no guard lets an agent read, and only sealed with what the system keeps for this app
// alone. Where the system seals nothing, it is not written anywhere, and the app has it until it ends.

/** The last letters of a key, by which the user knows which one it is. All that the window gets of it. */
export const hintOf = (key: string): string => key.slice(-4)

/** `null` when there is none, or when it can no longer be opened, like after the keychain lost what sealed it. */
export function readVoiceKey(file: string, keeper: Keeper): string | null {
  try {
    const { key } = JSON.parse(readFileSync(file, 'utf8')) as { key?: unknown }
    if (typeof key !== 'string' || !keeper.available()) return null
    return keeper.open(Buffer.from(key, 'base64')) || null
  } catch {
    return null
  }
}

/** Keeps a key, or takes it away with `null`. Whether it is on the disk now, sealed for this app. */
export function writeVoiceKey(file: string, key: string | null, keeper: Keeper): boolean {
  if (key === null || !keeper.available()) {
    rmSync(file, { force: true })
    return false
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(`${file}.new`, JSON.stringify({ key: keeper.seal(key).toString('base64') }), { mode: 0o600 })
  renameSync(`${file}.new`, file)
  return true
}

/** The key while the app runs. */
export class KeptKey {
  readonly #file: () => string
  readonly #keeper: Keeper
  /** `undefined`: not looked at yet. */
  #key: string | null | undefined
  #sealed = false
  /** Counts how often the user gave a key or took it away: what Google says later of one before is not kept. */
  #given = 0

  constructor(file: () => string, keeper: Keeper) {
    this.#file = file
    this.#keeper = keeper
  }

  read(): string | null {
    if (this.#key === undefined) {
      this.#key = readVoiceKey(this.#file(), this.#keeper)
      this.#sealed = this.#key !== null
    }
    return this.#key
  }

  /** What the window may know of it. */
  shown(): VoiceKey {
    const key = this.read()
    return { hint: key && hintOf(key), sealed: this.#sealed }
  }

  /** Keeps a key unless Google refuses it, which takes a moment to say. */
  async give(key: string, ask: (key: string) => Promise<VoiceKeyState>): Promise<VoiceKeyState> {
    const now = ++this.#given
    const said = await ask(key)
    if (said.state !== 'refused' && now === this.#given) this.#keep(key)
    return said
  }

  remove(): void {
    this.#given++
    this.#keep(null)
  }

  #keep(key: string | null): void {
    this.#key = key
    this.#sealed = writeVoiceKey(this.#file(), key, this.#keeper)
  }
}
