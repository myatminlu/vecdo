import { setTimeout as sleep } from 'node:timers/promises'
import type { AgentAdapter } from '../adapter.ts'

/** Repeats the message word by word. For tests and UI work without using an account. */
export function echoAdapter({ delayMs = 50 } = {}): AgentAdapter {
  return {
    check: async () => ({
      ...{ signedIn: true, email: null, plan: null, limits: [] },
      models: [{ id: 'echo', name: 'Echo', isDefault: true }],
    }),
    login: async () => {},
    run({ text }) {
      const abort = new AbortController()
      return {
        stop: () => abort.abort(),
        events: (async function* () {
          for (const word of text.split(/(?<= )/)) {
            await sleep(delayMs, undefined, { signal: abort.signal })
            yield { type: 'text.delta' as const, text: word }
          }
          yield { type: 'turn.finished' as const }
        })(),
      }
    },
  }
}
