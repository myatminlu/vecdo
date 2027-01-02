import { afterEach } from 'vitest'

// What a window does with the address of a picture, which neither jsdom nor Node does: it loads it, and the address is
// good until it is given back.

/** The pictures whose addresses are good now, with their types, in the order they were made. */
export const good = new Map<string, string>()
/** Those that are made wait, until a test lets them load. */
export const holds = { loading: false }
let waiting: (() => void)[] = []
/** The pictures that waited are there. */
export const arrive = (): void => {
  for (const there of waiting.splice(0)) there()
}

class LoadedImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  #src = ''
  get src() {
    return this.#src
  }
  set src(address: string) {
    this.#src = address
    const ends = () => (good.has(address) ? this.onload?.() : this.onerror?.())
    if (holds.loading) waiting.push(ends)
    else queueMicrotask(ends)
  }
  removeAttribute() {
    this.#src = ''
  }
}

let made = 0
URL.createObjectURL = (blob) => {
  const address = `blob:vecdo/${++made}`
  good.set(address, (blob as Blob).type)
  return address
}
URL.revokeObjectURL = (address) => void good.delete(address)
globalThis.Image = LoadedImage as unknown as typeof Image

afterEach(() => {
  holds.loading = false
  waiting = []
})
