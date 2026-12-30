import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { parse } from 'yaml'

// The workflow Release cannot be tried without making a release. So its own scripts run here as they stand in the file,
// with a stand-in for `gh` whose draft is a folder: what they attest is what they put into the draft, and nothing is
// published that is not both. What only GitHub does, the signing itself, is not tried here.

interface Step {
  id?: string
  name?: string
  uses?: string
  run?: string
  shell?: string
  env?: Record<string, string>
  with?: Record<string, string>
}
interface Job {
  needs?: string | string[]
  environment?: string
  permissions?: Record<string, string>
  outputs?: Record<string, string>
  steps: Step[]
}

const ROOT = join(import.meta.dirname, '../../..')
const workflow = parse(readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8')) as {
  permissions: Record<string, string>
  jobs: Record<string, Job>
}
const { jobs } = workflow
const jobOf = (name: string) => {
  const job = jobs[name]
  if (!job) throw new Error(`release.yml has no job ${name}`)
  return job
}
const stepOf = (job: string, name: string) => {
  const step = jobOf(job).steps.find((one) => one.name === name)
  if (!step?.run) throw new Error(`The job ${job} has no step "${name}" with a script`)
  return step
}

/** An expression in the file of a workflow. */
const the = (what: string) => `\${{ ${what} }}`

test('docs/verify-download.md tells everybody to accept only this workflow on the main branch', () => {
  const page = readFileSync(join(ROOT, 'docs/verify-download.md'), 'utf8')
  for (const option of [
    '--repo myatminlu/vecdo',
    '--signer-workflow myatminlu/vecdo/.github/workflows/release.yml',
    '--source-ref refs/heads/main',
  ])
    expect(page.split(option), option).toHaveLength(4)
})

describe('who can sign', () => {
  test('only the job `attest`, which can do nothing else and runs nothing of npm or the repository', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' })
    const signs = Object.entries(jobs).filter(([, { permissions }]) => permissions?.['id-token'])
    expect(signs.map(([name]) => name)).toEqual(['attest'])
    const attest = jobOf('attest')
    expect(attest.permissions).toEqual({ 'id-token': 'write', attestations: 'write' })
    expect(attest.environment).toBeUndefined()
    expect(attest.steps.flatMap(({ uses }) => uses ?? [])).toEqual([expect.stringMatching(/^actions\/attest@/)])
    expect(JSON.stringify(attest)).not.toContain('secrets.')
  })

  test('nothing is published before it, and both approvals of the owner stay', () => {
    expect(jobOf('attest').needs).toEqual(['build', 'windows'])
    expect(jobOf('publish').needs).toEqual(['build', 'windows', 'attest'])
    expect(Object.entries(jobs).map(([name, { environment }]) => [name, environment])).toEqual([
      ['build', 'release'],
      ['windows', undefined],
      ['attest', undefined],
      ['publish', 'publish'],
    ])
    expect(jobOf('publish').steps.at(-1)?.run).toContain('--draft=false')
  })

  test('the digests come from the jobs that made the files, never from the draft', () => {
    for (const job of ['build', 'windows']) expect(jobOf(job).outputs?.digests).toBe(the('steps.draft.outputs.digests'))
    const digests = { MAC: the('needs.build.outputs.digests'), WINDOWS: the('needs.windows.outputs.digests') }
    expect(jobOf('attest').steps[0]?.env).toEqual(digests)
    expect(stepOf('publish', CHECK).env).toMatchObject(digests)
    expect(jobOf('attest').steps[1]?.with).toEqual({ 'subject-checksums': `${the('runner.temp')}/digests` })
  })
})

const CHECK = 'The files of the draft are the ones that were built and attested'

/** The files of a release, as v0.1.10 had them. */
const MAC = [
  'Vecdo.dmg',
  'Vecdo-Intel.dmg',
  'release/RELEASES-darwin-arm64.json',
  'release/RELEASES-darwin-x64.json',
  'release/Vecdo-0.1.10-arm64-mac.zip',
  'release/Vecdo-0.1.10-x64-mac.zip',
  'release/Vecdo-0.1.9-to-0.1.10-arm64.delta',
  'release/Vecdo-0.1.9-to-0.1.10-x64.delta',
]
const WINDOWS = ['Vecdo-Setup-0.1.10.exe', 'latest.yml', 'Vecdo-Setup-0.1.10.exe.blockmap']
const ALL = [...MAC, ...WINDOWS].map((name) => basename(name)).sort()

// `gh` of a release: its draft is the folder $DRAFT. It knows an attestation for each digest in the file $ATTESTED.
const GH = `#!/bin/bash
set -eu
echo "$*" >> "$LOG"
case "$1 $2" in
  'release create' | 'release upload')
    for one in "$@"; do if [ -f "$one" ]; then cp "$one" "$DRAFT/"; fi; done ;;
  'release view') cat "$STATE" ;;
  'release download') mkdir -p files && cp "$DRAFT"/* files/ ;;
  'attestation verify') grep -q "^$(shasum -a 256 "$3" | cut -d' ' -f1) " "$ATTESTED" ;;
  *) echo "not expected: $*" >&2; exit 1 ;;
esac
`
// The one of Git for Windows marks each file as binary, with a star before its name.
const SHA256SUM = `#!/bin/bash\nexec shasum -a 256 -b "$@"\n`

const made: string[] = []
afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/** A run of the workflow up to where its files are attested, in a folder of its own. */
function release() {
  const root = mkdtempSync(join(tmpdir(), 'vecdo-release-'))
  made.push(root)
  const at = (...path: string[]) => join(root, ...path)
  for (const folder of ['bin', 'draft', 'temp', 'work']) mkdirSync(at(folder))
  for (const [name, script] of [
    ['gh', GH],
    ['sha256sum', SHA256SUM],
  ] as const) {
    writeFileSync(at('bin', name), script)
    chmodSync(at('bin', name), 0o755)
  }
  writeFileSync(at('state'), 'true\n')
  const env = {
    PATH: `${at('bin')}${delimiter}${process.env.PATH}`,
    LC_ALL: 'C',
    LOG: at('log'),
    DRAFT: at('draft'),
    STATE: at('state'),
    ATTESTED: at('temp', 'digests'),
    RUNNER_TEMP: at('temp'),
    GITHUB_REPOSITORY: 'myatminlu/vecdo',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: '82ed9f5d8ec7df28e44918854f5f14c24b57bef7',
    VERSION: '0.1.10',
  }

  /** Runs the script of a step as GitHub does, and gives what it wrote as its output `digests`. */
  function run(step: Step, more: Record<string, string> = {}, cwd = at('work')) {
    const output = at('output')
    writeFileSync(output, '')
    writeFileSync(at('script.sh'), step.run ?? '')
    const options = step.shell === 'bash' ? ['--noprofile', '--norc', '-eo', 'pipefail'] : ['-e']
    execFileSync('/bin/bash', [...options, at('script.sh')], {
      cwd,
      env: { ...env, GITHUB_OUTPUT: output, ...more },
      stdio: 'pipe',
    })
    return /^digests<<END\n([\s\S]*?)\nEND\n$/.exec(readFileSync(output, 'utf8'))?.[1] ?? ''
  }

  const make = (names: string[], words = 'as built') => {
    for (const name of names) {
      const file = at('work', 'apps/desktop/dist', name)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, `${name} ${words}`)
    }
  }
  const outputs = { MAC: '', WINDOWS: '' }
  const windows = (words?: string) => {
    make(WINDOWS, words)
    const FILES = WINDOWS.map((name) => `apps/desktop/dist/${name}`).join(' ')
    outputs.WINDOWS = run(stepOf('windows', 'Into the draft'), { FILES })
  }
  const attest = () => run(jobOf('attest').steps[0] as Step, outputs)
  make(MAC)
  outputs.MAC = run(stepOf('build', 'A draft release'))
  windows()
  attest()

  return {
    at,
    outputs,
    windows,
    attest,
    /** The check of `publish`, in a new folder as on a new runner. */
    check: () => run(stepOf('publish', CHECK), outputs, mkdtempSync(at('publish-'))),
    log: () => readFileSync(at('log'), 'utf8').trim().split('\n'),
    /** What `actions/attest` reads in the file of the digests: a name and its SHA-256. */
    attested: () =>
      readFileSync(env.ATTESTED, 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const [, digest, name] = /^([0-9a-f]{64}) [ *](.+)$/.exec(line) ?? []
          return { name, digest }
        }),
    published: () => writeFileSync(at('state'), 'false\n'),
  }
}

// The runners of the jobs have bash, and the job for Windows runs its script with that of Git, which a test on Windows
// would have to find first. The scripts are the same everywhere.
describe.skipIf(process.platform === 'win32')('the files of a release', () => {
  test('each file that goes into the draft is attested, by its name and what is in it, and nothing else', () => {
    const run = release()
    expect(readdirSync(run.at('draft')).sort()).toEqual(ALL)
    const inDraft = ALL.map((name) => ({
      name,
      digest: createHash('sha256')
        .update(readFileSync(run.at('draft', name)))
        .digest('hex'),
    }))
    expect(run.attested().sort((a, b) => ((a.name ?? '') < (b.name ?? '') ? -1 : 1))).toEqual(inDraft)
  })

  test('before publishing, each file is checked as docs/verify-download.md says, and for exactly this commit', () => {
    const run = release()
    run.check()
    const checks = run.log().filter((line) => line.startsWith('attestation verify'))
    expect(checks).toEqual(
      ALL.map(
        (name) =>
          `attestation verify ${name} --repo myatminlu/vecdo --signer-workflow myatminlu/vecdo/.github/workflows/release.yml --source-ref refs/heads/main --source-digest 82ed9f5d8ec7df28e44918854f5f14c24b57bef7 --deny-self-hosted-runners`,
      ),
    )
  })

  test('a file that was changed, added, removed or given another name in the draft stops the release', () => {
    const changes: ((draft: string) => void)[] = [
      (draft) => writeFileSync(join(draft, 'Vecdo.dmg'), 'another app'),
      (draft) => writeFileSync(join(draft, 'Vecdo-Tool.exe'), 'one more'),
      (draft) => writeFileSync(join(draft, 'Vecdo-2.dmg'), readFileSync(join(draft, 'Vecdo.dmg'))),
      (draft) => rmSync(join(draft, 'latest.yml')),
      (draft) => writeFileSync(join(draft, 'Vecdo.dmg'), readFileSync(join(draft, 'Vecdo-Intel.dmg'))),
    ]
    for (const change of changes) {
      const run = release()
      change(run.at('draft'))
      expect(() => run.check(), String(change)).toThrow()
    }
  })

  test('a file without an attestation stops the release', () => {
    const run = release()
    const lines = readFileSync(run.at('temp', 'digests'), 'utf8').split('\n')
    writeFileSync(run.at('temp', 'digests'), lines.filter((line) => !line.endsWith('latest.yml')).join('\n'))
    expect(() => run.check()).toThrow()
  })

  test('digests that GitHub left out stop before anything is signed', () => {
    for (const gone of ['MAC', 'WINDOWS'] as const) {
      const run = release()
      run.outputs[gone] = ''
      expect(() => run.attest(), gone).toThrow(/gave no digests/)
    }
  })

  test('Windows made again before publishing: the new files need an attestation of their own', () => {
    const run = release()
    run.windows('made again')
    expect(() => run.check()).toThrow()
    run.attest()
    run.check()
  })

  test('Windows made again never replaces the files of a release that is published', () => {
    const run = release()
    run.published()
    expect(() => run.windows('made again')).toThrow()
    expect(readFileSync(run.at('draft', 'latest.yml'), 'utf8')).toBe('latest.yml as built')
  })
})
