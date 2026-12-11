// A GitHub CLI for the tests of the merges of the Decider. It answers from a plan in a JSON file, its first argument,
// which a test can change while a merge waits, and keeps each call in the file next to it.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'

const [planFile = '', ...args] = process.argv.slice(2)
const plan = JSON.parse(readFileSync(planFile, 'utf8'))
// After the plan is read: a test that waits for this call may change the plan at once for the next one.
appendFileSync(`${planFile}.calls`, `${JSON.stringify(args)}\n`)
const say = (value) => process.stdout.write(typeof value === 'string' ? value : JSON.stringify(value))
const fail = (message) => {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}
const idIn = (path, pattern) => pattern.exec(path)?.[1] ?? ''

const [group, verb] = args
if (group === 'api') {
  const path = args.find((arg) => arg === 'user' || arg.startsWith('repos/')) ?? ''
  if (path === 'user') say(`${plan.login}\n`)
  else if (/\/commits\/[^/]+\/check-runs/.test(path)) say({ check_runs: plan.checkRuns ?? [] })
  else if (/\/commits\/[^/]+\/status$/.test(path)) say({ statuses: plan.statuses ?? [] })
  else if (/\/actions\/runs\?/.test(path)) say({ workflow_runs: plan.workflowRuns ?? [] })
  else if (/\/actions\/jobs\/\d+$/.test(path))
    say(
      plan.jobs?.[idIn(path, /jobs\/(\d+)$/)] ?? {
        steps: [{ name: 'Run the checks' }],
        runner_name: 'GitHub Actions 1',
      },
    )
  else if (/\/check-runs\/\d+\/annotations$/.test(path)) say(plan.annotations?.[idIn(path, /check-runs\/(\d+)/)] ?? [])
  else fail(`gh: no answer for api ${path}`)
} else if (group === 'repo' && verb === 'view') {
  say({
    defaultBranchRef: { name: plan.defaultBranch ?? 'main' },
    mergeCommitAllowed: plan.mergeCommitAllowed ?? true,
    squashMergeAllowed: true,
    rebaseMergeAllowed: true,
  })
} else if (group === 'pr' && verb === 'view') {
  if (!plan.pr) fail(`no pull requests found for branch "${args[2]}"`)
  say(plan.pr)
} else if (group === 'pr' && verb === 'merge') {
  if (plan.mergeError) fail(plan.mergeError)
  plan.pr.state = 'MERGED'
  writeFileSync(planFile, JSON.stringify(plan))
} else fail(`gh: no answer for ${args.join(' ')}`)
