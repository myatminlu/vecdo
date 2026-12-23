import type { Decision } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import type { EngineState } from './engine-state.ts'

const NONE: ReadonlyMap<string, Decision> = new Map()

/** `known` with those of `decisions` that were answered in one of the chats, the same map when that adds nothing. */
export function withAnswered(
  known: ReadonlyMap<string, Decision>,
  decisions: readonly Decision[],
  chatIds: readonly string[],
): ReadonlyMap<string, Decision> {
  // An older engine gives the decisions of every chat, whatever chat was asked for.
  const own = decisions.filter(({ status, chatId }) => status === 'answered' && chatIds.includes(chatId))
  return own.length === 0 ? known : new Map([...known, ...own.map((decision) => [decision.id, decision] as const)])
}

/**
 * The decisions that were answered in some chats, by their id: the events of a chat have only the question and the answer,
 * and the user wants to see what they allowed, as the owner asked on 2026-12-20. Read once for each chat that is shown,
 * and kept up with what is answered from then on.
 */
export function useAnswered(state: EngineState, chatIds: readonly string[]): ReadonlyMap<string, Decision> {
  const [answered, setAnswered] = useState(NONE)
  const key = chatIds.join(',')
  // biome-ignore lint/correctness/useExhaustiveDependencies: the ids are in the key
  useEffect(() => {
    let gone = false
    const add = (decisions: readonly Decision[]) => {
      if (!gone) setAnswered((known) => withAnswered(known, decisions, chatIds))
    }
    const stop = state.onDecision((decision) => add([decision]))
    // Without them the chat shows the question and the answer, as its events have them.
    for (const chatId of chatIds)
      void state.client.request('decision.list', { status: 'answered', chatId }).then(add, () => {})
    return () => {
      gone = true
      stop()
    }
  }, [state, key])
  return answered
}
