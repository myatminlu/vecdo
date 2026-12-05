import { setTimeout as sleep } from 'node:timers/promises'
import type { AgentAdapter } from '../adapter.ts'

/**
 * Repeats the message word by word. For tests and UI work without using an account. "ask Which one? | Red | Blue" asks
 * the user, and "run git push" behaves like an agent that wants to run that command.
 */
export function echoAdapter({ delayMs = 50 } = {}): AgentAdapter {
  return {
    check: async () => ({
      ...{ signedIn: true, email: null, plan: null, limits: [] },
      models: [{ id: 'echo', name: 'Echo', isDefault: true, efforts: ['low', 'high'], defaultEffort: null }],
    }),
    login: async () => {},
    run({ text: message, ask, permit }) {
      const abort = new AbortController()
      return {
        stop: () => abort.abort(),
        events: (async function* () {
          const [, verb, rest = ''] = /^(ask|run) (.+)$/s.exec(message) ?? []
          let text = message
          if (verb === 'ask') {
            const [title = '', ...options] = rest.split('|').map((part) => part.trim())
            const choices = options.map((label) => ({ label, description: null }))
            text = `You said: ${await ask({ title, detail: null, options: choices, multiple: false })}`
          } else if (verb === 'run') {
            const permission = await permit(rest)
            text = permission.allowed ? `I would run it now: ${rest}` : permission.message
          }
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
