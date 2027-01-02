import { type Automation, type AutomationRun, type Chat, type Project, triggerWords } from '@vecdo/protocol'
import { describe, expect, it } from 'vitest'
import {
  canUse,
  computerOf,
  dayWords,
  decidedLines,
  EVENT_CHIPS,
  formOf,
  GITHUB_FIRST,
  hasConnection,
  newsWords,
  nextWords,
  parseTime,
  RECIPES,
  runState,
  runsByDay,
  runsWith,
  runTime,
  serverFor,
  toggleDay,
} from '../src/renderer/automations/plan.ts'
import { stands } from './states.ts'

// Wednesday, December 9, 2026, in the time of this computer.
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime()
const NOW = at(9, 9, 20)

const automation: Automation = {
  ...{ id: crypto.randomUUID(), projectId: crypto.randomUUID(), name: 'Dependency check', prompt: 'Check.' },
  ...{ schedule: { days: [1, 2, 3, 4, 5], times: ['09:00'] }, trigger: { kind: 'schedule' }, mode: 'ask' },
  ...{ from: null, branch: null, repositories: [] },
  ...{ accountId: crypto.randomUUID(), model: 'opus', effort: null, on: true, stopped: null },
  ...{ since: at(1, 0), createdAt: at(1, 0), lastRun: null },
}
const run = (fields: Partial<AutomationRun>): AutomationRun => ({
  ...{ id: crypto.randomUUID(), automationId: automation.id, dueAt: at(9, 9), status: 'started', reason: null },
  ...{ nothing: false, news: [] },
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

  it('says why one starts nothing by itself while it is on, and never when it runs next then', () => {
    const watching = { ...automation, trigger: GITHUB_FIRST }
    const paused = (from: number, until: number | null) => ({ held: false, account: { pause: { from, until } } })
    const pausedNow = paused(at(9, 8), null)
    for (const one of [automation, watching]) {
      expect(nextWords(one, NOW, { held: true, account: { pause: null } })).toBe('Held while everything is paused')
      expect(nextWords(one, NOW, { held: false, account: null })).toBe('Its account is gone')
      expect(nextWords(one, NOW, pausedNow)).toBe('Its account is paused')
      expect(nextWords({ ...one, on: false }, NOW, { held: true, account: null })).toBe('Off')
    }
    // The pause is over before its next time, or begins before that.
    expect(nextWords(automation, NOW, paused(at(9, 8), at(10, 8)))).toBe('Next: tomorrow 9:00 am')
    expect(nextWords(automation, NOW, paused(at(10, 8), null))).toBe('Its account is paused')
    // Vecdo cannot look, like without the internet.
    expect(nextWords({ ...watching, blindSince: at(9, 7, 30) }, NOW)).toBe('Could not look since 7:30 am')
    const others = { pause: { all: null }, allAccounts: [] }
    expect(runsWith(automation, others)).toEqual({ held: false, account: null })
  })

  it('says how a run went, from its task, and why a time started nothing', () => {
    const waiting = run({})
    expect(runState(waiting, [chatOf(waiting, 'waiting')])).toEqual({ state: 'needs', words: 'Needs you now' })
    expect(runState(waiting, [chatOf(waiting, 'finished')])).toEqual({ state: 'done', words: 'Done' })
    // That its turn has ended says nothing yet: it is done once nothing in it is open.
    const pull = stands('watches', { waitsFor: 'pull', what: '#12 is not merged yet' })
    expect(runState(waiting, [{ ...chatOf(waiting, 'finished'), state: pull }])).toEqual({
      ...{ state: 'watches', words: 'Watching' },
    })
    expect(runState(waiting, [])).toEqual({ state: 'stopped', words: 'Its task was deleted' })
    const skipped = run({ status: 'skipped', reason: 'The run before still waited for you.', chatId: null })
    expect(runState(skipped, [])).toEqual({ state: 'skipped', words: 'Skipped: the run before still waited for you' })
    const failed = run({ status: 'failed', reason: 'Main was removed.', chatId: null })
    expect(runState(failed, [])).toEqual({ state: 'problem', words: 'Could not start: main was removed' })
    // Its agent found nothing new, and Vecdo put its task away.
    const quiet = run({ nothing: true })
    expect(runState(quiet, [chatOf(quiet, 'finished')])).toEqual({ state: 'done', words: 'Nothing new' })
  })

  it('shows when a run started late, because the computer slept, and a run that the user started', () => {
    expect(runTime(run({}))).toBe('9:00 am')
    expect(runTime(run({ createdAt: at(9, 10, 42) }))).toBe('9:00 am, ran 10:42 am')
    expect(runTime(run({ dueAt: null, createdAt: at(9, 14, 5) }))).toBe('2:05 pm, run now')
  })

  it('says what an automation that waits for something does, and what started a run', () => {
    const watching = { ...automation, trigger: GITHUB_FIRST }
    expect(nextWords(watching, NOW)).toBe('Looks every 15 minutes')
    expect(triggerWords(watching.trigger, watching.schedule)).toBe('When a check fails on the main branch in GitHub')
    expect(
      triggerWords({ kind: 'github', event: 'issueLabeled', branch: null, label: 'vecdo' }, automation.schedule),
    ).toBe('When an issue gets the label "vecdo" in GitHub')
    expect(triggerWords({ kind: 'folder', path: '/Users/me/Invoices' }, automation.schedule)).toBe(
      'When files change in Invoices',
    )
    expect(newsWords([{ title: 'CI failed on main: Sign in breaks' }])).toBe('CI failed on main: Sign in breaks')
    expect(newsWords([{ title: '#9 Dark mode' }, { title: '#8 Typo' }, { title: '#7 Menu' }])).toBe(
      '#9 Dark mode and 2 more',
    )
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

describe('recipes and This computer', () => {
  const project = (fields: Partial<Project>): Project => ({
    ...{ id: crypto.randomUUID(), name: 'shop-web', path: '/Users/me/shop-web', git: true, branch: 'main' },
    ...{ usedAt: at(9, 8), createdAt: at(1, 0), repositories: [], hiddenAt: null, access: 'guarded', computer: false },
    ...fields,
  })
  const shop = project({})
  const notes = project({ name: 'Notes', path: '/Users/me/Notes', git: false, usedAt: at(9, 9) })
  const computer = project({ name: 'This computer', path: '/Users/me/vecdo/computer', git: false, computer: true })

  it('fills in a new automation: one without code in This computer, made when it is saved, one with code where git is', () => {
    const inbox = RECIPES.findIndex(({ name }) => name === 'Inbox to zero')
    expect(formOf(null, inbox, [shop, notes])).toMatchObject({
      ...{ name: 'Inbox to zero', days: [1, 2, 3, 4, 5], times: ['08:00'], mode: 'ask' },
      ...{ projectId: null, computer: true },
    })
    expect(formOf(null, inbox, [shop, notes, computer])).toMatchObject({ projectId: computer.id, computer: false })
    // Notes has no git, so the one that changes code goes to the folder with git that was used last.
    const dependencies = RECIPES.findIndex(({ name }) => name === 'Dependencies and security')
    expect(formOf(null, dependencies, [shop, notes])).toMatchObject({ mode: 'code', projectId: shop.id })
    expect(formOf(null, null, [shop, notes])).toMatchObject({ mode: 'ask', projectId: notes.id, computer: false })
  })

  it('finds This computer, and says which connections a recipe still needs', () => {
    expect(computerOf([shop, notes, computer])?.id).toBe(computer.id)
    expect(computerOf([shop, { ...notes, name: 'This computer' }])).toBeNull()
    expect(hasConnection('GitHub', [])).toBe(true)
    expect(hasConnection('Gmail', [{ name: 'google-gmail' }])).toBe(true)
    expect(hasConnection('Linear', [{ name: 'google-gmail' }])).toBe(false)
    // Each one that starts when something happens waits for the watchers, and each has a prompt.
    // Those of Gmail and Calendar come with the sign-in of Google.
    expect(RECIPES.filter((recipe) => !canUse(recipe)).map(({ name }) => name)).toEqual([
      'Bug report by email',
      'Before each meeting',
    ])
    for (const recipe of RECIPES) expect(recipe.prompt.length).toBeGreaterThan(20)
  })

  it('finds the MCP server of a service by its name, and says what it waits for', () => {
    const servers = [
      { id: 'a', name: 'notes' },
      { id: 'b', name: 'Sentry MCP' },
      { id: 'c', name: 'google-gmail' },
    ]
    expect(serverFor('sentryNewIssue', servers)).toBe('b')
    expect(serverFor('gmailNewMail', servers)).toBe('c')
    expect(serverFor('linearAssigned', servers)).toBe('')
    const sentry = RECIPES.findIndex(({ name }) => name === 'Fix new Sentry errors')
    expect(formOf(null, sentry, [shop], servers).trigger).toEqual({
      ...{ kind: 'service', serverId: 'b', event: 'sentryNewIssue', where: null },
    })
    const trigger = { kind: 'service' as const, serverId: 'b', event: 'sentryNewIssue' as const, where: 'acme/shop' }
    expect(triggerWords(trigger, automation.schedule)).toBe('When Sentry has a new error in acme/shop')
    expect(triggerWords({ ...trigger, event: 'linearLabeled', where: 'bug' }, automation.schedule)).toBe(
      'When an issue of Linear gets the label "bug"',
    )
    expect(EVENT_CHIPS.calendarSoon).toBe('an event starts in 30 minutes')
  })

  it('shows what the user decided in the runs, the newest first', () => {
    const page = [
      '# What the user has decided',
      '',
      'Newest last. The newer one counts when two contradict each other.',
      '',
      '- Dec 9, 09:12, Inbox to zero dec 9: **Which mail is a bug?** Only reports',
      '- Dec 10, 08:03, Inbox to zero dec 10: **Reply to Ko Aung?** Not yet',
    ].join('\n')
    expect(decidedLines(page)).toEqual([
      'Dec 10, 08:03, Inbox to zero dec 10: Reply to Ko Aung? Not yet',
      'Dec 9, 09:12, Inbox to zero dec 9: Which mail is a bug? Only reports',
    ])
    expect(decidedLines('# What the user has decided\n\nNothing yet.')).toEqual([])
  })
})
