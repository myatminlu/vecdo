import type { Automation, AutomationRun, Chat } from '@vecdo/protocol'
import { describe, expect, it } from 'vitest'
import {
  dayWords,
  nextWords,
  parseTime,
  runState,
  runsByDay,
  runTime,
  toggleDay,
} from '../src/renderer/automations/plan.ts'

// Wednesday, December 9, 2026, in the time of this computer.
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime()
const NOW = at(9, 9, 20)

const automation: Automation = {
  ...{ id: crypto.randomUUID(), projectId: crypto.randomUUID(), name: 'Dependency check', prompt: 'Check.' },
  ...{ schedule: { days: [1, 2, 3, 4, 5], times: ['09:00'] }, from: null, branch: null, repositories: [] },
  ...{ accountId: crypto.randomUUID(), model: 'opus', effort: null, on: true, stopped: null },
  ...{ since: at(1, 0), createdAt: at(1, 0), lastRun: null },
}
const run = (fields: Partial<AutomationRun>): AutomationRun => ({
  ...{ id: crypto.randomUUID(), automationId: automation.id, dueAt: at(9, 9), status: 'started', reason: null },
  ...{ workspaceId: crypto.randomUUID(), chatId: crypto.randomUUID(), createdAt: at(9, 9) },
  ...fields,
})
const chatOf = (one: AutomationRun, status: Chat['status']): Chat => ({
  ...{ id: one.chatId ?? '', workspaceId: one.workspaceId ?? '', title: 'Dependency check', createdAt: one.createdAt },
  ...{ lastTurn: null, lastSeq: 1, status, waitingFor: null, updatedAt: one.createdAt, context: null, continues: null },
})

describe('the page of automations', () => {
  it('says when each runs next, and that one that is off does not', () => {
    expect(nextWords(automation, NOW)).toBe('Next: tomorrow 9:00 am')
    expect(nextWords(automation, at(9, 8))).toBe('Next: today 9:00 am')
    // Friday after nine: Monday.
    expect(nextWords(automation, at(11, 10))).toBe('Next: Mon, Dec 14 9:00 am')
    expect(nextWords({ ...automation, on: false }, NOW)).toBe('Off')
    expect(dayWords(at(10, 9), NOW)).toBe('tomorrow')
  })

  it('says how a run went, from its task, and why a time started nothing', () => {
    const waiting = run({})
    expect(runState(waiting, [chatOf(waiting, 'waiting')])).toEqual({ state: 'waiting', words: 'Waits for you' })
    expect(runState(waiting, [chatOf(waiting, 'finished')])).toEqual({ state: 'finished', words: 'Done' })
    expect(runState(waiting, [])).toEqual({ state: 'stopped', words: 'Its task was deleted' })
    const skipped = run({ status: 'skipped', reason: 'The run before still waited for you.', chatId: null })
    expect(runState(skipped, [])).toEqual({ state: 'skipped', words: 'Skipped: the run before still waited for you' })
    const failed = run({ status: 'failed', reason: 'Main was removed.', chatId: null })
    expect(runState(failed, [])).toEqual({ state: 'failed', words: 'Could not start: main was removed' })
  })

  it('shows when a run started late, because the computer slept, and a run that the user started', () => {
    expect(runTime(run({}))).toBe('9:00 am')
    expect(runTime(run({ createdAt: at(9, 10, 42) }))).toBe('9:00 am, ran 10:42 am')
    expect(runTime(run({ dueAt: null, createdAt: at(9, 14, 5) }))).toBe('2:05 pm, run now')
  })

  it('lists the runs by day, the newest first', () => {
    const today = { ...run({}), automation }
    const yesterday = { ...run({ dueAt: at(8, 9), createdAt: at(8, 9) }), automation }
    const days = runsByDay([yesterday, today], NOW)
    expect(days.map(({ day, runs }) => [day, runs.length])).toEqual([
      ['Today', 1],
      ['Yesterday', 1],
    ])
  })
})

describe('the editor of an automation', () => {
  it('reads the times people type', () => {
    expect(parseTime('9')).toBe('09:00')
    expect(parseTime('9:30')).toBe('09:30')
    expect(parseTime('9am')).toBe('09:00')
    expect(parseTime('6:30 pm')).toBe('18:30')
    expect(parseTime('12 am')).toBe('00:00')
    expect(parseTime('12pm')).toBe('12:00')
    expect(parseTime('18:00')).toBe('18:00')
    expect(parseTime('25:00')).toBeNull()
    expect(parseTime('13pm')).toBeNull()
    expect(parseTime('soon')).toBeNull()
  })

  it('keeps at least one day', () => {
    expect(toggleDay([1, 2, 3, 4, 5], 6)).toEqual([1, 2, 3, 4, 5, 6])
    expect(toggleDay([1, 2], 2)).toEqual([1])
    expect(toggleDay([1], 1)).toEqual([1])
  })
})
