import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { AccountInfo, type AgentEvent, FailureReason } from '@vecdo/protocol'
import type { AgentAdapter, TurnInput } from '../adapter.ts'
import { comesNow } from '../instructions.ts'

/** What an echo account can pretend to have, for work on the screens that show plans and limits. */
const Pretend = AccountInfo.pick({ plan: true, limits: true, limitsAt: true, limitsProblem: true }).partial()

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
 * folder, of which the second fails. A message while it works is taken in at its next step and repeated at the end.
 * "fail network 3" ends with that kind of error three times and answers then, for the tries of Vecdo after an error;
 * "fail network 3 step" finishes a step before each error, like an agent that got somewhere.
 * Its plan and limits are the ones in `pretend.json` of the folder of the account, when there is one, and else none.
 */
export function echoAdapter({ delayMs = 50 } = {}): AgentAdapter {
  /** The errors that "fail" still pretends, by the folder of the task: the tries after them get other words. */
  const failing = new Map<
    string,
    { asked: string; reason: FailureReason; left: number; times: number; step: boolean }
  >()
  return {
    check: async (account) => ({
      ...{ signedIn: true, email: null, plan: null, limits: [] },
      ...pretended(account.home),
      models: [{ id: 'echo', name: 'Echo', isDefault: true, efforts: ['low', 'high'], defaultEffort: null }],
    }),
    login: async () => {},
    run({ text: message, ask, permit, ended: hears, hub, cwd }) {
      const abort = new AbortController()
      const inbox: { id: string; text: string }[] = []
      let ended = false
      return {
        stop: () => abort.abort(),
        say(added) {
          if (ended) return false
          inbox.push(added)
          return true
        },
        events: (async function* () {
          const heard: string[] = []
          // Vecdo's notes in front of the words, like the one of a run of an automation, are not what it is asked, nor is
          // what was written for turns that never began.
          const asked = comesNow(message).replace(/^(\([\s\S]*?\)\n\n)+/, '')
          const [, verb, rest = ''] = /^(ask|run|tool|tools|hub|work|job|notice|fail)\b ?(.*)$/s.exec(asked) ?? []
          let text = message
          if (verb === 'fail' && failing.get(cwd)?.asked !== asked) {
            const [kind, times = '1', step] = rest.split(' ')
            const reason = FailureReason.safeParse(kind)
            const left = Math.min(Number(times) || 1, 50)
            if (reason.success)
              failing.set(cwd, { asked, reason: reason.data, left, times: left, step: step === 'step' })
          }
          const fails = failing.get(cwd)
          if (fails && fails.left > 0) {
            fails.left--
            if (fails.step) {
              const id = `step-${fails.left}`
              yield {
                type: 'tool.started' as const,
                id,
                kind: 'command' as const,
                title: `pnpm run step-${fails.left}`,
              }
              await sleep(delayMs * 4, undefined, { signal: abort.signal })
              yield { type: 'tool.finished' as const, id, ok: true }
            }
            await sleep(delayMs, undefined, { signal: abort.signal })
            ended = true
            const message = `Pretended error ${fails.times - fails.left} of ${fails.times}`
            yield { type: 'turn.failed' as const, reason: fails.reason, message }
            return
          }
          if (fails) {
            failing.delete(cwd)
            text = `It works again after ${fails.times} ${fails.times === 1 ? 'error' : 'errors'}.`
          }
          if (verb === 'work') {
            const steps = Math.min(Number(rest) || 3, 50)
            for (let step = 1; step <= steps; step++) {
              // Stopped between two steps, like a CLI that ends then: the next one does not start.
              abort.signal.throwIfAborted()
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
              heard.push(...(yield* take(inbox)))
            }
            text = `Ran ${steps} steps.${heard.length > 0 ? ` Heard while working: ${heard.join(' | ')}.` : ''}`
          }
          if (verb === 'notice') {
            // "notice <text>", with "\\n" for a new line: a note in the chat, like what was remembered.
            yield { type: 'notice' as const, text: rest.replaceAll('\\n', '\n') }
            text = 'Noted.'
          } else if (verb === 'job') {
            // "job <ms> <what>": ends its answer while a job of its own runs in the background, and goes on after it.
            // With " | <what to do>" at the end it leaves that to the user in its status, and only watches for it.
            const [ms = '1000', ...what] = rest.split(' ')
            const [title, todo] = what.join(' ').split(' | ')
            const jobs = [{ id: 'job-1', title: title || 'A job', since: Date.now() }]
            const status = JSON.stringify({ decide: { items: [{ text: todo, waits: true }] } })
            const left = todo ? `\n\n\`\`\`vecdo-status\n${status}\n\`\`\`` : ''
            for (const word of `It runs in the background.${left}`.split(/(?<= )/)) {
              await sleep(delayMs, undefined, { signal: abort.signal })
              yield { type: 'text.delta' as const, text: word }
            }
            yield { type: 'jobs' as const, jobs, waiting: true }
            await sleep(Number(ms), undefined, { signal: abort.signal })
            yield { type: 'jobs' as const, jobs: [], waiting: false }
            text = '\n\nThe job has ended.'
          }
          if (verb === 'ask') {
            const [title = '', ...options] = rest.split('|').map((part) => part.trim())
            const choices = options.map((label) => ({ label, description: null }))
            text = `You said: ${await ask({ title, detail: null, options: choices, multiple: false }, true)}`
          } else if (verb === 'run') {
            // "run <command> — <what it does>", like the words of a real agent about its command. Like a CLI, it says
            // that the command starts, asks, and says how it ended. With "— in: <folder>" at the end it also says where
            // the command runs, like the CLIs that do, or with "?" that it does not say it, like Claude after a cd.
            // "— fails: <words>" and "— prints: <words>" are how it ended there.
            const [command = '', ...notes] = rest.split(' — ')
            const folder = notes.find((note) => note.startsWith('in: '))?.slice(4)
            const about = notes.find((note) => !/^(in|fails|prints): /.test(note)) ?? null
            const [, how, printed = ''] = notes.map((note) => /^(fails|prints): (.*)$/s.exec(note)).find(Boolean) ?? []
            const id = randomUUID()
            yield { type: 'tool.started' as const, id, kind: 'command' as const, title: command }
            const permission = await permit(command, folder === '?' ? null : folder, about, 'sh', id)
            const ok = permission.allowed && how !== 'fails'
            if (permission.allowed) hears?.(id, ok, printed)
            yield { type: 'tool.finished' as const, id, ok }
            text = permission.allowed ? `I would run it now: ${command}` : permission.message
          } else if (verb === 'tool' || verb === 'tools') {
            text = await useHub(hub, verb === 'tools' ? null : rest, abort.signal)
          } else if (verb === 'hub') {
            text = hub ? `${hub.url} ${hub.token}` : 'There is no hub'
          }
          for (let words = text; words; ) {
            for (const word of words.split(/(?<= )/)) {
              await sleep(delayMs, undefined, { signal: abort.signal })
              yield { type: 'text.delta' as const, text: word }
            }
            // Like a CLI that takes what came at the end in another round of the same turn.
            const late = yield* take(inbox)
            words = late.length > 0 ? `\n\nHeard: ${late.join(' | ')}` : ''
          }
          ended = true
          yield { type: 'turn.finished' as const }
        })(),
      }
    },
  }
}

/** Takes in the messages that came meanwhile. */
function* take(inbox: { id: string; text: string }[]): Generator<AgentEvent, string[]> {
  const texts: string[] = []
  for (let message = inbox.shift(); message; message = inbox.shift()) {
    texts.push(message.text)
    yield { type: 'message.read', id: message.id }
  }
  return texts
}

/** Calls a tool like `name {"some": "arguments"}`, or lists them all. A stop ends the call, like the end of a CLI. */
async function useHub(hub: TurnInput['hub'], call: string | null, signal: AbortSignal): Promise<string> {
  if (!hub) return 'There is no hub'
  const client = new Client({ name: 'echo', version: '0.0.0' })
  const headers = { Authorization: `Bearer ${hub.token}` }
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(hub.url), { requestInit: { headers } }))
    if (call === null) return (await client.listTools()).tools.map(({ name }) => name).join(' ')
    const [, name = '', args = '{}'] = /^(\S+)\s*(.*)$/s.exec(call) ?? []
    const result = await client.callTool({ name, arguments: JSON.parse(args) }, { signal })
    const words = result.content.map((part) => (part.type === 'text' ? part.text : `[${part.type}]`)).join('\n')
    return result.isError ? `Failed: ${words}` : words
  } catch (error) {
    return `Failed: ${(error as Error).message}`
  } finally {
    await client.close()
  }
}
