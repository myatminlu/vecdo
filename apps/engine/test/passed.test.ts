import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Passed } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Store } from '../src/store.ts'
import { temporaryFolder } from './helpers.ts'

// The log of what agents did without asking anybody (`Passed`), as the owner asked for it on 2026-12-25: with it they can
// follow what was done, when, by which task and why nobody was asked. What comes into it stands in the tests of full
// permission. Here is how it is kept and read, straight from the database.

const SECRET = 'correct horse battery staple'

function setup() {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  let now = new Date(2026, 11, 25, 9).getTime()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => void vi.restoreAllMocks())
  const { id: accountId } = store.addAccount({
    ...{ id: randomUUID(), family: 'claude', label: 'Saya', home: '/tmp/saya' },
  } as never)
  /** A task in a project of its own with a turn that works. */
  const task = (name: string) => {
    const project = { id: randomUUID(), name, path: `/tmp/${name}`, git: true, branch: 'main', computer: false }
    const { id: projectId } = store.addProject(project as never)
    const id = randomUUID()
    const place = { id, projectId, name, branch: `vecdo/${name}`, path: `/tmp/${id}`, base: null, copy: false }
    store.addWorkspace({ ...place, leadChatId: null })
    const chatId = store.createChat({ id: randomUUID(), workspaceId: id, title: name }).id
    const turn = store.startTurn({ id: randomUUID(), chatId, accountId, model: 'opus', text: 'Do it' } as never)
    /** Something that goes on without a question. */
    const passes = (detail: string, more: Partial<Passed> = {}) =>
      store.pass(turn, { category: 'data', title: 'Delete files?', detail, by: 'fullPermission', ...more }, 'passed')
    return { projectId, workspaceId: id, chatId, turn, passes }
  }
  const later = (ms = 1_000) => {
    now += ms
  }
  const read = (asked: Parameters<Store['listPassed']>[0] = {}) => store.listPassed(asked)
  const lines = (asked?: Parameters<Store['listPassed']>[0]) => read(asked).passed.map(({ detail }) => detail)
  return { store, accountId, task, later, read, lines, now: () => now }
}

test('each step says when, whose it was, what was done and why nobody was asked, and the chat says the same', () => {
  const { store, accountId, task, read, now } = setup()
  const { projectId, workspaceId, chatId, turn, passes } = task('shop')
  passes('rm -rf build', { folder: 'apps/web', backupId: 'b1' })
  passes('bash ./deploy.sh', { title: 'Run a script that Vecdo cannot read first?', by: 'guard', unread: true })
  const whose = { projectId, workspaceId, chatId, turnId: turn.id, accountId, at: now(), category: 'data' }
  const { passed, more } = read()
  expect(more).toBe(false)
  const [script, files] = passed
  expect(files).toEqual({
    ...{ id: expect.any(String), ...whose, title: 'Delete files?', detail: 'rm -rf build' },
    ...{ folder: 'apps/web', by: 'fullPermission', backupId: 'b1' },
  })
  expect(script).toMatchObject({ ...whose, by: 'guard', unread: true, folder: null, backupId: null })
  // Written in one moment with what the chat says, by the same id.
  const said = store.readEvents(chatId, 0, 1000).flatMap(({ event }) => (event.type === 'passed' ? [event] : []))
  expect(said.map(({ id, detail, by }) => ({ id, detail, by }))).toEqual(
    passed.toReversed().map(({ id, detail, by }) => ({ id, detail, by })),
  )
})

test('the log and the chat have a step without its passwords and keys, also of a long one', () => {
  const { store, task, lines } = setup()
  const { chatId, passes } = task('shop')
  const secrets = ['Hunter2xyz', 'abcdef1234567890', 'Pa55word9']
  passes('tool --password=Hunter2xyz; curl -H "Authorization: Bearer abcdef1234567890" -u me:Pa55word9 https://x.test')
  passes(`${'a'.repeat(7_990)} --password=Hunter2xyz`)
  const said = store.readEvents(chatId, 0, 1000).map(({ event }) => JSON.stringify(event))
  for (const text of [...lines(), ...said]) for (const secret of secrets) expect(text).not.toContain(secret.slice(0, 5))
  expect(lines()[1]).toContain('curl -H "Authorization: Bearer [hidden key]"')
})

test('it is read page by page, the newest first, and no page ends between two steps of the same moment', () => {
  const { task, later, read, lines } = setup()
  const { passes } = task('shop')
  for (const moment of [['1'], ['2', '3', '4'], ['5'], ['6']]) {
    later()
    for (const detail of moment) passes(detail)
  }
  const first = read({ limit: 3 })
  expect([first.passed.map(({ detail }) => detail), first.more]).toEqual([['6', '5', '4', '3', '2'], true])
  const rest = read({ limit: 3, before: first.passed.at(-1)?.at })
  expect([rest.passed.map(({ detail }) => detail), rest.more]).toEqual([['1'], false])
  expect(lines()).toEqual(['6', '5', '4', '3', '2', '1'])
})

test('it is found by project, by several, by chat and by words, which mean only themselves', () => {
  const { task, lines } = setup()
  const [shop, web, docs] = [task('shop'), task('web'), task('docs')]
  shop.passes('rm -rf build/100%_done')
  shop.passes('gh pr create', { title: 'Open a pull request?', folder: 'apps/web' })
  web.passes('rm -rf build/1000 done')
  docs.passes('rm -rf build/docs')
  expect(lines({ projectId: shop.projectId })).toEqual(['gh pr create', 'rm -rf build/100%_done'])
  // Several projects are "or", in one log by time, and the words count beside them.
  const two = { projectIds: [web.projectId, shop.projectId] }
  expect(lines(two)).toEqual(['rm -rf build/1000 done', 'gh pr create', 'rm -rf build/100%_done'])
  expect(lines({ ...two, search: 'build' })).toEqual(['rm -rf build/1000 done', 'rm -rf build/100%_done'])
  expect(lines({ projectIds: [randomUUID()] })).toEqual([])
  expect(lines({ chatId: web.chatId })).toEqual(['rm -rf build/1000 done'])
  expect(lines({ search: '100%_' })).toEqual(['rm -rf build/100%_done'])
  // Every word counts, wherever it stands: in what it was, the command or its folder.
  expect(lines({ search: 'pull apps' })).toEqual(['gh pr create'])
  expect(lines({ search: 'pull build' })).toEqual([])
})

test('no secret of the task is in it, also not half of one where a long command is cut', () => {
  const { store, task, read } = setup()
  store.hides = (_chatId, text) => text.replaceAll(SECRET, '[db-password]')
  const { chatId, passes } = task('shop')
  const long = `${'x'.repeat(64_000 - 10)}${SECRET}${'y'.repeat(100)}`
  passes(`psql "${SECRET}"`, { folder: `/tmp/${SECRET}`, title: `Use ${SECRET}` })
  passes(long)
  const all = JSON.stringify([read().passed, store.readEvents(chatId, 0, 1000)])
  expect(all).toContain('[db-password]')
  expect(all).not.toContain(SECRET.slice(0, 9))
  // The command as it is kept is cut, with a few words that say so.
  expect(read().passed.at(0)?.detail?.length).toBeLessThan(64_100)
})

test('a task that is deleted takes its log with it, and the others keep theirs', () => {
  const { store, task, lines } = setup()
  const [shop, web] = [task('shop'), task('web')]
  shop.passes('rm shop')
  web.passes('rm web')
  store.deleteWorkspace(shop.workspaceId)
  expect(lines()).toEqual(['rm web'])
})
