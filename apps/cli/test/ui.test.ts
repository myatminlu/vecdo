import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EngineClient } from '@vecdo/client'
import { type Family, stateOf } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../../engine/src/adapter.ts'
import { ClaudeAdapter } from '../../engine/src/adapters/claude.ts'
import { echoAdapter } from '../../engine/src/adapters/echo.ts'
import { terminalSigner } from '../../engine/src/device-key.ts'
import { startEngine } from '../../engine/src/engine.ts'
import { ASKED_INSTRUCTIONS } from '../../engine/src/vecdo-bot-words.ts'
import { notOnWindowsYet } from '../../engine/test/helpers.ts'
import { openApp } from '../src/ui/app.ts'
import { FakeTerminal } from './screen.ts'

vi.setConfig({ testTimeout: 60_000 })

const ENTER = '\r'
const ESC = '\x1b'
const DOWN = '\x1b[B'
const UP = '\x1b[A'
const TAB = '\t'
const CTRL_C = '\x03'

/** The words of a text, also when the screen breaks the line between them. */
const wrapped = (text: string) =>
  new RegExp(
    text
      .split(' ')
      .map((word) => word.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
      .join('\\s+'),
  )

/** Until Vecdo knows that nothing is open in any task, like whether their project is on GitHub. */
const allDone = (client: EngineClient) =>
  vi.waitFor(
    async () => {
      const chats = await client.request('chat.list', {})
      expect(new Set(chats.map((chat) => stateOf(chat).is))).toEqual(new Set(['done']))
    },
    { timeout: 20_000, interval: 100 },
  )

/** An engine with two accounts that repeat what they hear, and a repository. */
/** The stand-in for the Claude CLI of the engine tests, with folders of its own. */
function fakeClaude(): ClaudeAdapter {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'vecdo-claude-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))
  const command = [process.execPath, fileURLToPath(new URL('../../engine/test/fakes/claude.mjs', import.meta.url))]
  const folders = {
    historyDir: join(folder, 'history'),
    linkDir: join(folder, 'links'),
    checkDir: join(folder, 'cli'),
    tmpDir: join(folder, 'claude-tmp'),
  }
  return new ClaudeAdapter({ guard: (words) => words, ...folders, command })
}

/**
 * The echo agent. Where Vecdo has it read whether the user asks for more in work that they had stopped, it says at once
 * that they do not: it would repeat all that it reads there, which is much longer than what they wrote.
 */
function parrot(delayMs: number): AgentAdapter {
  const echo = echoAdapter({ delayMs })
  return {
    ...echo,
    run(input) {
      if (input.instructions !== ASKED_INSTRUCTIONS) return echo.run(input)
      return {
        stop() {},
        events: (async function* () {
          yield { type: 'text.delta' as const, text: JSON.stringify({ says: 'no', why: 'They ask for no work.' }) }
          yield { type: 'turn.finished' as const }
        })(),
      }
    },
  }
}

async function setup({
  delayMs = 0,
  accounts = ['Parrot', 'Magpie'],
  claude = parrot(delayMs),
  crowded = (): boolean => false,
  startLine = {} as { gapMs?: number },
} = {}) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'vecdo-ui-')))
  const repository = join(folder, 'shop')
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args])
  mkdirSync(repository)
  git('init', '--quiet', '--initial-branch=main')
  writeFileSync(join(repository, 'README.md'), 'x')
  git('add', '-A')
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'First')

  const echo = parrot(delayMs)
  const secrets = {
    save: async () => {},
    remove: async () => {},
    command: () => 'echo key',
    saveText: async () => {},
    readText: async () => null,
  }
  const userSkills = join(folder, 'skills')
  mkdirSync(join(userSkills, 'review'), { recursive: true })
  writeFileSync(join(userSkills, 'review/SKILL.md'), '---\nname: review\ndescription: Reviews a change.\n---\n')
  // Checks run without the data guard here, because it only exists on macOS.
  const checkQueue = { crowded, lookMs: 20 }
  const options = { secrets, userSkills, checkQueue, startLine, guard: (command: string[]) => command }
  const start = () => startEngine(join(folder, 'data'), { echo, claude, codex: echo, antigravity: echo }, options)
  const engines = [await start()]
  onTestFinished(async () => {
    for (const engine of engines) await engine.close()
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  })
  const connect = async () => {
    // As `vecdo` connects: with the key of the terminal, which stands in for the app where there is none.
    const device = terminalSigner(join(folder, 'data'))
    const client = await EngineClient.connect({ ...(engines.at(-1) ?? { url: '', token: '' }), device })
    onTestFinished(() => client.close())
    return client
  }
  const restart = async () => {
    await engines.at(-1)?.close()
    engines.push(await start())
  }
  const add = async (family: Family, label: string) =>
    (await connect()).request('account.add', { id: randomUUID(), family, label })
  for (const label of accounts) await add('echo', label)

  /** Opens the screen. `sees` waits until the text is there. */
  const copied: string[] = []
  const open = async ({ in: at = repository, columns = 90, edit = async (text: string) => text } = {}) => {
    const terminal = new FakeTerminal(columns, 40)
    const copy = async (text: string) => void copied.push(text)
    const left = openApp(await connect(), { terminal, folder: at, edit, copy })
    left.catch(() => {}) // the test looks at it itself when it matters
    const sees = (text: string | RegExp) =>
      vi.waitFor(async () => expect(await terminal.text()).toMatch(text), { timeout: 20_000, interval: 20 })
    const send = async (text: string) => {
      terminal.type(text)
      // The list of commands opens a moment later, and takes the first enter.
      if (text.startsWith('/')) await new Promise((resolve) => setTimeout(resolve, 100))
      terminal.type(ENTER)
    }
    await sees(/Vecdo.*─\n❯ /s)
    return { terminal, sees, send, left, text: (all = false) => terminal.text(all) }
  }
  return { folder, repository, open, connect, restart, add, copied }
}

test('a task from the first word to the last', async () => {
  const { open } = await setup()
  const { terminal, sees, send, left, text } = await open()
  await sees(/Accounts: 2 Echo/)
  await sees(/❯ What should be done\?/)
  await sees(/Echo Parrot · Echo +new task/)
  await send('Login ကို ပြင်ပေးပါ')
  await sees(/── login ─+\n\n ❯ Login ကို ပြင်ပေးပါ +\n +Echo Parrot, echo\s+Login ကို ပြင်ပေးပါ\s+Done in \ds/)
  await sees(/❯ What next\?/)
  expect(terminal.title).toBe('Vecdo · login')
  await send('and the logout')
  await sees(/ ❯ and the logout\s+and the logout\s+Done/) // the same account is not named again
  expect(await text()).toMatch(/Echo Parrot · Echo +login/)
  terminal.type('half a thought')
  terminal.type(CTRL_C)
  await sees('What next?')
  terminal.type(CTRL_C)
  await sees('Press ctrl+c again to leave')
  terminal.type(CTRL_C)
  await left
})

test('questions are answered with the arrows, a number or own words', async () => {
  const { open } = await setup()
  const { terminal, sees, send } = await open()
  await send('ask Which colour? | Red | Blue')
  await sees(/Which colour\?\s+❯ 1 {2}Red\s+2 {2}Blue/)
  await sees('Choose above, or answer in your own words')
  terminal.type(DOWN)
  await sees(/ 1 {2}Red\s+❯ 2 {2}Blue/)
  terminal.type(ENTER)
  terminal.type(ENTER)
  await sees(/\? Which colour\?\s+Blue\s+You said: Blue\s+Done/) // the second enter did nothing

  await send('ask Which size? | Small | Large')
  await sees('❯ 1  Small')
  await send('1')
  await sees(/You said: Small\s+Done in/) // what comes before the end goes to this turn

  await send('run git push origin main — Push the price fix to main')
  await sees(/Push to the server\?\s+Push the price fix to main\s+git push origin main\s+❯ 1 {2}Allow/)
  await send('after lunch')
  await sees(/They said: after lunch[\s\S]+Done in \d+s/)

  // A line that does several things is asked once, about the most severe, and names the others.
  await send('run git push origin main && npm publish && vercel deploy --prod')
  await sees(/Deploy\?\s+Also in this command: Publish a package\? · Push to the server\?\s+git push origin main/)
  await send('1')
  await sees('I would run it now: git push origin main && npm publish && vercel deploy --prod')
})

test('a command that would run outside the guard says how it ended in it', async () => {
  const { open } = await setup()
  const { sees, send } = await open()
  await send('run touch it — fails: Operation not permitted')
  await sees(/I would run it now: touch it\s+Done in/)
  await send(`tool run_outside_guard ${JSON.stringify({ command: 'touch it', why: 'It is blocked' })}`)
  await sees(/the guard seems to have stopped it\. It\s+printed:\s+“Operation\s+not\s+permitted”/)
})

test('the clock of a turn stands still while it waits for an answer, and the question says how long it waited', async () => {
  const { open } = await setup()
  const { sees, send, text } = await open()
  await send('ask Which day? | Monday | Friday')
  await sees(/Waiting for your answer · 1s\s+Which day\?\s+❯ 1 {2}Monday/)
  const worked = async () => /Waiting for you +(\d+s) · esc to stop/.exec(await text())?.[1]
  const before = await worked()
  expect(before).toMatch(/^\d+s$/)
  await sees('Waiting for your answer · 2s')
  expect(await worked()).toBe(before)
  await send('1')
  await sees(/You said: Monday\s+Done in \d+s/) // what it adds up to is in worked.test.ts
})

test('what waits in another task can be found and answered', async () => {
  const { open } = await setup()
  const other = await open()
  await other.send('ask Which day? | Monday | Friday')
  await other.sees('❯ 1  Monday')
  const { sees, send } = await open()
  await sees(/1 waiting for you · \/decisions/)
  await send('/decisions')
  await sees(/Waiting for you .*\n→ ask-which-day-monday +Which day\?/)
  await send('')
  await sees(/── ask-which-day-monday ─/)
  await sees('❯ 1  Monday')
  await send('2')
  await sees('You said: Friday')
  await other.sees('You said: Friday')
})

test('a question with pictures says where the picture of each choice is', async () => {
  const { open, folder } = await setup()
  const sheet = join(folder, 'sheet.png')
  writeFileSync(
    sheet,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64',
    ),
  )
  const { sees, send } = await open({ columns: 200 })
  const options = [{ label: '1 Sheet (Recommended)', picture: sheet }, { label: '2 Page' }]
  await send(`tool ask_user ${JSON.stringify({ question: 'Which form?', options })}`)
  await sees('❯ 1  1 Sheet (Recommended)')
  await sees(`Picture: ${sheet}`)
  await send('2')
  await sees('The user answered: 2 Page')
})

test('what is written while the agent works goes to it without stopping it, or with the next message', async () => {
  const { open } = await setup({ delayMs: 80 })
  const { terminal, sees, send } = await open()
  await send('one two three four five six seven eight')
  await sees('esc to stop')
  await send('nine')
  await sees('It takes this in at its next step.')
  await sees(/Heard: nine\s+Done in/)

  await send('a b c d e f g h i j k l m n o p q r s t u v')
  await sees('esc to stop')
  // Its agent has begun: what no agent had begun with comes again itself.
  await sees(/t u v\s[\s\S]*a b c/)
  await send('not any more')
  await sees(/not any more\s+It takes this in/)
  terminal.type(ESC)
  await sees('Stopped after')
  await send('so then')
  await sees(wrapped('did not get before it ended: not any more'))
  // They stopped it, and these words ask for no work, so it stays so.
  await sees(/so then\s+Still stopped by you after/)
})

test('a message while the agent works stays with its task, also when another one is opened', async () => {
  const { open, connect } = await setup({ delayMs: 60 })
  const { sees, send } = await open()
  await send('first one two three four five six seven eight nine ten')
  await sees('esc to stop')
  await send('meanwhile for the first')
  await send('/new')
  await sees('What should be done?')
  await send('second')
  await sees(/── second ─/)
  const client = await connect()
  await vi.waitFor(
    async () => {
      const chats = await client.request('chat.list', {})
      expect(chats.map((chat) => chat.lastTurn?.text.split(' ')[0]).sort()).toEqual(['first', 'second'])
      const first = chats.find((chat) => chat.lastTurn?.text.startsWith('first'))
      expect(first?.lastTurn?.result).toContain('Heard: meanwhile for the first')
    },
    { timeout: 5_000 },
  )
})

test('another account chosen while the agent works takes the next message after this turn', async () => {
  const { open } = await setup({ delayMs: 80 })
  const { terminal, sees, send } = await open()
  await sees('Echo Parrot · Echo')
  await send('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen')
  await sees('esc to stop')
  await send('/account')
  await sees('→ Echo Parrot')
  terminal.type('mag')
  terminal.type(ENTER)
  await sees(/Echo Magpie · Echo/)
  await send('meanwhile')
  await sees(/Heard: meanwhile\s+Done in/)
  await send('next one')
  await sees(/❯ next one\s+Echo Magpie, echo\s+next one\s+Done/)
})

test('a task keeps its account after a switch at a limit, and what was written while it failed', async () => {
  const echo = echoAdapter({ delayMs: 80 })
  const claude: AgentAdapter = {
    ...echo,
    run: (input) =>
      input.account.label === 'Empty' || input.text.includes('fail')
        ? {
            stop: () => {},
            events: (async function* () {
              if (input.text.includes('fail')) await new Promise((resolve) => setTimeout(resolve, 1_500))
              yield { type: 'turn.failed' as const, reason: 'limit' as const, message: 'Limit reached' }
            })(),
          }
        : echo.run(input),
  }
  const { open, add, connect } = await setup({ accounts: [], claude })
  for (const label of ['Empty', 'Full', 'Third']) await add('claude', label)
  await (await connect()).request('settings.set', { autoSwitch: true })
  const { terminal, sees, send } = await open()
  await send('/account')
  await sees(/→ Claude Empty/)
  terminal.type('empty')
  terminal.type(ENTER)
  await sees(/Claude Empty · Echo/)
  await send('first')
  await sees(/Claude Empty reached its limit\. Claude (Full|Third) goes on\..*Done in/s)
  await send('/account')
  await sees('At a limit, switch')
  terminal.type('third')
  terminal.type(ENTER)
  await send('second')
  await sees(/❯ second.*Done in/s)

  await send('/new other')
  await sees(/── other ─.*Done in/s)
  await send('/tasks')
  await sees('→ other')
  terminal.type(DOWN)
  terminal.type(ENTER)
  await sees(/Claude Third · Echo +first/) // not the one of the switch before

  await send('/new please fail')
  await sees(/── please-fail ─.*esc to stop/s)
  await send('and then this')
  await sees(/and then this\s+It takes this in at its next step\./)
  await send('/tasks')
  await sees('→ please-fail')
  terminal.type('first')
  terminal.type(ENTER)
  await sees(/── first ─/)
  const client = await connect()
  const failed = async () => {
    const chats = await client.request('chat.list', {})
    expect(chats.map((chat) => chat.lastTurn?.status)).toContain('failed')
  }
  await vi.waitFor(failed, { timeout: 20_000, interval: 100 }) // with every account
  await send('/tasks')
  // It has not failed for good, and the list says when it goes on, or what it waits for.
  await sees(/please-fail +watching · shop · Claude \w+ · Waits until its limit resets/)
  terminal.type('please')
  terminal.type(ENTER)
  await sees(/── please-fail ─.*❯ and then this.*Limit reached/s)
})

test('another account, another model and another task are chosen from lists', async () => {
  const { open, add, connect } = await setup()
  await add('claude', 'Claude 1')
  const { terminal, sees, send, text } = await open()
  await sees('Echo Parrot · Echo')
  await send('first')
  await sees('Done in')
  await send('/account')
  await sees(/→ Echo Parrot .*\n +Echo Magpie .*\n +Claude 1 .*\n +At a limit, switch +off/)
  terminal.type('mag')
  await sees(/filter: mag *\n→ Echo Magpie[^\n]*\n─/)
  terminal.type(ENTER)
  await send('second')
  await sees(/❯ second\s+Echo Magpie, echo\s+second\s+Done in/)

  await send('/account')
  await sees('→ Echo Magpie')
  terminal.type('claude')
  terminal.type(ENTER)
  await sees('Claude 1 takes over this task with your next message.')
  await sees(/Claude 1 · Echo +first/)
  await send('moved')
  await sees(/❯ moved\s+Claude 1, echo\s+Claude does not have the conversation itself.*Done in/s)
  await send('/account')
  await sees('→ Claude 1')
  terminal.type('magpie')
  terminal.type(ENTER)
  await send('/new third')
  await sees(/── third ─.*Done in/s)

  await allDone(await connect())
  await send('/tasks')
  await sees(/→ third +done · shop · Echo Magpie\n +first +done · shop · Claude 1/)
  terminal.type(ESC)
  await sees('What next?')
  await send('/tasks')
  await sees('→ third')
  terminal.type(DOWN)
  terminal.type(ENTER)
  await sees(/── first ─+\s+❯ first\s+Echo Parrot, echo\s+first\s+Done in \ds\s+❯ second/)
  expect(await text()).toMatch(/Claude 1 · Echo +first/)

  await send('/model')
  await sees(/Models of Claude 1 .*\n→ Echo +echo · default/)
  terminal.type(ESC)
  await send('/nonsense')
  await sees('There is no /nonsense')
})

test('a new task starts with the login that is set for it now, and with what the user chose here for it', async () => {
  const { open, connect } = await setup()
  const { sees, send } = await open()
  const client = await connect()
  const magpie = (await client.request('account.list', {})).find(({ label }) => label === 'Magpie')?.id ?? ''
  await sees('Echo Parrot · Echo')
  await send('first')
  await sees('Done in')
  // Set in the app while this screen is open. The open task keeps its login.
  await client.request('settings.set', { startsOn: magpie })
  await send('more')
  await sees(/❯ more\s+more\s+Done in/)
  await send('/new second')
  await sees(/── second ─.*Echo Magpie, echo\s+second\s+Done in/s)
  await send('/account parrot')
  await sees(/Echo Parrot · Echo +second/)
  await send('/new third')
  await sees(/── third ─.*Echo Parrot, echo\s+third\s+Done in/s)
  // That was for this one task.
  await send('/new')
  await sees(/Echo Magpie · Echo +new task/)
  // One that the user paused meanwhile is not taken by itself.
  await client.request('account.pause', { id: magpie, pause: { from: Date.now(), until: null } })
  await send('/new fourth')
  await sees(/── fourth ─.*Echo Parrot, echo\s+fourth\s+Done in/s)
  // One that was removed keeps its name where it worked.
  await client.request('account.remove', { id: magpie })
  await send('/new')
  await sees(/Echo Parrot · Echo +new task/)
  await send('/tasks second')
  await sees(/── second ─.*Echo Magpie, echo\s+second\s+Done in/s)
})

test('/new takes no login that has nothing left, nor that of a task which is opened while it waits', async () => {
  const echo = echoAdapter({ delayMs: 0 })
  const cli = { ms: 0, used: 0 }
  const claude: AgentAdapter = {
    ...echo,
    check: async (account) => {
      await new Promise((resolve) => setTimeout(resolve, cli.ms))
      const limit = { period: 'week' as const, model: null, usedPercent: cli.used, resetsAt: null, minutes: 10_080 }
      return { ...(await echo.check(account, null)), limits: [limit] }
    },
  }
  const { open, add, connect } = await setup({ accounts: [], claude })
  for (const [family, label] of [
    ['claude', 'Magpie'],
    ['echo', 'Cody'],
  ] as const)
    await add(family, label)
  const client = await connect()
  const magpie = (await client.request('account.list', {})).find(({ label }) => label === 'Magpie')?.id ?? ''
  const uses = async (percent: number) => {
    cli.used = percent
    await client.request('account.check', { id: magpie })
  }
  await client.request('settings.set', { startsOn: magpie })
  const one = await open()
  await one.sees('Claude Magpie · Echo')
  await one.send('/account cody')
  await one.sees('Echo Cody · Echo')
  await one.send('first')
  await one.sees('Done in')
  await uses(100)
  await one.send('/new second')
  await one.sees(/── second ─.*Echo Cody, echo\s+second\s+Done in/s)
  await uses(0)
  // The other task opens while the CLIs still say what they have.
  cli.ms = 1500
  const other = await open()
  await other.send('/new third')
  await other.send('/tasks first')
  await other.sees(/── third ─.*Claude Magpie, echo\s+third\s+Done in/s)
})

test('in a folder that cannot be a project, the user chooses one', async () => {
  const { folder, open } = await setup()
  const lost = await open({ in: folder }) // it holds the data of Vecdo
  await lost.send('fix it')
  await lost.sees(wrapped('holds the data of Vecdo'))
  await lost.sees(/─\n❯ fix it/)
  const first = await open()
  await first.send('first')
  await first.sees('Done in')

  const { terminal, sees, send } = await open({ in: folder })
  await send('fix it')
  await sees(/Where should the work be done\?.*\n→ shop/)
  terminal.type(ENTER)
  await sees(/── fix-it ─+\s+❯ fix it\s+Echo Parrot/)
})

test('a folder without git works in copies, and /apply puts the changes of a task into it and takes them out', async () => {
  const { folder, open, connect } = await setup()
  const plain = join(folder, 'notes')
  mkdirSync(plain)
  writeFileSync(join(plain, 'ideas.md'), 'Ideas\n')
  const { sees, send } = await open({ in: plain, columns: 140 })
  await send('Hello')
  await sees(
    wrapped('notes has no git, and Vecdo adds none unless you say so (vecdo git connect). Each task works in a copy'),
  )
  await sees('Done in')
  await send('/apply')
  await sees(wrapped('has all changes of this task already.'))
  const [workspace] = await (await connect()).request('workspace.list', {})
  writeFileSync(join(workspace?.path ?? '', 'plan.md'), 'Plan\n')
  await send('/apply')
  await sees(/Put into \S*notes: plan\.md/)
  expect(existsSync(join(plain, 'plan.md'))).toBe(true)
  await send('/apply undo')
  await sees(/Removed from \S*notes: plan\.md/)
  expect(existsSync(join(plain, 'plan.md'))).toBe(false)
})

test('the next message takes what was chosen elsewhere for the open task, but not over a choice made here', async () => {
  const { open, connect } = await setup({ accounts: ['Parrot', 'Magpie', 'Finch'] })
  const { sees, send } = await open()
  await sees(/Echo Parrot · Echo +new task/)
  await send('ask Which day? | Monday')
  await sees('❯ 1  Monday')
  const client = await connect()
  /** Like in the app, or by Vecdo Bot: the turn is stopped before it goes there, so this screen hears nothing of it. */
  const elsewhere = async (name: string) => {
    const accountId = (await client.request('account.list', {})).find(({ label }) => label === name)?.id ?? ''
    const id = (await client.request('chat.list', {}))[0]?.lastTurn?.id ?? ''
    await client.request('turn.switch', { id, accountId, model: 'echo', effort: null })
    await client.request('turn.stop', { id })
  }
  await elsewhere('Magpie')
  await sees('What next?')
  await send('ask Which size? | Small')
  await sees(/Echo Magpie, echo.*❯ 1 {2}Small/s)

  await send('/account parrot')
  await sees(/Echo Parrot · Echo/)
  await elsewhere('Finch')
  await sees('What next?')
  await send('the last one')
  await sees(/❯ the last one\s+Echo Parrot, echo/)
})

test('work that was cut off is offered, and rules can be changed', async () => {
  const { open, restart, connect } = await setup()
  // Cut off, it is offered here. That it goes on by itself is tested in the engine.
  await (await connect()).request('settings.set', { goOnAfterRestart: false })
  const first = await open()
  await first.send('ask Which day? | Monday')
  await first.sees('❯ 1  Monday')
  await restart()
  await expect(first.left).rejects.toThrow('The engine was stopped')

  const { terminal, sees, send, text } = await open({ edit: async (words) => `${words}Use tabs.` })
  await sees(/1 cut off · \/continue/)
  await send('/continue')
  await sees(/── ask-which-day-monday ─/)
  await sees(/Go on where you stopped\..*Done in/s)
  await send('/rules')
  await sees('Saved the rules for shop.')
  await send('/notes')
  // The notes are longer than the screen, with the question that nobody answered.
  await sees('progress.md')
  expect(await text(true)).toContain('brief.md')
  await send('/undo')
  await sees('Undone.')
  terminal.type('?')
  await sees(/\/exit +leave, tasks keep running \(also quit\)/)
  expect(await text(true)).toMatch(/shift\+enter +new line/) // the help is longer than the screen
})

test('/stop and esc also end the waiting of a task that goes on after others', async () => {
  const { open, restart, connect } = await setup({ startLine: { gapMs: 60 * 60_000 } })
  const first = await open()
  for (const name of ['alpha', 'beta', 'gamma']) {
    await first.send('/new')
    await first.sees('❯ What should be done?')
    await first.send(`ask ${name} | Monday`)
    await first.sees(new RegExp(`── ask-${name}-monday ─[^]*❯ 1 +Monday`))
  }
  await restart()
  await expect(first.left).rejects.toThrow('The engine was stopped')

  const client = await connect()
  const lined = async () => {
    const names = (await client.request('workspace.list', {})).map(({ id, name }) => [id, name] as const)
    const chats = (await client.request('chat.list', {})).filter((chat) => chat.lined)
    return chats.map(({ workspaceId }) => new Map(names).get(workspaceId)).sort()
  }
  // The newest went on at once. The engine tells a name in plain words, in which no "|" begins a part of a table.
  await vi.waitFor(async () => expect(await lined()).toEqual(['ask alpha / Monday', 'ask beta / Monday']))
  const { terminal, sees, send } = await open()
  await send('/tasks ask-alpha')
  await sees(/── ask-alpha-monday ─/)
  await send('/stop')
  await sees('Stopped. It does not go on by itself.')
  expect(await lined()).toEqual(['ask beta / Monday'])
  await send('/stop')
  await sees('Nothing is running.')
  await send('/tasks ask-beta')
  await sees(/── ask-beta-monday ─/)
  terminal.type(ESC)
  await vi.waitFor(async () => expect(await lined()).toEqual([]))
})

test.each([12, 30, 49, 200])('a terminal that is %i columns wide works', async (columns) => {
  const { open } = await setup()
  const { terminal, sees, send, text } = await open({ columns })
  await send('ask Which of the many colours should the button have? | Red like a tomato in summer | Blue')
  await sees(/❯ 1 .*\n +2 /)
  await send('2')
  await sees('Done')
  await send('/account')
  await sees('→')
  terminal.type(ESC)
  terminal.resize(80, 20)
  await sees(/Echo Parrot · Echo/)
  expect(await text(true)).toContain('You said')
})

test.each([40, 57, 71, 90])('long Burmese text stays in its lines, %i columns', async (columns) => {
  const { open } = await setup()
  const { terminal, sees, text } = await open({ columns })
  const words = 'ငါ့ကို အရင်မေးပါ။ တော့ ဘာ့ သော့ ကန့်သတ်ချက်မရှိ၊ ပေါင်းသုံးလို့ရမလဲ ဣန္ဒြေ ဝတ္ထု မြန်မာဘာသာ ကြွေးကျန် '
  terminal.type(words.repeat(3).trim())
  await sees('ကြွေးကျန်')
  terminal.type(ENTER)
  await sees('Done')
  // A line that the terminal finds too long breaks, and then old lines stay on the screen.
  const all = await text(true)
  expect(all.match(/for commands/g)).toHaveLength(1)
  expect(all.match(/What should be done/g)).toBeNull()
  expect(all.replace(/\s+/g, ' ')).toContain(words.repeat(3).trim())
})

test('an API key is shown with its budget and is never used without being chosen', async () => {
  const echo = echoAdapter({ delayMs: 0 })
  const claude: AgentAdapter = {
    ...echo,
    keyPattern: /^sk-/,
    run: (input) => ({
      stop: () => {},
      events: (async function* () {
        yield { type: 'cost' as const, usd: 1.5 }
        yield* echo.run(input).events
      })(),
    }),
  }
  const { open, connect, add } = await setup({ accounts: [], claude })
  const key = { secret: 'sk-1', budget: 10 }
  await (await connect()).request('account.add', { id: randomUUID(), family: 'claude', label: 'Company', key })
  const alone = await open()
  await alone.sees('There are only API keys, and they cost money.')
  await alone.sees('no account chosen')

  await add('claude', 'Plan')
  const { terminal, sees, send, text } = await open()
  await sees('Claude Plan · Echo')
  await send('/account')
  await sees(/Claude Company +API key …sk-1, costs money · \$10\.00 of \$10\.00 left this month/)
  terminal.type('comp')
  terminal.type(ENTER)
  await sees('Claude Company · Echo · API key, $10.00 left')
  await send('hello')
  // The user set its budget, so nobody is asked as far as that.
  await sees(/Done in \ds · \$1\.50/)
  await sees('API key, $8.50 left')
  expect(await text(true)).not.toContain('Use the API key')

  // One more step like that costs more than what is left: the task does not begin, and says what helps.
  await send('/budget 3')
  await sees('Claude Company: $1.50 of $3.00 left this month.')
  await send('once more')
  await sees('Failed: The budget of "Company" for this month is used up: $1.50 of $3 is spent')
  await sees('Give the API key a larger budget with /budget, or choose another account or agent')
  await sees('API key, $1.50 left')
  await send('/budget 20')
  await send('/continue')
  await sees('API key, $17.00 left')
})

test('/exit is one command that "quit" finds too, and the task keeps running', async () => {
  const { open, connect } = await setup({ delayMs: 200 })
  const first = await open()
  first.terminal.type('/')
  await first.sees(/→ tasks +\[task\] — open another task \(also resume\)/)
  first.terminal.type('qu')
  await first.sees(/→ exit +leave, tasks keep running \(also quit\)/)
  expect(await first.text()).not.toMatch(/^ +(→ +)?quit /m) // not a command of its own
  first.terminal.type('\x15') // clear the line
  first.terminal.type('x') // a word closes the list
  await vi.waitFor(async () => expect(await first.text()).not.toContain('→ exit'))
  first.terminal.type('\x7f')
  for (const command of ['/exit', '/quit']) {
    const { sees, send, left } = command === '/exit' ? first : await open()
    await send(`long ${command} one two three four five six seven eight nine ten`)
    await sees('esc to stop')
    await send(command)
    await left
  }
  const chats = await (await connect()).request('chat.list', {})
  expect(chats.map((chat) => chat.lastTurn?.status)).toEqual(['running', 'running'])
  // Another word for a command completes its argument like the command itself.
  const { terminal, sees } = await open()
  terminal.type('/resume long-q')
  await sees(/→ long-quit-one-two-three +working/)
})

test('/pause holds the open task at a safe point and /unpause goes on with it', async () => {
  const { open, connect } = await setup({ delayMs: 20 })
  const { sees, send } = await open()
  await sees('Echo Parrot · Echo')
  await send('work 40')
  await sees('esc to stop')
  await send('/pause')
  await sees(/Paused: work-40\.\s+Go on: \/unpause/)
  await sees(/Paused by you after .*To go on: \/unpause/)
  const client = await connect()
  expect((await client.request('chat.list', {})).map((chat) => chat.status)).toEqual(['paused'])
  // Only the one task was paused, so nothing else is held.
  expect((await client.request('pause.get', {})).all).toBeNull()
  await send('/unpause')
  await sees(/Going on: work-40\./)
  await sees('Done in')
  expect((await client.request('chat.list', {})).map((chat) => chat.lastTurn?.status)).toEqual(['finished'])
  // Paused with "/pause all", the screen says so when it opens again.
  await send('work 40')
  await sees('esc to stop')
  await send('/pause all')
  await sees(/Paused: work-40\. Follow-ups and automations are held too\./)
  expect((await client.request('pause.get', {})).all).not.toBeNull()
  await (await open()).sees('1 paused · /unpause')
})

test('the effort is chosen with a list or a word, shown, and sent with the message', async () => {
  const { open, connect } = await setup()
  const { terminal, sees, send } = await open()
  await sees('Echo Parrot · Echo')
  await send('/effort')
  await sees(/Effort, more is better .*\n→ Default +what the CLI chooses\n +Low\n +High/)
  terminal.type(DOWN)
  terminal.type(DOWN)
  terminal.type(ENTER)
  await sees('Effort: high, from the next message on.')
  await sees('Echo Parrot · Echo · high')
  await send('first')
  await sees(/❯ first\s+Echo Parrot, echo, high\s+first\s+Done in/)
  await send('/effort lo')
  await sees('Echo Parrot · Echo · low')
  await send('/effort default')
  await sees(/Echo Parrot · Echo +first/)
  await send('/effort extreme')
  await sees('There is no effort "extreme". Choose one from the list: /effort')
  await send('second')
  await sees('Done in')
  const client = await connect()
  const chat = (await client.request('chat.list', {}))[0]
  expect(chat?.lastTurn).toMatchObject({ text: 'second', effort: null })
})

test('/status and /diff show what the task has changed, also what is not committed', async () => {
  const { open, connect } = await setup()
  const { sees, send, text } = await open({ columns: 120 })
  await send('/diff')
  await sees('Open a task first: /tasks')
  await send('make changes')
  await sees('Done in')
  await send('/diff')
  await sees('Nothing has changed yet.')
  const client = await connect()
  const [workspace] = await client.request('workspace.list', {})
  await allDone(client)
  writeFileSync(join(workspace?.path ?? '', 'README.md'), 'x\ny\n')
  writeFileSync(join(workspace?.path ?? '', 'new.txt'), 'new\n')
  await send('/status')
  await sees(
    /Task +make-changes · done\s+Branch +vecdo\/make-changes\s.*Changed +2 files, \+3 −1 · \/diff\s+Account +Echo Parrot/s,
  )
  await sees(/At a limit +stop and wait for you/)
  await send('/diff')
  await sees(/2 files, \+3 −1\s+M {2}README\.md {2}\+2 −1\s+A {2}new\.txt {2}\+1 −0/)
  await sees(/\+\+\+ b\/new\.txt\s+@@ -0,0 \+1 @@\s+\+new/)
  await send('/diff new')
  await sees(/─\n❯ What next\?/)
  expect((await text()).match(/\+\+\+ b\/README\.md/g)).toHaveLength(1) // only in the first, whole diff
})

test('/status says how full the context window of the task is', async () => {
  const counting: AgentAdapter = {
    ...echoAdapter(),
    run: () => ({
      stop() {},
      events: (async function* () {
        yield { type: 'text.delta' as const, text: 'Counted.' }
        yield { type: 'context.updated' as const, usedTokens: 180_000, windowTokens: 1_000_000 }
        yield { type: 'turn.finished' as const }
      })(),
    }),
  }
  const { open, add } = await setup({ accounts: [], claude: counting })
  await add('claude', 'Counter')
  const { sees, send } = await open({ columns: 120 })
  await send('count')
  await sees('Done in')
  await send('/status')
  await sees(/Context +180k of 1M used, 82% left/)
})

test('a message about lines of a file shows them above it, also when the app sent it', async () => {
  const { open, connect } = await setup()
  const { sees, send } = await open()
  await send('make changes')
  await sees('Done in')
  const client = await connect()
  const [chat] = await client.request('chat.list', {})
  const about = { path: 'src/page.tsx', from: 5, to: 8 }
  const turn = { id: randomUUID(), chatId: chat?.id ?? '', accountId: chat?.lastTurn?.accountId ?? '', model: 'echo' }
  await client.request('turn.start', { ...turn, text: 'Why is this slow?', about })
  const sent = /src\/page\.tsx 5–8\s+❯ Why is this slow\?/
  await sees(new RegExp(`${sent.source}[\\s\\S]*Done in`))
  // Sent again with the same lines.
  await send('/retry')
  await sees(new RegExp(`(${sent.source}[\\s\\S]*){2}Done in`))
})

test('what the screen shows of the open task is seen while the terminal is in front, for every app', async () => {
  const { open, connect } = await setup()
  const { terminal, sees, send, text } = await open()
  await send('Fix the cart')
  await sees('Done in')
  const client = await connect()
  const chatNow = async () => (await client.request('chat.list', {}))[0]
  const seenToTheEnd = () =>
    vi.waitFor(
      async () => {
        const chat = await chatNow()
        expect(chat?.readSeq).toBe(chat?.lastSeq)
      },
      { timeout: 20_000, interval: 50 },
    )
  // What it showed is seen, also by the app, whose tab shows no dot then.
  await seenToTheEnd()
  // Behind another window, what comes in is shown but not seen…
  terminal.type('\x1b[O')
  const before = await chatNow()
  const turn = { id: randomUUID(), chatId: before?.id ?? '', accountId: before?.lastTurn?.accountId ?? '' }
  await client.request('turn.start', { ...turn, model: 'echo', text: 'And the coupons' })
  await sees(/❯ And the coupons\s+And the coupons\s+Done in/)
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  const away = await chatNow()
  expect(away?.lastSeq).toBeGreaterThan(before?.lastSeq ?? 0)
  expect(away?.readSeq).toBe(before?.readSeq)
  // …until the terminal is in front again. Its reports are not typed into the prompt.
  terminal.type('\x1b[I')
  await seenToTheEnd()
  expect(await text()).not.toMatch(/\[I|\[O/)
})

test('suggestions that cannot be found are no suggestions, and the screen goes on', async () => {
  const { open, connect } = await setup()
  const { terminal, sees, send } = await open()
  await send('make changes')
  await sees('Done in')
  const [workspace] = await (await connect()).request('workspace.list', {})
  // Windows refuses for a moment while a git command of the engine still has the folder open.
  rmSync(workspace?.path ?? '', { recursive: true, force: true, maxRetries: 10 })
  terminal.type('/diff ') // asks the engine for the changed files, which fails without the folder
  await new Promise((resolve) => setTimeout(resolve, 500))
  terminal.type(ENTER)
  await sees('Git could not do its part') // from /diff itself, which is shown
  await send('/help')
  await sees('ctrl+l')
})

test('stop, retry, copy, clear and the earlier messages', async () => {
  const { open, copied } = await setup({ delayMs: 60 })
  const { terminal, sees, send, text } = await open()
  await send('/stop')
  await sees('Nothing is running.')
  await send('/retry')
  await sees('There is nothing to send again.')
  await send('one two three four five six seven eight nine ten eleven twelve')
  await sees('esc to stop')
  await send('/stop')
  await sees('Stopped after')
  await send('/retry')
  await sees(/Stopped after.*❯ one two three.*Done in/s)
  await send('/copy')
  await sees('Copied the last answer.')
  expect(copied).toEqual(['one two three four five six seven eight nine ten eleven twelve'])
  terminal.type('\x0c') // ctrl+l
  await sees(/Vecdo\s+.*── one-two-three-four-five ─+\s+─+\n❯ What next\?/s)
  expect(await text(true)).not.toContain('Copied the last answer.')
  await send('/new')
  await send('/clear')
  await sees('❯ What should be done?')
  expect(await text(true)).not.toContain('── one-two-three')
  await send('/tasks one')
  await sees(/── one-two-three-four-five ─/)
  terminal.type(UP) // the messages of the task that was opened last come first
  await sees(/─\n❯ one two three four five six seven eight nine ten eleven twelve/)
  terminal.type(UP)
  await sees(/─\n❯ \/tasks one/)
})

test('what /retry sends once more reaches an agent that had not begun once, and never costs it what came before', async () => {
  const works = echoAdapter()
  const texts: string[] = []
  let broken = true
  const claude: AgentAdapter = {
    ...works,
    run: (input) => {
      texts.push(input.text)
      const events = async function* () {
        yield { type: 'turn.failed' as const, reason: 'invalid' as const, message: 'It did not start' }
      }
      return broken ? { events: events(), stop: () => {} } : works.run(input)
    },
  }
  const { open, add } = await setup({ accounts: [], claude })
  await add('claude', 'Painter')
  const { sees, send } = await open()
  await send('Paint the door')
  await sees('It did not start')
  await send('And the wall')
  await sees(/It did not start.*And the wall.*It did not start/s)
  broken = false
  await send('/retry')
  await sees('Done in')
  const last = texts.at(-1) ?? ''
  expect(last.split('Paint the door')).toHaveLength(2)
  expect(last.split('And the wall')).toHaveLength(2)
  expect(last.indexOf('Paint the door')).toBeLessThan(last.indexOf('And the wall'))
})

test('accounts, models and tasks can be named after the command, with suggestions on tab', async () => {
  const { open, add } = await setup()
  await add('claude', 'Claude 1')
  const { terminal, sees, send } = await open()
  await sees('Echo Parrot · Echo')
  await send('/account mag')
  await sees('Echo Magpie · Echo')
  await send('/account echo') // enter takes the first suggestion
  await sees('Echo Parrot · Echo')
  await send('/account nobody')
  await sees('There is no account "nobody". Choose one from the list: /account')
  await send('/model echo')
  await sees('Echo Parrot · Echo')
  terminal.type('/account cl')
  await sees(/→ Claude 1 +no limits reported/)
  terminal.type(TAB)
  await sees(/─\n❯ \/account Claude 1/)
  terminal.type(ENTER)
  await sees('Claude 1 · Echo')
  await send('/auto-switch on')
  await sees('At a limit, tasks go on with the account of the same agent that has the most left.')
  await send('/status')
  await sees(/At a limit +go on with the account of the same agent/)
  await send('/budget 5')
  await sees('Only API keys have a budget.')
})

test('the checks that the engine runs itself are shown as they happen', async () => {
  // Writes a bug, and fixes it when the checks report it.
  const writer: AgentAdapter = {
    ...echoAdapter(),
    run({ text, cwd }) {
      writeFileSync(join(cwd, 'code.txt'), text.startsWith('The checks of the project failed') ? 'fixed' : 'one bug')
      return {
        stop() {},
        events: (async function* () {
          yield { type: 'text.delta' as const, text: 'Written.' }
          yield { type: 'turn.finished' as const }
        })(),
      }
    },
  }
  const { open, add, connect } = await setup({ accounts: [], claude: writer })
  await add('claude', 'Writer')
  const client = await connect()
  await client.request('settings.set', { review: false })
  const [project] = await client.request('project.list', {})
  const noBugs = `node -e "if (require('fs').readFileSync('code.txt', 'utf8').includes('bug')) { console.error('code.txt has a bug'); process.exitCode = 1 }"`
  const { sees, send } = await open()
  await send('/checks')
  await sees('No checks were found in this project.')
  const { id: projectId } = project ?? (await client.request('project.list', {}))[0] ?? { id: '' }
  await client.request('checks.set', { projectId, checks: [{ name: 'test', command: noBugs }] })
  await send('Write the code')
  await sees(/◆ Check test: node .*\n +└ failed · [\d.]+ s\n +code\.txt has a bug\n/s)
  await sees('A check failed (test), so the agent fixes it.')
  await sees(/└ passed · [\d.]+ s\n\n +Done in/s)
  await send('/checks')
  await sees(/Set by you\. They run after an agent has changed something, .*\n +test: node -e/s)
})

test('checks that wait for their turn say so until they start, also after a message', async () => {
  let busy = true
  const writer: AgentAdapter = {
    ...echoAdapter(),
    run({ cwd }) {
      writeFileSync(join(cwd, 'code.txt'), randomUUID())
      return {
        stop() {},
        events: (async function* () {
          yield { type: 'text.delta' as const, text: 'Written.' }
          yield { type: 'turn.finished' as const }
        })(),
      }
    },
  }
  const { open, add, connect } = await setup({ accounts: [], claude: writer, crowded: () => busy })
  await add('claude', 'Writer')
  const client = await connect()
  await client.request('settings.set', { review: false })
  const { sees, send, text } = await open()
  await send('/checks')
  await sees('No checks were found in this project.')
  const [project] = await client.request('project.list', {})
  await client.request('checks.set', { projectId: project?.id ?? '', checks: [{ name: 'test', command: 'exit 0' }] })
  await send('Write the code')
  await sees('Waiting to check · this computer is very busy')
  await send('And the footer')
  await sees(/And the footer\s+It takes this in/)
  expect(await text()).toContain('Waiting to check · this computer is very busy')
  expect(await text()).not.toContain('Check test')
  busy = false
  await sees(/◆ Check test: exit 0\s+└ passed/)
  await sees('Done in')
  expect(await text()).not.toContain('Waiting to check')
})

test('a review in a clean session is shown, and /review turns it off', async () => {
  // Writes code. As a reviewer it finds a problem.
  const writer: AgentAdapter = {
    ...echoAdapter(),
    run({ text, cwd, readOnly }) {
      if (!readOnly) writeFileSync(join(cwd, 'code.ts'), text.startsWith('A reviewer') ? 'fixed' : 'first')
      // The review of the fixes finds them fixed.
      const verdict = text.includes('A reviewer found these problems')
        ? 'VERDICT: OK'
        : 'VERDICT: CHANGES\n- code.ts:1 is not finished'
      const say = readOnly ? verdict : 'Written.'
      return {
        stop() {},
        events: (async function* () {
          yield { type: 'text.delta' as const, text: say }
          yield { type: 'turn.finished' as const }
        })(),
      }
    },
  }
  const { open, add } = await setup({ accounts: [], claude: writer })
  await add('claude', 'Writer')
  const { sees, send } = await open()
  await send('Write the code')
  await sees(/◆ Review by Claude Writer, echo, in a clean session\s+└ problems\s+- code\.ts:1 is not finished/)
  await sees(
    /The agent works on what the review found\.\s+Written\.\s+◆ Claude Writer checks the fixes, echo, in a clean session\s+└ fixed\s+Done in \d+s · review problems fixed/,
  )
  await send('/review off')
  await sees('Changes are not reviewed. Turn it on with: vecdo review on')
  await send('/review on')
  await sees(
    /The agent that did the work reviews every change .*\n +Another agent finds more: vecdo review by <account>/s,
  )
})

test('/enough says first what ends with it, which a second enter leaves as it is, and is taken back', async () => {
  const { open, connect } = await setup()
  const { terminal, sees, send, text } = await open({ columns: 120 })
  await send('/enough')
  await sees('Open a task first: /tasks')
  // Its answer is there, and something of its own runs on in the background.
  await send('job 3600000 Building the app')
  await sees('It runs in the background.')
  const client = await connect()
  const stands = async () => {
    const [chat] = await client.request('chat.list', {})
    return chat && { is: stateOf(chat).is, byUser: stateOf(chat).byUser === true, works: chat.status === 'running' }
  }
  const asked = async (times: number) => {
    await send('/enough')
    await vi.waitFor(
      async () => expect((await text(true)).split('This ends with it, and undo')).toHaveLength(times + 1),
      {
        timeout: 20_000,
        interval: 20,
      },
    )
    await sees(/This ends with it, and undo does not start it again:\s+.*Building the app[\s\S]+Mark job-\S+ as done\?/)
    await sees(/ {2}Mark as done\s+→ Leave it as it is/)
  }
  await asked(1)
  terminal.type(ENTER)
  await sees('Nothing has changed.')
  await asked(2)
  terminal.type(ESC)
  await vi.waitFor(async () => expect((await text(true)).split('Nothing has changed.')).toHaveLength(3), 20_000)
  expect(await stands()).toMatchObject({ byUser: false, works: true })

  await asked(3)
  terminal.type(UP)
  await sees(/→ Mark as done\s+Leave it as it is/)
  terminal.type(ENTER)
  await sees(/Marked job-\S+ as done\. Take it back: \/enough undo/)
  await sees('You marked this as done.')
  await vi.waitFor(async () => expect(await stands()).toEqual({ is: 'done', byUser: true, works: false }), 20_000)
  await send('/enough')
  await sees(/job-\S+ is marked as done already\. Take it back: \/enough undo/)
  await send('/enough undo')
  await sees(/job-\S+ is as it was before\. What was cut off does not start by itself\./)
  expect(await stands()).toMatchObject({ byUser: false, works: false })
  // Where nothing runs, it asks nothing.
  await send('/enough')
  await vi.waitFor(async () => expect((await text(true)).split(/Marked job-\S+ as done\./)).toHaveLength(3), 20_000)
  expect((await text(true)).split('This ends with it, and undo')).toHaveLength(4)
})

test('documents that finished work left behind are asked about once under its answer, and /docs answers', async () => {
  const status = JSON.stringify({ docs: { files: ['README.md'], what: 'How orders are exported' } })
  let worked = 0
  // Each message changes code and leaves the README behind. What Vecdo has it do after a yes writes that.
  const claude: AgentAdapter = {
    ...echoAdapter({ delayMs: 0 }),
    run({ text, cwd, readOnly }) {
      const isWork = text.includes('Add the export')
      if (!readOnly) writeFileSync(join(cwd, isWork ? 'export.ts' : 'README.md'), `${++worked}`)
      const say = readOnly
        ? 'VERDICT: OK'
        : isWork
          ? `It is there.\n\n\`\`\`vecdo-status\n${status}\n\`\`\``
          : 'It says so now.'
      return {
        stop() {},
        events: (async function* () {
          yield { type: 'text.delta' as const, text: say }
          yield { type: 'turn.finished' as const }
        })(),
      }
    },
  }
  const { open, add, connect } = await setup({ accounts: [], claude })
  await add('claude', 'Writer')
  const { sees, send, text, terminal } = await open({ columns: 120 })
  await send('/docs yes')
  await sees('Open a task first: /tasks')
  await send('Add the export')
  const question = wrapped('Bring README.md up to date? How orders are exported Answer with: /docs yes, or no.')
  await sees(question)
  // Enter takes what the list shows first, and a "yes" begins something, so it shows only what they began to type.
  terminal.type('/docs y')
  await sees(/→ yes /)
  terminal.type('\x7f')
  await vi.waitFor(async () => expect(await text()).not.toContain('→ yes'), 5_000)
  terminal.type('\x15')
  const client = await connect()
  const [chat] = await client.request('chat.list', {})
  // It is a line and nothing else: the task is done.
  expect(chat && stateOf(chat).is).not.toBe('needs')
  await send('/docs perhaps')
  await sees('Say "/docs yes", "/docs no" or "/docs always"')
  await send('/docs yes')
  await sees(/You let this task bring README\.md up to date\s+.*It says so now\..*Done in/s)
  await send('/docs')
  await sees('This task asks about no documents now.')

  // One that came while this screen showed nothing of it is shown first, and only then answered.
  await send('Add the export again')
  await vi.waitFor(async () => expect((await text(true)).split('Bring README.md up to date?')).toHaveLength(3), 20_000)
  await send('/docs no')
  await sees('The documents stay as they are, and nobody asks again in this task.')
  await send('Add the export once more')
  await sees(/Add the export once more.*It is there\..*Done in/s)
  await send('/docs yes')
  await vi.waitFor(async () => expect((await text(true)).split('asks about no documents now.')).toHaveLength(3), 20_000)
  expect((await text(true)).split('Bring README.md up to date?')).toHaveLength(3)
})

notOnWindowsYet(
  'the first time, repositories with chats are offered, and a chat of Claude Code goes on as a task',
  async () => {
    const { repository, open, add } = await setup({ accounts: [], claude: fakeClaude() })
    const { home } = await add('claude', 'Mine')
    const chats = join(home ?? '', 'projects', repository.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(chats, { recursive: true })
    const lines = [
      { type: 'ai-title', aiTitle: 'Fix the login', sessionId: 'old' },
      { type: 'user', cwd: repository, sessionId: 'old', message: { role: 'user', content: 'Fix it' } },
      {
        type: 'assistant',
        cwd: repository,
        sessionId: 'old',
        message: { content: [{ type: 'text', text: 'Fixed it' }] },
      },
    ]
    writeFileSync(join(chats, 'old.jsonl'), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
    const { sees, send, terminal } = await open()
    await sees('1 repository has 1 chat of Claude Code and Codex. Bring it in: /import')
    await send('/import')
    await sees(/→ shop +1 chat · \d+m · Claude ·/)
    terminal.type(ENTER)
    await sees('Added shop. Go on with one of its chats there:')
    await send('/chats')
    await sees(/→ Fix the login +\d+m · Claude/)
    terminal.type(ENTER)
    await sees(/── fix-the-login ─+.*Write what comes next\. The agent has the conversation\./s)
    await send('And the logout')
    await sees(/Continues the Claude chat "Fix the login" of \d{4}-\d\d-\d\d, from /)
    await sees(/Fixed it.*This conversation started in .*And the logout/s)
  },
)

test('/skills and /mcp show what every agent gets', async () => {
  const { open, connect } = await setup()
  const { sees, send } = await open()
  await send('/skills')
  // In one column with the names of the skills Vecdo brings along.
  await sees(
    /Brought along by Vecdo:\s+bug-fixing .*For all projects, in ~\/.agents\/skills:\s+review +Reviews a change\./s,
  )
  await send('/mcp')
  await sees('No MCP servers yet. Every agent on every account gets the tools of the ones you add:')
  const notes = fileURLToPath(new URL('../../engine/test/fakes/notes-mcp.mjs', import.meta.url))
  const command = [process.execPath, notes, 'stdio']
  await (await connect()).request('mcp.add', { id: randomUUID(), name: 'notes', command })
  await send('/mcp')
  await sees('notes  3 tools, all ask you first')
})

test('without accounts the screen says what to do', async () => {
  const { open } = await setup({ accounts: [] })
  const { sees, send } = await open()
  await sees('No accounts yet')
  await sees('vecdo accounts add claude "Main" --default')
  await send('hello')
  await sees('No account is signed in')
})
