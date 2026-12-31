// A GitHub CLI for the tests of merges. It answers from a plan in a JSON file, its first argument, which a test can
// change while a merge waits, and keeps each call in the file next to it. What GitHub knows of commits and files it takes
// from the repository of the plan. With `--jq` it gives what jq would make of the answer.
import { execFileSync } from 'node:child_process'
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
/**
 * Keeps what this call changed. Another call that reads the plan at this moment finds all of the old one or all of this.
 * `renameOver` is loaded only here, because that takes as long as a whole call, and few of them change anything.
 */
const keep = async () => {
  const { renameOver } = await import('../../src/own-files.ts')
  writeFileSync(`${planFile}.${process.pid}`, JSON.stringify(plan))
  renameOver(`${planFile}.${process.pid}`, planFile)
}
const idIn = (path, pattern) => pattern.exec(path)?.[1] ?? ''
const git = (...words) => execFileSync('git', ['-C', plan.repository, ...words], { encoding: 'utf8' }).trimEnd()
const main = plan.defaultBranch ?? 'main'
/** The pull request of this number or branch. A plan with only one, `pr`, has it for each. `more`: others beside it. */
const pullOf = (which) =>
  plan.more ? [plan.pr, ...plan.more].find((pr) => [String(pr.number), pr.headRefName].includes(which)) : plan.pr

/** Everything of the pull request at one moment, as GraphQL gives it. */
function pullNow(pr) {
  const { headRefOid: oid, headRefName: name, state } = pr
  // A run is of this pull request, and began after it was opened, where a test says nothing else.
  const suite = { createdAt: plan.ranAt ?? '2026-12-24T10:00:00Z', branch: { name } }
  const nodes = (plan.checks ?? []).map((node) =>
    node.checkSuite ? { ...node, checkSuite: { ...suite, ...node.checkSuite } } : node,
  )
  const suites = (plan.suites ?? []).map((one) => ({ ...suite, ...one }))
  const statusCheckRollup = nodes.length > 0 && {
    state: plan.rollup ?? 'SUCCESS',
    contexts: { pageInfo: { hasNextPage: false }, nodes },
  }
  return {
    defaultBranchRef: { name: main, target: { oid: git('rev-parse', main) } },
    pullRequest: {
      ...{ isMergeQueueEnabled: false, createdAt: '2026-12-24T09:00:00Z' },
      timelineItems: { nodes: plan.baseChangedAt ? [{ createdAt: plan.baseChangedAt }] : [] },
      headRef: {
        associatedPullRequests: { nodes: [{ number: pr.number, closedAt: null }, ...(plan.others ?? [])] },
      },
      latestOpinionatedReviews: { nodes: [] },
      mergeCommit: state === 'MERGED' ? { oid: 'c'.repeat(40) } : null,
      ...pr,
      commits: {
        nodes: [
          {
            commit: {
              oid,
              tree: { oid: git('rev-parse', `${oid}^{tree}`) },
              checkSuites: { pageInfo: { hasNextPage: false }, nodes: suites },
              statusCheckRollup: statusCheckRollup || null,
            },
          },
        ],
      },
    },
  }
}

/** Who works with the newest commits of the main branch. */
function around() {
  const seen = {
    status: null,
    checkSuites: {
      nodes: (plan.apps ?? ['github-actions']).map((slug) => ({ app: { slug }, checkRuns: { totalCount: 1 } })),
    },
  }
  return { head: seen, defaultBranchRef: { target: { history: { nodes: [seen] } } } }
}

/** Whether only this is taken from the answer. */
const asks = (jq) => args[args.indexOf('--jq') + 1] === jq

/** What the API says of the repository to who may merge without asking. `undefined` for what it is not asked here. */
function said(path) {
  if (path.startsWith('orgs/')) return plan.sharedHooks
  const [, what = ''] = /^repos\/[^/]+\/[^/]+\/?(.*)$/.exec(path) ?? []
  const [, from, to] = /^compare\/(\w+)\.\.\.(\w+)$/.exec(what) ?? []
  const [, tree] = /^git\/trees\/(\w+)\?recursive=1$/.exec(what) ?? []
  const [, file, at] = /^contents\/(.+)\?ref=(\w+)$/.exec(what) ?? []
  if (what === '') return { pages: plan.pages ?? false, organisation: plan.organisation ?? null }
  if (what === 'actions/permissions/workflow') return 'read'
  const [, branch] = /^activity\?ref=refs%2Fheads%2F([^&]+)&activity_type=branch_creation/.exec(what) ?? []
  if (branch) return plan.made?.[decodeURIComponent(branch)] ?? []
  const [, pushedTo] = /^activity\?ref=refs%2Fheads%2F([^&]+)&per_page/.exec(what) ?? []
  if (pushedTo) {
    const known = plan.pushes?.[decodeURIComponent(pushedTo)]
    return known ?? [{ timestamp: '2026-12-24T09:00:00Z', after: pullOf(decodeURIComponent(pushedTo))?.headRefOid }]
  }
  const [, number] = /^pulls\/(\d+)$/.exec(what) ?? []
  if (number) return asks('.created_at') ? pullOf(number)?.createdAt : { created_at: pullOf(number)?.createdAt }
  const [, ref] = /^commits\/([^/?]+)$/.exec(what) ?? []
  if (ref && asks('.commit.committer.date')) return plan.mainAt ?? '2026-12-24T08:00:00Z'
  if (ref) return { sha: git('rev-parse', decodeURIComponent(ref)) }
  const [, tag] = /^git\/matching-refs\/tags\/(.+)$/.exec(what) ?? []
  if (tag) return (plan.tags ?? []).filter((one) => one.startsWith(tag)).map((one) => `refs/tags/${one}`)
  if (what.startsWith('hooks?')) return plan.hooks === null ? undefined : (plan.hooks ?? 0)
  if (what.startsWith('keys?')) return plan.keys ?? 0
  if (what.startsWith('deployments?')) return plan.deployments ?? []
  if (from && args[args.indexOf('--jq') + 1].startsWith('[.commits[]')) {
    const lines = git('log', '--reverse', '--format=%H%x09%P%x09%s', `${from}..${to}`).split('\n').filter(Boolean)
    return lines.map((line) => {
      const [sha, parents, title] = line.split('\t')
      return { sha, title, parents: parents.split(' ').filter(Boolean) }
    })
  }
  if (from) {
    const commit = git('merge-base', from, to)
    const tip = git('rev-parse', to)
    if (asks('.status')) return commit !== git('rev-parse', from) ? 'diverged' : commit === tip ? 'identical' : 'ahead'
    return { commit, tree: git('rev-parse', `${commit}^{tree}`) }
  }
  if (tree) {
    const files = git('ls-tree', '-r', tree).split('\n')
    return { truncated: false, files: files.map((line) => [line.split('\t')[1], line.split(/\s/)[2]]) }
  }
  return file && git('show', `${at}:${decodeURIComponent(file)}`)
}

const [group, verb] = args
if (group === 'api' && verb === 'graphql') {
  if (plan.down) fail('gh: could not reach the server')
  const number = args.find((arg) => arg.startsWith('number='))?.slice('number='.length)
  say({ data: { repository: number ? pullNow(pullOf(number)) : around() } })
} else if (group === 'api') {
  const path = args.find((arg) => arg === 'user' || /^(repos|orgs)\//.test(arg)) ?? ''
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
  else say((plan.repository && said(path)) ?? fail(`gh: no answer for api ${path}`))
} else if (group === 'repo' && verb === 'view') {
  say({
    defaultBranchRef: { name: plan.defaultBranch ?? 'main' },
    mergeCommitAllowed: plan.mergeCommitAllowed ?? true,
    squashMergeAllowed: true,
    rebaseMergeAllowed: true,
  })
} else if (group === 'pr' && verb === 'view') {
  const pr = pullOf(args[2])
  if (!pr) fail(`no pull requests found for branch "${args[2]}"`)
  if (pr.mergesAfter) {
    pr.mergesAfter--
    if (pr.mergesAfter === 0) pr.state = 'MERGED'
    await keep()
  }
  say(pr)
} else if (group === 'pr' && verb === 'merge') {
  const pr = pullOf(args[2])
  // As the real one does where nobody is at a terminal, whom it could ask how.
  const ways = ['merge', 'squash', 'rebase'].filter((way) => args.includes(`--${way}`))
  if (ways.length === 0) fail('--merge, --rebase, or --squash required when not running interactively')
  if (ways.length > 1) fail('only one of --merge, --rebase, or --squash can be enabled')
  if (ways[0] === 'merge' && plan.mergeCommitAllowed === false)
    fail('Merge commits are not allowed on this repository.')
  const pinned = args[args.indexOf('--match-head-commit') + 1]
  if (args.includes('--match-head-commit') && pinned !== pr.headRefOid)
    fail('Head branch was modified. Review and try the merge again.')
  if (plan.mergeError) fail(plan.mergeError)
  // It merges in the end, and says so only after some looks at it.
  if (plan.mergesAfter) pr.mergesAfter = plan.mergesAfter
  else pr.state = 'MERGED'
  if (plan.mergesInto) pr.baseRefName = plan.mergesInto
  await keep()
  if (plan.answerLost) fail('unexpected end of JSON input')
} else fail(`gh: no answer for ${args.join(' ')}`)
