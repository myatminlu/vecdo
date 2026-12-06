import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { AccountInfo } from '@vecdo/protocol'
import type { AgentAdapter, TurnInput } from '../adapter.ts'

/** What an echo account can pretend to have, for work on the screens that show plans and limits. */
const Pretend = AccountInfo.pick({ plan: true, limits: true }).partial()

/** The plan and limits in `pretend.json` of the folder of an echo account, when there is one. */
function pretended(home: string | null) {
  if (!home) return {}
  try {
    return Pretend.parse(JSON.parse(readFileSync(join(home, 'pretend.json'), 'utf8')))
  } catch {
    return {}
  }
}

/**
 * Repeats the message word by word. For tests and UI work without using an account. "ask Which one? | Red | Blue" asks
 * the user, "run git push" behaves like an agent that wants to run that command, "tool search_history {...}" uses a tool
 * of the hub, "tools" names them all and "hub" says its address and key. "work 5" pretends to run 5 commands in its
 * folder, of which the second fails. Its plan and limits are the ones in
 * `pretend.json` of the folder of the account, when there is one, and else none.
 */
export function echoAdapter({ delayMs = 50 } = {}): AgentAdapter {
  return {
    check: async (account) => ({
      ...{ signedIn: true, email: null, plan: null, limits: [] },
      ...pretended(account.home),
      models: [{ id: 'echo', name: 'Echo', isDefault: true, efforts: ['low', 'high'], defaultEffort: null }],
    }),
    login: async () => {},
    run({ text: message, ask, permit, hub, cwd }) {
      const abort = new AbortController()
      return {
        stop: () => abort.abort(),
        events: (async function* () {
          const [, verb, rest = ''] = /^(ask|run|tool|tools|hub|work)\b ?(.*)$/s.exec(message) ?? []
          let text = message
          if (verb === 'work') {
            const steps = Math.min(Number(rest) || 3, 50)
            for (let step = 1; step <= steps; step++) {
              const id = `work-${step}`
              const title = step % 4 === 0 ? 'package.json' : `cd ${cwd}; pnpm run step-${step} 2>&1 | tail -3`
              yield {
                type: 'tool.started' as const,
                id,
                kind: step % 4 === 0 ? ('read' as const) : ('command' as const),
                title,
              }
              await sleep(delayMs * 4, undefined, { signal: abort.signal })
              yield { type: 'tool.finished' as const, id, ok: step !== 2 }
            }
            text = `Ran ${steps} steps.`
          }
          if (verb === 'ask') {
            const [title = '', ...options] = rest.split('|').map((part) => part.trim())
            const choices = options.map((label) => ({ label, description: null }))
            text = `You said: ${await ask({ title, detail: null, options: choices, multiple: false })}`
          } else if (verb === 'run') {
            const permission = await permit(rest)
            text = permission.allowed ? `I would run it now: ${rest}` : permission.message
          } else if (verb === 'tool' || verb === 'tools') {
            text = await useHub(hub, verb === 'tools' ? null : rest)
          } else if (verb === 'hub') {
            text = hub ? `${hub.url} ${hub.token}` : 'There is no hub'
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

/** Calls a tool like `name {"some": "arguments"}`, or lists them all. */
async function useHub(hub: TurnInput['hub'], call: string | null): Promise<string> {
  if (!hub) return 'There is no hub'
  const client = new Client({ name: 'echo', version: '0.0.0' })
  const headers = { Authorization: `Bearer ${hub.token}` }
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(hub.url), { requestInit: { headers } }))
    if (call === null) return (await client.listTools()).tools.map(({ name }) => name).join(' ')
    const [, name = '', args = '{}'] = /^(\S+)\s*(.*)$/s.exec(call) ?? []
    const result = await client.callTool({ name, arguments: JSON.parse(args) })
    const words = result.content.map((part) => (part.type === 'text' ? part.text : `[${part.type}]`)).join('\n')
    return result.isError ? `Failed: ${words}` : words
  } catch (error) {
    return `Failed: ${(error as Error).message}`
  } finally {
    await client.close()
  }
}
