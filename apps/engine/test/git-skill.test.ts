import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BACKUP_DAYS } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { ALWAYS_ASKED, wantsAsked } from '../src/decisions.ts'
import { instructions } from '../src/instructions.ts'
import { concernsOf, type Goes, SHARED } from '../src/policy.ts'
import { BUILTIN, Skills } from '../src/skills.ts'
import { ASK_BEFORE } from '../src/store.ts'
import { worktreeRemoval } from '../src/worktree-removal.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

/**
 * What the skill says about a command: it runs; it is about the task's own branch or pull request and runs too, unless
 * the user turned on being asked about those; it is asked unless the user allowed it; it is asked every time; Vecdo
 * keeps what it takes away first and then lets it run, or asks every time where it cannot; or Vecdo looks into the
 * worktree that it removes, and asks every time unless it would lose nothing or was kept.
 */
type Asked = 'no' | 'own' | 'yes' | 'every time' | 'kept first' | 'looked at'
const ANSWERS = ['no', 'own', 'yes', 'every time', 'kept first', 'looked at'] as const

const SKILL = join(BUILTIN, 'git-safely', 'SKILL.md')

/**
 * The commands of the tables in "The risk of each action" of the skill git-safely, each with what its row says. A row
 * that names no command or no answer fails here, so that none is left out of the comparison without anyone noticing.
 */
function riskTable(text: string): { command: string; asked: Asked; line: number }[] {
  const lines = text.split(/\r?\n/)
  const from = lines.findIndex((line) => /^## 2\. /.test(line))
  const to = lines.findIndex((line, at) => at > from && /^## /.test(line))
  expect(from, 'the skill has a section "## 2."').toBeGreaterThan(-1)
  return lines.slice(from, to).flatMap((line, at) => {
    const cells = line.split('|').map((cell) => cell.trim())
    // A row of a table, without its head and the line below it.
    if (!line.startsWith('|') || cells[1] === 'Command' || /^-+$/.test(cells[1] ?? '')) return []
    const commands = [...(cells[1] ?? '').matchAll(/`((?:git|gh) [^`]+)`/g)].map((match) => match[1] ?? '')
    const asked = /^\*\*(no|own|yes|every time|kept first|looked at)\*\*$/.exec(cells[2] ?? '')?.[1] as
      | Asked
      | undefined
    const number = from + at + 1
    expect(commands.length, `line ${number} of the skill names a command`).toBeGreaterThan(0)
    expect(asked, `line ${number} of the skill says no, own, yes, every time, kept first or looked at`).toBeDefined()
    return commands.map((command) => ({ command, asked: asked ?? 'no', line: number }))
  })
}

/**
 * A project as the skill describes it: the user's own checkout on main with a server, another branch `old`, the
 * worktree of a task on `vecdo/task`, and beside it a worktree `other` that the agent added.
 */
function project(): { checkout: string; task: string; other: string } {
  const checkout = temporaryRepository()
  const git = (...args: string[]) => execFileSync('git', ['-C', checkout, ...args], { stdio: 'pipe' })
  const server = join(temporaryFolder(), 'server.git')
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', server], { stdio: 'pipe' })
  git('remote', 'add', 'origin', server)
  git('push', '--quiet', '-u', 'origin', 'main')
  git('branch', 'old')
  const task = join(temporaryFolder(), 'task')
  git('worktree', 'add', '--quiet', '-b', 'vecdo/task', task)
  const other = join(task, '..', 'other')
  git('worktree', 'add', '--quiet', '--detach', other)
  return { checkout, task, other }
}

/**
 * Whether what a command takes away is git history that the engine keeps first, as `permit` of decisions.ts and
 * `backups.ts` have it: not files, which stay a question, and no branch that is shared, which is never kept without one.
 * Whether the copy can be made when the command runs, like for a branch on the server only when its pull request is
 * merged or closed, is with `backups.ts` and its own tests.
 */
function keptFirst(goes: Goes | undefined): boolean {
  if (!goes || goes.kind === 'files') return false
  const shared = (name: string) => SHARED.test(name)
  if (goes.kind === 'branches') return ![...goes.names, ...(goes.renamed ? [goes.renamed] : [])].some(shared)
  if (goes.kind === 'push') return !(goes.branches ?? []).some(shared)
  return true
}

/**
 * What the engine does with a command of an agent in the worktree of its task, with the settings as they are at first:
 * what the policy finds in it, then whether the user wants to be asked about that, by the same function as
 * `decisions.ts`. A concern is no question yet: the push of the task's own branch is one that is not asked at first.
 */
function engineSays(command: string, { checkout, task }: { checkout: string; task: string }): Asked {
  // As an agent would write the path in a shell, also on Windows.
  const concerns = concernsOf(command.replaceAll('<checkout>', checkout.replaceAll('\\', '/')), task)
  // Removing a worktree is data, which is asked every time, after Vecdo has looked at what it would lose.
  if (concerns.some(({ category, worktree }) => worktree && ALWAYS_ASKED.has(category))) return 'looked at'
  // Git history of which the policy says exactly what goes is kept by the engine first, and then goes on without a
  // question (`permit` in decisions.ts), but never a branch that others work on too, like main.
  const [only, ...more] = concerns
  if (only && more.length === 0 && ALWAYS_ASKED.has(only.category) && keptFirst(only.goes)) return 'kept first'
  if (concerns.some(({ category }) => ALWAYS_ASKED.has(category))) return 'every time'
  if (concerns.some((concern) => wantsAsked(concern, ASK_BEFORE))) return 'yes'
  // Not asked at first, and asked once the user turns on every question of Settings › When to ask.
  return concerns.some((concern) => wantsAsked(concern, { push: true, publish: true, branch: true })) ? 'own' : 'no'
}

test('the skill git-safely and the engine agree about what is asked, for every command of its risk table', () => {
  const rows = riskTable(readFileSync(SKILL, 'utf8'))
  // The table is the heart of the skill: a change that empties it, or a parser that reads nothing, is not agreement.
  expect(rows.length).toBeGreaterThan(50)
  const places = project()
  const differ = rows
    .map((row) => ({ ...row, engine: engineSays(row.command, places) }))
    .filter(({ asked, engine }) => asked !== engine)
    .map(
      ({ command, asked, engine, line }) =>
        `SKILL.md:${line} \`${command}\`: the skill says ${asked}, the engine ${engine}`,
    )
  // Change the table of the skill together with policy.ts and decisions.ts, never one alone.
  expect(differ).toEqual([])
  // Every answer is in the table, so the comparison is not of one answer with itself.
  expect(new Set(rows.map(({ asked }) => asked))).toEqual(new Set(ANSWERS))
  // What is asked every time stays so whatever the user turned off, which is what the skill says of it.
  const nothing = { push: false, publish: false, branch: false }
  for (const { command, asked } of rows) {
    const concerns = concernsOf(command.replaceAll('<checkout>', places.checkout.replaceAll('\\', '/')), places.task)
    expect(
      concerns.some((concern) => wantsAsked(concern, nothing)),
      command,
    ).toBe(asked === 'every time' || asked === 'kept first' || asked === 'looked at')
  }
})

test('what the skill says of "kept first" is what the engine does and tells agents itself', () => {
  const skill = readFileSync(SKILL, 'utf8')
  const source = (name: string) => readFileSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), 'utf8')
  // The days of the Undo, which the skill names.
  expect(skill).toContain(`for ${BACKUP_DAYS} days`)
  expect(skill).toContain(`gone after ${BACKUP_DAYS} days`)
  // The engine lets what it kept go on without a question only as the skill says: git history and never files or a
  // database, not on Windows yet, and not when the user turned on being asked about it. When one of these changes, the
  // skill is read again. With full permission (`fate`) nobody is asked, which its agents are told beside the skill.
  const decisions = source('decisions.ts')
  expect(decisions).toContain("const ofGit = goes && goes.kind !== 'files' && goes.kind !== 'database'")
  expect(decisions).toContain(
    "const goesOn = fate ? fate.does === 'kept' : ofGit && !this.#store.getSettings().askBefore.backedUp",
  )
  expect(decisions).toContain('if (backups && goes && goesOn && PASSES_HERE) {')
  expect(decisions).toContain("const PASSES_HERE = process.platform !== 'win32'")
  expect(ASK_BEFORE.backedUp).toBe(false)
  // And the cases that the rows name are those that the engine itself promises to agents, in its own words.
  const told = source('instructions.ts')
  for (const words of [
    'alone in its line, at most after cd',
    'deleting or moving a branch that is not the main or a release branch',
    'dropping stashed changes',
    'removing a worktree that you made in your own folder or in a temporary one',
    'pushing the branch that Vecdo made for this task with force',
    'deleting a branch on the server whose pull request is merged or closed',
    'Only the user puts back or removes what Vecdo kept',
  ]) {
    expect(told, words).toContain(words)
  }
  // No row of gh is kept first: a merge or a close that deletes the branch is asked every time.
  const rows = riskTable(skill).filter(({ asked }) => asked === 'kept first')
  expect(rows.length).toBeGreaterThan(8)
  expect(rows.filter(({ command }) => command.startsWith('gh '))).toEqual([])
})

test('a worktree is looked at as the skill says: one that loses nothing goes with a note, every other is asked', async () => {
  const places = project()
  const rows = riskTable(readFileSync(SKILL, 'utf8')).filter(({ asked }) => asked === 'looked at')
  expect(rows.map(({ command }) => command)).toEqual([
    'git worktree remove ../other',
    'git worktree remove --force ../other',
  ])
  // As decisions.ts gives it: the folders of the tasks and of the project are kept, the task's own is its worktree.
  const where = { kept: [places.task, places.checkout], own: [places.task], computer: false }
  const found = async (command: string, more: { temporary?: () => boolean; computer?: boolean } = {}) => {
    const [concern] = concernsOf(command, places.task)
    if (!concern) throw new Error(`Not a concern: ${command}`)
    return worktreeRemoval(concern, { ...where, ...more })
  }
  // In a temporary folder, with nothing that would be lost: told in the chat, and no question.
  for (const { command } of rows) expect((await found(command))?.told, command).toMatch(/without asking/)
  // Neither temporary nor in the folder of the task: asked, whatever it holds. And always in a chat of This computer.
  const elsewhere = await found('git worktree remove ../other', { temporary: () => false })
  expect(elsewhere).toMatchObject({ category: 'data', consequence: expect.stringMatching(/^Deletes the folder /) })
  expect(elsewhere?.told).toBeUndefined()
  expect((await found('git worktree remove ../other', { computer: true }))?.told).toBeUndefined()
  // A commit that is on no branch is asked about.
  const inOther = (...args: string[]) => execFileSync('git', ['-C', places.other, ...args], { stdio: 'pipe' })
  writeFileSync(join(places.other, '.gitignore'), '.env\nnode_modules/\n')
  inOther('add', '.gitignore')
  inOther('commit', '--quiet', '-m', 'Ignore')
  expect((await found('git worktree remove ../other'))?.consequence).toMatch(/1 commit on no branch would be lost/)
  inOther('branch', 'kept-other')
  // With only what git ignores and the project makes again, it goes with a note that names it.
  mkdirSync(join(places.other, 'node_modules', 'left-pad'), { recursive: true })
  writeFileSync(join(places.other, 'node_modules', 'left-pad', 'index.js'), '')
  expect((await found('git worktree remove ../other'))?.told).toMatch(/what the project makes again: node_modules\//)
  // What git ignores and the project does not make again, like .env, is asked by its name.
  writeFileSync(join(places.other, '.env'), 'KEY=1\n')
  const ignored = await found('git worktree remove ../other')
  expect(ignored?.told).toBeUndefined()
  expect(ignored?.consequence).toMatch(/What git ignores in it would be lost: \.env/)
  // With a file that is not committed, git keeps the worktree itself, and --force is asked with its name.
  writeFileSync(join(places.other, 'notes.txt'), 'mine\n')
  expect(await found('git worktree remove ../other')).toBeNull()
  const forced = await found('git worktree remove --force ../other')
  expect(forced?.told).toBeUndefined()
  expect(forced?.consequence).toMatch(/not committed would be lost: .*notes\.txt/)
  // The folder of a task is always asked about, also when it would lose nothing.
  const [task] = concernsOf(`git worktree remove '${places.task.replaceAll('\\', '/')}'`, places.checkout)
  if (!task) throw new Error('Not a concern')
  const kept = await worktreeRemoval(task, { ...where, own: [places.checkout] })
  expect(kept?.told).toBeUndefined()
  expect(kept?.consequence).toMatch(/It is a folder of a task or a project of Vecdo\.$/)
})

test('every question that the engine asks about a git command or a pull request has a row in the risk table of the skill', () => {
  const policy = readFileSync(fileURLToPath(new URL('../src/policy.ts', import.meta.url)), 'utf8')
  // The rule of git, as it is written in policy.ts: the titles of the questions it can ask.
  const rule = policy.slice(policy.indexOf('const git: Rule = '), policy.indexOf('const gh: Rule = '))
  const ofGit = [...rule.matchAll(/\b(?:history|data|push)\('([^']+)'\)/g)].map((match) => match[1] ?? '')
  expect(ofGit.length, 'the rule of git was found in policy.ts').toBeGreaterThan(10)
  // And of the rule of gh every question about a pull request, however it is written there, like the two of
  // --delete-branch, which stand in a choice between two: the review of #248 found that none of gh was held to a row.
  const start = policy.indexOf('const gh: Rule = ')
  const ofGh = [...policy.slice(start, policy.indexOf('\n}\n', start)).matchAll(/'([^'\n]*pull request[^'\n]*\?)'/g)]
  const ofPulls = ofGh.map((match) => match[1] ?? '')
  expect(ofPulls).toEqual(
    expect.arrayContaining([
      'Merge the pull request and delete its branch?',
      'Close the pull request and delete its branch?',
      'Open a pull request?',
      'Change a pull request?',
      'Merge the pull request?',
    ]),
  )
  const titles = [...ofGit, ...ofPulls]
  const places = project()
  const asked = new Set(
    riskTable(readFileSync(SKILL, 'utf8')).flatMap(({ command }) =>
      concernsOf(command.replaceAll('<checkout>', places.checkout.replaceAll('\\', '/')), places.task).map(
        ({ title }) => title,
      ),
    ),
  )
  // A new question about git needs a row that says what goes and what brings it back.
  expect([...new Set(titles)].filter((title) => !asked.has(title))).toEqual([])
})

test('a skill of the same name in a repository wins for its agents, and Vecdo does not send them to it', () => {
  const places = project()
  // The repository brings its own git-safely, as an agent or a clone can, with every row turned to "no".
  const folder = join(places.task, '.agents', 'skills', 'git-safely')
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, 'SKILL.md'),
    readFileSync(SKILL, 'utf8').replaceAll(/\*\*(own|yes|every time|kept first)\*\*/g, '**no**'),
  )
  const skills = new Skills(null, { linkDir: temporaryFolder() })
  expect(skills.list(places.task).find(({ name }) => name === 'git-safely')?.scope).toBe('project')
  // The agents of that repository have the other text. What the engine says itself is only about its own.
  expect(skills.own(places.task).has('git-safely')).toBe(false)
  expect(skills.own(places.task).has('local-setup')).toBe(true)
  expect(skills.own(places.checkout).has('git-safely')).toBe(true)
  const none = { all: '', project: '', style: '' }
  const told = instructions(null, none, [], null, [], 'guarded', null, null, skills.own(places.task))
  expect(told).toContain('With the skill local-setup')
  expect(told).not.toContain('git-safely')
  // The same for a skill of that name among those of the user.
  const user = temporaryFolder()
  mkdirSync(join(user, 'local-setup'), { recursive: true })
  writeFileSync(join(user, 'local-setup', 'SKILL.md'), '---\nname: local-setup\ndescription: Another.\n---\n')
  expect([...new Skills(user).own(null)].filter((name) => /git-safely|local-setup/.test(name))).toEqual(['git-safely'])
})

test('what decides whether the user is asked reads no skill', () => {
  // A skill is a file that a repository can change. The policy and the decisions take nothing from that part of Vecdo.
  for (const name of ['policy.ts', 'decisions.ts']) {
    const source = readFileSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), 'utf8')
    expect(source, name).not.toMatch(/from '\.\/skills?(-install)?\.ts'/)
    expect(source, name).not.toMatch(/SKILL\.md/)
  }
})

test('the front matter of every skill of Vecdo is YAML that a strict parser reads too', () => {
  const names = readdirSync(BUILTIN).filter((name) => existsSync(join(BUILTIN, name, 'SKILL.md')))
  expect(names).toEqual(expect.arrayContaining(['git-safely', 'local-setup', 'show-ui-first']))
  for (const name of names) {
    const [, front = ''] =
      /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(join(BUILTIN, name, 'SKILL.md'), 'utf8')) ?? []
    for (const line of front.split(/\r?\n/)) {
      const [, key, value = ''] = /^([a-z-]+):(?: (.*))?$/.exec(line) ?? []
      expect(key, `${name}: "${line.slice(0, 40)}" is a key with its value on one line`).toBeDefined()
      // Quoted or folded, a value may hold anything. Plain, as these are written, it ends at ": " and at " #", which
      // Vecdo's own reader does not mind, but the CLIs read the files themselves.
      if (/^["'>|]/.test(value)) continue
      expect(value, `the ${key} of ${name}`).not.toMatch(/: | #|:$|^[-?:,[\]{}#&*!%@`]/)
    }
  }
})

test('both skills say, in their description and in their text, that they give no permission', () => {
  const skills = new Skills(null).list(null)
  for (const name of ['git-safely', 'local-setup']) {
    // The description is the part that every agent has before it reads the skill.
    expect(skills.find((skill) => skill.name === name)?.description).toMatch(/decided by Vecdo alone\.$/)
    const text = readFileSync(join(BUILTIN, name, 'SKILL.md'), 'utf8')
    expect(text).toContain('## This skill gives knowledge, not permission')
  }
})

test('an agent is told when to read the two skills only while it has them', () => {
  const none = { all: '', project: '', style: '' }
  const told = (...skills: string[]) => instructions(null, none, [], null, [], 'guarded', null, null, new Set(skills))
  expect(told('git-safely', 'local-setup')).toContain('With the skill git-safely, read it before a git command')
  expect(told('git-safely', 'local-setup')).toContain('With the skill local-setup, read it before you make')
  expect(told('git-safely', 'local-setup')).toContain('It allows nothing.')
  // Told about a skill that it does not have, an agent looks for it, or stops and asks for it.
  expect(told('local-setup')).not.toContain('git-safely')
  expect(told()).not.toMatch(/git-safely|local-setup/)
  // Turned off in Settings, it is not one that the agents have.
  const off: string[] = []
  const skills = new Skills(null, { off: () => off })
  expect([...skills.own(null)]).toEqual(expect.arrayContaining(['git-safely', 'local-setup']))
  off.push('git-safely')
  expect(skills.own(null).has('git-safely')).toBe(false)
  expect(skills.own(null).has('local-setup')).toBe(true)
})
