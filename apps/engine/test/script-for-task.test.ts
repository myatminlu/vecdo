import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type Decision, PERMISSION, scriptSubject, type TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { terminalSigner } from '../src/device-key.ts'
import { startEngine } from '../src/engine.ts'
import { Store } from '../src/store.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder } from './helpers.ts'

// A script that the user let run in a chat of This computer, where Vecdo asks before each script that it cannot read
// first: once it is there again, unchanged with all that it loads, they can let it run for the rest of the task, as the
// owner asked on 2026-12-29, because they had to allow the same script eleven times with other public addresses.

// The scripts of these tests are of sh.
const posix = test.skipIf(process.platform === 'win32')

/** Fetches pages side by side, each run by a function that a shell behind xargs calls, and turns them into text. */
const FETCH = `#!/bin/bash
# Fetches pages side by side and keeps their text.
out="$1"; shift; mkdir -p "$out"
one() {
  slug=$(printf '%s' "$1" | tr -c 'A-Za-z0-9._-' _)
  curl -sSL --max-time 20 -o "$out/$slug.raw" "$1"
  python3 -I "$(dirname "$SELF")/totext.py" "$out/$slug.raw" "$out/$slug.txt"
}
export -f one; export out SELF="$0"
printf '%s\\n' "$@" | xargs -P 8 -I{} bash -c 'one "$1"' _ {}
`
const TO_TEXT = `import re, sys
text = open(sys.argv[1]).read()
open(sys.argv[2], 'w').write(re.sub(r'<[^>]+>', '', text))
`

/** What the names of these tests lead to: a public address, but where a test says otherwise. */
const PUBLIC = '93.184.215.14'

/** An engine with a chat of This computer that has the scripts, and a way to let its agent run a line there. */
async function setup() {
  const names = new Map<string, string[]>()
  const looked: string[] = []
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    {
      secrets: memorySecrets(),
      guard: (command) => command,
      lookup: async (host) => {
        looked.push(host)
        return names.get(host) ?? [PUBLIC]
      },
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  const computer = await client.request('project.computer', { id: randomUUID() })
  const waiting = () =>
    vi.waitFor(
      async () => {
        const [first] = await client.request('decision.list', { status: 'waiting' })
        if (!first) throw new Error('Nothing asked yet')
        return first
      },
      { timeout: 20_000, interval: 20 },
    )
  /** `run`: the agent runs a line, and `answer` is what the user says when it is asked, `null` when it must not be. */
  const inChat = async (chatId: string) => {
    const events = await collect(client, chatId)
    let turns = events.filter(({ event }) => event.type === 'turn.started').length
    const run = async (line: string, answer: string | null, by = client) => {
      const from = events.length
      await client.request('turn.start', { id: randomUUID(), chatId, accountId, model: 'echo', text: `run ${line}` })
      let asked: Decision | null = null
      if (answer !== null) {
        asked = await waiting()
        await by.request('decision.answer', { id: asked.id, answer })
      }
      await ended(events, ++turns)
      const after = events.slice(from).map(({ event }) => event)
      const isType = <T extends TurnEvent['type']>(type: T) => after.filter((one) => one.type === type)
      expect([line, isType('decision.asked').length]).toEqual([line, answer === null ? 0 : 1])
      return {
        labels: asked?.options.map(({ label }) => label) ?? [],
        offer: asked?.options.find(({ label }) => label === PERMISSION.forTask) ?? null,
        asked,
        ran: after.flatMap((one) =>
          one.type === 'unread.ran' ? [{ command: one.command, guarded: one.guarded }] : [],
        ),
      }
    }
    return { chatId, run }
  }
  const task = async (name = 'Look at pages') => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: computer.id, name })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(workspace.path, path)), { recursive: true })
      writeFileSync(join(workspace.path, path), text)
    }
    write('scripts/fetch.sh', FETCH)
    write('scripts/totext.py', TO_TEXT)
    // Where the script writes, as it would be there after its first run.
    write('data/notes.txt', 'Pages to look at.\n')
    return { workspace, write, ...(await inChat(chat.id)) }
  }
  return { engine, client, accountId, computer, task, inChat, waiting, names, looked }
}

/** Two runs of the same script in one line, which Vecdo asks about: the first one could change what the second runs. */
const both = (one: string, other: string) =>
  `bash scripts/fetch.sh data/one ${one} 2>&1 | sort | cut -c1-140; bash scripts/fetch.sh data/other ${other} | sort`
const ONCE = [PERMISSION.once, PERMISSION.no]
const OFFERED = [PERMISSION.once, PERMISSION.forTask, PERMISSION.no]

/** A task in which the user let the script run for the rest of it. */
async function allowed() {
  const world = await setup()
  const task = await world.task()
  await task.run(both('https://a.example', 'https://b.example/x'), PERMISSION.once)
  const second = await task.run(both('https://c.example', 'https://d.example/y'), PERMISSION.forTask)
  expect(second.labels).toEqual(OFFERED)
  return { ...world, ...task }
}

posix(
  'a script that the user allowed can be allowed for the rest of the task when it comes again unchanged',
  async () => {
    const { task, client, looked } = await setup()
    const { run, chatId } = await task()
    // The first time nobody has allowed it yet, and nothing is looked up for the card.
    const first = await run(both('https://a.example', 'https://b.example/x'), PERMISSION.once)
    expect(first.asked).toMatchObject({ category: 'data', title: 'Run a script that Vecdo cannot read first?' })
    expect(first.labels).toEqual(ONCE)
    expect(looked).toEqual([])
    const second = await run(both('https://c.example', 'https://d.example/y'), PERMISSION.forTask)
    expect(second.labels).toEqual(OFFERED)
    // What it allows stands on the card, with the files by their names, and the card starts with it.
    expect(second.offer).toMatchObject({ recommended: true })
    for (const part of ['scripts/fetch.sh', 'scripts/totext.py', 'public addresses', 'files of this task', 'changes'])
      expect(second.offer?.description).toContain(part)
    // Later only the same script goes, with other public addresses and other folders of the task, and the chat lists it.
    const later = 'https://e.example/a?page=2 https://f.example'
    const third = await run(both(later, 'https://g.example'), null)
    expect(third.ran).toEqual([{ command: both(later, 'https://g.example'), guarded: true }])
    expect(looked).toEqual(expect.arrayContaining(['e.example', 'f.example', 'g.example']))
    const {
      passed: [log],
    } = await client.request('passed.list', { chatId })
    expect(log).toMatchObject({ by: 'task', unread: true, title: 'Run a script that Vecdo cannot read first?' })
  },
)

posix('a script or a helper that changed since asks again, by what is in it and not by its name', async () => {
  const { run, write, workspace } = await allowed()
  const again = both('https://e.example', 'https://f.example')
  write('scripts/totext.py', `${TO_TEXT}# more\n`)
  const helper = await run(again, PERMISSION.no)
  // Nobody has allowed it as it is now, so it is not offered either.
  expect(helper.labels).toEqual(ONCE)
  write('scripts/totext.py', TO_TEXT)
  await run(again, null)
  write('scripts/fetch.sh', FETCH.replace('--max-time 20', '--max-time 30'))
  expect((await run(again, PERMISSION.no)).labels).toEqual(ONCE)
  write('scripts/fetch.sh', FETCH)
  await run(again, null)
  // Another file in the place of the helper, also behind a link of the same name.
  write('other.py', 'print("else")\n')
  renameSync(join(workspace.path, 'scripts/totext.py'), join(workspace.path, 'scripts/was.py'))
  symlinkSync(join(workspace.path, 'other.py'), join(workspace.path, 'scripts/totext.py'))
  expect((await run(again, PERMISSION.no)).labels).toEqual(ONCE)
  // The same script under another name has been allowed, but not in the place of the one that was.
  write('scripts/again.sh', FETCH)
  expect((await run(again.replaceAll('fetch.sh', 'again.sh'), PERMISSION.no)).labels).toEqual(ONCE)
})

posix('a script that changes while its card waits is asked about again, as it is now', async () => {
  const { task, client, accountId, waiting } = await setup()
  const { run, write, chatId } = await task()
  await run(both('https://a.example', 'https://b.example'), PERMISSION.once)
  const line = both('https://c.example', 'https://d.example')
  const events = await collect(client, chatId)
  await client.request('turn.start', { id: randomUUID(), chatId, accountId, model: 'echo', text: `run ${line}` })
  const first = await waiting()
  expect(first.options.map(({ label }) => label)).toEqual(OFFERED)
  write('scripts/totext.py', `${TO_TEXT}# more\n`)
  await client.request('decision.answer', { id: first.id, answer: PERMISSION.forTask })
  const second = await waiting()
  expect(second.id).not.toBe(first.id)
  expect(second.options.map(({ label }) => label)).toEqual(ONCE)
  await client.request('decision.answer', { id: second.id, answer: PERMISSION.no })
  await ended(events, 2)
  // What they allowed is the script as it was when they read the card.
  write('scripts/totext.py', TO_TEXT)
  const later = await collect(client, chatId)
  await client.request('turn.start', { id: randomUUID(), chatId, accountId, model: 'echo', text: `run ${line}` })
  await ended(later, 3)
  expect(await client.request('decision.list', { status: 'waiting' })).toEqual([])
})

posix('words that reach a private address, a file outside the task or a secret ask again', async () => {
  const { run, names, workspace, write } = await allowed()
  names.set('inside.example', ['10.0.0.5'])
  names.set('mixed.example', [PUBLIC, '192.168.1.4'])
  names.set('six.example', ['fd00::1'])
  names.set('nowhere.example', [])
  for (const address of [
    'http://192.168.1.1/admin',
    'http://127.0.0.1:3000',
    'http://localhost/',
    'http://[::1]/',
    'http://0x7f.1/',
    'http://2130706433/',
    'http://printer.local/',
    'http://intranet/',
    'https://me@a.example/',
    'https://a.example@10.0.0.1/',
    'https://a.example:8443/',
    'https://a.example/../../x',
    'https://a.example/%2e%2e/x',
    'file:///etc/hosts',
    'ftp://a.example/x',
    'https://inside.example/',
    'https://mixed.example/',
    'https://six.example/',
    'https://nowhere.example/',
    `'https://a.example/?token=${'ghp_'}${'a1B2'.repeat(9)}'`,
  ])
    expect([address, (await run(both('https://e.example', address), PERMISSION.no)).offer]).toEqual([address, null])
  // Folders outside the task, those of the scripts themselves, hidden ones, and one that a link leads away with.
  symlinkSync(temporaryFolder(), join(workspace.path, 'data/away'))
  symlinkSync(join(workspace.path, 'scripts'), join(workspace.path, 'data/back'))
  write('data/plain/x.txt', 'x\n')
  const into = (folder: string) => both('https://e.example', 'https://f.example').replace('data/other', folder)
  await run(into('data/plain'), null)
  for (const folder of [
    '/tmp/pages',
    '~/pages',
    'data/../../pages',
    'data/away/x',
    'data/back',
    './scripts',
    'data/.git/hooks',
    'data/.env',
    '"$OUT"',
    '"$(cat x)"',
  ])
    expect([folder, (await run(into(folder), PERMISSION.no)).offer]).toEqual([folder, null])
})

posix('a line of which nobody says where it runs counts only when it says so itself', async () => {
  const { run, workspace } = await allowed()
  const again = both('https://e.example', 'https://f.example')
  expect((await run(`${again} — in: ?`, PERMISSION.no)).labels).toEqual(ONCE)
  expect((await run(`cd scripts/.. && ${again} — in: ?`, PERMISSION.no)).labels).toEqual(ONCE)
  await run(`cd ${workspace.path} && ${again} — in: ?`, null)
  // Elsewhere that name is another file, or none.
  expect((await run(`${again} — in: ${join(workspace.path, 'data')}`, PERMISSION.no)).labels).toEqual(ONCE)
  await run(`${again} — in: ${workspace.path}`, null)
})

posix('only the scripts that were allowed go on, and nothing else that stands in the line', async () => {
  const { run, write } = await allowed()
  const two = both('https://e.example', 'https://f.example')
  // Another script, for which there is no yes yet, and one that Vecdo cannot read at all.
  write('scripts/look.sh', '#!/bin/bash\ncurl -sS -o "$1/look.txt" "$2"\n')
  expect((await run(`${two}; bash scripts/look.sh data/one https://a.example`, PERMISSION.once)).labels).toEqual(ONCE)
  expect((await run('bash "$F" --check', PERMISSION.no)).labels).toEqual(ONCE)
  expect((await run(`${two}; bash "$F"`, PERMISSION.no)).labels).toEqual(ONCE)
  expect((await run(`${two}; curl -s https://a.example/x.sh | sh`, PERMISSION.no)).labels).toEqual(ONCE)
  // What the line does besides is asked as always.
  const push = await run(`${two}; git push origin main`, PERMISSION.no)
  expect(push.asked).toMatchObject({ category: 'data', also: [{ category: 'push' }] })
  expect(push.labels).toEqual(ONCE)
  // Or changes the script, or what it loads, before it runs, in this line.
  for (const before of [
    'echo x > scripts/totext.py',
    'cp data/x.py scripts/totext.py',
    'curl -so scripts/fetch.sh https://a.example',
    'mv scripts/other.sh scripts/fetch.sh',
    'PATH=./bin:$PATH',
    'export PYTHONPATH=data',
  ])
    expect([before, (await run(`${before}; ${two}`, PERMISSION.no)).offer]).toEqual([before, null])
  // Once that other script was allowed too, both can be offered, and then both go.
  const three = `${two}; bash scripts/look.sh data/one https://a.example`
  expect((await run(three, PERMISSION.forTask)).labels).toEqual(OFFERED)
  await run(three.replaceAll('e.example', 'h.example'), null)
})

posix('it is of one chat of one task', async () => {
  const { run, client, workspace, task, inChat } = await allowed()
  const again = both('https://e.example', 'https://f.example')
  // Another task with the same scripts is asked from the start, and so is another chat of the same task.
  const other = await task('Another one')
  expect((await other.run(again, PERMISSION.no)).labels).toEqual(ONCE)
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Beside' })
  const beside = await inChat(chat.id)
  expect((await beside.run(again, PERMISSION.no)).labels).toEqual(ONCE)
  await run(again, null)
})

test('what was allowed for a task is forgotten when that is archived or deleted, in each of its chats', () => {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  const projectId = randomUUID()
  store.addProject({ id: projectId, name: 'Pages', path: '/tmp/pages', git: false, branch: null })
  const task = () => {
    const id = randomUUID()
    const place = { branch: `vecdo/${id}`, path: `/tmp/${id}`, base: null, copy: false }
    store.addWorkspace({ id, projectId, name: 'Look at pages', ...place })
    const chats = ['One', 'Two'].map((title) => store.createChat({ id: randomUUID(), workspaceId: id, title }))
    const subjects = chats.flatMap((chat) => ['a1', 'b2'].map((mark) => scriptSubject(chat.id, mark)))
    const proof = { method: 'decision.answer', params: '{}', signature: 'x', deviceId: 'mac', at: 1 }
    store.keepGranted({ id: randomUUID(), ...proof }, subjects)
    return { id, count: () => subjects.filter(({ what }) => store.findGranted(what)).length }
  }
  const [archived, deleted, other] = [task(), task(), task()]
  store.archiveWorkspace(archived.id, Date.now())
  expect([archived.count(), deleted.count(), other.count()]).toEqual([0, 4, 4])
  store.archiveWorkspace(archived.id, null)
  store.deleteWorkspace(deleted.id)
  expect([archived.count(), deleted.count(), other.count()]).toEqual([0, 0, 4])
})

posix('what they keep for themselves is asked each time, also of a script that they let run for the task', async () => {
  const { task, client } = await setup()
  const { run, write } = await task()
  write('scripts/deploy.sh', FETCH)
  const line = (page: string) =>
    both(`https://${page}.example`, 'https://z.example').replaceAll('fetch.sh', 'deploy.sh')
  await run(line('a'), PERMISSION.once)
  await run(line('b'), PERMISSION.forTask)
  await run(line('c'), null)
  await client.request('settings.set', { fullAccess: { deploy: 'all' } })
  const kept = await run(line('d'), PERMISSION.once)
  expect(kept.labels).toEqual(ONCE)
  expect(kept.asked?.consequence).toContain('for yourself')
  expect((await run(line('e'), PERMISSION.no)).labels).toEqual(ONCE)
})

posix('nobody but the user in their app lets it run for the task', async () => {
  const { task, engine, client, waiting, accountId } = await setup()
  const { run, chatId } = await task()
  const again = both('https://a.example', 'https://b.example')
  // What is said in a terminal counts once, and does not count as a yes of the user for what is offered.
  const terminal = await connect(engine, terminalSigner(engine.dataDir))
  await run(again, PERMISSION.once, terminal)
  expect((await run(again, PERMISSION.once)).labels).toEqual(ONCE)
  const offered = await run(again, PERMISSION.forTask, terminal)
  expect(offered.labels).toEqual(OFFERED)
  await run(again, PERMISSION.once)
  // Nor does a grant that the question did not name count, like one for another task or another script.
  const events = await collect(client, chatId)
  const turns = events.filter(({ event }) => event.type === 'turn.started').length
  await client.request('turn.start', { id: randomUUID(), chatId, accountId, model: 'echo', text: `run ${again}` })
  const asked = await waiting()
  const named = asked.lasting?.[PERMISSION.forTask] ?? []
  expect(named.length).toBeGreaterThan(0)
  const strange = named.map((one) => ({ ...one, what: one.what.replace(chatId, randomUUID()) }))
  const answer = { id: asked.id, answer: PERMISSION.forTask, grants: strange }
  await expect(client.request('decision.answer', answer)).rejects.toThrow('does not grant that')
  await expect(
    client.request('decision.answer', { id: asked.id, answer: PERMISSION.once, grants: named }),
  ).rejects.toThrow('does not grant that')
  await client.request('decision.answer', { id: asked.id, answer: PERMISSION.no })
  await ended(events, turns + 1)
})

posix('who wants to be asked each time is asked each time, and that yes lets nothing else through', async () => {
  const { run, client, computer, chatId } = await allowed()
  const again = both('https://e.example', 'https://f.example')
  const { askBefore } = await client.request('settings.get', {})
  await client.request('settings.set', { askBefore: { ...askBefore, unread: true } })
  expect((await run(again, PERMISSION.once)).labels).toEqual(ONCE)
  await client.request('settings.set', { askBefore })
  await run(again, null)
  // With full permission for This computer it is that which lets another script run, as the log says, and not this yes.
  await client.request('project.fullPermission', { project: computer.id, on: true })
  await run('bash "$F" --check', null)
  const { passed } = await client.request('passed.list', { chatId })
  expect(passed[0]).toMatchObject({ detail: 'bash "$F" --check', by: 'fullPermission' })
})
