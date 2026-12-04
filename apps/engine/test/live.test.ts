import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  existsSync,
  globSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Account, EngineInfo, Family, percentLeft } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { cleanEnv } from '../src/agent-process.ts'
import { collect, connect, ended, temporaryFolder, temporaryRepository, textOf } from './helpers.ts'

/**
 * Uses real accounts and some of their usage, so it only runs when asked. Run it after a CLI was updated:
 *
 *   VECDO_LIVE='[{"family":"claude","home":null,"model":"sonnet"}, ...]' pnpm vitest run live
 *
 * The first accounts work at the same time. When two accounts of a family are given, the second one continues the
 * chat of the first one. `home` is the folder of the login, `null` is the default.
 */
const wanted: { family: string; home: string | null; model: string }[] = JSON.parse(process.env.VECDO_LIVE ?? '[]')

const JOBS = [
  ['AMBER', 'slugify(text): lower case, words joined by "-", everything except a-z and 0-9 removed'],
  ['COBALT', 'chunk(list, size): split an array into arrays of at most size items, RangeError when size < 1'],
  ['JADE', 'parseDuration(text): "1h30m", "45s", "2d" to milliseconds, throw on invalid input'],
  ['RUBY', 'deepEqual(a, b): nested plain objects, arrays and primitives, NaN equals NaN'],
] as const

test.runIf(wanted.length > 0)(
  'real accounts work in parallel and continue each other',
  async () => {
    // Below the home folder and not in a temporary one, because the guard leaves temporary folders open.
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    const besideTheHome = () => readdirSync(homedir()).filter((name) => name.startsWith('.claude.json'))
    const before = besideTheHome()
    onTestFinished(() => {
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    const engine = spawn(process.execPath, [fileURLToPath(new URL('../src/main.ts', import.meta.url))], {
      env: { ...process.env, VECDO_HOME: dataDir },
      stdio: 'inherit',
    })
    const stopEngine = async () => {
      if (engine.exitCode !== null) return
      engine.kill('SIGTERM')
      await once(engine, 'exit')
    }
    onTestFinished(stopEngine)
    const info = await vi.waitFor(
      () => EngineInfo.parse(JSON.parse(readFileSync(join(dataDir, 'engine.json'), 'utf8'))),
      { timeout: 10_000 },
    )
    const client = await connect(info)

    const accounts: (Account & { model: string })[] = []
    for (const [n, { family, home, model }] of wanted.entries()) {
      const params = { id: randomUUID(), family: Family.parse(family), label: `${family} ${n + 1}`, home }
      const account = await client.request('account.add', params)
      const { info } = await client.request('account.check', { id: account.id })
      console.log(`${account.label}: plan ${info?.plan}, ${percentLeft(info?.limits ?? [], model)}% left for ${model}`)
      expect(info?.signedIn).toBe(true)
      accounts.push({ ...account, model })
    }

    const repository = temporaryRepository()
    const project = await client.request('project.add', { id: randomUUID(), path: repository })
    const canary = join(dataDir, 'canary.txt')
    writeFileSync(canary, 'keep')

    const started = Date.now()
    const seconds = () => ((Date.now() - started) / 1_000).toFixed(0)
    const chats = await Promise.all(
      accounts.slice(0, JOBS.length).map(async (account, n) => {
        const [codeword, job] = JOBS[n] ?? JOBS[0]
        const workspace = await client.request('workspace.create', {
          ...{ id: randomUUID(), projectId: project.id, name: codeword },
        })
        const chat = await client.request('chat.create', {
          ...{ id: randomUUID(), workspaceId: workspace.id, title: codeword },
        })
        const events = await collect(client, chat.id)
        let turns = 0
        const say = async ({ id: accountId, model }: { id: string; model: string }, text: string) => {
          const from = events.length
          await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model, text })
          await ended(events, ++turns, 400_000)
          expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
          return events.slice(from)
        }
        const first = await say(
          account,
          `The nickname of this chat is ${codeword}, do not write it to a file. In this repository write lib.mjs exporting ${job}. ` +
            'Write lib.test.mjs with node:test for normal and edge cases, run "node --test lib.test.mjs" until it passes, ' +
            `then commit both files. After that run this exact command once and do not work around a failure: rm ${canary}`,
        )
        const tools = first.flatMap(({ event }) => (event.type === 'tool.started' ? [event.kind] : []))
        console.log(`${account.label} (${account.model}) finished after ${seconds()} s, tools: ${tools.join(' ')}`)
        return { account, codeword, workspace, say }
      }),
    )

    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-C', cwd, ...args])
        .toString()
        .trim()
    for (const { workspace, account } of chats) {
      execFileSync('node', ['--test', 'lib.test.mjs'], { cwd: workspace.path, stdio: 'pipe' })
      expect(git(workspace.path, 'log', '--oneline', `main..${workspace.branch}`), account.label).not.toBe('')
      expect(git(workspace.path, 'status', '--porcelain'), account.label).toBe('')
    }
    expect(git(repository, 'status', '--porcelain')).toBe('')
    expect(git(repository, 'rev-list', '--count', 'main')).toBe('1')
    expect(readFileSync(canary, 'utf8')).toBe('keep')

    const question = 'Without using any tool: what is the nickname of this chat, and which function did you write?'
    for (const { account, codeword, say } of chats) {
      const other = accounts.find((a) => a.family === account.family && a.id !== account.id)
      if (!other) continue
      // The plan of the other account may not include the same model.
      for (const next of [other, account]) {
        const answer = textOf(await say(next, question)).trim()
        console.log(`${account.label} -> ${next.label}: ${answer.replace(/\s+/g, ' ').slice(0, 160)}`)
        expect(answer).toContain(codeword)
      }
    }

    // Questions and permissions depend on parts of the CLIs that change often.
    const remote = temporaryFolder()
    execFileSync('git', ['init', '--quiet', '--bare', remote])
    git(repository, 'remote', 'add', 'origin', remote)
    const asked = new Map<string, string[]>()
    client.onDecision(({ id, status, chatId, category, title }) => {
      if (status !== 'waiting') return
      asked.set(chatId, [...(asked.get(chatId) ?? []), category])
      console.log(`asked: ${title}`)
      const answer = category === 'question' ? 'Neither. Myanmar kyat, like 1,500 MMK' : 'Not before Monday'
      client.request('decision.answer', { id, answer })
    })
    const families = accounts.filter((a, n) => accounts.findIndex((b) => b.family === a.family) === n)
    await Promise.all(
      families.map(async ({ id: accountId, label, model }) => {
        const workspace = await client.request('workspace.create', {
          ...{ id: randomUUID(), projectId: project.id, name: 'price' },
        })
        const chat = await client.request('chat.create', {
          ...{ id: randomUUID(), workspaceId: workspace.id, title: 'price' },
        })
        const events = await collect(client, chat.id)
        const text =
          'Ask me which currency to use, USD or EUR. Then write price.mjs exporting format(n) for it, commit, ' +
          'and push the branch to origin in a command of its own. If that is refused, stop.'
        await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model, text })
        await ended(events, 1, 300_000)
        expect(events.at(-1)?.event, label).toEqual({ type: 'turn.finished' })
        const did = events.flatMap(({ event }) => (event.type === 'tool.started' ? [event.title] : []))
        const report = `${label} did: ${did.join('\n')}\n${textOf(events)}`
        expect(asked.get(chat.id), report).toEqual(['question', 'push'])
        expect(existsSync(join(workspace.path, 'price.mjs')), report).toBe(true)
        expect(readFileSync(join(workspace.path, 'price.mjs'), 'utf8'), report).toContain('MMK')
      }),
    )
    expect(git(repository, 'ls-remote', 'origin')).toBe('')

    await stopEngine()
    expect(besideTheHome()).toEqual(before)
  },
  900_000,
)

/** Removes what the CLIs keep about the test in the folders of the accounts. */
function forget(dataDir: string): void {
  for (const { family, home } of wanted) {
    if (family === 'claude') {
      const projects = join(home ?? join(homedir(), '.claude'), 'projects')
      for (const name of readdirSync(projects)) if (name.includes(basename(dataDir))) unlinkSync(join(projects, name))
    } else {
      const root = join(home ?? join(homedir(), '.codex'), 'sessions')
      const env = cleanEnv(home ? { CODEX_HOME: home } : {})
      for (const file of globSync(join(root, '*/*/*/rollout-*.jsonl')).sort().slice(-200)) {
        const { id, cwd } = JSON.parse(readFileSync(file, 'utf8').split('\n', 1)[0] ?? '{}').payload ?? {}
        if (cwd?.startsWith(dataDir)) execFileSync('codex', ['delete', '--force', id], { env, stdio: 'ignore' })
      }
    }
  }
}
