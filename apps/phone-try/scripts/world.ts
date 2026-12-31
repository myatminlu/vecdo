import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { type AddressInfo, connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { EngineClient } from '@vecdo/client'
import { appSigner, makeKey } from '@vecdo/engine/device-key'
import { PERMISSION } from '@vecdo/protocol'
import { startEngine } from '../../engine/src/engine.ts'
import type { Awake } from '../../engine/src/going-on.ts'
import type { Secrets } from '../../engine/src/secrets.ts'
import type { Computer, Deed } from '../src/computer.ts'
import { pretendedAgents } from './pretended.ts'

// A computer to try a phone with: the engine as it is, with a door for phones, in a temporary folder of its own and
// with pretended agents. It knows nothing of the user's own Vecdo, of their logins or of their projects.

const PROJECT = 'shop'

/** Tasks that are there from the start: one works for Vecdo Bot, and two wait for the user. */
const TASKS = [
  { name: 'Login tests', text: 'Works on the login tests', led: true },
  {
    name: 'Payment errors',
    text: 'ask What should the shop show when a payment fails? | A button to try again | Why it failed | The phone number of the shop',
    led: false,
  },
  {
    name: 'Order page',
    text: 'run git push origin main && gh pr merge 42 --merge --match-head-commit 8f3c21a — Brings the order page into main, which puts it live',
    led: false,
  },
]
/** What tasks ask later, one after the other. */
const LATER = [
  { name: 'အော်ဒါစာရင်း', text: 'ask အော်ဒါစာရင်းကို ဘယ်လို စီပြရမလဲ။ | အသစ်ဆုံးကို အပေါ်မှာ | ဈေးအများဆုံးကို အပေါ်မှာ' },
  { name: 'Library', text: 'run npm publish --access public — Publishes the library of the shop, for everyone' },
  // Vecdo asks this itself, with the login and the model that only the computer says.
  {
    name: 'Invoices',
    text: 'tool new_task {"name":"Invoice tests","task":"Works 20 seconds on the tests of the invoices"}',
  },
  { name: 'Report API', text: 'ask Which format does the report have? | CSV | Excel | PDF' },
]

/** Secrets in memory, never in the keychain of this computer. There are none here. */
function noSecrets(): Secrets {
  const kept = new Map<string, string>()
  return {
    save: async (id, secret) => void kept.set(id, secret),
    remove: async (id) => void kept.delete(id),
    command: () => 'false',
    saveText: async (id, text) => void (text === null ? kept.delete(id) : kept.set(id, text)),
    readText: async (id) => kept.get(id) ?? null,
  }
}

/** Nobody works here really, so the computer of the user may sleep while a pretended task does. */
const ASLEEP: Awake = { hold() {}, release() {}, refresh() {}, close() {} }

function newRepository(folder: string): string {
  mkdirSync(folder)
  writeFileSync(join(folder, 'README.md'), '# shop\n')
  // Whatever the git of the user is set to, like to sign commits or to run hooks.
  const own = ['user.name=Vecdo', 'user.email=phone-try@localhost', 'commit.gpgsign=false', 'core.hooksPath=/dev/null']
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', folder, ...own.flatMap((each) => ['-c', each]), ...args], { stdio: 'pipe' })
  git('init', '--quiet', '--initial-branch=main')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'First')
  return folder
}

/** What stands between the phone and the door, so that the computer can be out of reach while the engine runs on. */
async function openWay(door: string) {
  const { port, pathname } = new URL(door)
  const lines = new Set<Socket>()
  let asleep = false
  const server = createServer((from) => {
    if (asleep) return from.destroy()
    const to = connect(Number(port), '127.0.0.1')
    for (const each of [from, to]) {
      lines.add(each)
      each.on('error', () => {})
      each.on('close', () => {
        lines.delete(each)
        from.destroy()
        to.destroy()
      })
    }
    from.pipe(to).pipe(from)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}${pathname}`,
    isAsleep: () => asleep,
    sleep(on: boolean) {
      asleep = on
      if (on) for (const each of lines) each.destroy()
    },
    close() {
      server.close()
      for (const each of lines) each.destroy()
    },
  }
}

/** `page`: where the phone is, the only page that may call. `folder`: an empty one for all that this makes. */
export async function startWorld({ page, folder }: { page: string; folder: string }) {
  const data = join(folder, 'data')
  const agent = pretendedAgents(PROJECT)
  const engine = await startEngine(
    data,
    { echo: agent, claude: agent, codex: agent, antigravity: agent },
    {
      ...{ secrets: noSecrets(), docker: null, online: async () => true, awake: ASLEEP },
      // Sooner than in Vecdo, so that nobody waits here for what is only shown.
      ...{ wakes: { soonMs: 1_000, finishedMs: 2_000 }, vecdoBot: { soonMs: 1_000, tickMs: 5_000 } },
      phones: { origins: [page], viewMs: 200 },
    },
  )
  const way = await openWay(engine.phoneUrl ?? '')
  /** The app of the user on this computer, which adds the phone. */
  const app = await EngineClient.connect({
    ...{ url: engine.url, token: engine.token },
    device: appSigner(data, { id: randomUUID(), name: 'Vecdo', tied: false, privateKey: makeKey().privateKey }),
  })
  const login = randomUUID()
  await app.request('account.add', { id: login, family: 'claude', label: 'Pretended', home: folder })
  await app.request('account.check', { id: login })
  await app.request('settings.set', { review: false, vecdoBot: { logins: [login], agents: 20 } })
  const project = await app.request('project.add', { id: randomUUID(), path: newRepository(join(folder, PROJECT)) })
  const bot = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  await app.request('bot.switch', { on: true, ...bot })

  const say = (chatId: string, text: string) =>
    app.request('turn.start', { id: randomUUID(), chatId, accountId: login, model: 'sonnet', text })
  const start = async ({ name, text, led = false }: { name: string; text: string; led?: boolean }) => {
    const { id } = await app.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
    const chat = await app.request('chat.create', { id: randomUUID(), workspaceId: id, title: name })
    if (led) await app.request('bot.hand', { workspaceId: id, to: true })
    await say(chat.id, text)
  }
  // Written on the computer, so that the chat on the phone begins with something.
  await say(bot.chatId, 'How is it going?')
  for (const task of TASKS) await start(task)

  const waiting = () => app.request('decision.list', { status: 'waiting' })
  const look = async (): Promise<Computer> => {
    const [{ stopped }, asked, devices] = await Promise.all([
      app.request('bot.get', {}),
      waiting(),
      app.request('device.list', {}),
    ])
    const phones = devices.flatMap(({ kind, id, name, seenAt }) => (kind === 'phone' ? [{ id, name, seenAt }] : []))
    return { url: way.url, asleep: way.isAsleep(), stopped: stopped !== null, waiting: asked.length, phones }
  }
  let asks = 0
  const act = async (deed: Deed): Promise<Computer> => {
    if (deed.do === 'add') {
      const { id, name, publicKey } = deed
      await app.request('device.add', { id, kind: 'phone', name, publicKey, tied: false })
    } else if (deed.do === 'remove') await app.request('device.remove', { id: deed.id })
    else if (deed.do === 'ask') await start(LATER[asks++ % LATER.length] as (typeof LATER)[number])
    else if (deed.do === 'answer') {
      const [first] = await waiting()
      const answer = first?.category === 'question' ? first.options[0]?.label : PERMISSION.once
      if (first) await app.request('decision.answer', { id: first.id, answer: answer ?? 'Yes' })
    } else if (deed.do === 'goOn') await app.request('bot.resume', { id: randomUUID() })
    else if (deed.do === 'sleep') way.sleep(deed.on)
    return look()
  }
  return {
    ...{ look, act },
    async close() {
      app.close()
      way.close()
      await engine.close()
    },
  }
}
export type World = Awaited<ReturnType<typeof startWorld>>
