import { stripVTControlCharacters } from 'node:util'
import type { EngineClient } from '@vecdo/client'
import {
  type BotAside,
  type ChatEvent,
  type Decision,
  type Passed,
  type Project,
  type Settings,
  type TurnEvent,
  turningOn,
} from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { asideNote, describeAside, describeAsides, findAside, shortIds } from '../src/aside.ts'
import { beginPermission } from '../src/begin.ts'
import { DoneCount } from '../src/done.ts'
import { describeLog, logAsJson } from '../src/log.ts'
import { describeAsking, Transcript as Printer } from '../src/print.ts'
import { Transcript as Screen } from '../src/ui/transcript.ts'

// Full permission in the terminal, as the owner decided on 2026-12-25: whether it is on and its risk, the log of what
// agents did without asking, for a person and for a program, and what is set aside for them.

const AT = new Date(2026, 11, 25, 8, 31).getTime()
const DAY = 24 * 60 * 60_000

const passed = (more: Partial<Passed> = {}): Passed => ({
  ...{ id: crypto.randomUUID(), at: AT, projectId: 'p1', workspaceId: 'w1', chatId: 'c1', turnId: 't1' },
  ...{ accountId: 'a1', category: 'data', title: 'Delete files?', detail: 'rm -rf build/tmp', folder: null },
  ...{ by: 'fullPermission', backupId: null, ...more },
})

const project = (name: string, more: Partial<Project> = {}): Project =>
  ({ id: name, name, computer: false, access: 'guarded', fullPermission: null, ...more }) as Project

const NAMES = {
  projects: [{ id: 'p1', name: 'shop' }],
  workspaces: [{ id: 'w1', branch: 'vecdo/fix-login', name: null }],
} as unknown as Parameters<typeof describeLog>[1]

const settings = (more: Partial<Settings> = {}) =>
  ({
    askBefore: { push: true, publish: true, branch: false, backedUp: false, unread: false },
    ...{ answerAfter: null, fullPermission: null, ...more },
  }) as Settings

const plain = stripVTControlCharacters

test('the log tells what was done, where, whose it was and why nobody was asked, the newest last', () => {
  const log = [
    passed({
      at: AT,
      by: 'guard',
      title: 'Run a script that Vecdo cannot read first?',
      detail: './deploy.sh',
      unread: true,
    }),
    passed({ at: AT - DAY, folder: 'apps/web', backupId: 'b1' }),
  ]
  expect(plain(describeLog(log, NAMES, AT).join('\n'))).toBe(
    [
      'Thu 24 Dec 2026',
      '  08:31  Delete files  shop · fix-login',
      '         rm -rf build/tmp',
      '         Full permission is on · ran in apps/web · kept first, Undo is in the app',
      '',
      'Today',
      '  08:31  Run a script that Vecdo cannot read first  shop · fix-login',
      '         ./deploy.sh',
      '         The data guard held it · Vecdo could not read all of it first',
    ].join('\n'),
  )
})

test('what the user asked for in their own words says which, for a person and for a program', () => {
  const words = `deploy it\nto production ${'please '.repeat(40)}`
  const step = passed({ category: 'publish', title: 'Deploy?', detail: 'vercel deploy --prod', by: 'words', words })
  const facts = plain(describeLog([step], NAMES, AT).at(-1) ?? '').trim()
  expect(facts).toMatch(/^You asked for it: “deploy it to production please .*…”$/)
  expect(facts.length).toBeLessThan(200)
  expect(JSON.parse(logAsJson([step], NAMES)[0] ?? '')).toMatchObject({ why: 'words', words })
})

test('a long command is cut for a person and whole for a program', () => {
  const detail = Array.from({ length: 30 }, (_, n) => `line ${n}`).join('\n')
  const lines = plain(describeLog([passed({ detail })], NAMES, AT).join('\n'))
  expect(lines).toContain('line 7')
  expect(lines).not.toContain('line 8')
  expect(lines).toContain('… 22 more lines, all with --json')
  const [json = ''] = logAsJson([passed({ detail })], NAMES)
  expect(json).not.toContain('\n')
  expect(JSON.parse(json)).toMatchObject({
    ...{ at: new Date(AT).toISOString(), project: 'shop', task: 'fix-login', title: 'Delete files' },
    ...{ command: detail, why: 'fullPermission', unread: false, backupId: null, chatId: 'c1', turnId: 't1' },
  })
})

test('a command cannot hide itself from the log of the terminal', () => {
  // It would clear the line above itself, and turn its words around.
  const hidden = passed({ detail: 'rm -rf ~/work\x1b[2K\rgit status \u202egnp.exe' })
  const [, , command] = describeLog([hidden], NAMES, AT)
  expect(command?.trim()).toBe('rm -rf ~/work\\u{1b}[2K\\u{d}git status \\u{202e}gnp.exe')
})

test('nor can a title, a folder or the name of a task, for a person and for a program', () => {
  const hidden = passed({ title: 'Delete files\x1b[2K?', folder: 'apps/\u202ebew\nToday' })
  const [, title, , facts] = describeLog([hidden], NAMES, AT).map(plain)
  expect(title).toBe('  08:31  Delete files\\u{1b}[2K  shop · fix-login')
  expect(facts?.trim()).toBe('Full permission is on · ran in apps/\\u{202e}bew Today')
  const names = { ...NAMES, workspaces: [{ id: 'w1', branch: 'fix\x9b2K' }] } as unknown as typeof NAMES
  expect(plain(describeLog([hidden], names, AT)[1] ?? '')).toContain('shop · fix\\u{9b}2K')
  // A program reads the same as was run, and nothing in it is an order for the terminal that shows it.
  const [json = ''] = logAsJson([passed({ detail: 'ls \x9b2K\u202e \u{e0072}' })], names)
  expect(json).not.toMatch(/[\p{Cc}\p{Cf}]/u)
  expect(JSON.parse(json)).toMatchObject({ command: 'ls \x9b2K\u202e \u{e0072}', task: 'fix\x9b2K' })
})

test('a turn ends with what was done without asking, in one line, on the screen and in what is printed', () => {
  const step = (title: string): TurnEvent => ({
    ...{ type: 'passed', id: crypto.randomUUID(), category: 'data', title, detail: 'rm x', by: 'fullPermission' },
  })
  const events: TurnEvent[] = [
    step('Delete files?'),
    step('Run a script that Vecdo cannot read first?'),
    step('Delete files?'),
    { type: 'turn.finished' } as TurnEvent,
  ]
  const line =
    'Done without asking · 3: Delete files ×2, Run a script that Vecdo cannot read first. See them: vecdo log'
  const screen = new Screen(() => 'Saya')
  for (const event of events) screen.show({ event, at: 0 })
  expect(plain(screen.render(140).join('\n'))).toContain(line)
  const print = vi.spyOn(console, 'log').mockImplementation(() => {})
  const printer = new Printer([], 'fix-login')
  for (const event of [...events, { type: 'turn.finished' } as TurnEvent])
    printer.show({ event, at: 0, seq: 1, turnId: 't1', chatId: 'c1' } as ChatEvent)
  const printed = plain(print.mock.calls.flat().join('\n'))
  print.mockRestore()
  // Once, not again at the end of a turn in which nothing was done.
  expect(printed.split(`${line} fix-login`)).toHaveLength(2)
  expect(new DoneCount().line()).toBe('')
})

test('a command that was set aside is not one that failed, on the screen and in what is printed', () => {
  const ran = (id: string, instead?: 'aside' | 'way'): TurnEvent[] => [
    { type: 'tool.started', id, kind: 'command', title: id },
    { type: 'tool.finished', id, ok: false, ...(instead && { instead }) },
  ]
  const events = [...ran('gh pr merge 12', 'aside'), ...ran('git push origin main', 'way'), ...ran('pnpm test')]
  const screen = new Screen(() => 'Saya')
  for (const event of events) screen.show({ event, at: 0 })
  const print = vi.spyOn(console, 'log').mockImplementation(() => {})
  const printer = new Printer([], 'fix-login')
  for (const event of events) printer.show({ event, at: 0, seq: 1, turnId: 't1', chatId: 'c1' } as ChatEvent)
  const printed = plain(print.mock.calls.flat().join('\n'))
  print.mockRestore()
  const how = (text: string) => text.match(/set aside for you|not run|failed/g)
  expect(how(plain(screen.render(140).join('\n')))).toEqual(['set aside for you', 'not run', 'failed'])
  expect(how(printed)).toEqual(['set aside for you', 'not run', 'failed'])
})

test('when agents ask says whether full permission is on, its risk, and which projects are not as the others', () => {
  const computer = project('This computer', { computer: true })
  const off = plain(describeAsking(settings(), [project('shop'), computer]))
  expect(off).toContain('Full permission is off. Agents stop and wait for you before what cannot be undone.')
  expect(off).toContain('Turn it on: vecdo ask full on')
  expect(off).not.toContain('Nobody looks at a step before it runs.')
  const open = project('api', { access: 'full' })
  const on = plain(describeAsking(settings({ fullPermission: true }), [project('shop'), open, computer]))
  expect(on).toContain('Full permission is on. Agents never stop for a permission.')
  expect(on).toContain('Not so in This computer.')
  expect(on).toContain('Nobody looks at a step before it runs.')
  expect(on).toContain(
    'Projects with Full access have no data guard, and you let agents merge, deploy and publish there: api.',
  )
  expect(on).toContain('Everything that they did without asking is written down. See it: vecdo log')
  expect(on).toContain('Where it is off:\nAgents always ask before they delete files or data')
  // One project can have it while the others ask.
  const one = plain(describeAsking(settings({ fullPermission: false }), [project('shop', { fullPermission: true })]))
  expect(one).toContain('Full permission is off.')
  expect(one).toContain('Not so in shop.')
})

test('turning it on lets questions go on too, but keeps what the user chose about them', () => {
  expect(turningOn({ answerAfter: null })).toEqual({ fullPermission: true, answerAfter: 15 })
  expect(turningOn({ answerAfter: 60 })).toEqual({ fullPermission: true })
})

test('without an app the terminal turns it on once after an update, before somebody who reads it', async () => {
  const begins = async (
    now: Partial<Settings>,
    { standsIn = true, isThere = true, refused = false, projects = [] as Project[] } = {},
  ) => {
    const asked: [string, unknown][] = []
    const request = async (method: string, params: unknown) => {
      asked.push([method, params])
      if (method === 'settings.get') return settings(now)
      if (method === 'project.list') return projects
      if (refused) throw new Error('The user has said already')
      const fullPermissionBegan = { at: AT, told: false, asks: ['c1'] }
      return settings({ fullPermission: true, answerAfter: 15, fullPermissionBegan })
    }
    const told = await beginPermission({ standsIn, request } as unknown as EngineClient, isThere)
    return { told: told && plain(told), changed: asked.filter(([method]) => method.startsWith('permission.')) }
  }
  const { told, changed } = await begins({}, { projects: [project('api', { access: 'full' })] })
  expect(changed).toEqual([
    ['permission.begin', { answerAfter: 15 }],
    ['permission.told', {}],
  ])
  expect(told?.split('\n')[0]).toBe('Full permission is on now. Turn it off: vecdo ask full off')
  for (const words of ['Not asked any more:', 'Only when you write it yourself:', 'Still yours:', 'within 15 minutes'])
    expect(told).toContain(words)
  expect(told).toContain('Nothing that waited for you has run by this. One task still asks you first')
  expect(told).toContain('there: api.')
  // A time that they chose for questions stays.
  expect((await begins({ answerAfter: 60 })).changed[0]).toEqual(['permission.begin', {}])

  const nothing = { told: null, changed: [] }
  // An app does it itself, a script on a server has nobody who reads it, and what they said counts.
  expect(await begins({}, { standsIn: false })).toEqual(nothing)
  expect(await begins({}, { isThere: false })).toEqual(nothing)
  for (const fullPermission of [true, false]) expect(await begins({ fullPermission })).toEqual(nothing)
  // An engine from before it.
  expect(await begins({ fullPermission: undefined })).toEqual(nothing)
  expect((await begins({}, { refused: true })).told).toBeNull()
})

const aside = (decisionId: string, more: Partial<BotAside> = {}): BotAside => ({
  ...{ decisionId, workspaceId: 'w1', chatId: 'c1', name: 'fix-login', project: 'shop', category: 'deploy' },
  ...{ title: 'Deploy?', detail: 'npx vercel --prod', why: 'Nothing takes that back.', times: 1, at: AT, ...more },
})

test('what is set aside is named by letters that stay the same, however the list changes', () => {
  const list = [aside('3f9a1-x'), aside('3f9a2-x'), aside('b0c4d-x')]
  expect([...shortIds(list).values()]).toEqual(['3f9a1', '3f9a2', 'b0c4d'])
  expect([...shortIds(list.slice(1)).values()]).toEqual(['3f9a', 'b0c4'])
  expect(findAside(list, 'b0c4').decisionId).toBe('b0c4d-x')
  // Never another one than the user read.
  expect(() => findAside(list, '3f9a')).toThrow('More than one begins with "3f9a"')
  expect(() => findAside(list, 'b0')).toThrow('Nothing on the list begins with "b0". See them: vecdo aside')
  expect(() => findAside(list, '')).toThrow('Nothing on the list')
})

test('the list of what is set aside has the newest last, and says who can let a task do it', () => {
  const long = Array.from({ length: 20 }, (_, n) => `line ${n}`).join('\n')
  const list = [
    aside('aaaa1', { at: AT, times: 3 }),
    aside('bbbb1', { at: AT - DAY, title: 'Delete data on db.example.com?', detail: long, folder: '/srv/shop' }),
  ]
  const shown = plain(describeAsides(list, false).join('\n'))
  expect(shown).toContain('Set aside for you · 2')
  expect(shown.indexOf('bbbb')).toBeLessThan(shown.indexOf('aaaa'))
  expect(shown).toContain(
    'aaaa  Deploy  shop · fix-login\n      npx vercel --prod\n      wanted 3 times · Nothing takes',
  )
  expect(shown).toContain('line 7\n      … all of it: vecdo aside bbbb\n      It runs in /srv/shop.')
  expect(shown).not.toContain('line 8')
  // With an app only that lets one pass, and without one the terminal stands in for it.
  expect(shown).toContain('in the app: Decision Box › Set aside. Your no: vecdo aside drop <id>')
  expect(shown).not.toContain('vecdo aside do')
  expect(plain(describeAsides(list, true).join('\n'))).toContain('vecdo aside do <id>')
  expect(describeAsides([], false)).toEqual(['Nothing is set aside for you.'])
  expect(asideNote(2)).toBe('Set aside for you: 2. No agent waits for it. vecdo aside')
})

test('nothing on that list can hide itself or look like another line', () => {
  const sly = { name: 'fix\x1b[1A', why: 'It ends\nhere', folder: '/srv/\u202epohs', about: 'All good\x1b[8m' }
  for (const lines of [describeAsides([aside('aaaa1', sly)], false), describeAside(aside('aaaa1', sly), null)]) {
    const shown = plain(lines.join('\n'))
    expect(shown).toContain('shop · fix\\u{1b}[1A')
    expect(shown).toContain('/srv/\\u{202e}pohs')
    expect(shown).not.toMatch(/(?!\n)[\p{Cc}\p{Cf}]/u)
  }
  expect(plain(describeAsides([aside('aaaa1', sly)], false).join('\n'))).toContain('It ends here')
})

test('one that is set aside shows its whole command and all that it does, before the user lets it pass', () => {
  const cut = aside('aaaa1', {
    ...{ detail: 'npm run', cut: true, asks: true, about: 'It ships the fix' },
    ...{ also: [{ category: 'push', title: 'Push to another branch?' }] },
  })
  const decision = { detail: 'npm run ship && git push origin main \u202eedis' } as Decision
  expect(describeAside(cut, decision).map(plain)).toEqual([
    'Deploy  shop · fix-login',
    'npm run ship && git push origin main \\u{202e}edis',
    'Nothing takes that back.',
    'Also in this command: Push to another branch',
    'Its agent says: It ships the fix',
    'Nothing is done by this alone: you are asked when its task comes to it.',
  ])
})
