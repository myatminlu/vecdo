import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { DeciderMerge } from '@vecdo/protocol'
import { expect } from 'vitest'
import { REVIEW_INSTRUCTIONS } from '../src/instructions.ts'
import { temporaryFolder, textOf, writeWhole } from './helpers.ts'
import { listOf, type Script, says, together, unasked, uses } from './vecdo-bot-setup.ts'

// A shop whose task has a pull request, with a pretended GitHub (fakes/gh.mjs) that has the commits of a real repository,
// for the tests of what is merged and goes live while nobody is asked. No test touches a real pull request.

export const GH = join(import.meta.dirname, 'fakes', 'gh.mjs')
export const NOTES = join(import.meta.dirname, 'fakes', 'notes-mcp.mjs')
export const REPO = '127.0.0.1/me/shop'
export const CI = '.github/workflows/ci.yml'
export const CI_FILE = `name: CI
on: pull_request
permissions: { contents: read }
jobs: { check: { runs-on: ubuntu-latest, steps: [{ run: pnpm test }] } }
`
export const MERGE = 'gh pr merge 12'
export const DONE = 'Vecdo has merged pull request #12 into main itself'

export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()

export function commit(folder: string, files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  git(folder, 'add', '-A')
  git(folder, 'commit', '--quiet', '--allow-empty', '-m', 'Work')
  return git(folder, 'rev-parse', 'HEAD')
}

/** A check of GitHub Actions as GraphQL gives it. */
export const ran = (conclusion: string | null, name = 'check', { path = CI, event = 'pull_request' } = {}) => ({
  ...{ __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion },
  ...{ startedAt: '2026-12-24T10:00:00Z', isRequired: false },
  checkSuite: { workflowRun: { event, file: { path } } },
})

/** An agent that says this. `meanwhile`: what happens before it does. */
export const answers = (text: string, meanwhile: () => unknown = () => {}): Script =>
  async function* () {
    await meanwhile()
    yield { type: 'text.delta', text }
    yield { type: 'turn.finished' }
  }

export type Plan = Record<string, unknown> & { pr?: Record<string, unknown> }

/**
 * A task that Vecdo Bot leads while nobody is asked, with its work committed and pushed as pull request #12, all of it
 * green. `files`: what the main branch has beside its CI.
 */
export async function shop({
  files = {},
  ...options
}: { files?: Record<string, string> } & Parameters<typeof unasked>[0] = {}) {
  const repository = temporaryFolder()
  for (const [path, text] of Object.entries({ [CI]: CI_FILE, ...files })) {
    mkdirSync(dirname(join(repository, path)), { recursive: true })
    writeFileSync(join(repository, path), text)
  }
  const planFile = join(temporaryFolder(), 'plan.json')
  /** Changes what GitHub says, also while a merge is verified. */
  const github = ({ pr, ...changes }: Plan) => {
    const now = JSON.parse(readFileSync(planFile, 'utf8')) as Plan
    writeWhole(planFile, JSON.stringify({ ...now, ...changes, pr: { ...now.pr, ...pr } }))
  }
  writeFileSync(planFile, JSON.stringify({ login: 'me', repository, checks: [ran('SUCCESS')] }))
  const world = await unasked({
    ...{ repository, githubCommand: [process.execPath, GH, planFile] },
    ...{ settings: { review: true }, merging: { pollMs: 20, waitMs: 3_000, noChecksMs: 200 } },
    ...options,
  })
  const { client, project, plan, task, startOwn, has, eventsOf, inputs } = world
  // Its server cannot be reached, so that fetching from it fails at once.
  git(repository, 'remote', 'set-url', 'origin', 'https://127.0.0.1:9/me/shop.git')
  await client().request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: 'true' }] })
  const own = await task('Shop')
  const { path, branch } = await client()
    .request('workspace.list', {})
    .then((all) => all.find(({ id }) => id === own.workspaceId) ?? { path: '', branch: '' })
  /** The task commits and pushes: its pull request has it at once. */
  const push = (files: Record<string, string>) => {
    const headRefOid = commit(path, files)
    github({ pr: { headRefOid } })
    return headRefOid
  }
  github({
    pr: {
      ...{ number: 12, title: 'Shop', url: `https://${REPO}/pull/12`, state: 'OPEN', isDraft: false },
      ...{ author: { login: 'me' }, isCrossRepository: false, baseRefName: 'main', headRefName: branch },
      ...{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' },
    },
  })
  const head = push({ 'login.ts': 'export const login = () => true\n' })
  const review = (script: Script) => plan.tasks.set('The user asked for this in the task:', script)
  review(answers('VERDICT: OK'))
  /** What its agent is told when it does this in a turn of its own. */
  const does = async (...lines: string[]) => {
    await startOwn(own.id, together(...lines))
    const { lastTurn } = await has('Shop', 'finished')
    return textOf((await eventsOf(own.id)).filter(({ turnId }) => turnId === lastTurn.id))
  }
  /** The line that says all of the merge: which pull request, how, and exactly the newest commit of the task. */
  const whole = (way = 'merge') =>
    `${MERGE} --repo ${REPO} --${way} --match-head-commit ${git(path, 'rev-parse', 'HEAD')}`
  /** Runs a line as the agent of the task would: with a `gh` that nobody answers. */
  const runs = (line: string) => {
    const { status, stderr } = spawnSync(process.execPath, [GH, planFile, ...line.split(' ').slice(1)], {
      encoding: 'utf8',
    })
    return { status, said: stderr.trim() }
  }
  const cards = async (): Promise<DeciderMerge[]> =>
    (await eventsOf(own.id)).flatMap(({ event }) => (event.type === 'merge' ? [event.merge] : []))
  const calls = (): string[][] =>
    existsSync(`${planFile}.calls`)
      ? readFileSync(`${planFile}.calls`, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : []
  return {
    ...world,
    ...{ own, path, branch, repository, head, github, push, review, does, whole, runs, cards, calls },
    /** What the engine merged. */
    merged: () => calls().filter(([group, verb]) => group === 'pr' && verb === 'merge'),
    reviews: () => inputs.filter(({ instructions }) => instructions === REVIEW_INSTRUCTIONS),
    /** Why the newest on the list is the user's. */
    why: async () => (await listOf(world))[0]?.why ?? null,
  }
}

/** What GitHub says of a branch that was made there at this time, by whom and with which commit. */
export const madeAt = (timestamp: number, login: string, after: string) => [
  { timestamp: new Date(timestamp).toISOString(), activity_type: 'branch_creation', actor: { login }, after },
]

/** A pull request that the agent of a task opens from another branch, and what it does then, like pushing that. */
interface Opens {
  name: string
  lines: (head: string) => string[]
  begins?: () => unknown
  opened?: number
  made?: number
  by?: string
  number?: number
  /** What GitHub has as its newest commit, like one that somebody else added. */
  newest?: (own: string) => string
}

/** What the agent of a task does to have other pull requests than #12: `opens` one, or `opensAll` of these in one turn. */
export function opening({ plan, does, github, path }: Awaited<ReturnType<typeof shop>>) {
  const open = new Map<number, Record<string, unknown>>()
  const madeThere: Record<string, unknown> = {}
  const begin = ({ name, begins, opened = 1, made = 1, by = 'me', number = 13, newest = (own) => own }: Opens) => {
    if (begins) begins()
    else git(path, 'switch', '--quiet', '-c', name)
    const head = commit(path, { [`${name}.ts`]: 'export {}\n' })
    const now = Date.now()
    const pr = { number, title: name, headRefName: name, headRefOid: newest(head), createdAt: at(now, opened) }
    const same = { isDraft: false, author: { login: 'me' }, isCrossRepository: false, baseRefName: 'main' }
    const url = `https://${REPO}/pull/${number}`
    open.set(number, { ...pr, ...same, url, state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' })
    madeThere[name] = madeAt(now + made * 1_000, by, head)
    github({ more: [...open.values()], made: madeThere, ranAt: at(now, 60) })
    return head
  }
  /** The agent begins each, commits and opens one from it, and then does its lines, all in one turn. */
  const opensAll = async (all: Opens[]) => {
    const heads: string[] = []
    const asked = `Open ${all.map(({ name }) => name).join(' and ')}`
    plan.tasks.set(asked, async function* (input, stopped) {
      for (const one of all) {
        const head = begin(one)
        heads.push(head)
        for await (const event of uses(...one.lines(head))(input, stopped))
          if (event.type !== 'turn.finished') yield event
      }
      yield* uses('The rest.')(input, stopped)
    })
    return { said: await does(asked), heads }
  }
  const opens = async (name: string, lines: Opens['lines'], how: Omit<Opens, 'name' | 'lines'> = {}) => {
    const { said, heads } = await opensAll([{ name, lines, ...how }])
    return { said, head: heads[0] ?? '' }
  }
  return { opens, opensAll }
}

/** A task whose pull request #12 is merged, and what its agent does to have another one, #13, from another branch. */
export async function second(
  options: Parameters<typeof shop>[0] = {},
  first: (world: Awaited<ReturnType<typeof shop>>) => Promise<unknown> = async () => {},
) {
  const world = await shop(options)
  const { plan, does, branch } = world
  await first(world)
  plan.checks.push(says('yes'))
  expect(await does(`run ${MERGE}`)).toContain(DONE)
  return { ...world, first: branch, ...opening(world) }
}
export const at = (now: number, seconds: number) => new Date(now + seconds * 1_000).toISOString()
