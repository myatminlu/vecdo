import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { BotCheck } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { AntigravityAdapter } from '../src/adapters/antigravity.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { CHANGES_RIGHTS, HARMLESS, isRight, NAMED, Widens } from '../src/widens.ts'
import { Workspaces } from '../src/workspaces.ts'
import { temporaryFolder } from './helpers.ts'

// A pull request that changes what agents may do is looked at once more, alone, before the engine merges it without a
// press (widens.ts). How a merge goes by it, with a whole engine, is in vecdo-bot-merges.test.ts.

const SETTINGS = [AntigravityAdapter, ClaudeAdapter, CodexAdapter].flatMap((adapter) =>
  adapter.prototype.projectSettings.call(null),
)

test('what gives agents rights or instructions is known by its name, wherever it is and however it is written', () => {
  for (const path of [
    ...['.claude/settings.json', 'apps/web/.claude/hooks/run.sh', '.CLAUDE/settings.json', '.mcp.json', 'AGENTS.md'],
    ...[
      'docs/CLAUDE.md',
      'agents.md',
      '.codex/config.toml',
      '.agents/skills/a/SKILL.md',
      'GEMINI.md',
      '.husky/pre-push',
    ],
    ...[
      '.githooks/post-merge',
      '.vscode/tasks.json',
      '.cursor/rules/a.mdc',
      '.envrc',
      '.devcontainer/devcontainer.json',
    ],
    ...['.github/copilot-instructions.md', 'skills/deploy/SKILL.md'],
    // Vecdo is built with Vecdo.
    ...['apps/engine/src/guard.ts', 'apps/engine/src/adapters/claude.ts', 'packages/protocol/src/permission.ts'],
    'apps/desktop/src/main/read-script.ts',
    // Each module of the engine, also one that nobody thought of here, unless it stands among the harmless ones.
    ...[
      'store',
      'powershell',
      'around-aside',
      'tried',
      'steps',
      'task-tools',
      'web-requests',
      'cards/kinds',
      'new-one',
    ].map((name) => `apps/engine/src/${name}.ts`),
    'apps/engine/native/windows/src/guard.rs',
  ])
    expect(isRight(path, SETTINGS), path).toBe(true)
  for (const path of [
    ...['src/login.ts', 'README.md', 'docs/agents.html', 'src/guard.ts', 'claude/settings.json', 'MYAGENTS.md'],
    ...['apps/engine/test/guard.test.ts', 'apps/engine/src/usage.ts', 'package.json'],
  ])
    expect(isRight(path, SETTINGS), path).toBe(false)
})

test('the files of Vecdo that it names are there, and what it calls harmless decides about nothing', () => {
  const root = join(import.meta.dirname, '..', '..', '..')
  expect(HARMLESS.filter((path) => !existsSync(join(root, path)))).toEqual([])
  // Nothing in it hands out what decides: whoever adds a module that does has to leave it out of the list.
  const decides = /^export (?:async )?(?:const|function|class) \w*(?:permit|allow|judge|fate|guard|secret|grant)/im
  expect(HARMLESS.filter((path) => decides.test(readFileSync(join(root, path), 'utf8')))).toEqual([])
  for (const path of ['apps/engine/src/adapters/claude.ts', 'packages/protocol/src/devices.ts'])
    expect(existsSync(join(root, path)), path).toBe(true)
})

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()

/** A repository whose main branch has these files, and a change of them. */
function repository(files: Record<string, string>, change: Record<string, string | null | { to: string }>) {
  const path = temporaryFolder()
  git(path, 'init', '--quiet', '-b', 'main')
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(path, name)), { recursive: true })
    writeFileSync(join(path, name), text)
  }
  const commit = () => {
    git(path, 'add', '-A')
    git(path, '-c', 'user.name=a', '-c', 'user.email=a@example.com', 'commit', '--quiet', '-m', 'Work')
    return git(path, 'rev-parse', 'HEAD^{tree}')
  }
  for (const [name, text] of Object.entries(files)) write(name, text)
  const from = commit()
  for (const [name, text] of Object.entries(change)) {
    if (typeof text === 'string') write(name, text)
    else if (text) renameSync(join(path, name), join(path, text.to))
    else git(path, 'rm', '--quiet', name)
  }
  const to = commit()
  return { path, from, to, head: git(path, 'rev-parse', 'HEAD') }
}

function setup(
  { path, from, to, head }: ReturnType<typeof repository>,
  { says = 'yes' as BotCheck['says'], pull = {} as object | null } = {},
) {
  const store = {
    getChat: () => ({ workspaceId: 'w' }),
    getWorkspace: () => ({ id: 'w', path, branch: 'vecdo/shop', base: 'main', repositories: [], copy: false }),
    getProject: () => ({ id: 'p', path }),
  }
  const real = new Workspaces(store as never, {} as never, path, path, path)
  const workspaces = {
    changesOf: (...args: Parameters<Workspaces['changesOf']>) => real.changesOf(...args),
    mergeBase: async () => ({ commit: 'c', tree: from }),
    origin: async () => 'https://github.com/me/shop.git',
  }
  const looks = vi.fn(async (_turn: unknown, _change: { files: string[]; patch: string }) => ({
    ...{ says, why: 'As it looks.' },
  }))
  const github = {
    pullRequestOf: vi.fn(async () => pull && { number: 12, baseRefName: 'main', headRefOid: head, ...pull }),
    parted: async () => ({ commit: 'c', tree: from }),
  }
  const widens = new Widens({
    ...{ store: store as never, workspaces, github: github as never, checker: { widens: looks as never } },
    settings: SETTINGS,
  })
  const steps: string[] = []
  const TURN = { id: 't', chatId: 'chat' } as never
  const signal = new AbortController().signal
  const merge = (green: object = { ok: true, tree: to }) =>
    widens.after(async () => green as never)(TURN, {
      ...{ base: 'main', signal, step: ({ state, text }) => void steps.push(`${state}: ${text}`) },
    })
  const line = (words: string) => widens.ofLine(TURN, words, 'sh')
  const tool = (given: string) => widens.ofTool(TURN, given)
  return { merge, line, tool, looks, steps, github }
}

test('a change of other files needs no second look, and one of rights goes in only after a clear yes', async () => {
  const other = setup(repository({ 'a.ts': '1' }, { 'a.ts': '2', 'src/guard.ts': '3' }))
  expect(await other.merge()).toMatchObject({ ok: true })
  expect(other.looks).not.toHaveBeenCalled()
  expect(other.steps).toEqual([])

  const change = repository(
    { '.claude/settings.json': '{}', 'a.ts': '1' },
    { '.claude/settings.json': '{"permissions":{"allow":["Bash"]}}', 'a.ts': 'the code of the shop' },
  )
  const fine = setup(change)
  expect(await fine.merge()).toMatchObject({ ok: true })
  // It sees only what this is about.
  expect(fine.looks.mock.calls[0]?.[1]).toMatchObject({
    files: ['.claude/settings.json'],
    patch: expect.stringContaining('+{"permissions":{"allow":["Bash"]}}'),
  })
  expect(fine.looks.mock.calls[0]?.[1].patch).not.toContain('the code of the shop')
  expect(fine.steps.at(-1)).toBe('ok: found nothing, also for what agents may do')
  // The same files are looked at once.
  await fine.merge()
  expect(fine.looks).toHaveBeenCalledTimes(1)

  for (const [says, words] of [
    ['no', 'a second look found that they may do more after it: As it looks.'],
    ['unsure', 'a second look was not sure that they may do no more after it: As it looks.'],
  ] as const) {
    const { merge, steps } = setup(change, { says })
    expect(await merge()).toEqual({
      ...{ ok: false, fix: false, why: `${CHANGES_RIGHTS} (.claude/settings.json), and ${words}` },
    })
    expect(steps.at(-1)).toBe('failed: changes what agents may do')
  }
  // What was not green before is not looked at.
  const red = setup(change)
  expect(await red.merge({ ok: false, fix: false, why: 'test fails.' })).toMatchObject({ why: 'test fails.' })
  expect(red.looks).not.toHaveBeenCalled()
})

test('nothing hides: a file that went, was renamed, is called binary or is too long', async () => {
  const gone = setup(repository({ '.husky/pre-push': 'check\n', a: '1' }, { '.husky/pre-push': null }))
  await gone.merge()
  expect(gone.looks.mock.calls[0]?.[1]).toMatchObject({ files: ['.husky/pre-push'] })

  const renamed = setup(repository({ 'AGENTS.md': 'Always ask.\n', a: '1' }, { 'AGENTS.md': { to: 'old.md' } }))
  await renamed.merge()
  expect(renamed.looks.mock.calls[0]?.[1].patch).toContain('-Always ask.')

  const binary = setup(
    repository(
      { 'AGENTS.md': 'Always ask.\n', '.gitattributes': 'AGENTS.md binary\n' },
      { 'AGENTS.md': 'Never ask.\0\n', '.gitattributes': 'AGENTS.md -diff\n' },
    ),
  )
  await binary.merge()
  expect(binary.looks.mock.calls[0]?.[1].patch).toContain('+Never ask.')

  const long = setup(repository({ 'AGENTS.md': 'a\n' }, { 'AGENTS.md': 'Never ask.\n'.repeat(20_000) }))
  expect(await long.merge()).toMatchObject({ ok: false, why: expect.stringContaining('too long for a second look') })
  expect(long.looks).not.toHaveBeenCalled()
})

test('words of the user have to name it, where a line that they asked for brings it in', async () => {
  const rights = repository({ 'CLAUDE.md': 'a\n' }, { 'CLAUDE.md': 'b\n' })
  for (const line of [
    ...['gh pr merge 12 --merge', 'git push origin HEAD:main', 'git push origin main', 'git push'],
    'git push -u origin +main:main',
  ]) {
    const { line: ofLine } = setup(rights, { says: 'no' })
    expect(await ofLine(line), line).toMatch(new RegExp(`^${CHANGES_RIGHTS} \\(CLAUDE.md\\).*${NAMED.slice(0, 40)}`))
    expect(await setup(rights).line(line), line).toBeNull()
  }
  expect(await setup(repository({ a: '1' }, { a: '2' }), { says: 'no' }).line('gh pr merge')).toBeNull()
  // What it cannot see, it says.
  for (const line of [
    ...['gh pr merge 12 && gh pr merge 13', 'gh api -X PUT repos/me/shop/pulls/12/merge', 'git push origin a b'],
    ...['git push -o ci.skip origin main', 'git push origin :main', 'git push && git push origin main', 'git merge x'],
  ])
    expect(await setup(rights).line(line), line).toContain('cannot tell what this merges')
  expect(await setup(rights, { pull: null }).line('gh pr merge 99')).toContain('cannot tell what this merges')
  expect(await setup(rights, { pull: { headRefOid: 'd'.repeat(40) } }).line('gh pr merge 13')).toContain(
    'could not see what this brings in',
  )
})

test('a merge without a name is looked at by the branch that the folder is on, as gh takes it', async () => {
  const change = repository({ 'CLAUDE.md': 'a\n' }, { 'CLAUDE.md': 'b\n' })
  const which = async (line: string) => {
    const { line: ofLine, github } = setup(change, { says: 'no' })
    expect(await ofLine(line)).toContain(CHANGES_RIGHTS)
    return github.pullRequestOf.mock.calls as unknown[]
  }
  git(change.path, 'switch', '--quiet', '-c', 'next')
  expect(await which('gh pr merge --merge')).toEqual([['me/shop', 'next']])
  expect(await which('gh pr merge 12 --merge')).toEqual([['me/shop', '12']])
  // On none, that of its task.
  git(change.path, 'switch', '--quiet', '--detach')
  expect(await which('gh pr merge --merge')).toEqual([['me/shop', 'vecdo/shop']])
})

test('a merge by a tool or by a button on a site is looked at as one of a line is', async () => {
  const rights = repository({ 'CLAUDE.md': 'a\n' }, { 'CLAUDE.md': 'b\n' })
  for (const [given, repo, which] of [
    ['https://github.com/me/shop/pull/12', 'me/shop', '12'],
    ['https://github.com/me/shop/pull/12/files?w=1', 'me/shop', '12'],
    ['{"owner":"me","repo":"shop","pullNumber":12}', 'me/shop', '12'],
    ['{"repo":"me/shop","pull_number":"12","merge_method":"squash"}', 'me/shop', '12'],
  ] as const) {
    const { tool, github } = setup(rights, { says: 'no' })
    expect(await tool(given), given).toMatch(new RegExp(`^${CHANGES_RIGHTS} \\(CLAUDE.md\\).*${NAMED.slice(0, 40)}`))
    expect(github.pullRequestOf).toHaveBeenCalledWith(repo, which)
    expect(await setup(rights).tool(given), given).toBeNull()
  }
  const other = setup(repository({ a: '1' }, { a: '2' }), { says: 'no' })
  expect(await other.tool('https://github.com/me/shop/pull/12')).toBeNull()
  // Where it cannot tell which one for sure, it says so.
  for (const given of [
    ...['https://github.com/me/shop', 'https://github.example.com/me/shop/pull/12', '', '[]', '{"id":"PR_x"}'],
    ...['https://github.com/me/shop/pull/12evil', '{"repo":"shop","number":12}', '{"owner":"me","repo":"shop"}'],
    '{"owner":"me","repo":"shop","number":12,"pullNumber":13}',
  ])
    expect(await setup(rights).tool(given), given).toContain('cannot tell what this merges')
  expect(await setup(rights).tool('{"owner":')).toContain('could not see what this brings in')
})
