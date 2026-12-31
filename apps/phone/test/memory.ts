import type { Safe } from '@/data/drawer'

/** A safe in the memory of a test. What is written to it is there only once `slow` lets it. */
export function memory(slow: () => Promise<void> = async () => {}) {
  const held = new Map<string, string>()
  /** What was still shown each time that it was tidied. */
  const tidied: string[][] = []
  const safe: Safe = {
    names: () => [...held.keys()],
    async read(name) {
      const text = held.get(name)
      if (text === undefined || text === 'broken') throw new Error('It cannot be opened')
      return text
    },
    async write(name, text) {
      await slow()
      held.set(name, text)
    },
    async take(name, uri) {
      await slow()
      held.set(name, uri)
    },
    async give(name) {
      await safe.read(name)
      return `opened:${name}`
    },
    remove: (name) => void held.delete(name),
    tidy: (shown) => void tidied.push([...shown]),
  }
  return { safe, held, tidied }
}
