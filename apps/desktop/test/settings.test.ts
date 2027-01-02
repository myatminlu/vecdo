import {
  type Account,
  type Chat,
  DECIDER_DEFAULTS,
  type FoundMcpServer,
  type McpLogin,
  type McpServer,
  type Settings,
  type Skill,
  WITHOUT_METRICS,
  WITHOUT_TELEMETRY,
} from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  ANSWER_AFTER,
  accountsOf,
  agentTabs,
  answerAfterLabel,
  defaultLabel,
  detailsOf,
  directStatus,
  effortLabel,
  findSkill,
  foundDetail,
  hasSignIn,
  headerOf,
  headingNote,
  missingLogins,
  modelsOf,
  reviewerChoices,
  reviewerLabel,
  secondLine,
  serverStatus,
  shortPath,
  signInProblem,
  signInText,
  skillFits,
  skillGroups,
  skillSource,
  splitCommand,
  startsHere,
  statusOf,
  telemetryRow,
  toolName,
  toolsNote,
  withoutDefault,
  workingOn,
} from '../src/renderer/settings/plan.ts'

const model = (id: string, name: string, isDefault = false) => ({
  id,
  name,
  isDefault,
  efforts: ['low' as const, 'high' as const],
  defaultEffort: null,
})

/** What a check of a signed-in login says. */
const INFO = {
  signedIn: true,
  email: 'work@example.com',
  plan: 'Max',
  models: [model('opus', 'Opus 5.5', true)],
  limits: [],
} satisfies Account['info']

const account = (fields: Partial<Account>): Account => ({
  ...{ id: crypto.randomUUID(), family: 'claude', label: 'Work', home: null, kind: 'login', budget: null, spent: 0 },
  ...{ keyHint: null, createdAt: 0, checkedAt: 0, removedAt: null },
  info: INFO,
  ...fields,
})

const settings = (fields: Partial<Settings> = {}): Settings => ({
  ...{ autoSwitch: false, review: false, reviewer: null, cliPaths: {} },
  ...{ goOnAtReset: true, goOnAfterRestart: true, keepAwake: true, learnPreferences: true, skillsOff: [] },
  ...{ askBefore: { push: true, publish: true, branch: false }, answerAfter: null },
  ...{ lastUsed: {}, modelOrder: [], menuModels: [], defaults: {}, splitDefaults: {}, decider: DECIDER_DEFAULTS },
  ...fields,
})

test('the tabs are the agents of the design and the keys; Echo only shows with an account', () => {
  expect(agentTabs([account({})])).toEqual(['claude', 'codex', 'antigravity', 'keys'])
  expect(agentTabs([account({ family: 'echo' })])).toEqual(['claude', 'codex', 'antigravity', 'echo', 'keys'])
  const key = account({ kind: 'key', label: 'Main', budget: 50, keyHint: '7Qx2' })
  const logins = [account({}), account({ label: 'Off', info: { ...INFO, signedIn: false } }), key]
  expect(accountsOf(logins, 'claude').map(({ label }) => label)).toEqual(['Work', 'Off'])
  expect(accountsOf(logins, 'keys')).toEqual([key])
  expect(headingNote(accountsOf(logins, 'claude'), 'claude')).toBe('1 signed in')
  expect(headingNote([key], 'keys')).toBe('1 saved')
})

test('an account says if it is connected, and its email or the end of its key', () => {
  expect(statusOf(account({}))).toEqual({ text: 'Connected', connected: true })
  expect(statusOf(account({ info: null }))).toEqual({ text: 'Not checked yet', connected: false })
  expect(statusOf(account({ info: { ...INFO, signedIn: false } })).text).toBe('Not signed in')
  expect(secondLine(account({}))).toBe('work@example.com')
  expect(secondLine(account({ kind: 'key', keyHint: '7Qx2' }))).toBe('Claude API, ends in 7Qx2')
  expect(secondLine(account({ kind: 'key' }))).toBe('Claude API')
  const signedOut = { ...INFO, signedIn: false, email: null }
  expect(secondLine(account({ info: signedOut }))).toBe('Sign in again to use it')
  // Antigravity with a folder of its own, as on Windows: a sign-in of Vecdo's own, apart from the user's agy.
  const antigravity = { family: 'antigravity', home: 'C:\\Users\\me\\vecdo\\accounts\\a', info: signedOut } as const
  expect(secondLine(account(antigravity))).toBe('Sign in once in Vecdo, which keeps its own Antigravity sign-in here')
  expect(secondLine(account({ ...antigravity, home: null }))).toBe('Sign in again to use it')
})

test('new tasks can start on every login that is signed in, never on a key, and an older engine offers it for none', () => {
  const [work, other] = [account({}), account({})]
  const set = settings({ startsOn: work.id })
  expect([work, other].map((each) => startsHere(set, each))).toEqual([true, false])
  expect(startsHere(settings({ startsOn: null }), work)).toBe(false)
  const signedOut = { ...INFO, signedIn: false }
  expect(startsHere(set, account({ info: signedOut }))).toBeNull()
  // One that is set can be taken back, also while it is signed out.
  expect(startsHere(set, { ...work, info: signedOut })).toBe(true)
  expect(startsHere(set, account({ kind: 'key', budget: 50 }))).toBeNull()
  expect(startsHere(settings(), work)).toBeNull()
  expect(startsHere(null, work)).toBeNull()
})

test('the details of an account: how it signs in, its folder, its models and its tasks', () => {
  const work = account({ home: '/Users/me/vecdo/accounts/claude-work' })
  const chat = (title: string, status: Chat['status']) =>
    ({ title, status, lastTurn: { accountId: work.id } }) as unknown as Chat
  const chats = [
    chat('Upgrade Next.js', 'running'),
    chat('Coupon codes at checkout', 'waiting'),
    chat('Old', 'finished'),
  ]
  expect(workingOn(work, chats)).toBe('Upgrade Next.js and Coupon codes at checkout')
  expect(workingOn(account({}), chats)).toBe('Nothing now')
  expect(detailsOf(work, chats, { macOS: true, home: '/Users/me' })).toEqual([
    { label: 'Signs in with', value: 'Claude Code, in your browser' },
    { label: 'Its own folder', value: '~/vecdo/accounts/claude-work', code: true },
    { label: 'Models', value: '1 with this plan' },
    { label: 'Working on', value: 'Upgrade Next.js and Coupon codes at checkout' },
  ])
  const key = account({ kind: 'key', budget: 50, spent: 12.346 })
  const now = new Date(2026, 11, 30, 10, 0).getTime()
  expect(detailsOf(key, [], { macOS: true, home: null }, now)).toEqual([
    { label: 'Runs with', value: 'Claude Code' },
    { label: 'Kept in', value: 'The Keychain on this Mac' },
    { label: 'Spent this month', value: '$12.35 of $50. It starts again on 1 January' },
    { label: 'Monthly budget', value: '$50', budget: true },
    { label: 'Working on', value: 'Nothing now' },
  ])
  // One that an older version of Vecdo saved without a budget: it asks as before.
  const none = detailsOf({ ...key, budget: null }, [], { macOS: true, home: null }, now)
  expect(none.map(({ label, value }) => `${label}: ${value}`)).toEqual([
    'Runs with: Claude Code',
    'Kept in: The Keychain on this Mac',
    'Spent this month: $12.35',
    'Monthly budget: None: each task asks before it spends',
    'Working on: Nothing now',
  ])
  expect(shortPath('/Users/me/.local/bin/claude', '/Users/me/')).toBe('~/.local/bin/claude')
  expect(shortPath('/Users/meg/x', '/Users/me')).toBe('/Users/meg/x')
  expect(shortPath('/opt/claude', null)).toBe('/opt/claude')
})

test('"Model for new tasks" shows what is chosen, or that the CLI chooses', () => {
  const accounts = [
    account({}),
    account({
      info: { ...INFO, models: [model('sonnet', 'Sonnet 5.5'), model('opus', 'Opus 5.5', true)] },
    }),
    account({ family: 'codex', info: { ...INFO, models: [model('gpt', 'GPT')] } }),
  ]
  expect(modelsOf(accounts, 'claude').map(({ name }) => name)).toEqual(['Opus 5.5', 'Sonnet 5.5'])
  const models = modelsOf(accounts, 'claude')
  expect(defaultLabel(settings(), 'claude', models, true)).toBe('Claude default')
  const chosen = settings({
    defaults: { claude: { model: 'opus', effort: 'high' }, codex: { model: 'gpt', effort: null } },
  })
  expect(defaultLabel(chosen, 'claude', models, true)).toBe('Opus 5.5, high')
  expect(defaultLabel(chosen, 'claude', models, false)).toBe('Opus 5.5')
  expect(effortLabel(chosen, 'claude')).toBe('High')
  expect(effortLabel(chosen, 'codex')).toBe('Model default')
  expect(withoutDefault(chosen, 'claude')).toEqual({ codex: { model: 'gpt', effort: null } })
})

test('the switch for the telemetry of Claude Code says what goes with it, and never that what is off already is sent', () => {
  // An older engine turns nothing off, so there is no switch that would do nothing.
  expect(telemetryRow(settings(), null)).toBeNull()

  const on = settings({ claudeTelemetry: true })
  const off = settings({ claudeTelemetry: false })
  const plain = telemetryRow(on, null)
  expect(plain).toMatchObject({ on: true, fixed: false })
  expect(plain?.detail).toMatch(/^Claude Code sends them to Anthropic by itself\. Off, it also loses older models/)
  // It does not read as if nothing went to Anthropic any more, and says from when a change counts.
  expect(plain?.detail).toContain('Your messages and the code that it reads go to Anthropic either way.')
  expect(plain?.detail).toContain('from its next turn')
  const without = telemetryRow(off, null)
  expect(without).toMatchObject({ on: false, fixed: false })
  expect(without?.detail).toMatch(/^Claude Code sends none of them to Anthropic\. Off, it also loses older models/)
  expect(without?.detail).toContain('Your messages and the code that it reads go to Anthropic either way.')

  const started = (metrics: string | null, errors: string | null) => ({ telemetryOff: { metrics, errors } })
  const both = started('DO_NOT_TRACK', 'DISABLE_ERROR_REPORTING')
  for (const set of [on, off]) expect(telemetryRow(set, both)).toMatchObject({ on: false, fixed: true })
  expect(telemetryRow(on, both)?.detail).toContain('Vecdo was started with DO_NOT_TRACK and DISABLE_ERROR_REPORTING')
  // One of them alone: the switch still turns off the other.
  const some = telemetryRow(on, started('DISABLE_TELEMETRY', null))
  expect(some).toMatchObject({ on: true, fixed: false })
  expect(some?.detail).toMatch(/^Now only error reports, because Vecdo was started with DISABLE_TELEMETRY\. So it /)
  // What goes with the metrics is gone already, so it does not say that the switch takes it.
  expect(some?.detail).toContain(WITHOUT_METRICS)
  const metrics = telemetryRow(on, started(null, 'DISABLE_ERROR_REPORTING'))
  expect(metrics?.detail).toMatch(/^Now only usage metrics, /)
  expect(metrics?.detail).toContain(WITHOUT_TELEMETRY)
  // Off, nothing is sent, so it does not say that a part of it still is.
  expect(telemetryRow(off, started('DISABLE_TELEMETRY', null))?.detail).toBe(without?.detail)
})

test('"Who reviews" shows the agent that did the work, or an account and its model; only logins can review', () => {
  const work = account({ family: 'codex', label: 'Work', info: { ...INFO, models: [model('gpt', 'GPT-5.5', true)] } })
  const key = account({ kind: 'key', label: 'Key' })
  const off = account({ label: 'Off', info: { ...INFO, signedIn: false } })
  const accounts = [account({ label: 'Main' }), work, key, off]
  expect(reviewerLabel(settings(), accounts)).toBe('The agent that did the work')
  expect(reviewerLabel(settings({ reviewer: { accountId: work.id, model: 'gpt' } }), accounts)).toBe(
    'Codex Work, GPT-5.5',
  )
  expect(reviewerLabel(settings({ reviewer: { accountId: 'gone', model: 'gpt' } }), accounts)).toBe(
    'An account that was removed',
  )
  // Not the key, which costs money, nor the login that is signed out.
  expect(reviewerChoices(accounts).map(({ account, models }) => [account.label, models.length])).toEqual([
    ['Main', 1],
    ['Work', 1],
  ])
})

test('a question waits for the user, or a number of minutes', () => {
  expect(ANSWER_AFTER.map(answerAfterLabel)).toEqual(['Never', '5 minutes', '15 minutes', '30 minutes', '60 minutes'])
  expect(answerAfterLabel(1)).toBe('1 minute')
})

test('a command line splits like in a shell, and a header into its name and value', () => {
  expect(splitCommand(' npx -y  chrome-devtools-mcp@latest ')).toEqual(['npx', '-y', 'chrome-devtools-mcp@latest'])
  expect(splitCommand(`node "my server.js" --name 'a b' ""`)).toEqual(['node', 'my server.js', '--name', 'a b', ''])
  expect(splitCommand('   ')).toEqual([])
  expect(headerOf('Authorization: Bearer abc')).toEqual(['Authorization', 'Bearer abc'])
  expect(headerOf('no colon')).toBeNull()
})

test('a server says if it is connected, and how many tools it has and how many ask first', () => {
  const server = (fields: Partial<McpServer>): McpServer => ({
    ...{ id: 'm', name: 'notes', command: ['node', 'notes.js'], url: null, headers: [], env: [], status: 'connected' },
    ...{ trusted: false, folders: [], error: null, createdAt: 0, tools: [], logins: [] },
    ...fields,
  })
  const tools = [
    { name: 'notes__read_notes', description: 'Reads', asks: false },
    { name: 'notes__delete_notes', description: 'Deletes', asks: true },
  ]
  expect(serverStatus(server({}))).toEqual({ text: 'Connected', tone: 'done' })
  expect(serverStatus(server({ status: 'login' })).text).toBe('Sign in needed')
  expect(serverStatus(server({ status: 'failed' })).text).toBe('Not connected')
  // Nobody connects to one that waits until an agent needs it, so it never says that it is being connected.
  const waiting = { text: 'Connects when an agent needs it', tone: 'off' }
  expect(serverStatus(server({ status: 'waiting' }))).toEqual(waiting)
  expect(serverStatus(server({ status: 'direct' }))).toEqual({ text: 'Through Claude Code and Codex', tone: 'off' })
  expect(toolsNote(server({ tools }))).toBe('2 tools, 1 ask first')
  expect(toolsNote(server({ tools: tools.map((tool) => ({ ...tool, asks: true })) }))).toBe('2 tools, all ask first')
  expect(toolsNote(server({ tools: tools.slice(0, 1) }))).toBe('1 tool')
  // With full permission none asks, so it says what they may do.
  expect(toolsNote(server({ tools }), true)).toBe('2 tools, 1 may change something')
  expect(toolName(server({}), 'notes__read_notes')).toBe('read_notes')
  expect(toolName(server({}), 'other')).toBe('other')
  // A sign-in again only for a server elsewhere: the Figma app's has none, unless it asks for one.
  expect(hasSignIn(server({ url: 'https://mcp.example.com/mcp', command: null }))).toBe(true)
  expect(hasSignIn(server({ url: 'http://127.0.0.1:3845/mcp', command: null }))).toBe(false)
  expect(hasSignIn(server({ url: 'http://localhost:3000/mcp', command: null, status: 'login' }))).toBe(true)
  expect(hasSignIn(server({}))).toBe(false)
})

test('a server like Figma says how many logins are signed in, as their CLIs say, and which are missing', () => {
  const login = (accountId: string, state: McpLogin['state'], checkedAt: number | null = null): McpLogin => ({
    accountId,
    state,
    checkedAt,
  })
  const now = Date.parse('2026-12-10T01:00:00Z')
  const some = [
    login('a', 'signedIn', now - 2 * 60_000),
    login('b', 'signedOut', now),
    login('c', 'unknown'),
    login('d', 'unsupported'),
  ]
  expect(directStatus(some)).toEqual({ text: '1 of 3 accounts', tone: 'waiting' })
  expect(directStatus(some.map((each) => ({ ...each, state: 'signedIn' as const })))).toEqual({
    text: '4 of 4 accounts',
    tone: 'done',
  })
  expect(directStatus([login('a', 'unknown'), login('b', 'unknown')])).toEqual({ text: 'Not checked yet', tone: 'off' })
  expect(directStatus([login('a', 'signingIn'), login('b', 'signedIn')]).text).toBe('Signing in…')
  expect(directStatus([login('a', 'signedOut')]).text).toBe('Not signed in')
  expect(directStatus([login('d', 'unsupported')]).text).toBe('Through Claude Code and Codex')
  expect(missingLogins(some).map(({ accountId }) => accountId)).toEqual(['b', 'c'])
  expect(signInText(some[0] as McpLogin, 'figma', now)).toBe('Signed in · checked 2m ago')
  expect(signInText(some[1] as McpLogin, 'figma', now)).toBe('Not signed in · checked just now')
  expect(signInText(some[2] as McpLogin, 'figma', now)).toBe('Not checked yet')
  expect(signInText(some[3] as McpLogin, 'figma', now)).toBe('figma does not let it in')
  // What the CLI said when the sign-in failed, until the login signs in, or tries again.
  const refused = 'Couldn\'t complete authentication for "figma": this isn\'t an interactive terminal.'
  const failed = { ...login('b', 'signedOut', now), error: refused }
  expect(signInProblem(failed, 'Claude Code')).toBe(`Claude Code said: ${refused}`)
  expect(signInProblem({ ...failed, state: 'signingIn' }, 'Claude Code')).toBeNull()
  expect(signInProblem({ ...failed, state: 'signedIn' }, 'Claude Code')).toBeNull()
  expect(signInProblem(login('b', 'signedOut', now), 'Claude Code')).toBeNull()
})

test('a server of another agent says where it comes from and what it is, with the names of its keys only', () => {
  const found = (fields: Partial<FoundMcpServer>): FoundMcpServer => ({
    ...{ key: 'k', name: 'shop', command: null, url: null, headers: [], env: [], from: ['Claude Code'] },
    ...{ project: null, note: null, suggested: true },
    ...fields,
  })
  const program = found({ command: ['npx', '-y', 'chrome-devtools-mcp'], from: ['Claude Code', 'Codex'] })
  expect(foundDetail(program, '/Users/me')).toBe('In Claude Code and Codex · npx -y chrome-devtools-mcp')
  const web = found({ url: 'https://mcp.render.com/mcp', headers: ['Authorization'], from: ['Codex'] })
  expect(foundDetail(web, '/Users/me')).toBe('In Codex · mcp.render.com, with Authorization')
  const own = found({ command: ['/Users/me/bin/db-mcp'], project: '/Users/me/shop' })
  expect(foundDetail(own, '/Users/me')).toBe('In Claude Code, for ~/shop · ~/bin/db-mcp')
})

test('a skill says where it came from, in its group, and the search finds it by that too', () => {
  const skill = (fields: Partial<Skill>): Skill => ({
    ...{ name: 'ai-sdk', description: 'About the AI SDK', scope: 'user', path: '/s/ai-sdk', origin: null },
    ...fields,
  })
  const at = Date.parse('2026-08-19T08:00:00Z')
  const origin = { path: null, commit: null, addedAt: at, updatedAt: null, by: 'vecdo' as const }
  expect(skillSource(skill({ scope: 'builtin' }))).toBe('Built-in')
  expect(skillSource(skill({ scope: 'agent', from: 'the figma plugin of Claude Code' }))).toBe(
    'The figma plugin of Claude Code',
  )
  expect(
    skillSource(skill({ origin: { ...origin, kind: 'git', from: 'github.com/vercel/ai', updatedAt: at, by: 'npx' } })),
  ).toBe('github.com/vercel/ai · updated 19 Aug')
  expect(skillSource(skill({ origin: { ...origin, kind: 'folder', from: '~/Design/skills/figma-rules' } }))).toBe(
    'Folder ~/Design/skills/figma-rules · linked',
  )
  expect(skillSource(skill({ origin: { ...origin, kind: 'file', from: 'release.skill' } }))).toBe('From release.skill')
  expect(skillSource(skill({ origin: { ...origin, kind: 'written', from: 'Vecdo' } }))).toBe(
    'Written in Vecdo · 19 Aug',
  )
  expect(skillSource(skill({ origin: { ...origin, kind: 'written', from: 'an agent in Vecdo' } }))).toBe(
    'Written by an agent in Vecdo',
  )
  expect(skillSource(skill({}))).toBeNull()
  expect(skillSource(skill({ scope: 'project' }))).toBe('In the repository')

  const groups = skillGroups([
    { project: null, skill: skill({ name: 'bug-fixing', scope: 'builtin' }) },
    { project: null, skill: skill({}) },
    { project: null, skill: skill({ name: 'figma-use', scope: 'agent' }) },
    { project: 'shop-web', skill: skill({ name: 'checkout-rules', scope: 'project' }) },
  ])
  expect(groups.map(({ title, note, skills }) => [title, note, skills.map(({ name }) => name)])).toEqual([
    ['Vecdo’s own', '', ['bug-fixing']],
    ['Yours, for every project', '~/.agents/skills · 1', ['ai-sdk']],
    ['From your other agents', 'they come along by themselves', ['figma-use']],
    ['shop-web', '.agents/skills of the repository', ['checkout-rules']],
  ])
  const fromGitHub = skill({ origin: { ...origin, kind: 'git', from: 'github.com/vercel/ai' } })
  expect(skillFits(fromGitHub, 'vercel')).toBe(true)
  expect(skillFits(fromGitHub, 'SDK')).toBe(true)
  expect(skillFits(fromGitHub, 'figma')).toBe(false)
  expect(skillFits(fromGitHub, '  ')).toBe(true)
})

test('a skill that an agent used is found in the list by its name, also one of a plugin by its name after the plugin', () => {
  const skill = (name: string, path: string): Skill => ({ name, description: `About ${name}`, scope: 'user', path })
  const list = [{ skill: skill('code-review', '/s/code-review') }, { skill: skill('figma-use', '/p/figma-use') }]
  expect(findSkill(list, 'code-review')?.path).toBe('/s/code-review')
  expect(findSkill(list, 'figma:figma-use')?.path).toBe('/p/figma-use')
  expect(findSkill(list, 'nowhere')).toBeNull()
})
