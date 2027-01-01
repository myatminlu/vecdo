import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  type Around,
  couldPutLive,
  mayRunAfterMerge,
  readWorkflow,
  runsForEachPull,
  type Workflow,
} from '../src/github-workflows.ts'
import { changesItsChecks, type Files, filesAt, goesLive } from '../src/goes-live.ts'

// Whether a merge into the main branch puts something live, from what GitHub says: what the workflows that it starts are
// able to do, and every trace of a host, an app or a server that follows the branch.

const ROOT = join(import.meta.dirname, '../../..')
const WORKFLOWS = '.github/workflows'
const textOf = (path: string) => readFileSync(join(ROOT, path), 'utf8')

function workflow(text: string, path = `${WORKFLOWS}/work.yml`): Workflow {
  const read = readWorkflow(path, text)
  if (!read) throw new Error(`No workflow: ${text}`)
  return read
}

/** A workflow with one job of some lines. */
const job = (lines: string, before = 'permissions: { contents: read }') =>
  workflow(`on: push\n${before}\njobs:\n  work:\n${lines.replace(/^/gm, '    ')}\n`)

/** An expression in the file of a workflow. */
const the = (what: string) => `\${{ ${what} }}`

const around = (files: Record<string, string> = {}, readsOnly = true): Around => ({
  readsOnly,
  file: async (path) => files[path] ?? null,
})

test('what is no workflow is not read as one', () => {
  for (const text of ['', 'on: push', 'jobs: { a: {} }', 'on: [push\njobs: {', '- a\n- b'])
    expect(readWorkflow('a.yml', text), text).toBeNull()
})

describe('what a merge starts', () => {
  test.each([
    ['on: push', true],
    ['on: [push, pull_request]', true],
    ['on: { push: { branches: [main] } }', true],
    ['on: { push: { branches: ["**"] } }', true],
    ['on: { push: { branches: [dev] } }', false],
    // A pattern that Vecdo does not work out may take it in.
    ['on: { push: { branches: ["ma*"] } }', true],
    ['on: { push: { branches: ["**", "!main"] } }', true],
    ['on: { push: { branches-ignore: [main] } }', false],
    ['on: { push: { tags: ["v*"] } }', false],
    ['on: { push: { tags: ["v*"], branches: [main] } }', true],
    ['on: { schedule: [{ cron: "0 0 * * *" }] }', true],
    ['on: { workflow_run: { workflows: [CI], types: [completed] } }', true],
    ['on: { workflow_run: { workflows: [CI], branches: [dev] } }', false],
    // GitHub deletes the branch of a merged pull request, and closes that and its issues.
    ['on: delete', true],
    ['on: { pull_request: { types: [closed] } }', true],
    ['on: { issues: { types: [closed] } }', true],
    ['on: { issues: { types: [opened] } }', false],
    ['on: pull_request', false],
    ['on: [workflow_dispatch, release, issue_comment]', false],
    // One that is new to Vecdo counts.
    ['on: something_new', true],
  ])('%s: %s', (on, starts) => {
    expect(mayRunAfterMerge(workflow(`${on}\njobs: { a: { runs-on: ubuntu-latest } }`), 'main')).toBe(starts)
  })
})

describe('what runs for every pull request', () => {
  test.each([
    ['on: pull_request', 'pull_request'],
    ['on: { push: { branches: [main] }, pull_request: }', 'pull_request'],
    ['on: { pull_request: { branches: [main] } }', 'pull_request'],
    ['on: { pull_request: { branches: [dev] } }', null],
    ['on: { pull_request: { types: [opened] } }', null],
    ['on: { pull_request: { types: [opened, synchronize] } }', 'pull_request'],
    // Whether it runs depends on what the pull request changes.
    ['on: { pull_request: { paths: ["src/**"] } }', null],
    ['on: { pull_request: { paths-ignore: ["docs/**"] } }', null],
    ['on: push', 'push'],
    ['on: { push: { branches: [main] } }', null],
    ['on: { push: { branches: ["vecdo/**"] } }', null],
    ['on: pull_request_target', null],
    ['on: workflow_dispatch', null],
  ])('%s: %s', (on, runs) => {
    const read = workflow(`${on}\njobs: { a: { runs-on: ubuntu-latest } }`)
    expect(runsForEachPull(read, { base: 'main', head: 'vecdo/work' })).toBe(runs)
  })
})

describe('what a job could put live', () => {
  const HOSTED = 'runs-on: ubuntu-latest\n'
  const QUIET = 'uses: actions/github-script@v9'

  test.each([
    ['a token that only reads', `${HOSTED}steps: [{ run: pnpm test }, { run: cargo build --release }]`],
    [
      'machines from a matrix',
      `strategy: { matrix: { os: [macos-15-intel, ubuntu-24.04] } }\nruns-on: ${the('matrix.os')}`,
    ],
    ['its own token', `${HOSTED}steps: [{ run: pnpm test, env: { T: "${the('secrets.GITHUB_TOKEN')}" } }]`],
    ['its own token in small letters', `${HOSTED}env: { T: "${the('secrets.github_token')}" }`],
    ['a setting that is no address', `${HOSTED}steps: [{ run: "pnpm test ${the('vars.LEVEL')}" }]`],
    [
      'the key of a report',
      `${HOSTED}steps: [{ uses: codecov/codecov-action@v5, with: { token: "${the('secrets.C')}" } }]`,
    ],
  ])('nothing with %s', async (_, lines) => {
    expect(await couldPutLive(job(lines), around())).toBeNull()
  })

  test.each([
    ['its words', `${HOSTED}steps: [{ run: pnpm deploy }]`, 'deploys or publishes, by its own words'],
    ['npm', `${HOSTED}steps: [{ run: npm publish }]`, 'by its own words'],
    ['a release', `${HOSTED}steps: [{ run: gh release create v1 }]`, 'by its own words'],
    [
      'the address of a hook',
      `${HOSTED}steps: [{ run: "curl https://api.host.com/build_hooks/1" }]`,
      'by its own words',
    ],
    ['an environment', `${HOSTED}environment: production`, 'deploys to an environment'],
    [
      'a secret',
      `${HOSTED}steps: [{ run: ./ship.sh, env: { KEY: "${the('secrets.HOST_KEY')}" } }]`,
      'gets the secret HOST_KEY',
    ],
    [
      'a secret in capitals',
      `${HOSTED}steps: [{ run: ./ship.sh, env: { KEY: "${the('Secrets.HOST_KEY')}" } }]`,
      'gets the secret HOST_KEY',
    ],
    [
      'a secret over the end of a line',
      `${HOSTED}steps:\n  - run: |\n      ./ship.sh \${{\n      secrets.HOST_KEY }}`,
      'gets the secret HOST_KEY',
    ],
    [
      'the address of a hook in a variable of a step',
      `${HOSTED}steps: [{ run: 'curl "$TO"', env: { TO: "https://api.host.com/build_hooks/1" } }]`,
      'by its own words',
    ],
    [
      'the address of a hook in what an action gets',
      `${HOSTED}steps: [{ uses: some/request@v1, with: { url: "https://api.host.com/deploy/1?key=2" } }]`,
      'by its own words',
    ],
    [
      'an address that a file does not say',
      `${HOSTED}steps: [{ run: "curl -X POST ${the('vars.HOST_WEBHOOK')}" }]`,
      'uses an address that only the settings of the repository say',
    ],
    ['a secret by another way', `${HOSTED}env: { KEY: "${the("secrets['HOST_KEY']")}" }`, 'gets the secret HOST_KEY'],
    [
      'all secrets',
      `${HOSTED}steps: [{ run: ./ship.sh, env: { ALL: "${the('toJSON(secrets)')}" } }]`,
      'gets the secret every secret',
    ],
    ['another machine', 'runs-on: [self-hosted, linux]', 'runs on a machine that Vecdo does not know'],
    [
      'a machine of a setting',
      `runs-on: ${the(`fromJSON(vars.RUNS_ON || '"ubuntu-latest"')`)}`,
      'a machine that Vecdo does not know',
    ],
    [
      'a machine of a matrix',
      `strategy: { matrix: { os: [ubuntu-latest], include: [{ os: my-server }] } }\nruns-on: ${the('matrix.os')}`,
      'a machine that',
    ],
    ['a workflow of elsewhere', 'uses: me/shared/.github/workflows/ci.yml@main', 'which Vecdo cannot read'],
    ['secrets for another workflow', 'uses: ./.github/workflows/b.yml\nsecrets: inherit', 'passes every secret on'],
    [
      'more rights of its own',
      `${HOSTED}permissions: { contents: write }\nsteps: [{ run: ./ship.sh }]`,
      'may write to the repository',
    ],
    [
      'a sign-in elsewhere',
      `${HOSTED}permissions: { id-token: write }\nsteps: [{ run: ./ship.sh }]`,
      'may write to the repository',
    ],
    [
      'an action that Vecdo does not know',
      `${HOSTED}permissions: write-all\nsteps: [{ uses: some/action@v1 }]`,
      'may write to the repository',
    ],
    [
      'a script that starts another',
      `${HOSTED}permissions: { actions: write }\nsteps: [{ ${QUIET}, with: { script: "github.rest.actions.createWorkflowDispatch({})" } }]`,
      'may write',
    ],
  ])('something with %s', async (_, lines, why) => {
    expect(await couldPutLive(job(lines), around())).toContain(why)
  })

  test('a token without said rights has those of the repository', async () => {
    const lines = `${HOSTED}steps: [{ uses: actions/checkout@v7 }, { run: pnpm test }]`
    expect(await couldPutLive(job(lines, ''), around({}, true))).toBeNull()
    expect(await couldPutLive(job(lines, ''), around({}, false))).toContain('may write to the repository')
    // Known actions alone do nothing with it.
    expect(await couldPutLive(job(`${HOSTED}steps: [{ uses: actions/checkout@v7 }]`, ''), around({}, false))).toBeNull()
  })

  test('a workflow says it by its name or its file', async () => {
    const text = 'on: push\npermissions: {}\njobs: { a: { runs-on: ubuntu-latest, steps: [{ run: ./ship.sh }] } }'
    expect(await couldPutLive(workflow(text), around())).toBeNull()
    expect(await couldPutLive(workflow(`name: Deploy the site\n${text}`), around())).toContain('by its own name')
    expect(await couldPutLive(workflow(text, `${WORKFLOWS}/publish.yml`), around())).toContain('by its own name')
  })

  test('a workflow of the repository that it calls is read too', async () => {
    const calls = job('uses: ./.github/workflows/b.yml')
    const called = (lines: string) => ({ [`${WORKFLOWS}/b.yml`]: `on: workflow_call\njobs: { b: { ${lines} } }` })
    expect(await couldPutLive(calls, around(called('runs-on: ubuntu-latest, steps: [{ run: pnpm test }]')))).toBeNull()
    expect(await couldPutLive(calls, around(called('runs-on: ubuntu-latest, environment: live')))).toContain('b.yml')
    expect(await couldPutLive(calls, around())).toContain('cannot read')
    // One that calls itself has no end.
    expect(await couldPutLive(calls, around(called('uses: ./.github/workflows/b.yml')))).toContain('cannot read')
  })

  test('a script with more rights has to name nothing that releases, also in the files that it takes in', async () => {
    const script = (text: string, files = {}) =>
      couldPutLive(
        job(
          `${HOSTED}permissions: { contents: write }\nsteps:\n  - ${QUIET}\n    with:\n      script: |\n        ${text}`,
        ),
        around(files),
      )
    expect(await script('github.rest.issues.createComment({})')).toBeNull()
    expect(
      await script("require('./scripts/a.cjs')()", {
        'scripts/a.cjs': '// Never a release.\nmodule.exports = () => 1',
      }),
    ).toBeNull()
    expect(
      await script("require('./scripts/a.cjs')()", { 'scripts/a.cjs': 'g.rest.repos.createRelease({})' }),
    ).toContain('may write')
    // A file that is not there, or that the pull request changes, and one whose name is made up only when it runs.
    expect(await script("require('./scripts/a.cjs')()")).toContain('may write')
    expect(await script('require(process.env.A)', { 'scripts/a.cjs': '' })).toContain('may write')
    expect(await script("require('node:child_process').execSync('./ship.sh')")).toContain('may write')
    expect(await script("await fetch('https://api.host.com')")).toContain('may write')
  })
})

/** What GitHub says of a repository where nothing goes live, and what a test says otherwise. */
interface Said {
  tip?: Record<string, string>
  head?: Record<string, string>
  pages?: boolean
  /** The organisation that it is of, and how many webhooks that has. */
  organisation?: string
  shared?: unknown
  rights?: unknown
  hooks?: unknown
  keys?: unknown
  deployments?: unknown
  apps?: [string | null, number][]
  statuses?: (string | null)[]
}

const CI = 'on: [push, pull_request]\npermissions: { contents: read }\njobs: { a: { runs-on: ubuntu-latest } }'
const FAILS = Symbol('GitHub does not answer')

async function asksGitHub(said: Said) {
  const tip = said.tip ?? { [`${WORKFLOWS}/ci.yml`]: CI, 'src/index.ts': '' }
  const head = { ...tip, 'src/new.ts': '', ...said.head }
  // The id of what is in a file is its text here.
  const filesOf = (all: Record<string, string>): Files => new Map(Object.entries(all))
  const answers: [RegExp, unknown][] = [
    [/^$/, { pages: said.pages ?? false, organisation: said.organisation ?? null }],
    [/^\/orgs\/our-shop\/hooks/, said.shared ?? 0],
    [/^actions\/permissions/, said.rights ?? 'read'],
    [/^hooks/, said.hooks ?? 0],
    [/^keys/, said.keys ?? 0],
    [/^deployments/, said.deployments ?? []],
  ]
  const seen = {
    status: said.statuses ? { contexts: said.statuses.map((login) => ({ creator: login ? { login } : null })) } : null,
    checkSuites: {
      nodes: (said.apps ?? [['github-actions', 3]]).map(([slug, totalCount]) => ({
        app: slug ? { slug } : null,
        checkRuns: { totalCount },
      })),
    },
  }
  return goesLive(
    {
      look: async (_, path) => {
        const [, answer] = answers.find(([pattern]) => pattern.test(path)) ?? [null, FAILS]
        if (answer === FAILS) throw new Error(`GitHub did not answer: ${path}`)
        return answer
      },
      query: async () => ({ head: seen, defaultBranchRef: { target: { history: { nodes: [seen] } } } }),
      textAt: async (_, path) => tip[path] ?? Promise.reject(new Error('Not Found')),
    },
    {
      ...{ repo: 'me/shop', base: 'main', tip: 'a', head: 'b' },
      files: { tip: filesOf(tip), head: filesOf(head), parted: filesOf(tip) },
    },
  )
}

test('nothing goes live where every trace is known as harmless', async () => {
  const { why, workflows } = await asksGitHub({
    apps: [
      ['github-actions', 3],
      ['claude', 1],
      ['expo', 0],
    ],
    statuses: ['github-actions'],
    organisation: 'our-shop',
    deployments: [
      { app: 'github-actions', by: 'me' },
      { app: null, by: 'github-actions[bot]' },
    ],
    head: { 'examples/web/vercel.json': '{}', 'docs/render.md': '' },
  })
  expect(why).toBeNull()
  expect(workflows.map(({ path }) => path)).toEqual([`${WORKFLOWS}/ci.yml`])
})

describe('a merge that goes live, or of which Vecdo cannot tell', () => {
  const LIVE = 'A merge into main goes live there: '
  const UNKNOWN = 'Vecdo cannot tell whether a merge into main goes live there: '
  test.each<[string, Said, string]>([
    ['the file of a host', { tip: { 'vercel.json': '{}' } }, `${LIVE}it has vercel.json`],
    ['one deeper', { tip: { 'apps/api/render.yaml': '' } }, `${LIVE}it has apps/api/render.yaml`],
    ['one that the pull request brings', { head: { 'fly.toml': '' } }, `${LIVE}it has fly.toml`],
    ['an action that others take', { tip: { 'action.yml': '' } }, `${LIVE}it has action.yml, which others take`],
    ['GitHub Pages', { pages: true }, `${LIVE}GitHub Pages`],
    ['a deployment of a host', { deployments: [{ app: 'render', by: 'me' }] }, `${LIVE}render deployed it before`],
    [
      'one of an app without a name',
      { deployments: [{ app: null, by: 'vercel[bot]' }] },
      `${LIVE}vercel[bot] deployed`,
    ],
    ['a webhook', { hooks: 1 }, `${UNKNOWN}a webhook`],
    ['a webhook of its organisation', { organisation: 'our-shop', shared: 1 }, `${UNKNOWN}a webhook`],
    [
      'an organisation that does not show its webhooks',
      { organisation: 'our-shop', shared: FAILS },
      `${UNKNOWN}it is of the organisation our-shop, whose webhooks GitHub does not show you`,
    ],
    [
      'the workflows of an app deeper',
      { tip: { 'apps/mobile/.eas/workflows/a.yml': '' } },
      `${LIVE}it has apps/mobile`,
    ],
    ['a deploy key', { keys: 1 }, `${UNKNOWN}another server has a key`],
    ['a user who is no admin', { hooks: FAILS }, `${UNKNOWN}you are no admin`],
    ['an app that Vecdo does not know', { apps: [['some-host', 0]] }, `${UNKNOWN}the app some-host works with it`],
    ['an app that did something', { apps: [['expo', 2]] }, `${UNKNOWN}the app expo`],
    ['a status of somebody', { statuses: ['netlify[bot]'] }, `${UNKNOWN}netlify[bot] says there`],
    ['deployments that GitHub does not show', { deployments: FAILS }, `${UNKNOWN}GitHub could not be asked`],
    ['a workflow that it cannot read', { tip: { [`${WORKFLOWS}/a.yml`]: 'on: [' } }, `${UNKNOWN}it cannot read`],
    [
      'a workflow with a secret',
      {
        tip: {
          [`${WORKFLOWS}/a.yml`]: CI.replace('ubuntu-latest', `ubuntu-latest, env: { K: "${the('secrets.KEY')}" }`),
        },
      },
      `${UNKNOWN}the job "a" of a.yml gets the secret KEY`,
    ],
  ])('%s', async (_, said, why) => {
    expect((await asksGitHub(said)).why).toContain(why)
  })

  test('whether that may publish something, and not only deploy', async () => {
    const publishes = async (said: Said) => (await asksGitHub(said)).publishes
    for (const said of [
      { tip: { 'vercel.json': '' } },
      { pages: true },
      { deployments: [{ app: 'render', by: 'me' }] },
    ])
      expect([said, await publishes(said)]).toEqual([said, false])
    const mays = ['action.yml', 'Jenkinsfile', 'apps/a/.eas/workflows/b.yml'].map((path) => ({ tip: { [path]: '' } }))
    for (const said of [...mays, { hooks: 1 }]) expect([said, await publishes(said)]).toEqual([said, true])
    expect(await publishes({})).toBe(false)
  })

  test('a script with more rights that the pull request changes', async () => {
    const steps = 'steps: [{ uses: actions/github-script@v9, with: { script: "require(\'./a.cjs\')()" } }]'
    const path = `${WORKFLOWS}/a.yml`
    const tip = {
      [path]: `on: schedule\njobs: { a: { runs-on: ubuntu-latest, ${steps} } }`,
      'a.cjs': 'module.exports = 1',
    }
    expect((await asksGitHub({ tip, rights: 'write' })).why).toBeNull()
    expect((await asksGitHub({ tip, rights: 'write', head: { 'a.cjs': 'x' } })).why).toContain('may write')
    // Whether a token only reads is not known where GitHub does not say it.
    expect(
      (
        await asksGitHub({
          tip: { [path]: tip[path]?.replace(/steps.*\]/, 'steps: [{ run: x }]') ?? '' },
          rights: FAILS,
        })
      ).why,
    ).toContain('may write')
  })
})

test('a repository with more files than GitHub lists is not known', async () => {
  const github = (truncated: boolean) => ({ look: async () => ({ truncated, files: [['a.ts', '1']] }) })
  expect(await filesAt(github(false), 'me/shop', 'a')).toEqual(new Map([['a.ts', '1']]))
  await expect(filesAt(github(true), 'me/shop', 'a')).rejects.toThrow('more files than GitHub lists')
})

test('a pull request that changes what checks it', () => {
  const files = (all: Record<string, string>): Files => new Map(Object.entries(all))
  const before = { [`${WORKFLOWS}/ci.yml`]: '1', 'src/a.ts': '1', CODEOWNERS: '1', '.circleci/config.yml': '1' }
  const changes = (head: Record<string, string>) => changesItsChecks(files(before), files(head))
  expect(changes({ ...before, 'src/a.ts': '2', 'src/b.ts': '1' })).toBeNull()
  expect(changes({ ...before, [`${WORKFLOWS}/ci.yml`]: '2' })).toBe(`${WORKFLOWS}/ci.yml`)
  expect(changes({ ...before, [`${WORKFLOWS}/more.yml`]: '1' })).toBe(`${WORKFLOWS}/more.yml`)
  expect(changes({ ...before, '.github/actions/setup/action.yml': '1' })).toBe('.github/actions/setup/action.yml')
  expect(changes({ ...before, 'ci/setup/action.yml': '1' })).toBe('ci/setup/action.yml')
  expect(changes({ ...before, '.circleci/config.yml': '2' })).toBe('.circleci/config.yml')
  expect(changes({ ...before, 'apps/a/.eas/workflows/b.yml': '1' })).toBe('apps/a/.eas/workflows/b.yml')
  const { CODEOWNERS: _, ...without } = before
  expect(changes(without)).toBe('CODEOWNERS')
})

// So that Vecdo's own tasks can merge: when this fails, a workflow of this repository is able to put something live.
test('the workflows of this repository that a merge starts put nothing live', async () => {
  const paths = readdirSync(join(ROOT, WORKFLOWS)).map((name) => `${WORKFLOWS}/${name}`)
  const read = paths.map((path) => workflow(textOf(path), path))
  const after = read.filter((one) => mayRunAfterMerge(one, 'main'))
  expect(after.map(({ name }) => name)).toEqual(['CI', 'CLA'])
  for (const one of after)
    expect(await couldPutLive(one, { readsOnly: true, file: async (path) => textOf(path) })).toBeNull()
  // A release is started by hand alone, and Vecdo knows it as one.
  const release = read.find(({ path }) => path.endsWith('release.yml'))
  expect(release && (await couldPutLive(release, around()))).toContain('release.yml')
  const forEach = read.map((one) => [one.name, runsForEachPull(one, { base: 'main', head: 'vecdo/work' })])
  expect(forEach.filter(([, event]) => event)).toEqual([['CI', 'pull_request']])
})
