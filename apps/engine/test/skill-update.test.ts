import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { connect, temporaryFolder, temporaryRepository } from './helpers.ts'

// An update moves the skill that is there aside and the new one into its place, one move right after the other. What
// an agent does in the moment between them cannot be timed from outside, so every move says here first what it moves.
const moves = vi.hoisted(() => ({ before: null as ((from: string, to: string) => void) | null }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const renameSync: typeof fs.renameSync = (from, to) => {
    moves.before?.(String(from), String(to))
    fs.renameSync(from, to)
  }
  return { ...fs, renameSync }
})

const skillText = (about: string) => `---\nname: deploy\ndescription: ${about}\n---\n\n# deploy\n`
const there = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined

// The skill that was there was moved into the folder of the engine's copies, and removed with it when it could not come
// back: an agent that took its name in that moment, with a link or a folder of its own, made the user lose their skill.
test('an update never loses the skill that was there: when something takes its place in that moment, it is kept beside it', async () => {
  const folder = temporaryFolder()
  const [data, user] = [join(folder, 'data'), join(folder, 'agents', 'skills')]
  const echo = echoAdapter()
  const start = () => startEngine(data, { echo, claude: echo, codex: echo, antigravity: echo }, { userSkills: user })
  let engine = await start()
  onTestFinished(() => engine.close())
  let client = await connect(engine)
  const repository = temporaryRepository()
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' }).toString()
  const theirs = join(repository, 'skills', 'deploy')
  mkdirSync(theirs, { recursive: true })
  writeFileSync(join(theirs, 'SKILL.md'), skillText('First.'))
  writeFileSync(join(theirs, 'steps.md'), '# Steps\n')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'Skills')
  const id = randomUUID()
  await client.request('skill.look', { id, source: { git: `file://${repository}` } })
  await client.request('skill.add', { id, names: ['deploy'] })
  const path = join(user, 'deploy')
  const staging = join(data, 'skill-staging')
  /** A new version in the repository, and how the update of the skill ends: with its description, or with why not. */
  const update = async (about: string) => {
    writeFileSync(join(theirs, 'SKILL.md'), skillText(about))
    git('commit', '--quiet', '-am', about)
    return client.request('skill.update', { path }).then(
      ({ skill }) => `updated: ${skill.description}`,
      (error: Error) => error.message,
    )
  }
  const beside = () => readdirSync(user).filter((name) => name !== 'deploy')
  /** What the user has of the skill: its text and its other file. */
  const skillIn = (place: string) => [readFileSync(join(place, 'SKILL.md'), 'utf8'), readdirSync(place).toSorted()]

  // What an agent may make in the folder of the user's skills: a folder of its own, or a link to one.
  const ofAnAgent = join(folder, 'of-an-agent')
  mkdirSync(ofAnAgent)
  writeFileSync(join(ofAnAgent, 'SKILL.md'), 'Not the skill of the user')
  const takes: [how: string, take: () => void][] = [
    [
      'a folder with a file',
      () => {
        mkdirSync(path)
        writeFileSync(join(path, 'SKILL.md'), 'Not the skill of the user')
      },
    ],
    // A link to a folder, which Windows lets only administrators and developers make.
    ...(process.platform === 'win32' ? [] : [['a link', () => symlinkSync(ofAnAgent, path)] as [string, () => void]]),
  ]
  let version = 1
  for (const [how, take] of takes) {
    const before = skillIn(path)
    // The moment after the skill gave way, right before the new one takes its place.
    moves.before = (_from, to) => {
      if (to === path && !there(path)) take()
    }
    const ended = await update(`Version ${++version}.`)
    moves.before = null
    // It is kept next to its place, whole, and the user hears where.
    const kept = beside()
    expect(kept, how).toHaveLength(1)
    expect(kept[0], how).toMatch(/^\.deploy\.old-[0-9a-f-]{36}$/)
    expect(ended, how).toContain('The skill deploy could not be updated: something else took its place in ')
    expect(ended, how).toContain(' while it was updated. The skill that was there is kept in ')
    expect(ended, how).toContain(`${kept[0]}: remove what took its place, and give that folder the name deploy again.`)
    expect(skillIn(join(user, kept[0] ?? '')), how).toEqual(before)
    // What took the place is as the agent made it: nothing was written into it or through it.
    expect(readFileSync(join(path, 'SKILL.md'), 'utf8'), how).toBe('Not the skill of the user')
    expect(readdirSync(ofAnAgent), how).toEqual(['SKILL.md'])
    // Nothing of the update is left in the folder of the engine's copies, where what stays is removed at the next start.
    expect(
      readdirSync(staging).filter((name) => name !== id),
      how,
    ).toEqual([])
    // It is no skill of its own in the list, and it is still there after the engine started again.
    await engine.close()
    engine = await start()
    client = await connect(engine)
    expect(skillIn(join(user, kept[0] ?? '')), how).toEqual(before)
    const listed = (await client.request('skill.list', {})).filter(({ scope }) => scope === 'user')
    expect(
      listed.map(({ path }) => path),
      how,
    ).not.toContain(join(user, kept[0] ?? ''))

    // The user does what was said, and the skill is theirs again, and updated like before.
    rmSync(path, { recursive: true })
    renameSync(join(user, kept[0] ?? ''), path)
    expect(skillIn(path), how).toEqual(before)
    expect(await update(`Version ${++version}.`), how).toBe(`updated: Version ${version}.`)
    expect(beside(), how).toEqual([])
    expect(skillIn(path), how).toEqual([skillText(`Version ${version}.`), ['SKILL.md', 'steps.md']])
  }

  // Something that takes the place and is gone again before the skill comes back: the skill is back as it was.
  const before = skillIn(path)
  let moved = 0
  moves.before = (_from, to) => {
    if (to !== path) return
    if (moved++ === 0) {
      mkdirSync(path)
      writeFileSync(join(path, 'SKILL.md'), 'Not the skill of the user')
    } else rmSync(path, { recursive: true })
  }
  const ended = await update(`Version ${++version}.`)
  moves.before = null
  expect(ended).toContain('The skill deploy could not be updated: something else is in its place in ')
  expect(beside()).toEqual([])
  expect(skillIn(path)).toEqual(before)
  expect(readdirSync(staging).filter((name) => name !== id)).toEqual([])
  expect(await update(`Version ${++version}.`)).toBe(`updated: Version ${version}.`)
  expect(beside()).toEqual([])
  // Six updates, each with a clone, and the engine started again twice: more than a slow computer does in the usual time.
}, 180_000)
