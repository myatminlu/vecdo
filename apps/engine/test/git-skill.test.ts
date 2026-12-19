import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { ALWAYS_ASKED, wantsAsked } from '../src/decisions.ts'
import { instructions } from '../src/instructions.ts'
import { concernsOf } from '../src/policy.ts'
import { BUILTIN, Skills } from '../src/skills.ts'
import { ASK_BEFORE } from '../src/store.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

/**
 * What the skill says about a command: it runs; it is about the task's own branch or pull request and runs too, unless
 * the user turned on being asked about those; it is asked unless the user allowed it; or it is asked every time.
 */
type Asked = 'no' | 'own' | 'yes' | 'every time'
const ANSWERS = ['no', 'own', 'yes', 'every time'] as const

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
    const asked = /^\*\*(no|own|yes|every time)\*\*$/.exec(cells[2] ?? '')?.[1] as Asked | undefined
    const number = from + at + 1
    expect(commands.length, `line ${number} of the skill names a command`).toBeGreaterThan(0)
    expect(asked, `line ${number} of the skill says no, own, yes or every time`).toBeDefined()
    return commands.map((command) => ({ command, asked: asked ?? 'no', line: number }))
  })
}

/**
 * A project as the skill describes it: the user's own checkout on main with a server, another branch `old`, and the
 * worktree of a task on `vecdo/task`.
 */
function project(): { checkout: string; task: string } {
  const checkout = temporaryRepository()
  const git = (...args: string[]) => execFileSync('git', ['-C', checkout, ...args], { stdio: 'pipe' })
  const server = join(temporaryFolder(), 'server.git')
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', server], { stdio: 'pipe' })
  git('remote', 'add', 'origin', server)
  git('push', '--quiet', '-u', 'origin', 'main')
  git('branch', 'old')
  const task = join(temporaryFolder(), 'task')
  git('worktree', 'add', '--quiet', '-b', 'vecdo/task', task)
  return { checkout, task }
}

/**
 * What the engine does with a command of an agent in the worktree of its task, with the settings as they are at first:
 * what the policy finds in it, then whether the user wants to be asked about that, by the same function as
 * `decisions.ts`. A concern is no question yet: the push of the task's own branch is one that is not asked at first.
 */
function engineSays(command: string, { checkout, task }: { checkout: string; task: string }): Asked {
  // As an agent would write the path in a shell, also on Windows.
  const concerns = concernsOf(command.replaceAll('<checkout>', checkout.replaceAll('\\', '/')), task)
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
    ).toBe(asked === 'every time')
  }
})

test('every question that the engine asks about a git command has a row in the risk table of the skill', () => {
  const policy = readFileSync(fileURLToPath(new URL('../src/policy.ts', import.meta.url)), 'utf8')
  // The rules of git and of gh pr, as they are written in policy.ts: the titles of the questions they can ask.
  const rule = policy.slice(policy.indexOf('const git: Rule = '), policy.indexOf('const gh: Rule = '))
  const titles = [...rule.matchAll(/\b(?:history|data|push)\('([^']+)'\)/g)].map((match) => match[1] ?? '')
  expect(titles.length, 'the rule of git was found in policy.ts').toBeGreaterThan(10)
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
  expect(asked.has('Merge the pull request?')).toBe(true)
})

test('a skill of the same name in a repository wins for its agents, and Vecdo does not send them to it', () => {
  const places = project()
  // The repository brings its own git-safely, as an agent or a clone can, with every row turned to "no".
  const folder = join(places.task, '.agents', 'skills', 'git-safely')
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, 'SKILL.md'),
    readFileSync(SKILL, 'utf8').replaceAll(/\*\*(own|yes|every time)\*\*/g, '**no**'),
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
