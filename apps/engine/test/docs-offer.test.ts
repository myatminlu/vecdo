import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  type AgentEvent,
  docsIn,
  docsNames,
  docsQuestion,
  type Params,
  readStatus,
  STATUS_FENCE,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { docsTold, isDocument, placeOf } from '../src/docs-offer.ts'
import { startEngine } from '../src/engine.ts'
import { ENOUGH_INSTRUCTIONS } from '../src/enough-words.ts'
import { DOCS_ONLY } from '../src/instructions.ts'
import type { Store } from '../src/store.ts'
import { ASKED_INSTRUCTIONS } from '../src/vecdo-bot-words.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  newChat,
  temporaryFolder,
  temporaryRepository,
  withServer,
} from './helpers.ts'
import { does as echoes, endsWith, says, settled, tool } from './vecdo-bot-setup.ts'

// The documents that finished work leaves behind (docs-offer.ts): the user is asked once, under the last answer, and
// nothing waits for it. The agents are pretended: each says in its status which documents it left behind, and the engine
// looks whether that is so.

/** An answer with its status. `docs`: what the agent names in it. */
const answer = (words: string, docs?: unknown) =>
  `${words}\n\n\`\`\`${STATUS_FENCE}\n${JSON.stringify({ done: { title: 'Done', items: ['The export'] }, ...(docs === undefined ? {} : { docs }) })}\n\`\`\``

const WHAT = 'README မှာ CSV export ခလုတ်အကြောင်း တစ်ပိုဒ် ထည့်မယ်'
const README = { files: ['README.md'], what: WHAT }

/** What an agent does in a run. */
interface Does {
  files?: Record<string, string>
  say?: string
  /** What it does once these are written, like a commit. */
  does?: (input: TurnInput) => unknown
  /** It ends only when it is stopped. */
  hangs?: true
}

/** The work of a feature, whose agent names a document that does not say it yet. */
const FEATURE: Does = {
  files: { 'src/export.ts': 'export const csv = 1\n' },
  say: answer('The export is there.', README),
}
const WRITES_README: Does = {
  files: { 'README.md': '# Shop\n\nExports orders as CSV.\n' },
  say: answer('README tells it now.'),
}

/** What it says to words that end the work, and the same where it tells Vecdo of them with its tool. */
const ALL_RIGHT: Does = { say: 'ဟုတ်ကဲ့၊ ဒီမှာပဲ ရပ်ထားလိုက်ပါပြီ။' }
const STOPS_HERE: Does = {
  ...ALL_RIGHT,
  does: async (input) => {
    for await (const event of echoes(tool('user_stops_work'))(input, new Promise(() => {})))
      if (event.type === 'turn.failed') throw new Error(event.message)
  },
}

/** `runs`: what each run of the agent does, one after the other. `reviews`: how often a reviewer looked. */
async function world(
  runs: (Does | ((input: TurnInput) => Does))[],
  {
    checks = [] as string[],
    reads = [] as string[],
    prepare = (_repository: string): unknown => null,
    others = [] as string[],
    /** Whether what they write to work that they stopped asks for work there. */
    wants = 'no' as 'yes' | 'no',
  } = {},
) {
  const told: TurnInput[] = []
  let reviews = 0
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    run(input) {
      let it: Does
      if (input.instructions === ENOUGH_INSTRUCTIONS) it = { say: reads.shift() ?? 'Nobody told me.' }
      else if (input.instructions === ASKED_INSTRUCTIONS) it = { say: says(wants, 'By their words.') }
      else if (input.readOnly) {
        reviews++
        it = { say: 'VERDICT: OK' }
      } else {
        told.push(input)
        const next = runs.shift() ?? { say: answer('Nothing to do.') }
        it = typeof next === 'function' ? next(input) : next
      }
      const { files = {}, say = 'Done.', does, hangs } = it
      const { promise: stopped, resolve: stop } = Promise.withResolvers<void>()
      return {
        stop,
        events: (async function* (): AsyncGenerator<AgentEvent> {
          yield { type: 'session.started', nativeSessionId: input.session?.id ?? randomUUID() }
          for (const [name, text] of Object.entries(files)) {
            mkdirSync(dirname(join(input.cwd, name)), { recursive: true })
            writeFileSync(join(input.cwd, name), text)
          }
          await does?.(input)
          if (hangs) {
            await stopped
            return yield { type: 'turn.failed', reason: 'other', message: 'Interrupted' }
          }
          yield { type: 'text.delta', text: say }
          yield { type: 'turn.finished' }
        })(),
      }
    },
  }
  const data = join(temporaryFolder(), 'data')
  const secrets = memorySecrets()
  const open = () =>
    startEngine(
      data,
      { claude: adapter, codex: adapter, echo: adapter, antigravity: adapter },
      { ...{ guard: (command: string[]) => command, secrets, goOnRetryMs: 50, startLine: { gapMs: 0 } } },
    )
  let engine = await open()
  onTestFinished(() => engine.close())
  let client = await connect(engine)
  const accountId = await addAccount(client, 'claude', 'Worker', temporaryFolder())
  const repository = temporaryRepository()
  prepare(repository)
  // A task begins from the last commit, and not from what lies in the folder.
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
  git('add', '-A')
  git('commit', '--quiet', '--allow-empty', '-m', 'Prepared')
  const { chat, project, workspace } = await newChat(client, repository, others)
  await client.request('checks.set', {
    projectId: project.id,
    checks: checks.map((command, n) => ({ name: `check ${n + 1}`, command })),
  })
  const events = await collect(client, chat.id)
  let turns = 0
  /** Until as many turns have ended as began, and what follows an end is done. */
  const over = async () => {
    await ended(events, ++turns, 30_000)
    await settled()
  }
  const now = async () => {
    const found = (await client.request('chat.list', {})).find(({ id }) => id === chat.id)
    if (!found) throw new Error('The chat is gone')
    return found
  }
  const by = () => ({ chatId: chat.id, accountId, model: 'w1' })
  const asks = async (text: string) => {
    await client.write({ ...by(), id: randomUUID(), text })
    await over()
    return now()
  }
  const replies = async (what: Params<'chat.docs'>['answer'], asked?: number) =>
    client.request('chat.docs', { id: chat.id, answer: what, asked: asked ?? (await now()).docs?.at ?? 0 })
  const restart = async () => {
    await engine.close()
    engine = await open()
    client = await connect(engine)
    events.length = 0
    await client.watch(chat.id, 0, (event) => events.push(event))
  }
  const notices = () => events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  const kinds = () => events.map(({ event }) => event.type)
  return {
    ...{ told, events, asks, now, replies, over, restart, notices, kinds, chatId: chat.id, projectId: project.id },
    ...{ client: () => client, reviews: () => reviews, cwd: workspace.path, with: by },
    project: async () => (await client.request('project.list', {})).find(({ id }) => id === project.id),
  }
}

// ---- What the agent names, and what counts of it ----

test('the documents are read from the last status, and that part alone is a status too', () => {
  expect(docsIn(answer('Done.', README))).toEqual(README)
  // One path without a list, and more than anybody reads.
  expect(docsIn(answer('Done.', { files: ' docs/a.md ' }))).toEqual({ files: ['docs/a.md'], what: '' })
  const many = Array.from({ length: 9 }, (_, n) => `docs/${n}.md`)
  expect(docsIn(answer('Done.', { files: many, what: 'x'.repeat(900) }))).toMatchObject({ files: many.slice(0, 5) })
  for (const none of [undefined, null, [], 'README.md', { files: [] }, { files: [1, ''] }, { what: 'x' }])
    expect(docsIn(answer('Done.', none)), JSON.stringify(none)).toBeNull()
  expect(docsIn('README.md needs a line.')).toBeNull()
  expect(readStatus(JSON.stringify({ docs: README }))).toEqual([])
  expect(docsQuestion(README)).toBe('Bring README.md up to date?')
  expect(docsNames(['README.md', 'docs/a.md'])).toBe('README.md and docs/a.md')
  expect(docsNames(many)).toBe('docs/0.md, docs/1.md and 7 more')
})

test('a document is a text by its name, in a folder of the task, and never what is hidden, linked, secret or elsewhere', () => {
  const own = temporaryFolder()
  const api = temporaryFolder()
  mkdirSync(join(own, 'docs'))
  mkdirSync(join(own, 'folder.md'))
  writeFileSync(join(own, 'README.md'), '# Shop\n')
  writeFileSync(join(api, 'secret.md'), 'x\n')
  symlinkSync(join(api, 'secret.md'), join(own, 'linked.md'))
  symlinkSync(api, join(own, 'away'))
  const folders = [
    { repository: null, name: 'shop', path: own, branch: 'vecdo/a' },
    { repository: '/repositories/api', name: 'api', path: api, branch: 'vecdo/a' },
  ]
  const at = (named: string) => {
    const place = placeOf(folders, named)
    return place && `${place.folder.name}: ${place.file}`
  }
  expect(at('README.md')).toBe('shop: README.md')
  expect(at('./docs/../README.md')).toBe('shop: README.md')
  expect(at(join(own, 'README.md'))).toBe('shop: README.md')
  // One that is not there yet, also in a folder that is not.
  expect(at('docs/export.md')).toBe('shop: docs/export.md')
  expect(at('guides/export.adoc')).toBe('shop: guides/export.adoc')
  expect(at('CHANGELOG')).toBe('shop: CHANGELOG')
  // Another repository of the task, by its name or its path.
  expect(at('api/README.md')).toBe('api: README.md')
  expect(at(join(api, 'docs/a.md'))).toBe('api: docs/a.md')
  for (const named of [
    ...['src/export.ts', 'requirements.txt', 'docs/conf.py', 'docs', 'folder.md', '.', ''],
    ...['../README.md', '/etc/README.md', join(temporaryFolder(), 'README.md')],
    ...['~/README.md', '~root/README.md', '$HOME/README.md'],
    ...['.context/task/plan.md', '.github/pull_request_template.md', 'node_modules/a/README.md', 'docs/.hidden.md'],
    ...[
      'linked.md',
      'away/README.md',
      '.env',
      'docs/.env.md',
      'README\u202e.md',
      'a\nREADME.md',
      `${'x'.repeat(200)}.md`,
    ],
  ])
    expect(at(named), named).toBeNull()
  expect(['README', 'readme.TXT', 'docs/a.mdx', 'HISTORY.txt'].every(isDocument)).toBe(true)
  expect(['LICENSE', 'CMakeLists.txt', 'changelog.ts', 'readme/index.html'].some(isDocument)).toBe(false)
})

test('what an agent is told: the no of the user counts most, then their setting, and nothing waits where nobody is asked', () => {
  const told = (now: { setting?: string; kept?: object; computer?: boolean; led?: boolean; unasked?: boolean }) =>
    docsTold(
      {
        getBot: () => ({ chatId: 'bot' }),
        getChat: () => ({ workspaceId: 'task' }),
        getWorkspace: () => ({ projectId: 'shop' }),
        getProject: () => ({ computer: now.computer ?? false }),
        docsKept: () => now.kept ?? {},
        docsOf: () => now.setting ?? 'ask',
        withoutAsking: () => now.unasked ?? false,
        ledByBot: () => now.led ?? now.unasked ?? false,
      } as unknown as Store,
      'chat',
    )
  expect(told({})).toEqual({ how: 'ask' })
  expect(told({ setting: 'always' })).toEqual({ how: 'do', why: 'always' })
  expect(told({ led: true })).toEqual({ how: 'do', why: 'led' })
  expect(told({ unasked: true })).toEqual({ how: 'do', why: 'unasked' })
  // Their no holds also where nobody asks them now.
  expect(told({ setting: 'never', unasked: true })).toEqual({ how: 'never', why: 'setting' })
  expect(told({ kept: { no: 1 }, unasked: true })).toEqual({ how: 'never', why: 'said' })
  // What it does right now is said by the message itself, and This computer has no project.
  expect(told({ kept: { doing: README } })).toBeNull()
  expect(told({ computer: true })).toBeNull()
})

// ---- The offer ----

test('finished work that leaves a document behind offers it once, under its answer, and nothing waits for that', async () => {
  const shop = await world([FEATURE, { say: answer('It writes a file.') }])
  const chat = await shop.asks('Export the orders as CSV.')
  expect(shop.told[0]?.instructions).toContain('# The documents of the project')
  expect(shop.told[0]?.instructions).toContain('Vecdo then asks the user once')
  expect(chat).toMatchObject({ status: 'finished', waitingFor: null, docs: { files: ['README.md'], what: WHAT } })
  expect(await shop.project()).toMatchObject({ docs: 'ask' })
  // It is no question: nothing waits in the Decision Box, and the task stands as it would without it.
  expect(await shop.client().request('decision.list', {})).toEqual([])
  expect(chat.state?.is).not.toBe('needs')
  // Another answer, in which the agent names nothing any more, takes its place.
  expect((await shop.asks('What does it do?')).docs).toBeUndefined()
})

test('it stands there still after a restart', async () => {
  const shop = await world([FEATURE])
  const { docs } = await shop.asks('Export the orders as CSV.')
  await shop.restart()
  expect((await shop.now()).docs).toEqual(docs)
  expect(docs).toBeDefined()
})

test('nothing is offered when nothing changed, when only documents did, and when the document has it already', async () => {
  const unchanged = await world([{ say: answer('It is there already.', README) }])
  expect((await unchanged.asks('Is there an export?')).docs).toBeUndefined()

  const texts = await world([{ files: { 'docs/a.md': 'A\n' }, say: answer('Written.', README) }])
  expect((await texts.asks('Write the guide.')).docs).toBeUndefined()

  // The rules of the project want it in the README, so the agent wrote it and still named it.
  const both = await world([
    { files: { ...FEATURE.files, 'README.md': '# Shop\nCSV\n' }, say: answer('The export is there.', README) },
    { say: answer('Yes, in the README.', README) },
  ])
  expect((await both.asks('Export the orders as CSV.')).docs).toBeUndefined()
  expect((await both.asks('Is it documented?')).docs).toBeUndefined()
})

test('what is no document of the project is never offered, and of a list only what is', async () => {
  const prepare = (repository: string) => {
    writeFileSync(join(repository, '.gitignore'), 'build/\n')
    symlinkSync('/etc/hosts', join(repository, 'hosts.md'))
  }
  const named = [
    '../other/README.md',
    '/etc/motd.md',
    '.context/project/memory.md',
    'hosts.md',
    'build/out.md',
    'src/export.ts',
  ]
  const files = { ...FEATURE.files, 'build/out.md': 'made\n' }
  const shop = await world(
    [
      { files, say: answer('The export is there.', { files: named, what: WHAT }) },
      {
        files: { 'src/b.ts': 'b\n' },
        say: answer('More.', {
          files: [...named.slice(0, 4), 'README.md'],
          what: `a\u202e\n**b**  sk-ant-api03-${'x'.repeat(40)}`,
        }),
      },
    ],
    { prepare },
  )
  expect((await shop.asks('Export the orders as CSV.')).docs).toBeUndefined()
  const { docs } = await shop.asks('More of it.')
  expect(docs?.files).toEqual(['README.md'])
  // One line, without what nobody sees and without what looks like a key.
  expect(docs?.what).toMatch(/^a \*\*b\*\* /)
  expect(docs?.what).not.toContain('sk-ant')
})

test('a document that git would leave out is not offered before it is there either', async () => {
  const shop = await world(
    [{ ...FEATURE, say: answer('The export is there.', { files: ['build/out.md'], what: WHAT }) }],
    {
      prepare: (repository) => writeFileSync(join(repository, '.gitignore'), 'build/\n'),
    },
  )
  expect((await shop.asks('Export the orders as CSV.')).docs).toBeUndefined()
})

test('work ends as finished also where git cannot tell which documents it leaves behind', async () => {
  const shop = await world([{ ...FEATURE, does: ({ cwd }) => rmSync(join(cwd, '.git'), { recursive: true }) }])
  const chat = await shop.asks('Export the orders as CSV.')
  expect(chat.status).toBe('finished')
  expect(chat.docs).toBeUndefined()
})

// ---- The answers ----

test('a yes writes it on the branch of the task, as words of Vecdo, and text alone brings no checks and no review', async () => {
  const shop = await world([FEATURE, WRITES_README], { checks: ['true'] })
  const { docs } = await shop.asks('Export the orders as CSV.')
  const [checked, reviewed] = [shop.kinds().filter((kind) => kind === 'check.finished').length, shop.reviews()]
  expect([checked, reviewed]).toEqual([1, 1])
  await shop.replies('yes')
  // Once more, like after a connection that broke: nothing begins twice.
  await shop.replies('yes', docs?.at)
  await shop.over()
  const run = shop.told[1]
  expect(run?.text).toContain('the user wrote nothing')
  expect(run?.text).toContain('"README.md"')
  expect(run?.text).toContain(WHAT)
  // It is told nothing of offers in that turn.
  expect(run?.instructions).not.toContain('# The documents of the project')
  const started = shop.events.findLast(({ event }) => event.type === 'turn.started')?.event
  expect(started).toMatchObject({ byVecdo: true, letDo: { docs: ['README.md'], asks: false } })
  expect(readFileSync(join(shop.cwd, 'README.md'), 'utf8')).toContain('Exports orders as CSV')
  expect(shop.kinds().filter((kind) => kind === 'check.finished')).toHaveLength(checked)
  expect(shop.reviews()).toBe(reviewed)
  expect(shop.notices()).toContain(DOCS_ONLY)
  const chat = await shop.now()
  expect(chat).toMatchObject({ status: 'finished' })
  expect(chat.docs).toBeUndefined()
  expect(shop.told).toHaveLength(2)
  // One that is not there any more, like on another device.
  await expect(shop.replies('yes', (docs?.at ?? 0) - 1)).rejects.toThrow('not offered any more')
})

test('where it changes more than text for that, the checks and the review come as always', async () => {
  const more = { files: { ...WRITES_README.files, 'src/export.ts': 'export const csv = 2\n' }, say: answer('Both.') }
  const shop = await world([FEATURE, more], { checks: ['true'] })
  await shop.asks('Export the orders as CSV.')
  await shop.replies('yes')
  await shop.over()
  expect(shop.kinds().filter((kind) => kind === 'check.finished')).toHaveLength(2)
  expect(shop.reviews()).toBe(2)
  expect(shop.notices()).not.toContain(DOCS_ONLY)
})

test('a no is one for this task: nobody asks there again, and its agent leaves the documents alone', async () => {
  const again = { files: { 'src/b.ts': 'b\n' }, say: answer('More.', README) }
  const shop = await world([FEATURE, again])
  const { docs } = await shop.asks('Export the orders as CSV.')
  expect((await shop.replies('no')).docs).toBeUndefined()
  expect(shop.told).toHaveLength(1)
  expect((await shop.asks('Also in the other view.')).docs).toBeUndefined()
  expect(shop.told[1]?.instructions).toContain('The user said in this task that they stay as they are')
  // The same answer once more, and the other one after it.
  await shop.replies('no', docs?.at)
  await expect(shop.replies('yes', (docs?.at ?? 0) + 1)).rejects.toThrow('not offered any more')
  expect(await shop.project()).toMatchObject({ docs: 'ask' })
})

test('always: it is part of the work of the project from then on, until the user changes that', async () => {
  const names = { files: { 'src/b.ts': 'b\n' }, say: answer('More.', { files: ['docs/b.md'], what: 'The other view' }) }
  const writes = { files: { 'docs/b.md': 'The other view.\n' }, say: answer('Both are there.') }
  const last = { files: { 'src/c.ts': 'c\n' }, say: answer('That too.', { files: ['CHANGELOG.md'], what: 'x' }) }
  const shop = await world([FEATURE, WRITES_README, names, writes, last])
  await shop.asks('Export the orders as CSV.')
  await shop.replies('always')
  await shop.over()
  expect(await shop.project()).toMatchObject({ docs: 'always' })
  expect(shop.told).toHaveLength(2)
  // It is told so, and where it only names one, it goes on with that in the same turn.
  const chat = await shop.asks('Also in the other view.')
  expect(shop.told[2]?.instructions).toContain(
    'They are part of your work, because the user wants that in this project',
  )
  expect(shop.told[3]?.text).toContain('Nobody is asked about that here')
  expect(shop.told).toHaveLength(4)
  expect(chat.docs).toBeUndefined()
  expect(shop.notices()).toContain(
    'The agent brings docs/b.md up to date too, because you chose that for this project.',
  )
  await shop.client().request('project.docs', { id: shop.projectId, docs: 'never' })
  expect((await shop.asks('And the footer.')).docs).toBeUndefined()
  expect(shop.told[4]?.instructions).toContain('The user set for this project that they stay as they are')
  expect(shop.told).toHaveLength(5)
})

test('"Never" in the settings takes away what is offered, and "Ask once" brings it back', async () => {
  const shop = await world([FEATURE])
  const { docs } = await shop.asks('Export the orders as CSV.')
  const set = (to: 'ask' | 'never') => shop.client().request('project.docs', { id: shop.projectId, docs: to })
  await set('never')
  expect((await shop.now()).docs).toBeUndefined()
  await expect(shop.replies('yes', docs?.at)).rejects.toThrow('not offered any more')
  await set('ask')
  expect((await shop.now()).docs).toEqual(docs)
})

test('a project that was removed and added again has nothing set for its documents', async () => {
  const shop = await world([])
  await shop.client().request('project.docs', { id: shop.projectId, docs: 'always' })
  const path = (await shop.project())?.path ?? ''
  await shop.client().request('project.remove', { id: shop.projectId })
  const added = await shop.client().request('project.add', { id: randomUUID(), path })
  expect(added).toMatchObject({ docs: 'ask' })
})

// ---- What must never be in a document ----

const KEY = `sk-ant-api03-${'Ab3xK9'.repeat(8)}`
const LEAKS: Does = { files: { 'README.md': `# Shop\n\nUse ${KEY}\n` }, say: answer('Written.') }
const CLEANS: Does = { files: { 'README.md': '# Shop\n\nUse <your key>\n' }, say: answer('I took it out.') }
/** What the user reads where a key stays in a document, and what its agent reads that has to take it out. */
const KEEPS = 'has something in it that looks like a password or a key'
const TAKE_OUT = 'has something in it that looks like a password, a key or a token'

test('what looks like a key goes back to the agent once, and the user hears of it only when it is still there', async () => {
  const good = await world([FEATURE, LEAKS, CLEANS])
  await good.asks('Export the orders as CSV.')
  await good.replies('yes')
  await good.over()
  expect(good.told[2]?.text).toContain('looks like a password, a key or a token')
  expect(good.told[2]?.text).not.toContain(KEY)
  expect(good.told).toHaveLength(3)
  expect(good.notices().filter((text) => text.includes(KEEPS))).toEqual([])

  const bad = await world([FEATURE, LEAKS, { say: answer('It is only an example.') }])
  await bad.asks('Export the orders as CSV.')
  await bad.replies('yes')
  await bad.over()
  // It is asked once, and not again and again.
  expect(bad.told).toHaveLength(3)
  const last = bad.events.findLast(({ event }) => event.type === 'notice' && event.text.includes(KEEPS))?.event
  expect(last).toMatchObject({ needsYou: true })
  expect(JSON.stringify(last)).not.toContain(KEY)
})

test('a key that stood there before the turn is not taken for one of its agent', async () => {
  const adds = (input: TurnInput) => {
    appendFileSync(join(input.cwd, 'README.md'), 'Exports CSV.\n')
    return { say: answer('Written.') }
  }
  const shop = await world([FEATURE, adds], {
    prepare: (repository) => writeFileSync(join(repository, 'README.md'), `# Shop\n\nUse ${KEY}\n`),
  })
  await shop.asks('Export the orders as CSV.')
  await shop.replies('yes')
  await shop.over()
  expect(shop.told).toHaveLength(2)
})

test('a key goes back to the agent also in work that the user had ended, where nothing else is looked at', async () => {
  const shop = await world([FEATURE, STOPS_HERE, LEAKS, CLEANS], { reads: [endsWith('ဒီမှာပဲ ရပ်တော့')] })
  await shop.asks('Export the orders as CSV.')
  await shop.asks('ကောင်းပြီ၊ ဒီမှာပဲ ရပ်တော့။')
  await shop.replies('yes')
  await shop.over()
  expect(shop.told[3]?.text).toContain(TAKE_OUT)
  expect(shop.told).toHaveLength(4)
  expect((await shop.now()).enough).toBeDefined()
  expect(shop.notices().filter((text) => text.includes(KEEPS))).toEqual([])
})

test('one that was written before a restart cut the turn off is not taken for older than the documents', async () => {
  const shop = await world([FEATURE, { ...LEAKS, hangs: true }, { say: answer('It was written already.') }, CLEANS])
  await shop.asks('Export the orders as CSV.')
  await shop.replies('yes')
  await vi.waitFor(() => expect(readFileSync(join(shop.cwd, 'README.md'), 'utf8')).toContain(KEY), { timeout: 20_000 })
  await shop.restart()
  await vi.waitFor(async () => expect((await shop.now()).status).toBe('finished'), { timeout: 30_000 })
  expect(shop.told[3]?.text).toContain(TAKE_OUT)
  expect(shop.told).toHaveLength(4)
})

test('after a Stop the user hears of it, and what they let the agent write is over: the next work asks again', async () => {
  const more = { files: { 'src/b.ts': 'b\n' }, say: answer('More.', { files: ['docs/b.md'], what: 'The other view' }) }
  const shop = await world([FEATURE, { ...LEAKS, hangs: true }, more], { wants: 'yes' })
  await shop.asks('Export the orders as CSV.')
  await shop.replies('yes')
  await vi.waitFor(() => expect(readFileSync(join(shop.cwd, 'README.md'), 'utf8')).toContain(KEY), { timeout: 20_000 })
  await shop.client().request('turn.stop', { id: (await shop.now()).lastTurn?.id ?? '' })
  await shop.over()
  const said = shop.events.filter(({ event }) => event.type === 'notice' && event.text.includes(KEEPS))
  expect(said).toMatchObject([{ event: { needsYou: true } }])
  expect(shop.told).toHaveLength(2)
  expect((await shop.asks('Also in the other view.')).docs).toMatchObject({ files: ['docs/b.md'] })
})

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe', encoding: 'utf8' }).trim()
const commits = (cwd: string, text: string, file = 'README.md') => {
  mkdirSync(dirname(join(cwd, file)), { recursive: true })
  writeFileSync(join(cwd, file), text)
  git(cwd, 'add', '-A')
  git(cwd, 'commit', '--quiet', '-m', 'Write it')
}
const pushOf = (cwd: string) => `git -C '${cwd}' push origin ${git(cwd, 'branch', '--show-current')}`
const WITH_KEY = `# Shop\n\nUse ${KEY}\n`
const WITHOUT = '# Shop\n\nUse <your key>\n'
const REFUSED = { allowed: false, message: expect.stringContaining('out of each commit that has it') }
const GOES = expect.objectContaining({ allowed: true })

/**
 * The user lets an agent bring the documents up to date, which does this. Gives what it heard of each push. `keys`: what
 * docs/keys.md of the project has already.
 */
async function writing(
  does: (input: TurnInput, hears: (said: unknown) => void) => unknown,
  { others = [] as string[], keys = '# Keys\n' } = {},
) {
  const heard: unknown[] = []
  const it = { does: (input: TurnInput) => does(input, (said) => heard.push(said)), say: answer('Written.') }
  const prepare = (repository: string) => {
    mkdirSync(join(repository, 'docs'))
    writeFileSync(join(repository, 'docs/keys.md'), keys)
    withServer(repository)
  }
  const shop = await world([FEATURE, it], { prepare, others })
  await shop.asks('Export the orders as CSV.')
  await shop.replies('yes')
  await shop.over()
  expect(JSON.stringify(heard)).not.toContain(KEY)
  return { ...shop, heard }
}

test('no push takes one to a server, also not in a commit after which it was taken out', async () => {
  const { heard, told } = await writing(async ({ cwd, permit }, hears) => {
    commits(cwd, WITH_KEY)
    hears(await permit(pushOf(cwd)))
    commits(cwd, WITHOUT)
    hears(await permit(pushOf(cwd)))
    // A line that takes it out first is looked at before any of it has run, which its agent is told.
    hears(await permit(`git reset --soft HEAD~2 && git commit -m README && ${pushOf(cwd)}`))
    git(cwd, 'reset', '--quiet', '--soft', 'HEAD~2')
    commits(cwd, WITHOUT)
    hears(await permit(pushOf(cwd)))
  })
  const alone = expect.stringContaining('Do that in a command of its own and push after it')
  expect(heard).toEqual([REFUSED, REFUSED, { allowed: false, message: alone }, GOES])
  // Nothing is left of it, so nobody is asked to take it out.
  expect(told).toHaveLength(2)
})

test('nor does a push outside the guard, or one of another repository of the task', async () => {
  const api = withServer()
  let other = ''
  const { heard } = await writing(
    async (input, hears) => {
      const { cwd, permit } = input
      commits(cwd, WITH_KEY)
      const wants = { command: pushOf(cwd), why: 'The guard lets nothing reach it.' }
      let said = ''
      for await (const event of echoes(tool('run_outside_guard', wants))(input, new Promise(() => {})))
        if (event.type === 'text.delta') said += event.text
      hears(said)
      git(cwd, 'reset', '--quiet', '--hard', 'HEAD~1')
      other =
        git(api, 'worktree', 'list', '--porcelain')
          .split('\n')
          .findLast((line) => line.startsWith('worktree '))
          ?.slice(9) ?? ''
      commits(other, WITH_KEY)
      commits(other, WITHOUT)
      hears(await permit(pushOf(other)))
      git(other, 'reset', '--quiet', '--soft', 'HEAD~2')
      commits(other, WITHOUT)
      hears(await permit(pushOf(other)))
    },
    { others: [api] },
  )
  expect(other).not.toBe(api)
  expect(heard).toEqual([REFUSED.message, REFUSED, GOES])
})

test('in a project where they are always written, one from before a restart is no older one', async () => {
  const heard: unknown[] = []
  const pushes = async ({ cwd, permit }: TurnInput) => heard.push(await permit(pushOf(cwd)))
  const first = {
    ...LEAKS,
    does: ({ cwd }: TurnInput) => git(cwd, 'commit', '--quiet', '-am', 'README'),
    hangs: true,
  } as const
  const shop = await world([first, { does: pushes, say: answer('Pushed.') }, CLEANS], { prepare: withServer })
  await shop.client().request('project.docs', { id: shop.projectId, docs: 'always' })
  await shop.client().write({ ...shop.with(), id: randomUUID(), text: 'Say how to use it.' })
  await vi.waitFor(() => expect(git(shop.cwd, 'show', 'HEAD:README.md')).toContain(KEY), { timeout: 20_000 })
  await shop.restart()
  await vi.waitFor(async () => expect((await shop.now()).status).toBe('finished'), { timeout: 30_000 })
  expect(heard).toEqual([REFUSED])
  expect(shop.told[2]?.text).toContain(TAKE_OUT)
})

test('what the repository or its server has already is no new one, wherever its text goes and whoever wrote it', async () => {
  const theirs = join(temporaryFolder(), 'theirs')
  const other = `sk-ant-api03-${'Zy8wV7'.repeat(8)}`
  const does = async ({ cwd, permit }: TurnInput, hears: (said: unknown) => void) => {
    // Another sentence around the same example, and then another document for it.
    commits(cwd, `# Shop\n\nSet ${KEY} in the settings.\n`, 'docs/keys.md')
    hears(await permit(pushOf(cwd)))
    commits(cwd, '# Shop\n', 'docs/keys.md')
    commits(cwd, `Set ${KEY} there.\n`, 'docs/setup.md')
    hears(await permit(pushOf(cwd)))
    // Somebody else wrote one in the same place meanwhile, so the merge has a conflict, and what it becomes is new.
    git(cwd, 'push', '--quiet', 'origin', 'HEAD~3:refs/heads/main')
    const as = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false']
    git(cwd, 'clone', '--quiet', ...as, git(cwd, 'remote', 'get-url', 'origin'), theirs)
    commits(theirs, `# Shop\n\nTheirs: ${other}\n`)
    git(theirs, 'push', '--quiet', 'origin', 'main')
    commits(cwd, '# Shop\n\nOurs\n')
    git(cwd, 'fetch', '--quiet', 'origin')
    expect(() => git(cwd, 'merge', '--quiet', 'origin/main')).toThrow()
    writeFileSync(join(cwd, 'README.md'), `# Shop\n\nOurs, and theirs: ${other}\n`)
    hears(await permit(pushOf(cwd)))
    commits(cwd, `# Shop\n\nOurs, and theirs: ${other}\n`)
    hears(await permit(pushOf(cwd)))
  }
  const { heard, told, notices } = await writing(does, { keys: WITH_KEY })
  expect(heard).toEqual([GOES, GOES, GOES, GOES])
  expect(told).toHaveLength(2)
  expect(notices().filter((text) => text.includes(KEEPS))).toEqual([])
})

test('a password that is a plain word is only an old one where it stands as a password already', async () => {
  const keys = '# Keys\n\nYou are welcome.\nDefault password: sunshine\n'
  const { heard } = await writing(
    async ({ cwd, permit }, hears) => {
      commits(cwd, '# Shop\n\nOf staging, password: sunshine\n')
      hears(await permit(pushOf(cwd)))
      commits(cwd, keys.replace('sunshine', 'welcome'), 'docs/keys.md')
      hears(await permit(pushOf(cwd)))
    },
    { keys },
  )
  expect(heard).toEqual([GOES, REFUSED])
})

test('words of the text hold no push up, and what only may be a password does until its agent has looked at it', async () => {
  const about = 'The webhook secret = HMAC of its id, and a password (`410 SET_UP_AGAIN`) opens a password manager.'
  const shows = `# Shop\n\n${about}\n\nDemo accounts have the password: sunshine\n`
  const waits = () => new Promise((resolve) => setTimeout(resolve, 1_100))
  const { heard, told } = await writing(async ({ cwd, permit }, hears) => {
    commits(cwd, `# Shop\n\n${about}\n`)
    hears(await permit(pushOf(cwd)))
    commits(cwd, shows)
    // Two in one answer: nobody has read yet what the first one was told.
    for (const _ of [1, 2]) hears(await permit(pushOf(cwd)))
    await waits()
    hears(await permit(pushOf(cwd)))
    // It is one for each text: another one is told anew, and what has the shape of one never goes.
    commits(cwd, `${shows}\nThe staging password: daylight\n`)
    hears(await permit(pushOf(cwd)))
    await waits()
    hears(await permit(pushOf(cwd)))
    commits(cwd, `${shows}\nThe staging password: Daylight2026\n`)
    hears(await permit(pushOf(cwd)))
    await waits()
    hears(await permit(pushOf(cwd)))
    git(cwd, 'reset', '--quiet', '--hard', 'HEAD~1')
  })
  expect(heard).toEqual([GOES, REFUSED, REFUSED, GOES, REFUSED, GOES, REFUSED, REFUSED])
  const said = heard.map((one) => JSON.stringify(one))
  expect(said[1]).toMatch(/README\.md.{1,40}line 5 \(may be one\).{1,20}Demo accounts have the password: \[hidden\]/)
  expect(said[1]).toContain('change nothing there and run this push once more: then it goes')
  expect(said[6]).toContain('The staging password: [hidden]')
  for (const one of said) expect(one).not.toMatch(/sunshine|daylight/i)
  // Its agent has looked at each, so nothing goes back to it at the end.
  expect(told).toHaveLength(2)
})

test('a branch that its agent puts on such a commit, or merges it from, makes it no older one', async () => {
  const { heard } = await writing(async ({ cwd, permit }, hears) => {
    const own = git(cwd, 'branch', '--show-current')
    commits(cwd, WITH_KEY)
    git(cwd, 'branch', 'keep/before')
    commits(cwd, WITHOUT)
    hears(await permit(pushOf(cwd)))
    git(cwd, 'reset', '--quiet', '--hard', 'HEAD~2')
    git(cwd, 'switch', '--quiet', '-c', 'aside')
    commits(cwd, WITH_KEY)
    git(cwd, 'switch', '--quiet', own)
    commits(cwd, 'Another one.\n', 'docs/a.md')
    git(cwd, 'merge', '--quiet', '--no-edit', 'aside')
    hears(await permit(pushOf(cwd)))
    git(cwd, 'reset', '--quiet', '--hard', 'HEAD~1')
    hears(await permit(pushOf(cwd)))
  })
  expect(heard).toEqual([REFUSED, REFUSED, GOES])
})

test('its agent is told in which documents it is, whatever signs their names have, and also where their text looks like one', async () => {
  const names = ['My guide.md', 'docs/ခလုတ်.md', ...(process.platform === 'win32' ? [] : ['docs/a "b".md'])]
  const { heard } = await writing(async ({ cwd, permit }, hears) => {
    for (const name of names) commits(cwd, `++ b/other.md\nUse ${KEY}\n`, name)
    for (const name of names) commits(cwd, WITHOUT, name)
    hears(await permit(pushOf(cwd)))
  })
  expect(heard).toEqual([REFUSED])
  const [said] = heard as { message: string }[]
  for (const name of names) expect(said?.message).toContain(JSON.stringify(name))
  expect(said?.message).not.toContain('other.md')
})

// ---- Beside the end of the work ----

test('after the user ended the work it is the only question, and a yes to it does only that', async () => {
  const shop = await world([FEATURE, STOPS_HERE, WRITES_README], { reads: [endsWith('ဒီမှာပဲ ရပ်တော့')] })
  await shop.asks('Export the orders as CSV.')
  const ended = await shop.asks('ကောင်းပြီ၊ ဒီမှာပဲ ရပ်တော့။')
  expect(ended.enough).toBeDefined()
  expect(ended.docs).toMatchObject({ files: ['README.md'] })
  expect(ended.goOn).toBeUndefined()
  await shop.replies('yes')
  await shop.over()
  const after = await shop.now()
  // They stopped the work, and that stays so.
  expect(after.enough).toBeDefined()
  expect(after.docs).toBeUndefined()
  expect(shop.told).toHaveLength(3)
  expect(readFileSync(join(shop.cwd, 'README.md'), 'utf8')).toContain('Exports orders as CSV')
})

test('one that they marked as done asks nothing more, also not this, and an Undo brings it back', async () => {
  const shop = await world([FEATURE])
  const { docs } = await shop.asks('Export the orders as CSV.')
  expect(docs).toMatchObject({ files: ['README.md'] })
  const marked = await shop.client().request('chat.done', { chatIds: [shop.chatId] })
  expect((await shop.now()).docs).toBeUndefined()
  // A yes that was on its way to it starts nobody.
  await expect(shop.replies('yes')).rejects.toThrow('not offered any more')
  await shop.client().request('chat.notDone', { chats: marked.done })
  expect((await shop.now()).docs).toEqual(docs)
  expect(shop.told).toHaveLength(1)
})

test('words that end the work, to which the agent says no more than "all right", leave the offer there', async () => {
  const shop = await world([FEATURE, ALL_RIGHT], { reads: [endsWith('ဒီမှာပဲ ရပ်တော့')] })
  const { docs } = await shop.asks('Export the orders as CSV.')
  const chat = await shop.asks('ကောင်းပြီ၊ ဒီမှာပဲ ရပ်တော့။')
  expect(docs).toBeDefined()
  expect(chat.docs).toEqual(docs)
})

test('work that was stopped offers nothing, and asks again only once it is finished', async () => {
  const shop = await world([FEATURE, { files: { 'src/b.ts': 'b\n' }, hangs: true }, { say: answer('Done.', README) }])
  await shop.asks('Export the orders as CSV.')
  await shop.client().write({ ...shop.with(), id: randomUUID(), text: 'Also in the other view.' })
  await vi.waitFor(() => expect(shop.told).toHaveLength(2), { timeout: 20_000 })
  await shop.client().request('turn.stop', { id: (await shop.now()).lastTurn?.id ?? '' })
  await shop.over()
  const stopped = await shop.now()
  expect(stopped).toMatchObject({ status: 'stopped' })
  expect(stopped.docs).toBeUndefined()
})
