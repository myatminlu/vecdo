import type { EngineClient } from '@vecdo/client'
import type { BotMemory, BotMemoryChanged } from '@vecdo/protocol'
import { useCallback, useEffect, useState } from 'react'
import type { Asks } from './changes.ts'

/** What was read last stays for when it is opened again, so that nothing is empty for a moment, with the question it answers. */
const lastOf = new WeakMap<EngineClient, { memory: BotMemory; asked: number }>()
/** The questions are counted as they go out. */
let questions = 0

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export interface Remembered {
  /** `null` until the first answer. */
  memory: BotMemory | null
  /** Why it could not be read. What was read before stays. */
  problem: string | null
  readAgain: () => void
  /** It throws with what is wrong, in the words of the engine, and then all of it is read once more. */
  change: (asks: Asks) => Promise<BotMemoryChanged>
}

/** All that Vecdo Bot remembers, read anew whenever something of it changed (`rev` of `VecdoBot.notes`). */
export function useBotMemory(client: EngineClient, rev: number | undefined): Remembered {
  const [memory, setMemory] = useState(() => lastOf.get(client)?.memory ?? null)
  const [problem, setProblem] = useState<string | null>(null)
  /** An answer to an earlier question than that of the last one comes late and says what was. */
  const take = useCallback(
    (next: BotMemory, asked: number) => {
      const last = lastOf.get(client)
      const newest = last && last.asked > asked ? last : { memory: next, asked }
      lastOf.set(client, newest)
      setMemory(newest.memory)
      setProblem(null)
      return newest.memory
    },
    [client],
  )
  const readAgain = useCallback(() => {
    const asked = ++questions
    client.request('bot.memory', {}).then(
      (next) => void take(next, asked),
      (error: unknown) => setProblem(messageOf(error)),
    )
  }, [client, take])
  // biome-ignore lint/correctness/useExhaustiveDependencies: another number says that there is something new to read
  useEffect(readAgain, [readAgain, rev])
  const change = useCallback<Remembered['change']>(
    async ({ method, params }) => {
      const asked = ++questions
      try {
        const changed = await client.request(method, params)
        return { ...changed, memory: take(changed.memory, asked) }
      } catch (error) {
        // Something else may stand there by now.
        readAgain()
        throw error
      }
    },
    [client, take, readAgain],
  )
  return { memory, problem, readAgain, change }
}
