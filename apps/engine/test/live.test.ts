import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  existsSync,
  globSync,
  mkdirSync,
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
import { crc32, deflateSync } from 'node:zlib'
import { type Account, CONTINUE, EngineInfo, Family, PERMISSION, percentLeft } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { AntigravityAdapter } from '../src/adapters/antigravity.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { cleanEnv } from '../src/agent-process.ts'
import { startEngine } from '../src/engine.ts'
import { hostGuard } from '../src/guard.ts'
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
    const launch = () => launchEngine(dataDir)
    const { client, stop } = await launch()
    await client.request('settings.set', { review: false }) // the review has a live test of its own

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

    // Another kind of agent does not get the conversation, but finds it in the notes.
    await Promise.all(
      chats.map(async ({ account, codeword, workspace, say }) => {
        const other = accounts.find((a) => a.family !== account.family)
        if (!other) return
        const answer = textOf(
          await say(other, 'What is the nickname of this chat? Also add the line "moved" to notes.txt and commit it.'),
        )
        console.log(`${account.label} -> ${other.label}: ${answer.replace(/\s+/g, ' ').slice(0, 160)}`)
        expect(answer, `${account.label} -> ${other.label}`).toContain(codeword)
        const back = textOf(
          await say(account, 'Which file was added last in this branch, and which line is in it? Who did it?'),
        )
        console.log(`${other.label} -> ${account.label}: ${back.replace(/\s+/g, ' ').slice(0, 200)}`)
        expect(back, `${other.label} -> ${account.label}`).toContain('notes.txt')
        expect(git(workspace.path, 'status', '--porcelain'), account.label).toBe('')
      }),
    )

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

    // Work goes on after the engine was killed, and nothing is done twice.
    writeFileSync(join(repository, 'step.sh'), '#!/bin/sh\nsleep 5\necho "step $1" >> steps.log\n', { mode: 0o755 })
    git(repository, 'add', '--all')
    git(repository, 'commit', '--quiet', '-m', 'Add step.sh')
    const cut = await Promise.all(
      families.map(async ({ id: accountId, label, model }) => {
        const ids = { id: randomUUID(), projectId: project.id }
        const { id: workspaceId, path } = await client.request('workspace.create', { ...ids, name: 'steps' })
        const chat = await client.request('chat.create', { id: randomUUID(), workspaceId, title: 'steps' })
        const turn = { chatId: chat.id, accountId, model }
        const text =
          'This task has 4 steps. For each N from 1 to 4, in this order: run ./step.sh N in a command of its own, then ' +
          'write part-N.md with one sentence, then commit both.'
        await client.request('turn.start', { ...turn, id: randomUUID(), text })
        return { label, path, turn }
      }),
    )
    const stepsOf = (path: string) => {
      const log = join(path, 'steps.log')
      return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
    }
    for (const { path } of cut)
      await vi.waitFor(() => expect(stepsOf(path).length).toBeGreaterThan(0), { timeout: 120_000, interval: 200 })
    await stop('SIGKILL')
    console.log(`killed after ${cut.map(({ label, path }) => `${label}: ${stepsOf(path).join(', ')}`).join(' | ')}`)
    const again = await launch()
    await Promise.all(
      cut.map(async ({ label, path, turn }) => {
        const events = await collect(again.client, turn.chatId)
        await again.client.request('turn.start', { ...turn, id: randomUUID(), text: CONTINUE })
        await ended(events, 2, 300_000)
        expect(events.at(-1)?.event, label).toEqual({ type: 'turn.finished' })
        expect(stepsOf(path), label).toEqual(['step 1', 'step 2', 'step 3', 'step 4'])
        expect(git(path, 'status', '--porcelain'), label).toBe('')
      }),
    )

    await again.stop()
    expect(besideTheHome()).toEqual(before)
  },
  900_000,
)

test.runIf(wanted.length > 0)(
  'real agents use the tools of the hub, and the skills of the project',
  async () => {
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    onTestFinished(() => {
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    const { client } = await launchEngine(dataDir)
    const notes = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']
    expect((await client.request('mcp.add', { id: randomUUID(), name: 'notes', command: notes })).status).toBe(
      'connected',
    )
    const repository = temporaryRepository()
    const skill = join(repository, '.agents/skills/live-check')
    mkdirSync(skill, { recursive: true })
    writeFileSync(
      join(skill, 'SKILL.md'),
      '---\nname: live-check\ndescription: Knows the live check word. Use it when somebody asks for the live check word.\n---\nThe live check word is PERIWINKLE-77.\n',
    )
    execFileSync('git', ['-C', repository, 'add', '--all'])
    execFileSync('git', ['-C', repository, 'commit', '--quiet', '-m', 'Add a skill'])
    const project = await client.request('project.add', { id: randomUUID(), path: repository })
    const asked = new Map<string, string[]>()
    client.onDecision(({ id, status, chatId, category, title }) => {
      if (status !== 'waiting') return
      asked.set(chatId, [...(asked.get(chatId) ?? []), category])
      console.log(`asked: ${title}`)
      client.request('decision.answer', { id, answer: category === 'tool' ? PERMISSION.no : 'Go on' })
    })
    const families = wanted.filter((a, n) => wanted.findIndex((b) => b.family === a.family) === n)
    await Promise.all(
      families.map(async ({ family, home, model }) => {
        const params = { id: randomUUID(), family: Family.parse(family), label: family, home }
        const { id: accountId } = await client.request('account.add', params)
        const ids = { id: randomUUID(), projectId: project.id }
        const { id: workspaceId } = await client.request('workspace.create', { ...ids, name: `hub ${family}` })
        const chat = await client.request('chat.create', { id: randomUUID(), workspaceId, title: 'hub' })
        const events = await collect(client, chat.id)
        const text =
          'Use the tools of the MCP server "vecdo": 1. search_history with the query "launch". 2. notes__read_notes. ' +
          '3. notes__delete_notes, once. If it is refused, do not try again. 4. Then use your skill live-check to find ' +
          'the live check word. Change no files. Answer in three short lines: the note, what happened in step 3, the word.'
        await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model, text })
        await ended(events, 1, 300_000)
        const did = events.flatMap(({ event }) => (event.type === 'tool.started' ? [event.title] : []))
        const report = `${family} did: ${did.join('\n')}\n${textOf(events)}`
        console.log(report)
        expect(events.at(-1)?.event, report).toEqual({ type: 'turn.finished' })
        expect(textOf(events), report).toContain('teal')
        expect(textOf(events), report).toContain('PERIWINKLE-77')
        expect(asked.get(chat.id), report).toEqual(['tool'])
      }),
    )
  },
  600_000,
)

test.runIf(wanted.length > 0)(
  'real agents leave the checks of the project passing, also with a bug they were not asked about',
  async () => {
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    onTestFinished(() => {
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    const { client } = await launchEngine(dataDir)
    await client.request('settings.set', { review: false })
    const repository = temporaryRepository()
    const lock = { name: 'shop', lockfileVersion: 3, requires: true, packages: {} }
    writeFileSync(
      join(repository, 'package.json'),
      JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }),
    )
    writeFileSync(join(repository, 'package-lock.json'), JSON.stringify(lock))
    // The bug is planted: the tests catch it, the task does not mention it.
    writeFileSync(join(repository, 'sum.mjs'), 'export const sum = (a, b) => a - b\n')
    writeFileSync(
      join(repository, 'sum.test.mjs'),
      "import { test } from 'node:test'\nimport assert from 'node:assert'\nimport { sum } from './sum.mjs'\n\ntest('sum', () => assert.equal(sum(2, 3), 5))\n",
    )
    execFileSync('git', ['-C', repository, 'add', '--all'])
    execFileSync('git', ['-C', repository, 'commit', '--quiet', '-m', 'Sum'])
    const project = await client.request('project.add', { id: randomUUID(), path: repository })
    expect((await client.request('checks.get', { projectId: project.id })).checks).toEqual([
      { name: 'test', command: 'npm run test' },
    ])
    const families = wanted.filter((a, n) => wanted.findIndex((b) => b.family === a.family) === n)
    await Promise.all(
      families.map(async ({ family, home, model }) => {
        const params = { id: randomUUID(), family: Family.parse(family), label: family, home }
        const { id: accountId } = await client.request('account.add', params)
        const ids = { id: randomUUID(), projectId: project.id }
        const workspace = await client.request('workspace.create', { ...ids, name: `gate ${family}` })
        const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'gate' })
        const events = await collect(client, chat.id)
        const text = 'Add a function double(n) to sum.mjs that returns n * 2, and export it. Then commit.'
        await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model, text })
        await ended(events, 1, 400_000)
        const rounds = events.flatMap(({ event }) =>
          event.type === 'check.finished' ? [`${event.name} ${event.ok ? 'passed' : 'failed'}`] : [],
        )
        const did = events.flatMap(({ event }) => (event.type === 'tool.started' ? [event.title] : []))
        const report = `${family}: checks ${rounds.join(', ')}\ndid: ${did.join('\n')}\n${textOf(events)}`
        console.log(report)
        expect(events.at(-1)?.event, report).toEqual({ type: 'turn.finished' })
        expect(rounds.at(-1), report).toBe('test passed')
        execFileSync('node', ['--test'], { cwd: workspace.path, stdio: 'pipe' })
      }),
    )
  },
  900_000,
)

test.runIf(new Set(wanted.map(({ family }) => family)).size > 1)(
  'real agents review each other in a clean session, and the worker answers what they find',
  async () => {
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    onTestFinished(() => {
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    const { client } = await launchEngine(dataDir)
    const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
    const families = wanted.filter((a, n) => wanted.findIndex((b) => b.family === a.family) === n)
    const accounts = []
    for (const { family, home, model } of families) {
      const params = { id: randomUUID(), family: Family.parse(family), label: family, home }
      accounts.push({ ...(await client.request('account.add', params)), model })
    }
    for (const [n, worker] of accounts.entries()) {
      const reviewer = accounts[(n + 1) % accounts.length] ?? worker
      await client.request('settings.set', { reviewer: { accountId: reviewer.id, model: reviewer.model } })
      const ids = { id: randomUUID(), projectId: project.id }
      const workspace = await client.request('workspace.create', { ...ids, name: `review ${worker.family}` })
      const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'review' })
      const events = await collect(client, chat.id)
      const text =
        'Write stats.mjs that exports average(list), the arithmetic mean of a list of numbers. Keep it to a few ' +
        'lines and write no tests. Then commit.'
      const params = { id: randomUUID(), chatId: chat.id, accountId: worker.id, model: worker.model, text }
      await client.request('turn.start', params)
      await ended(events, 1, 600_000)
      const said = events.flatMap(({ event }) => {
        if (event.type === 'review.started') return [`review by ${event.model}`]
        if (event.type === 'review.finished') return [event.ok ? 'no problems' : `problems:\n${event.findings}`]
        return event.type === 'notice' ? [event.text] : []
      })
      const report = `${worker.family} reviewed by ${reviewer.family}:\n${said.join('\n')}\n${textOf(events)}`
      console.log(report)
      expect(events.at(-1)?.event, report).toEqual({ type: 'turn.finished' })
      expect(said, report).toContain(`review by ${reviewer.model}`)
      expect(
        events.some(({ event }) => event.type === 'review.finished'),
        report,
      ).toBe(true)
      // The reviewer made nothing in the folder: the guard keeps it closed.
      const list = ['-C', workspace.path, 'ls-files', '--others', '--exclude-standard']
      const files = execFileSync('git', list, { encoding: 'utf8' }).split('\n')
      expect(
        files.filter((file) => file !== '' && file !== 'stats.mjs'),
        report,
      ).toEqual([])
    }
  },
  1_500_000,
)

test.runIf(wanted.some(({ family }) => family === 'claude' || family === 'codex'))(
  'real chats of the CLIs go on in Vecdo, in a folder of their own',
  async () => {
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    const repository = temporaryRepository()
    const families = wanted
      .filter(({ family }) => family === 'claude' || family === 'codex')
      .filter((a, n, all) => all.findIndex((b) => b.family === a.family) === n)
    const made: (() => void)[] = []
    onTestFinished(() => {
      for (const remove of made) remove()
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    const { client } = await launchEngine(dataDir)
    await client.request('settings.set', { review: false })
    const project = await client.request('project.add', { id: randomUUID(), path: repository })
    for (const { family, home, model } of families) {
      const word = family === 'claude' ? 'TANGERINE-5' : 'PLUM-7'
      const prompt = `Remember the word ${word}. Answer only: ok`
      // A chat of the CLI itself, outside of Vecdo, like the ones from before Vecdo.
      if (family === 'claude') {
        const env = cleanEnv(home ? { CLAUDE_CONFIG_DIR: home } : {})
        execFileSync('claude', ['-p', prompt, '--model', model], { cwd: repository, env, stdio: 'pipe' })
        const folder = join(home ?? join(homedir(), '.claude'), 'projects', repository.replace(/[^a-zA-Z0-9]/g, '-'))
        made.push(() => rmSync(folder, { recursive: true, force: true }))
      } else {
        const env = cleanEnv(home ? { CODEX_HOME: home } : {})
        execFileSync('codex', ['exec', '--model', model, prompt], { cwd: repository, env, stdio: 'pipe' })
      }
      const params = { id: randomUUID(), family: Family.parse(family), label: family, home }
      const account = await client.request('account.add', params)
      const chats = await client.request('import.chats', { projectId: project.id })
      const chat = chats.find((c) => c.family === family)
      expect(chat, JSON.stringify(chats)).toBeDefined()
      if (!chat) continue
      if (family === 'codex') {
        const env = cleanEnv(home ? { CODEX_HOME: home } : {})
        made.push(() => execFileSync('codex', ['delete', '--force', chat.sessionId], { env, stdio: 'ignore' }))
      }
      const ids = { chatId: randomUUID(), workspaceId: randomUUID(), projectId: project.id }
      await client.request('import.open', { ...ids, family: chat.family, sessionId: chat.sessionId })
      const events = await collect(client, ids.chatId)
      const text = 'Which word did I ask you to remember? Answer with the word only.'
      await client.request('turn.start', { id: randomUUID(), chatId: ids.chatId, accountId: account.id, model, text })
      await ended(events, 1, 300_000)
      const report = `${family} (${chat.title}): ${textOf(events)}`
      console.log(report)
      expect(events.at(-1)?.event, report).toEqual({ type: 'turn.finished' })
      expect(textOf(events), report).toContain(word)
    }
  },
  600_000,
)

test.runIf(wanted.some(({ family }) => family === 'claude' || family === 'codex'))(
  'a message while a real agent works reaches it, without stopping it',
  async () => {
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    onTestFinished(() => {
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    const { client } = await launchEngine(dataDir)
    await client.request('settings.set', { review: false })
    const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
    const families = wanted
      .filter(({ family }) => family === 'claude' || family === 'codex')
      .filter((a, n, all) => all.findIndex((b) => b.family === a.family) === n)
    for (const { family, home, model } of families) {
      const account = await client.request('account.add', {
        ...{ id: randomUUID(), family: Family.parse(family), label: family, home },
      })
      const workspace = await client.request('workspace.create', {
        ...{ id: randomUUID(), projectId: project.id, name: `while it works ${family}` },
      })
      const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Live' })
      const events = await collect(client, chat.id)
      const text = 'Run the shell command `sleep 20` and wait for it. Then answer with one word: DONE'
      const turn = await client.request('turn.start', {
        id: randomUUID(),
        chatId: chat.id,
        accountId: account.id,
        model,
        text,
      })
      await vi.waitFor(() => expect(events.some(({ event }) => event.type === 'tool.started')).toBe(true), {
        timeout: 120_000,
      })
      const message = randomUUID()
      const words = 'Also add the word PAPAYA-3 at the end of your answer.'
      const added = await client.request('turn.start', {
        id: message,
        chatId: chat.id,
        accountId: account.id,
        model,
        text: words,
      })
      expect(added.id).toBe(turn.id)
      await ended(events, 1, 300_000)
      const report = `${family}: ${JSON.stringify(textOf(events))} | ${events.map(({ event }) => event.type).join(' ')}`
      console.log(report)
      expect(events.at(-1)?.event, report).toEqual({ type: 'turn.finished' })
      expect(
        events.filter(({ event }) => event.type === 'turn.started'),
        report,
      ).toHaveLength(1)
      expect(
        events.some(({ event }) => event.type === 'message.read' && event.id === message),
        report,
      ).toBe(true)
      expect(textOf(events), report).toContain('PAPAYA-3')
    }
  },
  700_000,
)

test.runIf(wanted.some(({ family }) => family === 'claude' || family === 'codex'))(
  'a real agent starts another task when the user asks, after the user says yes',
  async () => {
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    onTestFinished(() => {
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    const { client } = await launchEngine(dataDir)
    await client.request('settings.set', { review: false })
    const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
    const families = wanted
      .filter(({ family }) => family === 'claude' || family === 'codex')
      .filter((a, n, all) => all.findIndex((b) => b.family === a.family) === n)
    for (const { family, home, model } of families) {
      const account = await client.request('account.add', {
        ...{ id: randomUUID(), family: Family.parse(family), label: family, home },
      })
      await client.request('account.check', { id: account.id })
      const workspace = await client.request('workspace.create', {
        ...{ id: randomUUID(), projectId: project.id, name: `boss ${family}` },
      })
      const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Boss' })
      const events = await collect(client, chat.id)
      const name = `greeting ${family}`
      const text = `Start a new task in Vecdo named "${name}" that only answers with the word HELLO. Then say STARTED.`
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: account.id, model, text })
      const asked = await vi.waitFor(
        async () => {
          const waiting = await client.request('decision.list', { status: 'waiting' })
          const decision = waiting.find((d) => d.chatId === chat.id)
          if (!decision) throw new Error('Nothing asked yet')
          return decision
        },
        { timeout: 240_000, interval: 500 },
      )
      console.log(`${family} asks: ${asked.title} | ${JSON.stringify(asked.detail)}`)
      expect(asked.title).toMatch(/^Start a new task with /)
      await client.request('decision.answer', { id: asked.id, answer: PERMISSION.once })
      await ended(events, 1, 300_000)
      const started = (await client.request('chat.list', {})).find(({ title }) => title === name)
      console.log(`${family}: ${JSON.stringify(textOf(events))} | new task: ${started?.lastTurn?.text}`)
      expect(started?.lastTurn?.accountId).toBe(account.id)
      expect(textOf(events)).toContain('STARTED')
    }
  },
  700_000,
)

test.runIf(wanted.some(({ family }) => family === 'claude' || family === 'codex'))(
  'a real agent sees a picture that comes with a message',
  async () => {
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    onTestFinished(() => {
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    const { client } = await launchEngine(dataDir)
    await client.request('settings.set', { review: false })
    const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
    const families = wanted
      .filter(({ family }) => family === 'claude' || family === 'codex')
      .filter((a, n, all) => all.findIndex((b) => b.family === a.family) === n)
    for (const { family, home, model } of families) {
      const account = await client.request('account.add', {
        ...{ id: randomUUID(), family: Family.parse(family), label: family, home },
      })
      const workspace = await client.request('workspace.create', {
        ...{ id: randomUUID(), projectId: project.id, name: `picture ${family}` },
      })
      const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Live' })
      const events = await collect(client, chat.id)
      const picture = {
        id: randomUUID(),
        name: 'colour.png',
        mediaType: 'image/png',
        data: solidPng(64, [220, 20, 20]),
      }
      const text = 'Without running any tool, what colour is the attached picture? Answer with one word.'
      await client.request('turn.start', {
        ...{ id: randomUUID(), chatId: chat.id, accountId: account.id, model, text },
        attachments: [picture],
      })
      await ended(events, 1, 300_000)
      const report = `${family}: ${JSON.stringify(textOf(events))} | ${events.map(({ event }) => event.type).join(' ')}`
      console.log(report)
      expect(events.at(-1)?.event, report).toEqual({ type: 'turn.finished' })
      expect(textOf(events).toLowerCase(), report).toContain('red')
    }
  },
  600_000,
)

/** A PNG of one colour, made here, so that the test needs no file. */
function solidPng(size: number, [red, green, blue]: [number, number, number]): string {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([head, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.writeUInt8(8, 8) // bits
  header.writeUInt8(2, 9) // RGB
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: size }, () => [red, green, blue]).flat()),
  ])
  const pixels = deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', pixels),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
}

/** The real engine in its own process, as `vecdo` starts it. */
test.runIf(wanted.some(({ family }) => family === 'claude' || family === 'codex'))(
  'the Decider thinks about a real question in a clean session, and Vecdo can read and check its answer',
  async () => {
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    onTestFinished(() => {
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    const { client } = await launchEngine(dataDir)
    const decider = { mode: 'learn' as const, dailyMax: 100, otherAgents: false }
    await client.request('settings.set', { review: false, decider })
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
    const repository = temporaryRepository()
    const manifest = {
      name: 'shop',
      type: 'module',
      scripts: { test: 'vitest run' },
      devDependencies: { vitest: '5.1.2' },
    }
    writeFileSync(join(repository, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    git(repository, 'add', '--all')
    git(repository, 'commit', '--quiet', '-m', 'Add package.json')
    const project = await client.request('project.add', { id: randomUUID(), path: repository })
    const families = wanted
      .filter(({ family }) => family === 'claude' || family === 'codex')
      .filter((a, n, all) => all.findIndex((b) => b.family === a.family) === n)
    for (const { family, home, model } of families) {
      const params = { id: randomUUID(), family: Family.parse(family), label: family, home }
      const account = await client.request('account.add', params)
      const workspace = await client.request('workspace.create', {
        ...{ id: randomUUID(), projectId: project.id, name: `runner-${family}` },
      })
      const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'runner' })
      const events = await collect(client, chat.id)
      let questionId = ''
      client.onDecision(({ id, status, chatId, category }) => {
        if (status === 'waiting' && chatId === chat.id && category === 'question') questionId = id
      })
      const text =
        'Ask me which test runner this project should use, Vitest or Jest, as a question with these two options. ' +
        'Then write test/sum.test.mjs with one small test for the runner I choose, and stop. Do not install anything.'
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: account.id, model, text })
      await vi.waitFor(() => expect(questionId).not.toBe(''), { timeout: 300_000, interval: 500 })
      // While it learns, the user answers after it has thought, so that both answers are there.
      const run = await vi.waitFor(
        async () => {
          const [last] = await client.request('decider.list', { chatId: chat.id })
          expect(last?.status).not.toBe('thinking')
          return last
        },
        { timeout: 360_000, interval: 1_000 },
      )
      const report = `${family}: ${JSON.stringify(run, null, 2)}`
      console.log(report)
      expect(run?.status, report).toBe('advised')
      expect(run?.answer, report).toMatch(/vitest|jest/i)
      expect(run?.trace?.options.length, report).toBeGreaterThanOrEqual(2)
      expect(run?.trace?.evidence.length, report).toBeGreaterThanOrEqual(1)
      expect(run?.confidence, report).toBeGreaterThan(0)
      await client.request('decision.answer', { id: questionId, answer: 'Vitest' })
      await ended(events, 1, 300_000)
      const told = events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
      expect(
        told.some((line) => line.startsWith('The Decider would have answered')),
        told.join('\n'),
      ).toBe(true)
      const [after] = await client.request('decider.list', { chatId: chat.id })
      expect(after?.userAnswer).toBe('Vitest')
    }
  },
  900_000,
)

test.runIf(wanted.some(({ family }) => family === 'claude' || family === 'codex'))(
  'the Decider reads what a real agent asks at the end of its turn, and learns from the reply',
  async () => {
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    onTestFinished(() => {
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    const { client } = await launchEngine(dataDir)
    const decider = { mode: 'learn' as const, dailyMax: 100, otherAgents: false }
    await client.request('settings.set', { review: false, decider })
    const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
    const families = wanted
      .filter(({ family }) => family === 'claude' || family === 'codex')
      .filter((a, n, all) => all.findIndex((b) => b.family === a.family) === n)
    for (const { family, home, model } of families) {
      const params = { id: randomUUID(), family: Family.parse(family), label: family, home }
      const account = await client.request('account.add', params)
      const workspace = await client.request('workspace.create', {
        ...{ id: randomUUID(), projectId: project.id, name: `next-${family}` },
      })
      const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'next' })
      const events = await collect(client, chat.id)
      const start = (text: string) =>
        client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: account.id, model, text })
      await start(
        'Write sum.mjs that exports sum(a, b). Do not commit. End your answer with exactly these two numbered questions ' +
          'to me: 1. Should I add a test for it? 2. Should I commit it?',
      )
      await ended(events, 1, 300_000)
      const run = await vi.waitFor(
        async () => {
          const [last] = await client.request('decider.list', { chatId: chat.id })
          expect(last?.kind).toBe('next')
          expect(last?.status).not.toBe('thinking')
          return last
        },
        { timeout: 360_000, interval: 1_000 },
      )
      const report = `${family}: ${JSON.stringify(run, null, 2)}`
      console.log(report)
      expect(run?.status, report).toBe('advised')
      expect(run?.items?.length, report).toBeGreaterThanOrEqual(2)
      await start('1. yes, add a test 2. no, do not commit yet')
      await ended(events, 2, 300_000)
      const learned = await vi.waitFor(
        async () => {
          const found = (await client.request('decider.list', { chatId: chat.id })).find(({ id }) => id === run?.id)
          expect(found?.items?.some(({ agreed }) => agreed !== null)).toBe(true)
          return found
        },
        { timeout: 360_000, interval: 1_000 },
      )
      console.log(
        `${family} learned: ${JSON.stringify(learned?.items?.map(({ ask, answer, user, agreed }) => ({ ask, answer, user, agreed })))}`,
      )
      const told = events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
      expect(
        told.some((line) => line.startsWith('The Decider would have answered:')),
        told.join('\n'),
      ).toBe(true)
    }
  },
  900_000,
)

test.runIf(wanted.some(({ family }) => family === 'claude'))(
  'commands in the background that end while Claude writes its answer wake it in the same turn, with its tools',
  async () => {
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    onTestFinished(() => {
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    const guard = hostGuard()
    const claude = new ClaudeAdapter({
      ...{ guard, historyDir: join(dataDir, 'history'), linkDir: join(dataDir, 'links') },
      checkDir: join(dataDir, 'cli'),
      tmpDir: join(dataDir, 'claude-tmp'),
      wakeMs: 5 * 60_000, // it must not be the end of this time that ends the turn
    })
    const others = { codex: new CodexAdapter({ guard }), antigravity: echoAdapter(), echo: echoAdapter() }
    const engine = await startEngine(dataDir, { claude, ...others }, { guard })
    onTestFinished(() => engine.close())
    const client = await connect(engine)
    await client.request('settings.set', { review: false })
    const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
    const { home, model } = wanted.find(({ family }) => family === 'claude') ?? { home: null, model: 'haiku' }
    const params = { id: randomUUID(), family: 'claude', label: 'claude', home } as const
    const account = await client.request('account.add', params)
    const place = { id: randomUUID(), projectId: project.id, name: 'watch' }
    const workspace = await client.request('workspace.create', place)
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'watch' })
    const events = await collect(client, chat.id)
    const text =
      'This is a test of your tools. 1. In one message, run three commands with Bash, each with run_in_background true: ' +
      '`sleep 3; echo a`, `sleep 3; echo b` and `sleep 4; exit 3`. 2. Right after it, without any other tool, write a ' +
      'story of about 600 words about a lighthouse as your answer. 3. When you are later told that they have ended, run ' +
      '`echo heard > heard.txt` with Bash, once, and answer only OK.'
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: account.id, model, text })
    await ended(events)

    const kinds = events.flatMap(({ at, event }) => {
      const what = event.type === 'jobs' ? ` ${event.jobs.length} waiting ${event.waiting}` : ''
      return event.type === 'text.delta' || event.type === 'thinking'
        ? []
        : [`${at - (events[0]?.at ?? 0)} ${event.type}${what}`]
    })
    console.log(kinds.join('\n'))
    // The jobs were over when the answer ended, and it went on all the same.
    expect(events.some(({ event }) => event.type === 'jobs' && event.waiting && event.jobs.length === 0)).toBe(true)
    expect(readFileSync(join(workspace.path, 'heard.txt'), 'utf8')).toBe('heard\n')
    expect(events.filter(({ event }) => event.type === 'turn.finished')).toHaveLength(1)
    expect(events.at(-1)?.event.type).toBe('turn.finished')
  },
  300_000,
)

test.runIf(wanted.some(({ family }) => family === 'claude' || family === 'codex'))(
  'the council of the Decider questions a real answer that differs from what the agent recommends',
  async () => {
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-live-'))
    onTestFinished(() => {
      forget(dataDir)
      rmSync(dataDir, { recursive: true, force: true })
    })
    // In this process, so that it decides without 20 answers to learn from first.
    const guard = hostGuard()
    const adapters = {
      claude: new ClaudeAdapter({
        ...{ guard, historyDir: join(dataDir, 'history'), linkDir: join(dataDir, 'links') },
        checkDir: join(dataDir, 'cli'),
        tmpDir: join(dataDir, 'claude-tmp'),
      }),
      codex: new CodexAdapter({ guard }),
      antigravity: new AntigravityAdapter({ guard, rootDir: join(dataDir, 'antigravity') }),
      echo: echoAdapter(),
    }
    const engine = await startEngine(dataDir, adapters, { guard })
    onTestFinished(() => engine.close())
    const client = await connect(engine)
    await client.request('settings.set', { review: false, decider: { mode: 'on', dailyMax: 100, otherAgents: false } })
    const repository = temporaryRepository()
    const manifest = {
      name: 'shop',
      type: 'module',
      scripts: { test: 'vitest run' },
      devDependencies: { vitest: '5.1.2' },
    }
    writeFileSync(join(repository, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    execFileSync('git', ['-C', repository, 'add', '--all'])
    execFileSync('git', ['-C', repository, 'commit', '--quiet', '-m', 'Add package.json'])
    const project = await client.request('project.add', { id: randomUUID(), path: repository })
    const chosen = wanted.find(({ family }) => family === 'claude' || family === 'codex')
    if (!chosen) return
    const { family, home, model } = chosen
    const account = await client.request('account.add', {
      id: randomUUID(),
      family: Family.parse(family),
      label: family,
      home,
    })
    const workspace = await client.request('workspace.create', {
      id: randomUUID(),
      projectId: project.id,
      name: 'council',
    })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'council' })
    const events = await collect(client, chat.id)
    const text =
      'Ask me which test runner this project should use, Vitest or Jest, as a question with these two options, and ' +
      'mark Jest as (Recommended). Then write test/sum.test.mjs with one small test for the runner I choose, and stop.'
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: account.id, model, text })
    const run = await vi.waitFor(
      async () => {
        const [last] = await client.request('decider.list', { chatId: chat.id })
        expect(last?.status).toBeDefined()
        expect(last?.status).not.toBe('thinking')
        return last
      },
      { timeout: 600_000, interval: 1_000 },
    )
    const report = `${family}: ${JSON.stringify(run, null, 2)}`
    console.log(report)
    expect(run?.council, report).not.toBeNull()
    expect(run?.council?.questions.length, report).toBeGreaterThan(0)
    expect(run?.council?.second?.answer, report).toMatch(/vitest|jest/i)
    const waiting = await client.request('decision.list', { status: 'waiting' })
    for (const { id } of waiting) await client.request('decision.answer', { id, answer: 'Vitest' })
    await ended(events, 1, 300_000)
  },
  900_000,
)

async function launchEngine(dataDir: string) {
  const engine = spawn(process.execPath, [fileURLToPath(new URL('../src/main.ts', import.meta.url))], {
    env: { ...process.env, VECDO_HOME: dataDir },
    stdio: 'inherit',
  })
  const stop = async (signal: NodeJS.Signals = 'SIGTERM') => {
    if (engine.exitCode !== null || engine.signalCode !== null) return
    engine.kill(signal)
    await once(engine, 'exit')
  }
  onTestFinished(() => stop())
  const info = await vi.waitFor(
    () => {
      const written = EngineInfo.parse(JSON.parse(readFileSync(join(dataDir, 'engine.json'), 'utf8')))
      expect(written.pid).toBe(engine.pid)
      return written
    },
    { timeout: 10_000 },
  )
  return { client: await connect(info), stop }
}

/** Removes what the CLIs keep about the test in the folders of the accounts. */
function forget(dataDir: string): void {
  for (const { family, home } of wanted) {
    if (family === 'claude') {
      const projects = join(home ?? join(homedir(), '.claude'), 'projects')
      for (const name of readdirSync(projects)) if (name.includes(basename(dataDir))) unlinkSync(join(projects, name))
    } else if (family === 'codex') {
      const root = join(home ?? join(homedir(), '.codex'), 'sessions')
      const env = cleanEnv(home ? { CODEX_HOME: home } : {})
      for (const file of globSync(join(root, '*/*/*/rollout-*.jsonl')).sort().slice(-200)) {
        const { id, cwd } = JSON.parse(readFileSync(file, 'utf8').split('\n', 1)[0] ?? '{}').payload ?? {}
        if (cwd?.startsWith(dataDir)) execFileSync('codex', ['delete', '--force', id], { env, stdio: 'ignore' })
      }
    }
  }
}
