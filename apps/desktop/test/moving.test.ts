import type { Account, AccountInfo, Chat, Settings, Turn, Workspace } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import type { Member } from '../src/renderer/shell/lead.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { differs, goesOnWith, limitMove } from '../src/renderer/task/moving.ts'

// When a limit stops a chat and the tasks it split off, all of them can go on with another account at once.

const NOW = Date.now()

const account = (label: string, family: Account['family'], used: number | null, fields: Partial<Account> = {}) => {
  const model = { id: `${family}-model`, name: family, isDefault: true, efforts: [], defaultEffort: null }
  const week = { period: 'week', model: null, usedPercent: used, resetsAt: NOW + 86_400_000, minutes: 10_080 }
  const info = {
    ...{ signedIn: true, email: null, plan: null, models: [model], limits: used === null ? [] : [week] },
    limitsAt: used === null ? null : NOW,
  } as unknown as AccountInfo
  const base = { id: crypto.randomUUID(), kind: 'login', family, label, info, checkedAt: NOW, pause: null }
  return { ...base, removedAt: null, ...fields } as unknown as Account
}

const task = (title: string, by: Account, reason: 'limit' | 'other' | null): Task => {
  const failure = reason && { reason, message: '' }
  const lastTurn = {
    accountId: by.id,
    model: 'claude-fast',
    effort: 'high',
    status: reason ? 'failed' : 'finished',
    failure,
  } as unknown as Turn
  const id = crypto.randomUUID()
  return {
    workspace: { id, name: title, archivedAt: null } as unknown as Workspace,
    chat: { id: crypto.randomUUID(), workspaceId: id, title, lastTurn, status: 'finished' } as unknown as Chat,
  }
}

const settings = { defaults: {}, splitDefaults: {} } as unknown as Settings
const members = (...tasks: Task[]): Member[] =>
  tasks.map((one, index) => ({ task: one, number: index + 1 }) as unknown as Member)

test('what a limit stopped moves together, and what finished or failed in another way stays', () => {
  const saya = account('Saya', 'claude', 100)
  const codex = account('Codex Work', 'codex', 20)
  const main = task('Add login', saya, 'limit')
  const tests = task('Write the tests', saya, 'limit')
  const others = [task('Docs', saya, null), tests, task('Broken', saya, 'other')]
  const move = limitMove(main, members(...others), [saya, codex], settings)
  expect(move?.stopped.map(({ name }) => name)).toEqual(['This chat', '2 · Write the tests'])
  expect(move?.stopped.map(({ account: by }) => by?.label)).toEqual(['Saya', 'Saya'])
  expect(move?.to.map(({ account: to, model }) => [to.label, model])).toEqual([['Codex Work', 'codex-model']])
  // Nobody asks the user to go on with what they stopped since then.
  const ended = { ...main, chat: { ...main.chat, enough: { at: NOW, left: [] } } }
  expect(limitMove(ended, members(...others), [saya, codex], settings)?.stopped.map(({ name }) => name)).toEqual([
    '2 · Write the tests',
  ])
})

test('the same agent comes first, then who has the most left; used up, unknown, paused and keys are not offered', () => {
  const saya = account('Saya', 'claude', 100)
  const all = [
    saya,
    account('Codex Work', 'codex', 20),
    account('Gravity', 'antigravity', 5),
    account('Personal', 'claude', 80),
    account('Unknown', 'codex', null),
    account('Paused', 'claude', 0, { pause: { from: NOW - 1, until: null } }),
    account('Key', 'claude', 0, { kind: 'key' }),
  ]
  const move = limitMove(task('Add login', saya, 'limit'), [], all, settings)
  expect(move?.to.map(({ account: to }) => to.label)).toEqual(['Personal', 'Gravity', 'Codex Work'])
  expect(limitMove(task('Add login', saya, 'limit'), [], [saya], settings)).toBeNull()
  expect(limitMove(task('Add login', saya, null), [], all, settings)).toBeNull()
})

test('another account, model or effort than the one at work can be switched to', () => {
  const saya = account('Saya', 'claude', 10)
  const working = { account: saya, model: 'claude-model', effort: null }
  const same = { accountId: saya.id, model: 'claude-model', effort: null }
  expect(differs(same, working)).toBe(false)
  expect(differs({ ...same, effort: 'high' }, working)).toBe(true)
  expect(differs({ ...same, accountId: 'other' }, working)).toBe(true)
  expect(differs(same, null)).toBe(false)
})

test('a chat keeps its own model and effort on the same agent, and takes the default of another one', () => {
  const saya = account('Saya', 'claude', 100)
  const personal = account('Personal', 'claude', 10)
  const models = [...(personal.info?.models ?? []), { id: 'claude-fast', name: 'Fast', isDefault: false }]
  const both = { ...personal, info: { ...personal.info, models } } as unknown as Account
  const [stopped] = limitMove(task('Add login', saya, 'limit'), [], [saya, both], settings)?.stopped ?? []
  if (!stopped) throw new Error('Nothing stopped')
  expect(goesOnWith(stopped, both, settings)).toEqual({ model: 'claude-fast', effort: 'high' })
  expect(goesOnWith(stopped, account('Codex Work', 'codex', 10), settings)?.model).toBe('codex-model')
})
