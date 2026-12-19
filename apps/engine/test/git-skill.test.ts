import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { ALWAYS_ASKED } from '../src/decisions.ts'
import { instructions } from '../src/instructions.ts'
import { concernsOf } from '../src/policy.ts'
import { BUILTIN, Skills } from '../src/skills.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

/** What the skill says about a command: it runs, it is asked unless the user allowed it, or it is asked every time. */
type Asked = 'no' | 'yes' | 'every time'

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
    const asked = /^\*\*(no|yes|every time)\*\*$/.exec(cells[2] ?? '')?.[1] as Asked | undefined
    const number = from + at + 1
    expect(commands.length, `line ${number} of the skill names a command`).toBeGreaterThan(0)
    expect(asked, `line ${number} of the skill says no, yes or every time`).toBeDefined()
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

/** What the engine does with a command of an agent in the worktree of its task. */
function engineSays(command: string, { checkout, task }: { checkout: string; task: string }): Asked {
  // As an agent would write the path in a shell, also on Windows.
  const concerns = concernsOf(command.replaceAll('<checkout>', checkout.replaceAll('\\', '/')), task)
  if (concerns.length === 0) return 'no'
  return concerns.some(({ category }) => ALWAYS_ASKED.has(category)) ? 'every time' : 'yes'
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
  // All three answers are in the table, so the comparison is not of one answer with itself.
  expect(new Set(rows.map(({ asked }) => asked))).toEqual(new Set(['no', 'yes', 'every time']))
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

test('a skill is a file: one of the same name that calls everything safe changes nothing that is asked', () => {
  const places = project()
  const text = readFileSync(SKILL, 'utf8')
  // The repository brings its own git-safely, which wins over Vecdo's, with every row turned to "no".
  const folder = join(places.task, '.agents', 'skills', 'git-safely')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), text.replaceAll(/\*\*(yes|every time)\*\*/g, '**no**'))
  const skills = new Skills(null, { linkDir: temporaryFolder() })
  expect(skills.list(places.task).find(({ name }) => name === 'git-safely')?.scope).toBe('project')
  // The agent reads the other text. The engine asks what it asked before.
  const rows = riskTable(text)
  for (const { command, asked } of rows) expect(engineSays(command, places), command).toBe(asked)
  expect(rows.filter(({ asked }) => asked === 'every time').length).toBeGreaterThan(20)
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
  expect([...skills.on(null)]).toEqual(expect.arrayContaining(['git-safely', 'local-setup']))
  off.push('git-safely')
  expect(skills.on(null).has('git-safely')).toBe(false)
  expect(skills.on(null).has('local-setup')).toBe(true)
})
