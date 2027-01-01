import type { GitHub } from './github.ts'
import { couldPutLive, mayRunAfterMerge, readWorkflow, type Workflow } from './github-workflows.ts'

// Whether a merge into the main branch puts something live: a deploy, a release, or what others install straight from
// that branch. For a merge that nobody is asked about (own-merges.ts), as the owner decided on 2026-12-24: never where it
// goes live, and what Vecdo cannot tell is theirs too. All of it is what GitHub itself says of its newest commits, never
// what is in the folder of the task. What cannot be asked or read counts as not known.
//
// GitHub does not say which apps, servers or timers follow a branch without a trace. So nothing here proves that nothing
// happens: every trace that there is has to be known as harmless.

/** The files of a commit, by their paths, each with the id of what is in it. */
export type Files = ReadonlyMap<string, string>

/** Files by which a host builds and deploys a branch. */
const HOST_FILES = [
  /(^|\/)(vercel|now|firebase|railway|Dockerrun\.aws)\.json$/,
  /(^|\/)(netlify|fly|railway|nixpacks|wrangler)\.toml$/,
  /(^|\/)wrangler\.jsonc?$/,
  /(^|\/)(render|app|apphosting|apprunner|amplify|cloudbuild|buildspec|appspec)\.ya?ml$/,
  /(^|\/)(deployment|kustomization|helmfile|Chart)\.ya?ml$/,
  /(^|\/)(Procfile|captain-definition)$/,
  /^\.(do|platform)\//,
]
/** The same of another CI than that of GitHub, which may publish too. */
const CI_FILES = [
  /(^|\/)(azure-pipelines|bitbucket-pipelines|appveyor|codemagic|bitrise)\.ya?ml$/,
  /(^|\/)Jenkinsfile$/,
  /^\.(gitlab-ci|travis|drone|woodpecker)\.ya?ml$/,
  /^\.(circleci|buildkite|semaphore|woodpecker)\//,
  // Beside the app that it is of, which may be in a folder of its own.
  /(^|\/)\.eas\/workflows\//,
]
/** What others take straight from the main branch, like an action, a plugin or a formula: a merge publishes it. */
const TAKEN_FROM_MAIN = [/^action\.ya?ml$/, /^\.claude-plugin\/marketplace\.json$/, /^(Formula|Casks)\/.+\.rb$/]
/** Files in these are examples of others, not of this repository. */
const EXAMPLES = /(^|\/)(node_modules|vendor|tests?|__tests__|fixtures|examples?|templates?)\//
/** What checks a pull request beside the workflows: actions of the repository itself, and who has to look at it. */
const CHECKS_IT = [/^\.github\//, /(^|\/)action\.ya?ml$/, /^(docs\/)?CODEOWNERS$/]
/** How many webhooks work, of those in an answer of GitHub. */
const COUNT_ACTIVE = '[.[] | select(.active)] | length'
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/

/** Apps of GitHub that build and deploy nothing. */
const HARMLESS_APPS = new Set(
  `github-actions dependabot github-advanced-security claude figma sentry codecov renovate coderabbitai sonarqubecloud
  cursor chatgpt-codex-connector gemini-code-assist copilot-pull-request-reviewer linear gitguardian snyk-io`.split(
    /\s+/,
  ),
)
/** Apps that are on many repositories and only do something where it was set up: harmless while they did nothing. */
const ONLY_WHERE_SET_UP = new Set(['expo', 'xcode-cloud'])

const isOne = (patterns: readonly RegExp[], path: string) =>
  !EXAMPLES.test(path) && patterns.some((pattern) => pattern.test(path))

/** The files of a commit on GitHub. Fails for a repository that is too large to list. */
export async function filesAt(github: Pick<GitHub, 'look'>, repo: string, commit: string): Promise<Files> {
  const jq = '{truncated, files: [.tree[] | select(.type != "tree") | [.path, .sha]]}'
  const { truncated, files } = (await github.look(repo, `git/trees/${commit}?recursive=1`, jq)) as {
    truncated: boolean
    files: [string, string][]
  }
  if (truncated !== false) throw new Error('The repository has more files than GitHub lists.')
  return new Map(files)
}

/**
 * What a pull request changes, since it `parted` from the main branch, of what checks it: the workflows and all else in
 * `.github`, the actions that they run, the files of another CI, and who has to look at it. Then its green CI says
 * nothing. `null`: nothing. What the checks themselves run is in weakens-checks.ts.
 */
export function changesItsChecks(parted: Files, head: Files): string | null {
  const counts = (path: string) =>
    CHECKS_IT.some((pattern) => pattern.test(path)) || isOne([...HOST_FILES, ...CI_FILES], path)
  const paths = new Set([...parted.keys(), ...head.keys()])
  return [...paths].filter(counts).find((path) => parted.get(path) !== head.get(path)) ?? null
}

/** Who works on the main branch, as GitHub shows it at its newest commits. */
const AROUND = `query($owner: String!, $name: String!, $head: GitObjectID!) {
  repository(owner: $owner, name: $name) {
    head: object(oid: $head) { ...seen }
    defaultBranchRef { target { ... on Commit { history(first: 5) { nodes { ...seen } } } } }
  }
}
fragment seen on Commit {
  status { contexts { creator { login } } }
  checkSuites(first: 100) { nodes { app { slug } checkRuns(first: 1) { totalCount } } }
}`

interface Seen {
  status: { contexts: { creator: { login: string } | null }[] } | null
  checkSuites: { nodes: { app: { slug: string } | null; checkRuns: { totalCount: number } }[] } | null
}

/** A merge that is looked at: of the commit `head` into the main branch `base`, whose newest commit is `tip`. */
export interface IntoMain {
  repo: string
  base: string
  tip: string
  head: string
  /** The files of both, and where the pull request parted from the main branch. */
  files: { tip: Files; head: Files; parted: Files }
}

/**
 * Why a merge goes live, or why Vecdo cannot tell that it does not, in words for the user. `null`: as far as GitHub shows,
 * nothing goes live. With the workflows of the main branch, which the CI of the pull request is held to.
 */
export async function goesLive(
  github: Pick<GitHub, 'look' | 'query' | 'textAt'>,
  merge: IntoMain,
): Promise<{ why: string | null; publishes: boolean; workflows: Workflow[] }> {
  const { repo, base, tip, files } = merge
  const live = (what: string, publishes = false) => ({
    ...{ why: `A merge into ${base} goes live there: ${what}.`, publishes, workflows: [] },
  })
  const unknown = (what: string) => ({
    why: `Vecdo cannot tell whether a merge into ${base} goes live there: ${what}.`,
    publishes: true,
    workflows: [],
  })
  const all = new Set([...files.tip.keys(), ...files.head.keys()])
  for (const path of all) {
    const isOfCi = isOne(CI_FILES, path)
    if (isOfCi || isOne(HOST_FILES, path))
      return live(`it has ${path}, by which something else than GitHub builds and deploys it`, isOfCi)
    if (isOne(TAKEN_FROM_MAIN, path)) return live(`it has ${path}, which others take straight from ${base}`, true)
  }

  const asked = <T>(what: Promise<unknown>) => what.then((said) => said as T).catch(() => null)
  const [about, rights, hooks, keys, deployed, around] = await Promise.all([
    asked<{ pages: boolean; organisation: string | null }>(
      github.look(
        repo,
        '',
        '{pages: .has_pages, organisation: (if .owner.type == "User" then null else .owner.login end)}',
      ),
    ),
    asked<string>(github.look(repo, 'actions/permissions/workflow', '.default_workflow_permissions')),
    // Never where a webhook goes, which may have a key in it.
    asked<number>(github.look(repo, 'hooks?per_page=100', COUNT_ACTIVE)),
    asked<number>(github.look(repo, 'keys?per_page=100', 'length')),
    asked<{ app: string | null; by: string | null }[]>(
      github.look(
        repo,
        'deployments?per_page=100',
        '[.[] | {app: .performed_via_github_app.slug, by: .creator.login}]',
      ),
    ),
    asked<{ head: Seen | null; defaultBranchRef: { target: { history: { nodes: Seen[] } } } | null }>(
      github.query(repo, AROUND, { head: merge.head }),
    ),
  ])
  if (about === null || deployed === null || !around?.head || !around.defaultBranchRef)
    return unknown('GitHub could not be asked about it')
  if (about.pages !== false) return live('GitHub Pages shows it')
  // What GitHub Actions deployed says its workflow, which is looked at below: like a release that somebody starts by hand.
  const other = deployed.find(({ app, by }) => app !== 'github-actions' && by !== 'github-actions[bot]')
  if (other) return live(`${other.app ?? other.by ?? 'somebody'} deployed it before`)
  if (hooks === null || keys === null)
    return unknown('you are no admin of the repository, so GitHub does not show who else works with it')
  const { organisation } = about
  // Those of an organisation hear of all its repositories, and GitHub shows them only to who may manage them.
  const shared =
    organisation === null
      ? 0
      : await asked<number>(github.look(repo, `/orgs/${organisation}/hooks?per_page=100`, COUNT_ACTIVE))
  if (shared === null)
    return unknown(
      `it is of the organisation ${organisation}, whose webhooks GitHub does not show you, before you let it with gh auth refresh -s admin:org_hook in a terminal`,
    )
  if (hooks > 0 || shared > 0) return unknown('a webhook tells another server of what happens in it')
  if (keys > 0) return unknown('another server has a key of its own to it, a deploy key')

  const seen = [around.head, ...around.defaultBranchRef.target.history.nodes]
  for (const { checkSuites } of seen)
    for (const { app, checkRuns } of checkSuites?.nodes ?? []) {
      const isHarmless = HARMLESS_APPS.has(app?.slug ?? '')
      const isQuiet = ONLY_WHERE_SET_UP.has(app?.slug ?? '') && checkRuns.totalCount === 0
      if (!isHarmless && !isQuiet)
        return unknown(`the app ${app?.slug ?? 'of someone else'} works with it, which may deploy it`)
    }
  for (const { status } of seen)
    for (const { creator } of status?.contexts ?? [])
      if (!HARMLESS_APPS.has(creator?.login ?? ''))
        return unknown(`${creator?.login ?? 'somebody'} says there how its commits are, and may deploy them`)

  const workflows: Workflow[] = []
  for (const path of files.tip.keys()) {
    if (!WORKFLOW.test(path)) continue
    const text = await github.textAt(repo, path, tip).catch(() => null)
    const workflow = text === null ? null : readWorkflow(path, text)
    if (!workflow) return unknown(`it cannot read ${path}`)
    workflows.push(workflow)
  }
  for (const workflow of workflows) {
    if (!mayRunAfterMerge(workflow, base)) continue
    const why = await couldPutLive(workflow, {
      readsOnly: rights === 'read',
      file: async (path) => {
        const isLeft = files.head.get(path) === files.parted.get(path) && files.tip.has(path)
        return isLeft ? github.textAt(repo, path, tip).catch(() => null) : null
      },
    })
    if (why) return unknown(why)
  }
  return { why: null, publishes: false, workflows }
}
