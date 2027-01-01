import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { BrowserMessage } from '@vecdo/client'
import type { AgentEvent, BrowserCommand, BrowserReply, ChatEvent } from '@vecdo/protocol'
import { PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { Attachments, isSecretFile, withoutExtras } from '../src/attachments.ts'
import { startEngine } from '../src/engine.ts'
import { type Guard, macGuard } from '../src/guard.ts'
import { notThere, openAlone, shownInstead } from '../src/instructions.ts'
import { openedBy, plainWords, targetOf } from '../src/open-here.ts'
import { concernsOf } from '../src/policy.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'

// What a command of an agent would open in another app, like `open report.pdf` in the user's own browser, Vecdo shows
// itself while its app is open, as the owner chose on 2026-12-11 (6a): a file in the chat, a page in the browser of the
// task. The command does not run. The engine never looks at the file itself: it is copied in the data guard.

/** The program that opens things in another app on this system, as the echo agent writes it, in sh. */
const OPEN = process.platform === 'win32' ? 'start' : 'open'
const onMac = test.runIf(process.platform === 'darwin')
const notOnWindows = test.skipIf(process.platform === 'win32')

const isShown = (e: ChatEvent): e is ChatEvent & { event: Extract<ChatEvent['event'], { type: 'file.shown' }> } =>
  e.event.type === 'file.shown'

function shop(command: BrowserCommand): Extract<BrowserReply, { ok: true }> {
  const url = command.action === 'open' ? command.url : 'http://localhost:3000/'
  return { ok: true, url, title: 'Shop', text: '- button "Add to cart" [e1]', picture: null }
}

async function setup({
  app = true,
  guard = ((command: string[]) => command) as Guard,
  adapter = echoAdapter({ delayMs: 0 }),
} = {}) {
  const echo = adapter
  const data = join(temporaryFolder(), 'data')
  const engine = await startEngine(
    data,
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo', 'Echo Work')
  await client.request('account.check', { id: accountId })
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Shop' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Shop' })
  const events = await collect(client, chat.id)

  // The app of Vecdo: the client that has the browser of the tasks.
  const commands: BrowserMessage[] = []
  const openApp = async () => {
    const host = await connect(engine)
    host.onBrowser((message) => {
      commands.push(message)
      void host.request('browser.result', { id: message.id, reply: shop(message.command) })
    })
    await host.request('browser.host', {})
    return () => host.close()
  }
  if (app) await openApp()

  /** Says something and waits for the answer. `reply`: what the user answers when the task asks. */
  const say = async (text: string, reply?: string) => {
    const from = events.length
    const turns = events.filter(({ event }) => event.type === 'turn.started').length
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    if (reply) {
      const asked = await vi.waitFor(
        async () => {
          const [decision] = await client.request('decision.list', { status: 'waiting' })
          if (!decision) throw new Error('Nothing asked yet')
          return decision
        },
        { timeout: 20_000, interval: 50 },
      )
      await client.request('decision.answer', { id: asked.id, answer: reply })
    }
    await ended(events, turns + 1)
    return textOf(events.slice(from))
  }
  /** What the echo agent says when its command may run: Vecdo left it as it was. */
  const asWritten = (command: string) => `I would run it now: ${command}`
  const shown = () => events.filter(isShown).map(({ event }) => event)
  /** The kept files, which agents read. Their folder is made with the first of them. */
  const kept = () => (existsSync(join(data, 'attachments')) ? readdirSync(join(data, 'attachments')) : [])
  return { client, data, accountId, project, workspace, chat, events, commands, say, openApp, asWritten, shown, kept }
}

/**
 * The command that opens a file by its whole path, in quotes. On Windows with the title that `start` takes its first
 * word in quotes for, when it has a space.
 */
const opening = (path: string) => (OPEN === 'start' ? `start "" '${path}'` : `open '${path}'`)

/** What the echo agent adds to say where its command runs, like the CLIs that do. */
const inFolder = (folder: string) => ` — in: ${folder}`

const tool = (name: string, args: object = {}) => `tool ${name} ${JSON.stringify(args)}`

test('a file that a command would open in another app is shown in the chat instead, and the command does not run', async () => {
  const { client, workspace, commands, say, shown, kept } = await setup()
  const pdf = Buffer.from('%PDF-1.7 the report')
  writeFileSync(join(workspace.path, 'report.pdf'), pdf)
  // The owner's case: an agent opened a PDF with `open`, which went to their own browser.
  expect(await say(`run ${OPEN} report.pdf${inFolder(workspace.path)}`)).toBe(
    shownInstead(OPEN, ['report.pdf'], [], null),
  )
  expect(shownInstead('open', ['report.pdf'], [], null)).toBe(
    'Vecdo did not run open, which opens things in another app, outside Vecdo. It showed them to the user itself instead, so do not show them again. The user sees report.pdf in the chat now, like with show_file of vecdo.',
  )
  // Like show_file: a copy that the chat keeps, with where the original is, for Show in Finder.
  expect(shown()).toMatchObject([
    {
      file: { name: 'report.pdf', mediaType: 'application/pdf', size: pdf.length },
      title: null,
      from: join(workspace.path, 'report.pdf'),
    },
  ])
  expect(await client.request('attachment.read', { id: shown()[0]?.file.id ?? '' })).toMatchObject({
    name: 'report.pdf',
    data: pdf.toString('base64'),
  })
  // Nobody was asked, and nothing went to the browser.
  expect(await client.request('decision.list', {})).toEqual([])
  expect(commands).toEqual([])

  // Several at once, also with a name in quotes, each a card in the chat.
  writeFileSync(join(workspace.path, 'home.png'), 'a picture')
  mkdirSync(join(workspace.path, 'shots'))
  writeFileSync(join(workspace.path, 'shots', 'After login.png'), 'another picture')
  expect(
    await say(`run ${OPEN === 'open' ? 'open home.png "shots/After login.png"' : 'start "" "shots/After login.png"'}`),
  ).toContain(
    OPEN === 'open'
      ? 'The user sees home.png and After login.png in the chat now'
      : 'The user sees After login.png in the chat now',
  )
  expect(shown().at(-1)).toMatchObject({
    file: { name: 'After login.png', mediaType: 'image/png' },
    from: join(workspace.path, 'shots', 'After login.png'),
  })
  expect(kept()).toHaveLength(shown().length)
})

test('a page of HTML is shown as a file with a word about show_artifact, and a file:// address is never a page of the browser', async () => {
  const { workspace, commands, say, shown } = await setup()
  writeFileSync(join(workspace.path, 'report.html'), '<h1>Report</h1>')
  const said = await say(`run ${OPEN} report.html`)
  expect(said).toContain('The user sees report.html in the chat now')
  expect(said).toContain(
    'Of a page of HTML, like report.html, the chat shows the text: when the user should see the page itself, show it with show_artifact of vecdo.',
  )
  // The address of a file is the path that it is: copied in the guard like any file, never loaded by the browser, which
  // runs outside the guard.
  const address = pathToFileURL(join(workspace.path, 'report.html')).href
  expect(await say(`run ${OPEN} ${address}`)).toContain('The user sees report.html in the chat now')
  expect(shown().map(({ from }) => from)).toEqual([
    join(workspace.path, 'report.html'),
    join(workspace.path, 'report.html'),
  ])
  expect(commands).toEqual([])
})

test('a page that a command would open in the user’s own browser opens in the browser of the task instead', async () => {
  const { client, workspace, commands, say, shown } = await setup()
  // A page on this computer needs no permission, like with browser_open.
  expect(await say(`run ${OPEN} http://localhost:3000/cart`)).toBe(
    shownInstead(OPEN, [], ['Shop at http://localhost:3000/cart\n\n- button "Add to cart" [e1]'], null),
  )
  expect(shownInstead('open', [], ['Shop at http://localhost:3000/cart'], null)).toBe(
    'Vecdo did not run open, which opens things in another app, outside Vecdo. It showed them to the user itself instead, so do not show them again. The browser of this task, which the user sees in the panel, has it open now. Go on there with the browser tools of vecdo, like browser_look and browser_screenshot.\n\nShop at http://localhost:3000/cart',
  )
  expect(commands).toHaveLength(1)
  expect(commands[0]).toMatchObject({
    tab: workspace.id,
    command: { action: 'open', url: 'http://localhost:3000/cart' },
  })
  expect(await client.request('decision.list', {})).toEqual([])
  expect(shown()).toEqual([])

  // Another site is asked first, like with browser_open, and what the user did not allow does not open anywhere.
  const refused = await say(`run ${OPEN} https://shop.example.com/cart`, PERMISSION.no)
  expect(refused).toContain(`Vecdo did not run ${OPEN}`)
  expect(refused).toContain(
    'https://shop.example.com/cart did not open: The user did not allow this. Do not try to reach the same in another way.',
  )
  expect(refused).not.toContain('It showed them to the user itself')
  expect(commands).toHaveLength(1)
  const [asked] = await client.request('decision.list', { status: 'answered' })
  expect(asked).toMatchObject({
    category: 'tool',
    title: 'Use shop.example.com in the browser',
    detail: 'Open https://shop.example.com/cart',
  })
  expect(await say(`run ${OPEN} "https://shop.example.com/cart?item=1"`, PERMISSION.once)).toContain(
    'Shop at https://shop.example.com/cart?item=1',
  )
  expect(commands.at(-1)).toMatchObject({ command: { action: 'open', url: 'https://shop.example.com/cart?item=1' } })
})

/** The echo agent, which runs the commands of a message, one on each line, in one turn, as a CLI does while it works. */
function busyAgent(): AgentAdapter {
  const echo = echoAdapter({ delayMs: 0 })
  return {
    ...echo,
    run(input) {
      const events = (async function* (): AsyncGenerator<AgentEvent> {
        for (const text of input.text.split('\n').filter((line) => line.startsWith('run '))) {
          for await (const event of echo.run({ ...input, text }).events) {
            if (event.type !== 'turn.finished') yield event
          }
          yield { type: 'text.delta', text: '\n' }
        }
        yield { type: 'turn.finished' }
      })()
      return { events, stop: () => {} }
    },
  }
}

notOnWindows(
  'what Vecdo does not show runs as the agent wrote it: another app by name, a folder, a program, another kind of address',
  // 23 commands one after the other, for which a very busy computer may need more than the time of every test.
  { timeout: 180_000 },
  async () => {
    const { client, workspace, commands, say, asWritten, shown, kept } = await setup({ adapter: busyAgent() })
    writeFileSync(join(workspace.path, 'report.pdf'), 'a report')
    mkdirSync(join(workspace.path, 'docs'))
    const large = join(workspace.path, 'demo.mov')
    writeFileSync(large, '')
    truncateSync(large, 50 * 1024 * 1024 + 1)
    const written = [
      // The user asked for another app by name.
      'open -a Preview report.pdf',
      'open -R report.pdf',
      // A folder, in Finder.
      'open docs',
      'open .',
      'cd docs && open .',
      'open report.pdf docs',
      // What belongs to another app, or starts something.
      'open mailto:someone@example.com',
      'open vscode://file/report.pdf',
      'open report.pdf mailto:someone@example.com',
      'open build/Shop.app',
      'open Shop.xcodeproj',
      'open installer.dmg',
      // What the system runs, unpacks or opens in an app of its own, which the viewer of the chat does not show: a
      // program without an ending, which macOS runs in Terminal, an archive, a script, code, a document of Word.
      'open build/server',
      'open dist/app.zip',
      'open app.jar',
      'open run.command',
      'open src/index.ts',
      'open LICENSE',
      'open report.docx',
      // Too large for the chat, or on another computer: `open` says so itself.
      'open demo.mov',
      'open //server/share/report.pdf',
      // A program of the project with the same name.
      './open report.pdf',
    ]
    // Nothing there, where the CLI says that the command runs: `open` says so itself.
    const gone = 'open gone.pdf'
    // All in one turn: each turn starts about thirty programs, most of them git, and with a turn for each command a busy
    // computer did not get through them in the time of this test.
    const lines = [...written, `${gone}${inFolder(workspace.path)}`].map((command) => `run ${command}`)
    expect((await say(lines.join('\n'))).trimEnd().split('\n')).toEqual([...written, gone].map(asWritten))
    expect(shown()).toEqual([])
    expect(kept()).toEqual([])
    expect(commands).toEqual([])
    expect(await client.request('decision.list', {})).toEqual([])
  },
)

notOnWindows('a command that opens a file among other things does not run, and says how to show it', async () => {
  const { client, workspace, commands, say, asWritten, shown, kept } = await setup()
  mkdirSync(join(workspace.path, 'dist'))
  writeFileSync(join(workspace.path, 'dist', 'report.pdf'), 'a report')
  expect(openAlone('open')).toBe(
    'Nothing of this command has run: its open would open a file or a page in another app, outside Vecdo. Run it again without that part. Show the user a file with show_file of vecdo, and a page with browser_open, in the browser of this task. A command that is only open with the file or the address itself, written out, is shown in Vecdo too. When the user asked for another app by name, start that app itself, like open -a Preview on macOS, in the data guard with run_outside_guard of vecdo.',
  )
  for (const command of [
    'npm run build && open dist/report.pdf',
    'open dist/report.pdf; echo done',
    'open "$OUT/report.pdf"',
    'open dist/*.pdf',
    'npm start & open http://localhost:3000',
  ]) {
    expect(await say(`run ${command}`)).toBe(openAlone('open'))
  }
  // What only the shell knows, and nothing in it says that it is a document or a page: as written, like a folder.
  const unknown = 'open $(ls dist | head -1)'
  expect(await say(`run ${unknown}`)).toBe(asWritten(unknown))
  // With another app by name, also among other things, it runs as written.
  const named = 'npm run build && open -a Preview dist/report.pdf'
  expect(await say(`run ${named}`)).toBe(asWritten(named))
  // The way to the folder of the task in front is no other thing, and neither is what keeps the command quiet.
  expect(await say(`run cd ${workspace.path} && open dist/report.pdf`)).toContain(
    'The user sees report.pdf in the chat now',
  )
  for (const quiet of [
    'open dist/report.pdf 2>/dev/null',
    'open dist/report.pdf >/dev/null 2>&1 &',
    "open 'dist/report.pdf';",
  ]) {
    expect(await say(`run ${quiet}`), quiet).toContain('The user sees report.pdf in the chat now')
  }
  expect(shown()).toHaveLength(4)
  expect(kept()).toHaveLength(4)
  expect(commands).toEqual([])
  expect(await client.request('decision.list', {})).toEqual([])
})

test('while the app of Vecdo is not open, where nothing could show it, the command runs as the agent wrote it', async () => {
  const { workspace, commands, say, openApp, asWritten, shown } = await setup({ app: false })
  writeFileSync(join(workspace.path, 'report.pdf'), 'a report')
  expect(await say(`run ${OPEN} report.pdf`)).toBe(asWritten(`${OPEN} report.pdf`))
  expect(await say(`run ${OPEN} http://localhost:3000`)).toBe(asWritten(`${OPEN} http://localhost:3000`))
  expect(shown()).toEqual([])
  const close = await openApp()
  expect(await say(`run ${OPEN} report.pdf`)).toContain('The user sees report.pdf in the chat now')
  close()
  // Each try is a whole turn, which takes more than a second on a slow computer, like the Windows of GitHub.
  await vi.waitFor(
    async () => {
      expect(await say(`run ${OPEN} report.pdf`)).toBe(asWritten(`${OPEN} report.pdf`))
    },
    { timeout: 30_000, interval: 50 },
  )
  expect(commands).toEqual([])
})

/** An agent that runs the command of each message and then waits. It ends at once when it is stopped, like a CLI. */
function waitingAgent(): AgentAdapter {
  const echo = echoAdapter({ delayMs: 0 })
  return {
    ...echo,
    run(input) {
      // Its message after a pause is another one, and it runs the same command again.
      const command = /open [^\n]*\.pdf/.exec(input.text)?.[0] ?? 'open report.pdf'
      let stop = () => {}
      const stopped = new Promise<null>((resolve) => (stop = () => resolve(null)))
      const events = (async function* (): AsyncGenerator<AgentEvent> {
        yield { type: 'tool.started', id: 's1', kind: 'command', title: command }
        const answer = await Promise.race([input.permit(command, input.cwd, null, 'sh', 's1'), stopped])
        if (!answer) return
        yield { type: 'tool.finished', id: 's1', ok: answer.allowed }
        yield { type: 'text.delta', text: answer.allowed ? 'It ran.' : answer.message }
        await stopped
      })()
      return { events, stop }
    },
  }
}

notOnWindows(
  'a file is shown once when its task is paused and goes on: not after the turn ended, and not again until it changed',
  async () => {
    // The copy waits in the guard until the test lets it go on.
    const gate = join(temporaryFolder(), 'gate')
    let copies = 0
    const guard: Guard = (command) => {
      copies++
      return ['/bin/sh', '-c', `while [ ! -e '${gate}' ]; do sleep 0.02; done; exec "$@"`, 'sh', ...command]
    }
    const { client, accountId, chat, workspace, events, shown, kept } = await setup({ guard, adapter: waitingAgent() })
    await client.request('settings.set', { review: false })
    const report = join(workspace.path, 'report.pdf')
    writeFileSync(report, 'a report')
    const patiently = { timeout: 20_000, interval: 30 }
    const last = () => events.at(-1)?.event
    const start = (text: string) =>
      client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    const pause = () => client.request('pause.start', { id: randomUUID(), chatIds: [chat.id], except: [] })
    const resume = () => client.request('pause.resume', { id: randomUUID(), chatIds: [chat.id] })
    const said = () => events.filter(({ event }) => event.type === 'text.delta').map(({ event }) => event)

    // Paused while the file is copied: the command waits for its permission, which a pause does not wait for.
    await start('open report.pdf')
    await vi.waitFor(() => expect(copies).toBe(1), patiently)
    expect(kept()).toHaveLength(1)
    await pause()
    await ended(events)
    expect(last()).toMatchObject({ type: 'turn.paused' })
    // The copy ends after the turn: it goes, and a turn that ended shows nothing more.
    writeFileSync(gate, '')
    await vi.waitFor(() => expect(kept()).toEqual([]), patiently)
    expect(last()).toMatchObject({ type: 'turn.paused' })
    expect(shown()).toEqual([])

    // The task goes on, the agent runs its command again, and the user sees the file.
    await resume()
    await vi.waitFor(() => expect(said()).toHaveLength(1), patiently)
    expect(shown()).toMatchObject([{ from: report, file: { name: 'report.pdf', size: 8 } }])

    // Paused again before its agent could go on, which then runs the same command once more: the user sees the file
    // already, so the agent hears the same, and no second card and no second copy comes.
    await pause()
    await ended(events, 2)
    await resume()
    await vi.waitFor(() => expect(said()).toHaveLength(2), patiently)
    expect(said()[1]).toEqual({ type: 'text.delta', text: shownInstead('open', ['report.pdf'], [], null) })
    expect(shown()).toHaveLength(1)
    expect(kept()).toHaveLength(1)

    // When it has changed meanwhile, it is shown as it is now.
    await pause()
    await ended(events, 3)
    writeFileSync(report, 'a new report')
    await resume()
    await vi.waitFor(() => expect(said()).toHaveLength(3), patiently)
    expect(shown()).toMatchObject([{ file: { size: 8 } }, { file: { size: 12 } }])
    await pause()
    await ended(events, 4)
    // What the user asks for anew is shown anew, also when it is the same file.
    await start('open report.pdf')
    await vi.waitFor(() => expect(said()).toHaveLength(4), patiently)
    expect(shown()).toHaveLength(3)
    await pause()
    await ended(events, 5)
  },
)

test('run_outside_guard shows it too, without asking to run it outside the guard', async () => {
  const { client, workspace, say, shown } = await setup()
  writeFileSync(join(workspace.path, 'report.pdf'), 'a report')
  const outside = (command: string) => tool('run_outside_guard', { command, why: 'To show the report.' })
  // It runs in the folder of the task, in PowerShell on Windows, where `start` is Start-Process.
  const program = process.platform === 'win32' ? 'Start-Process' : 'open'
  expect(await say(outside(`${OPEN} report.pdf`))).toBe(shownInstead(program, ['report.pdf'], [], null))
  expect(shown()).toHaveLength(1)
  if (process.platform === 'win32') {
    expect(await say(outside('Invoke-Item .\\report.pdf'))).toBe(shownInstead('Invoke-Item', ['report.pdf'], [], null))
  } else {
    expect(await say(outside('npm run build && open report.pdf'))).toBe(`Failed: ${openAlone('open')}`)
  }
  expect(await client.request('decision.list', {})).toEqual([])
})

test('a name without its folder is looked for where the command runs, and the agent hears it when Vecdo cannot know where that is', async () => {
  const { workspace, say, shown, kept } = await setup()
  const web = join(workspace.path, 'apps', 'web')
  mkdirSync(join(web, 'dist'), { recursive: true })
  mkdirSync(join(workspace.path, 'dist'))
  const whole = join(workspace.path, 'dist', 'report.pdf')
  writeFileSync(whole, 'of the whole project')
  writeFileSync(join(web, 'dist', 'report.pdf'), 'of the web app')
  writeFileSync(join(web, 'only-here.pdf'), 'only in the web app')
  // A CLI that says where its command runs, like Codex: the file of that folder.
  expect(await say(`run ${OPEN} dist/report.pdf${inFolder(web)}`)).toBe(shownInstead(OPEN, ['report.pdf'], [], null))
  expect(shown().at(-1)).toMatchObject({ file: { size: 14 }, from: join(web, 'dist', 'report.pdf') })
  // After the way to the folder of the task in front, the file of that folder, wherever the command started.
  expect(await say(`run cd ${workspace.path} && ${OPEN} dist/report.pdf${inFolder(web)}`)).toBe(
    shownInstead(OPEN, ['report.pdf'], [], null),
  )
  expect(shown().at(-1)).toMatchObject({ file: { size: 20 }, from: whole })

  // A CLI that does not say it, like Claude Code, may have gone to another folder with an earlier command. Vecdo takes
  // the folder of the task, and says from where the file is, so that the agent sees when it was another one.
  expect(await say(`run ${OPEN} dist/report.pdf`)).toBe(shownInstead(OPEN, ['report.pdf'], [], null, [whole]))
  expect(shown().at(-1)).toMatchObject({ file: { size: 20 }, from: whole })
  expect(shownInstead('open', ['report.pdf'], [], null, ['/work/shop/dist/report.pdf'])).toBe(
    'Vecdo did not run open, which opens things in another app, outside Vecdo. It showed them to the user itself instead, so do not show them again. The user sees report.pdf in the chat now, like with show_file of vecdo. Vecdo took /work/shop/dist/report.pdf for it, from the folder of this task: when your command ran in another folder, show the right file with show_file of vecdo and its whole path.',
  )
  // A file that the folder of the task does not have may be where the command would run: it does not open outside
  // Vecdo there, the agent names it by its whole path, and then it is shown.
  expect(await say(`run ${OPEN} only-here.pdf`)).toBe(
    notThere(OPEN, join(workspace.path, 'only-here.pdf'), workspace.path),
  )
  expect(notThere('open', '/work/shop/only-here.pdf', '/work/shop')).toBe(
    'Vecdo found no file /work/shop/only-here.pdf, and open did not run. Vecdo shows what open names itself, in the chat, and looked for it in the folder of this task, /work/shop. When the file is in another folder, run the command again with the whole path of the file.',
  )
  expect(shown()).toHaveLength(3)
  expect(await say(`run ${opening(join(web, 'only-here.pdf'))}`)).toBe(shownInstead(OPEN, ['only-here.pdf'], [], null))
  // What a CLI says of the folder counts only as a whole path: a folder like "web" would be looked for in the folder
  // that the engine itself runs in.
  for (const said of ['apps/web', '.']) {
    expect(await say(`run ${OPEN} dist/report.pdf${inFolder(said)}`), said).toBe(
      shownInstead(OPEN, ['report.pdf'], [], null, [whole]),
    )
    expect(shown().at(-1)?.from).toBe(whole)
  }
  expect(
    shown()
      .filter(({ file }) => file.name === 'only-here.pdf')
      .map(({ from }) => from),
  ).toEqual([join(web, 'only-here.pdf')])
  expect(kept()).toHaveLength(6)
})

test('a file with passwords, keys or tokens is never kept for the chat, by show_file or by a command', async () => {
  const { client, data, say, asWritten, shown, kept, commands } = await setup()
  // A home folder of the test's own, with the files that the tools keep their logins in.
  const home = temporaryFolder()
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  onTestFinished(() => void vi.unstubAllEnvs())
  const key = join(home, '.ssh', 'id_ed25519')
  const login = join(home, '.codex', 'auth.json')
  const hosts = join(home, '.config', 'gh', 'hosts.yml')
  for (const file of [key, login, hosts]) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, 'a secret')
  }
  writeFileSync(join(home, '.ssh', 'id_ed25519.pub'), 'a public key')
  expect([key, login, hosts].map(isSecretFile)).toEqual([true, true, true])
  // A quote in its name is no end of the name.
  writeFileSync(join(home, '.ssh', "it's a key"), 'a secret')
  expect(isSecretFile(join(home, '.ssh', "it's a key"))).toBe(true)
  expect(isSecretFile(join(home, '.ssh', 'id_ed25519.pub'))).toBe(false)
  expect(isSecretFile(join(home, 'shop', 'auth.json'))).toBe(false)
  // The other name that macOS has for the same file.
  if (process.platform === 'darwin') expect(isSecretFile(`/System/Volumes/Data${key}`)).toBe(true)
  // A name that reads like a command asks nothing else, and looks into no folder.
  expect(isSecretFile(join(home, 'delete from users', 'sqlite3'))).toBe(false)
  expect(isSecretFile(join(home, '.ssh', '$(rm -rf x); `id` key'))).toBe(true)
  // Like for `cat`: also with other capitals, and behind a link under another name. A disk that tells capitals apart,
  // like that of Linux, has no such file.
  const capitals = join(home, '.SSH', 'ID_ED25519')
  expect(isSecretFile(capitals)).toBe(existsSync(capitals))
  if (process.platform !== 'linux') expect(isSecretFile(capitals)).toBe(true)
  const link = join(home, 'shop', 'notes.txt')
  mkdirSync(dirname(link), { recursive: true })
  symlinkSync(key, link, 'file')
  expect(isSecretFile(link)).toBe(true)

  // By the tool that shows a file: refused, with why. An agent reads the kept files without a question, so a key in
  // them would be free to read, which `cat` of the key itself is not.
  for (const file of [key, login, hosts, link]) {
    expect(await say(tool('show_file', { path: file }))).toBe(
      `Failed: Vecdo does not show ${basename(file)}: it holds passwords, keys or sign-ins, which agents never read and the chat never keeps`,
    )
  }
  // By a command that would open it in another app: Vecdo does not show it, and the command goes its usual way, which
  // asks the user, like `cat` of it does.
  for (const file of [login, hosts, link]) {
    expect(await say(`run ${opening(file)}`, PERMISSION.once)).toBe(asWritten(opening(file)))
  }
  expect(shown()).toEqual([])
  expect(kept()).toEqual([])
  expect(commands).toEqual([])
  const asked = await client.request('decision.list', {})
  expect(asked.map(({ category, title }) => ({ category, title }))).toEqual(
    Array(3).fill({ category: 'secret', title: 'Read a password or key?' }),
  )
  // Not even its folder is made: its path says it.
  const root = join(temporaryFolder(), 'attachments')
  expect(await new Attachments(root).copyOf(key)).toBe('secret')
  expect(await new Attachments(root).copyOf(link)).toBe('secret')
  expect(() => readdirSync(root)).toThrow('ENOENT')
  // What is no secret is shown as before, also from the home folder.
  expect(await say(tool('show_file', { path: join(home, '.ssh', 'id_ed25519.pub') }))).toContain('id_ed25519.pub')
  expect(kept()).toHaveLength(1)
  expect(readdirSync(join(data, 'attachments'))).toHaveLength(1)
})

test('a run of an automation that only reads and reports shows nothing by itself: its command goes the way of such a run', async () => {
  const { client, accountId, project, shown, kept, commands } = await setup()
  const report = join(project.path, 'report.pdf')
  writeFileSync(report, 'a report')
  const command = opening(report)
  const automation = await client.request('automation.save', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Morning brief', mode: 'report' },
    ...{ schedule: { days: [1, 2, 3, 4, 5], times: ['09:00'] }, prompt: `run ${command}`, accountId, model: 'echo' },
  })
  const run = await client.request('automation.run', { id: automation.id, runId: randomUUID() })
  const events = await collect(client, run.chatId ?? '')
  await ended(events)
  const [chat] = await client.request('chat.list', { workspaceId: run.workspaceId ?? '' })
  expect(chat?.lastTurn?.result).toBe(`I would run it now: ${command}`)
  expect(events.filter(isShown)).toEqual([])
  expect(shown()).toEqual([])
  expect(kept()).toEqual([])
  expect(commands).toEqual([])
})

// The engine runs outside the data guard. If it looked at or copied the file that the agent named with its own rights,
// into the kept files, which agents read, `open` would hand an agent what the guard keeps from it.
onMac(
  'a command never shows what the data guard closes to agents, also behind a link or a link changed meanwhile',
  async () => {
    let swap: (() => void) | null = null
    // The data guard of macOS. Before the copy starts in it, the test does what an agent would do meanwhile.
    const guard: Guard = (command, writable, closed) => {
      swap?.()
      return macGuard(command, writable, closed)
    }
    const { client, data, workspace, commands, say, shown, kept } = await setup({ guard })
    const key = join(data, 'engine.json')
    expect(readFileSync(key, 'utf8')).toContain('token')
    const closed = (name: string) =>
      `Vecdo does not show ${name}: agents may not read it, like the key of the engine or the sign-in of another account. open did not run.`

    // The key of the engine itself, by its path and as the address of a file.
    expect(await say(`run open ${key}`)).toBe(closed('engine.json'))
    expect(await say(`run open ${pathToFileURL(key).href}`)).toBe(closed('engine.json'))
    // Behind a link in the folder of the task, under a name that looks harmless.
    symlinkSync(key, join(workspace.path, 'notes.json'))
    expect(await say('run open notes.json')).toBe(closed('notes.json'))
    // A harmless file while the command is looked at, and a link to the key when it is copied: the system refuses it at
    // the moment the copy opens it, which no look at the path before could.
    const report = join(workspace.path, 'report.json')
    writeFileSync(report, '{"ok":true}')
    swap = () => {
      rmSync(report, { force: true })
      symlinkSync(key, report)
    }
    expect(await say('run open report.json')).toBe(closed('report.json'))
    swap = null
    // The login of another account, in its folder.
    const login = join(data, 'accounts', 'another', 'auth.json')
    mkdirSync(dirname(login), { recursive: true })
    writeFileSync(login, '{"tokens":"of another account"}')
    expect(await say(`run open ${login}`)).toBe(closed('auth.json'))
    // One file of several is closed: none is shown.
    writeFileSync(join(workspace.path, 'shot.png'), 'a picture')
    expect(await say('run open shot.png notes.json')).toBe(closed('notes.json'))

    // A hard link to the key cannot be made in the guard, so there is none to open: the agent has no other name for it.
    const hard = join(workspace.path, 'hard.json')
    const link = [process.execPath, '-e', "require('node:fs').linkSync(process.argv[1], process.argv[2])", key, hard]
    const [program = '', ...args] = macGuard(link, [workspace.path])
    expect(() => execFileSync(program, args, { stdio: 'pipe' })).toThrow('EPERM')
    expect(await say(`run open hard.json${inFolder(workspace.path)}`)).toBe('I would run it now: open hard.json')

    expect(shown()).toEqual([])
    // Nothing of them is left where agents read the kept files.
    expect(kept()).toEqual([])
    expect(commands).toEqual([])
    expect(await client.request('decision.list', {})).toEqual([])
    // A file of the task is shown as before.
    expect(await say('run open shot.png')).toContain('The user sees shot.png in the chat now')
    expect(kept()).toHaveLength(1)
  },
)

test('the words of a command line that is one plain call, and nothing that a shell fills in', () => {
  const words = (text: string) => plainWords(text, 'sh', '/Users/me')?.map((word) => word.text) ?? null
  expect(words('open report.pdf')).toEqual(['open', 'report.pdf'])
  expect(words('open \'My Report.pdf\' "shots/After login.png" My\\ Notes.md')).toEqual([
    'open',
    'My Report.pdf',
    'shots/After login.png',
    'My Notes.md',
  ])
  expect(words('open "My Files"/a.pdf')).toEqual(['open', 'My Files/a.pdf'])
  expect(words('open ~/Desktop/a.pdf ~')).toEqual(['open', '/Users/me/Desktop/a.pdf', '/Users/me'])
  expect(words('open "~/a.pdf" a~b.pdf')).toEqual(['open', '~/a.pdf', 'a~b.pdf'])
  expect(words('open http://localhost:3000/?item=1#top')).toEqual(['open', 'http://localhost:3000/?item=1#top'])
  expect(words('open ဖိုင်.pdf')).toEqual(['open', 'ဖိုင်.pdf'])
  expect(words('open http://localhost:3000/#!/home')).toEqual(['open', 'http://localhost:3000/#!/home'])
  // In double quotes a `!` is a letter for a shell that runs a command.
  expect(words('open "http://localhost:3000/#!/home" "Done!.pdf"')).toEqual([
    'open',
    'http://localhost:3000/#!/home',
    'Done!.pdf',
  ])
  // In double quotes a backslash stays, like in a path of Windows from Git Bash, but in front of what it takes away.
  expect(words('start "" "C:\\Users\\me\\My Report.pdf"')).toEqual(['start', '', 'C:\\Users\\me\\My Report.pdf'])
  expect(words('start "" "C:\\\\Users\\\\me\\\\a.pdf"')).toEqual(['start', '', 'C:\\Users\\me\\a.pdf'])
  expect(words('open "My \\"best\\" report.pdf" "\\$5.pdf"')).toEqual(['open', 'My "best" report.pdf', '$5.pdf'])
  for (const filled of [
    'open $FILE',
    'open "$OUT/a.pdf"',
    'open `ls`',
    'open $(ls)',
    'open *.pdf',
    'open shot?.png',
    'open a.pdf; rm -rf x',
    'open a.pdf && echo done',
    'open a.pdf | cat',
    'open a.pdf > log',
    'open a.pdf &',
    'open a.pdf\nrm -rf x',
    'open ~other/a.pdf',
    'open {a,b}.pdf',
    'open "a.pdf',
    "open 'a.pdf",
    'open a.pdf # shows it',
    'open http://localhost:3000/?a=1&b=2',
    'open a\\',
    'open "a\\',
    'open a!.pdf',
  ]) {
    expect(words(filled), filled).toBeNull()
  }
  const powershell = (text: string) => plainWords(text, 'powershell')?.map((word) => word.text) ?? null
  expect(powershell("Invoke-Item 'It''s here.pdf' .\\out\\report.pdf")).toEqual([
    'Invoke-Item',
    "It's here.pdf",
    '.\\out\\report.pdf',
  ])
  for (const filled of [
    'ii $file',
    'ii "$env:TEMP\\a.pdf"',
    'ii a.pdf; del x',
    'ii (ls)',
    'ii *.pdf',
    'ii a.pdf, b.pdf',
  ]) {
    expect(powershell(filled), filled).toBeNull()
  }
  const cmd = (text: string) => plainWords(text, 'cmd')
  expect(cmd('start "" "C:\\My Files\\report.pdf"')).toEqual([
    { text: 'start', quoted: false },
    { text: '', quoted: true },
    { text: 'C:\\My Files\\report.pdf', quoted: true },
  ])
  expect(cmd('start http://localhost:3000/?item=1;b=2,c')).toEqual([
    { text: 'start', quoted: false },
    { text: 'http://localhost:3000/?item=1;b=2,c', quoted: false },
  ])
  for (const filled of [
    'start %FILE%',
    'start "%TEMP%\\a.pdf"',
    'start a.pdf & del x',
    'start a.pdf > log',
    'start a=b.pdf',
    'start http://localhost:3000/?a=1&b=2',
  ]) {
    expect(cmd(filled), filled).toBeNull()
  }
})

test('what a command would open in another app, on each system', () => {
  const usual = { how: 'usual' }
  const mac = (text: string) => openedBy(text, 'sh', 'darwin', '/Users/me')
  expect(mac('open report.pdf')).toEqual({ how: 'alone', program: 'open', named: ['report.pdf'] })
  expect(mac('  /usr/bin/open -- -report.pdf ')).toEqual({ how: 'alone', program: 'open', named: ['-report.pdf'] })
  expect(mac('open report.pdf notes.md "shots/After login.png"')).toEqual({
    how: 'alone',
    program: 'open',
    named: ['report.pdf', 'notes.md', 'shots/After login.png'],
  })
  // An address of the web is a page whatever it ends with, like .com and .app, which are programs as the ends of files.
  for (const page of ['https://github.com', 'https://my-app.vercel.app', 'http://localhost:3000/#!/home']) {
    expect(mac(`open ${page}`), page).toEqual({ how: 'alone', program: 'open', named: [page] })
  }
  // What only keeps the command quiet at its end, or lets it run beside the shell, opens the same.
  for (const text of [
    'open report.pdf 2>/dev/null',
    'open report.pdf >/dev/null 2>&1',
    'open report.pdf &>/dev/null &',
    "open 'report.pdf';",
    'open report.pdf &',
  ]) {
    expect(mac(text), text).toEqual({ how: 'alone', program: 'open', named: ['report.pdf'] })
  }
  // The address of a file is the file, without what comes after `?` or `#`.
  for (const address of ['file:///work/shop/index.html?tab=2', 'file:///work/shop/index.html#top']) {
    expect(mac(`open '${address}'`), address).toEqual({ how: 'alone', program: 'open', named: [address] })
  }
  // A very long line is read in the time that its length takes, also one with thousands of blanks or of `?`.
  const started = Date.now()
  for (const dialect of ['sh', 'powershell', 'cmd'] as const) {
    const blanks = `echo a${' '.repeat(400_000)}b`
    expect(openedBy(blanks, dialect, dialect === 'sh' ? 'darwin' : 'win32')).toEqual(usual)
    expect(openedBy(`${blanks} 2>&1 ;`, dialect, dialect === 'sh' ? 'darwin' : 'win32')).toEqual(usual)
  }
  expect(mac(`open http://localhost:3000/${'?'.repeat(400_000)}`).how).toBe('alone')
  expect(Date.now() - started).toBeLessThan(10_000)
  for (const text of [
    'open',
    // Only what the viewer of the chat shows itself: not what the system runs, unpacks or opens in an app of its own.
    'open LICENSE docs',
    'open report.pdf docs',
    'open build/server',
    'open dist/app.zip',
    'open app.jar',
    'open run.command',
    'open deploy.sh',
    'open src/index.ts',
    'open .env',
    'open report.docx',
    'open file:///Applications/Preview.app',
    'open -a Preview report.pdf',
    'open -g report.pdf',
    'open "-a" Preview report.pdf',
    'open Shop.app',
    'open installer.pkg',
    './open report.pdf',
    'bin/open report.pdf',
    '"open" report.pdf',
    'xdg-open report.pdf',
    'opener report.pdf',
    'git commit -m "open report.pdf"',
    'echo open report.pdf',
    'cd docs && open .',
    'open $DIR',
    'npm run build && open -a Preview dist/report.pdf',
    // A log that it writes is nothing that it opens.
    'open docs > open.log 2>&1',
    'open . >> "$LOGS/open.log"',
    // A line that nests too deep to be read: the rules for commands ask about it.
    `${'$('.repeat(70)}open report.pdf${')'.repeat(70)}`,
  ]) {
    expect(mac(text), text).toEqual(usual)
  }
  for (const text of [
    'npm run build && open dist/report.pdf',
    'open "$OUT/report.pdf"',
    'open dist/*.html',
    'sleep 2; open http://localhost:3000',
    'open file://$PWD/report.pdf',
    'test -f a.pdf && /usr/bin/open a.pdf',
    'npm run build && open https://my-app.vercel.app',
    'open report.pdf > open.log',
    'open report.pdf 2>/dev/null && echo done',
    'open a.pdf & open b.pdf',
  ]) {
    expect(mac(text), text).toEqual({ how: 'among', program: 'open' })
  }
  expect(mac('make && open build/app.zip')).toEqual(usual)

  const linux = (text: string) => openedBy(text, 'sh', 'linux', '/home/me')
  expect(linux('xdg-open report.pdf')).toEqual({ how: 'alone', program: 'xdg-open', named: ['report.pdf'] })
  expect(linux('open ~/report.pdf')).toEqual({ how: 'alone', program: 'open', named: ['/home/me/report.pdf'] })
  expect(linux('make && xdg-open out/index.html')).toEqual({ how: 'among', program: 'xdg-open' })
  expect(linux('xdg-open --version')).toEqual(usual)
  expect(linux('xdg-open run.sh')).toEqual(usual)

  // Windows, where the same words also start programs: only what says that it is a page or a document.
  const cmd = (text: string) => openedBy(text, 'cmd', 'win32')
  expect(cmd('start report.pdf')).toEqual({ how: 'alone', program: 'start', named: ['report.pdf'] })
  expect(cmd('start "" "C:\\My Files\\report.pdf"')).toEqual({
    how: 'alone',
    program: 'start',
    named: ['C:\\My Files\\report.pdf'],
  })
  expect(cmd('START "" http://localhost:3000')).toEqual({
    how: 'alone',
    program: 'start',
    named: ['http://localhost:3000'],
  })
  expect(cmd('explorer.exe out\\report.pdf')).toEqual({ how: 'alone', program: 'explorer', named: ['out\\report.pdf'] })
  for (const page of ['https://example.com', 'http://localhost:3000/?item=1']) {
    expect(cmd(`start ${page}`), page).toEqual({ how: 'alone', program: 'start', named: [page] })
  }
  expect(cmd('start report.pdf >nul 2>&1')).toEqual({ how: 'alone', program: 'start', named: ['report.pdf'] })
  for (const text of [
    'start',
    'start chrome',
    // What Windows runs or opens in an app of its own.
    'start app.py',
    'start build.js',
    'start MyApp.sln',
    'start App.msixbundle',
    'start out.zip',
    'start npm run dev',
    'start "" npm run dev',
    'start "report.pdf"',
    'start /b report.pdf',
    'start /d C:\\out report.pdf',
    'start server.exe',
    'start build.bat',
    'explorer .',
    'explorer /select,out\\report.pdf',
    'explorer',
    'open report.pdf',
  ]) {
    expect(cmd(text), text).toEqual(usual)
  }
  expect(cmd('npm run build && start out\\report.pdf')).toEqual({ how: 'among', program: 'start' })
  expect(cmd('npm run build && start npm run dev')).toEqual(usual)

  const powershell = (text: string) => openedBy(text, 'powershell', 'win32')
  expect(powershell('Invoke-Item .\\out\\report.pdf')).toEqual({
    how: 'alone',
    program: 'Invoke-Item',
    named: ['.\\out\\report.pdf'],
  })
  expect(powershell('ii -Path a.png b.png')).toEqual({
    how: 'alone',
    program: 'Invoke-Item',
    named: ['a.png', 'b.png'],
  })
  expect(powershell('Start-Process -FilePath "out\\My Report.pdf"')).toEqual({
    how: 'alone',
    program: 'Start-Process',
    named: ['out\\My Report.pdf'],
  })
  expect(powershell('start http://localhost:3000')).toEqual({
    how: 'alone',
    program: 'Start-Process',
    named: ['http://localhost:3000'],
  })
  for (const text of [
    'Start-Process node server.js',
    'Start-Process notepad',
    'Start-Process -FilePath node -ArgumentList server.js',
    'Start-Process report.pdf -Verb Print',
    'Start-Process .\\setup.exe',
    'Start-Process app.py',
    'Invoke-Item .',
    'Invoke-Item -Confirm report.pdf',
    'ii $file',
  ]) {
    expect(powershell(text), text).toEqual(usual)
  }
  expect(powershell('npm run build; ii .\\out\\report.pdf')).toEqual({ how: 'among', program: 'Invoke-Item' })
  for (const text of ['ii report.pdf | Out-Null', 'ii report.pdf 2>$null;', 'Invoke-Item report.pdf *> $null']) {
    expect(powershell(text), text).toEqual({ how: 'alone', program: 'Invoke-Item', named: ['report.pdf'] })
  }

  // Git Bash on Windows.
  const gitBash = (text: string) => openedBy(text, 'sh', 'win32', '/c/Users/me')
  expect(gitBash('start report.pdf')).toEqual({ how: 'alone', program: 'start', named: ['report.pdf'] })
  expect(gitBash('start "" /c/Users/me/report.pdf')).toEqual({
    how: 'alone',
    program: 'start',
    named: ['/c/Users/me/report.pdf'],
  })
  expect(gitBash('explorer.exe report.pdf')).toEqual({ how: 'alone', program: 'explorer', named: ['report.pdf'] })
  // A path of Windows in double quotes, as agents write it there.
  expect(gitBash('explorer.exe "C:\\Users\\me\\report.pdf"')).toEqual({
    how: 'alone',
    program: 'explorer',
    named: ['C:\\Users\\me\\report.pdf'],
  })
  expect(gitBash('start "" "C:\\Users\\me\\My Report.pdf"')).toEqual({
    how: 'alone',
    program: 'start',
    named: ['C:\\Users\\me\\My Report.pdf'],
  })
  expect(gitBash('start app.py')).toEqual(usual)
  expect(gitBash('start //b report.pdf')).toEqual(usual)
  expect(gitBash('start npm run dev')).toEqual(usual)
})

test('what a word of such a command names: a page, a file by its whole path, or nothing that Vecdo shows', () => {
  const folder = resolve('/work/shop')
  expect(targetOf('http://localhost:3000/cart', folder)).toEqual({ page: 'http://localhost:3000/cart' })
  expect(targetOf('HTTPS://example.com', folder)).toEqual({ page: 'HTTPS://example.com' })
  // A name without its folder is in `folder`, which the caller may only have taken for it.
  expect(targetOf('dist/report.pdf', folder)).toEqual({ file: resolve(folder, 'dist/report.pdf'), relative: true })
  expect(targetOf(resolve('/tmp/report.pdf'), folder)).toEqual({ file: resolve('/tmp/report.pdf'), relative: false })
  // The address of a file is its path, also with letters written as codes. Never a page.
  expect(targetOf(pathToFileURL(resolve('/tmp/My Report.pdf')).href, folder)).toEqual({
    file: resolve('/tmp/My Report.pdf'),
    relative: false,
  })
  expect(targetOf(`${pathToFileURL(resolve('/tmp/index.html')).href}?tab=2#top`, folder)).toEqual({
    file: resolve('/tmp/index.html'),
    relative: false,
  })
  for (const named of [
    'mailto:someone@example.com',
    'vscode://file/report.pdf',
    'x-apple.systempreferences:com.apple.preference.security',
    'localhost:3000',
    'file://%00',
    '//server/share/report.pdf',
    '\\\\server\\share\\report.pdf',
  ]) {
    expect(targetOf(named, folder), named).toBeNull()
  }
  // On Windows the address of a file can name another computer, which looking at it would sign the user in to.
  expect(targetOf('file:///C:/Users/me/report.pdf', folder, true)).toEqual({
    file: 'C:\\Users\\me\\report.pdf',
    relative: false,
  })
  expect(targetOf('file://server/share/report.pdf', folder, true)).toBeNull()
  expect(targetOf('file://server/share/report.pdf', folder, false)).toBeNull()
})

test('what is a secret to show is what is a secret to read, also by the other names of the same file', async () => {
  const home = temporaryFolder()
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  onTestFinished(() => void vi.unstubAllEnvs())
  const file = (...names: string[]) => {
    const path = join(home, ...names)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, 'a text')
    return path
  }
  const key = file('.ssh', 'id_ed25519')
  const login = file('.codex', 'auth.json')
  const secrets = [
    ...[key, login, file('.aws', 'credentials'), file('.netrc'), file('.npmrc'), file('.config', 'gh', 'hosts.yml')],
    ...[file('.claude', '.credentials.json'), file('.docker', 'config.json'), file('vecdo', 'engine.json')],
    ...[file('vecdo', 'data.db'), file('vecdo', 'backups', 'kept', '1', '.env'), file('.kube', 'config')],
  ]
  const others = [
    ...[file('shop', 'auth.json'), file('shop', '.npmrc'), file('shop', 'config.json'), file('shop', 'report.pdf')],
    ...[file('.ssh', 'id_ed25519.pub'), file('.ssh', 'config'), file('shop', 'cookies.md'), file('.codex', 'a.md')],
  ]
  // With the rules of the commands as they are now, whatever they call a secret.
  const asked = (path: string) =>
    concernsOf(`cat '${path}'`, join(home, 'shop')).some(({ category }) => category === 'secret')
  for (const path of secrets) expect([path, isSecretFile(path), asked(path)]).toEqual([path, true, true])
  for (const path of others) expect([path, isSecretFile(path), asked(path)]).toEqual([path, false, false])
  if (process.platform !== 'win32') {
    for (const path of secrets) {
      const link = join(home, 'shop', `to-${secrets.indexOf(path)}.txt`)
      symlinkSync(path, link)
      expect([path, isSecretFile(link), asked(link)]).toEqual([path, true, true])
    }
    // A link whose name has what a shell fills in, or a line end, behind which the rules for commands do not look.
    for (const name of ['a$b.txt', '100%.txt', 'two\nlines.txt', 'a`b.txt']) {
      symlinkSync(key, join(home, 'shop', name))
      expect(isSecretFile(join(home, 'shop', name)), name).toBe(true)
    }
    // And one that was a file of the task a moment ago, which the rules remember for a while.
    const report = file('shop', 'swapped.txt')
    expect(isSecretFile(report)).toBe(false)
    rmSync(report)
    symlinkSync(login, report)
    expect(isSecretFile(report)).toBe(true)
  } else {
    // Windows opens the same file with a dot or a blank after its name, and by the name of its stream.
    for (const name of ['auth.json.', 'auth.json ', 'auth.json::$DATA', 'AUTH.JSON']) {
      expect(isSecretFile(`${dirname(login)}\\${name}`), name).toBe(true)
    }
    expect(isSecretFile(`${others[3]}::$DATA`)).toBe(false)
    // And by the short name that some disks give it.
    const short = join(dirname(login), 'AUTH~1.JSO')
    if (existsSync(short)) expect(isSecretFile(short)).toBe(true)
  }
  const named = String.raw`C:\Users\me\.codex\auth.json`
  for (const extra of ['', '.', ' ', '. .', '::$DATA', ':$DATA', '.::$DATA']) {
    expect(withoutExtras(named + extra), extra).toBe(named)
  }
  for (const path of [String.raw`C:\work\..`, 'C:\\', String.raw`C:\a.b\c`]) expect(withoutExtras(path)).toBe(path)
  // A path of another computer is not even looked at, nor the number that macOS opens a file by, which names no key.
  const root = join(temporaryFolder(), 'attachments')
  const { dev, ino } = statSync(key)
  const numbers = process.platform === 'win32' ? [] : [`/.vol/${dev}/${ino}`, `/tmp/../.vol/${dev}/${ino}`]
  for (const path of ['//server/share/auth.json', ...numbers]) {
    expect(await new Attachments(root).copyOf(path), path).toBe('missing')
  }
  if (process.platform === 'darwin') expect(readFileSync(`/.vol/${dev}/${ino}`, 'utf8')).toBe('a text')
  expect(existsSync(root)).toBe(false)
})
