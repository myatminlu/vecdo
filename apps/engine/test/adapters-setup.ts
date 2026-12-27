import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Family } from '@vecdo/protocol'
import { onTestFinished, vi } from 'vitest'
import { AntigravityAdapter } from '../src/adapters/antigravity.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  isEnd,
  memorySecrets,
  newChat,
  temporaryFolder,
  textOf,
  timeLeft,
} from './helpers.ts'
import { browser } from './notes-server.ts'

// For the tests of the adapters, which are in more than one file, because the tests of a file run one after another.

/** A turn that fails starts Codex eleven times, which took a Mac of GitHub 21 s. */
const left = timeLeft()

export const fake = (name: string) => [process.execPath, fileURLToPath(new URL(`fakes/${name}.mjs`, import.meta.url))]

/** An engine with stand-ins for the CLIs, and a skill of the user. */
/**
 * `platform`: the system that the adapter of Antigravity believes it runs on, for what differs on Windows. `folder`: one
 * of an engine before, to start it again there, and `again` its chat with the number of its turns, to go on with it.
 */
export async function setup({
  platform,
  folder = temporaryFolder(),
  again,
  repository,
  minuteMs,
}: {
  platform?: NodeJS.Platform
  folder?: string
  again?: Awaited<ReturnType<typeof newChat>> & { turns: number }
  /** The repository of the project, for a test that needs more than an empty one. */
  repository?: string
  /** How long a minute is for a question that is answered after some minutes. */
  minuteMs?: number
} = {}) {
  const guard = vi.fn((command: string[], _writable: string[], _closed?: string[], _logins?: string[]) => command)
  const userSkills = join(folder, 'skills')
  mkdirSync(join(userSkills, 'review'), { recursive: true })
  writeFileSync(join(userSkills, 'review/SKILL.md'), '---\nname: review\ndescription: Reviews.\n---\n')
  // The MCP server runs without the data guard here, because it only exists on macOS. The agents have their own above.
  // The pages of sign-ins are followed like a browser would, never opened in the one of this computer.
  const opened: string[] = []
  const openBrowser = async (url: string) => {
    opened.push(url)
    await browser(url)
  }
  // Google's page for agy's sign-in, which comes back to agy with a code, or that the user cancelled (FAKE_SIGN_IN).
  const google = async (url: string) => {
    opened.push(url)
    const page = new URL(url)
    const back = new URL(page.searchParams.get('redirect_uri') ?? '')
    back.searchParams.set('state', page.searchParams.get('state') ?? '')
    if (process.env.FAKE_SIGN_IN === 'wait') return // the user has not come back yet
    if (process.env.FAKE_SIGN_IN === 'cancel') back.searchParams.set('error', 'access_denied')
    else back.searchParams.set('code', 'a-code')
    await fetch(back)
  }
  const options = {
    ...{ userSkills, secrets: memorySecrets(), guard: (command: string[]) => command, openBrowser },
    ...{ minuteMs },
  }
  const engine = await startEngine(
    join(folder, 'data'),
    {
      claude: new ClaudeAdapter({
        ...{ guard, historyDir: join(folder, 'data/history'), linkDir: join(folder, 'data/links') },
        checkDir: join(folder, 'data/cli'),
        tmpDir: join(folder, 'data/claude-tmp'),
        command: fake('claude'),
        open: async (url) => void opened.push(url),
      }),
      codex: new CodexAdapter({ guard, command: fake('codex'), open: async (url) => void opened.push(url) }),
      antigravity: new AntigravityAdapter({
        ...{ guard, rootDir: join(folder, 'data/antigravity'), command: fake('antigravity') },
        home: join(folder, 'gemini'), // not the one of this computer
        ...(platform ? { platform } : {}),
        open: google,
      }),
      echo: echoAdapter(),
    },
    options,
  )
  // Once, also when a test closes it to start it again.
  let closing: Promise<void> | null = null
  const close = () => (closing ??= engine.close())
  onTestFinished(close)
  const client = await connect(engine)
  const account = async (family: Family, name: string) => {
    const home = join(folder, `${family}-${name}`)
    mkdirSync(home)
    const id = await addAccount(client, family, name, home)
    // On Windows Vecdo keeps a sign-in of Antigravity of its own, which the user makes once, here for tests that are not
    // about it. Those that are say the system.
    if (family === 'antigravity' && !platform && process.platform === 'win32') {
      await client.request('account.login', { id })
      opened.length = 0
    }
    return id
  }
  /** The account's own folder, where agy keeps its app data on Windows. */
  const homeOf = async (id: string) => (await client.request('account.list', {})).find((one) => one.id === id)?.home
  const { chat, workspace, project } = again ?? (await newChat(client, repository))
  const events = await collect(client, chat.id)
  let turns = again?.turns ?? 0
  if (again) await ended(events, turns) // what it had before
  const say = async (accountId: string, text: string) => {
    const from = events.length
    const id = randomUUID()
    await client.request('turn.start', { id, chatId: chat.id, accountId, model: 'any', text })
    await ended(events, ++turns, left())
    // What ended the turn, which is not always the last event: after a limit, how long to wait is said later.
    const end = events.findLast(isEnd)?.event
    return { id, events: events.slice(from), text: textOf(events.slice(from)), end }
  }
  return { folder, guard, client, account, homeOf, chat, workspace, project, events, say, opened, close }
}
