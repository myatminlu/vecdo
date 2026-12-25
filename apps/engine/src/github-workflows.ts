import { posix } from 'node:path'
import { parse } from 'yaml'

// What a file of GitHub Actions says: what starts its workflow, and what that is able to put live, for a merge that
// nobody is asked about (own-merges.ts, goes-live.ts). It goes by what a job is able to do, not only by its words: with a
// token that only reads, without a secret and on a machine of GitHub it cannot release or deploy, whatever it runs, unless
// somebody wrote a key into the repository itself. One that is able to has to be known as harmless. What Vecdo cannot
// read or does not know, it cannot tell.

type Fields = Record<string, unknown>

/** The file of a workflow, as far as it counts here. */
export interface Workflow {
  path: string
  /** By which `workflow_run` of another file names it. */
  name: string
  /** What starts it, each with its filters. */
  on: Map<string, Fields>
  permissions: unknown
  env: unknown
  jobs: Map<string, Fields>
}

const fieldsOf = (value: unknown): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {}
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : value == null ? [] : [value])
const textOf = (value: unknown) => (typeof value === 'string' ? value : '')

/** Reads the file of a workflow. `null` when it is none that Vecdo understands. */
export function readWorkflow(path: string, text: string): Workflow | null {
  let read: Fields
  try {
    read = fieldsOf(parse(text))
  } catch {
    return null
  }
  const { on, jobs } = read
  const events: [string, Fields][] =
    typeof on === 'string' || Array.isArray(on)
      ? listOf(on).map((event) => [String(event), {}])
      : Object.entries(fieldsOf(on)).map(([event, filters]) => [event, event === 'schedule' ? {} : fieldsOf(filters)])
  const all = Object.entries(fieldsOf(jobs)).map(([id, job]): [string, Fields] => [id, fieldsOf(job)])
  if (events.length === 0 || all.length === 0) return null
  return {
    ...{ path, name: textOf(read.name) || path, permissions: read.permissions, env: read.env },
    ...{ on: new Map(events), jobs: new Map(all) },
  }
}

/** Whether the filters of an event take a branch in. A pattern, like `release/**`, only may: Vecdo does not work it out. */
function takes(filters: Fields, branch: string): 'yes' | 'no' | 'maybe' {
  const isPlain = (names: string[]) => names.every((name) => !/[*?+[\]!\\]/.test(name))
  const only = listOf(filters.branches).map(String)
  if (only.length > 0) {
    const named = only.includes(branch) || only.includes('**')
    if (named && !only.some((name) => name.startsWith('!'))) return 'yes'
    return isPlain(only) ? 'no' : 'maybe'
  }
  const but = listOf(filters['branches-ignore']).map(String)
  if (but.length > 0) return but.includes(branch) ? 'no' : isPlain(but) ? 'yes' : 'maybe'
  // With tags alone it runs for no branch.
  return filters.tags !== undefined || filters['tags-ignore'] !== undefined ? 'no' : 'yes'
}

/**
 * The event by which a workflow runs for every commit of a pull request from `head` into `base`, whatever that changes, so
 * that it has to have passed on the one that is merged. `null` for a workflow that may not run.
 */
export function runsForEachPull(
  { on }: Workflow,
  { base, head }: { base: string; head: string },
): 'pull_request' | 'push' | null {
  const always = (event: string, branch: string) => {
    const filters = on.get(event)
    if (!filters || filters.paths !== undefined || filters['paths-ignore'] !== undefined) return false
    const types = listOf(filters.types)
    return takes(filters, branch) === 'yes' && (types.length === 0 || types.includes('synchronize'))
  }
  return always('pull_request', base) ? 'pull_request' : always('push', head) ? 'push' : null
}

/** What a merge does not start: somebody by hand, a comment, a tag, a release or a queue. */
const NOT_BY_A_MERGE = new Set(
  `workflow_dispatch workflow_call repository_dispatch issue_comment pull_request_review pull_request_review_comment
  discussion discussion_comment label milestone project project_card project_column watch fork gollum member public
  release registry_package create merge_group branch_protection_rule`.split(/\s+/),
)

/**
 * Whether a merge into `base` may start a workflow, or change what one runs that starts by the clock: every event that
 * is not known to have nothing to do with it.
 */
export function mayRunAfterMerge({ on }: Workflow, base: string): boolean {
  return [...on].some(([event, filters]) => {
    if (NOT_BY_A_MERGE.has(event)) return false
    const types = listOf(filters.types)
    // A pull request that is merged is closed, and so are the issues that it names.
    if (event === 'pull_request' || event === 'pull_request_target') return types.includes('closed')
    if (event === 'issues') return types.length === 0 || types.includes('closed')
    if (event === 'push' || event === 'workflow_run') return takes(filters, base) !== 'no'
    return true
  })
}

/** What Vecdo knows of the repository beside the file of a workflow. */
export interface Around {
  /** Whether a job that does not say what its token may do can only read. */
  readsOnly: boolean
  /** The text of a file of the main branch that the pull request leaves as it is, else `null`. */
  file: (path: string) => Promise<string | null>
}

/** What a token may write that releases and deploys nothing: comments, marks and results. */
const HARMLESS_RIGHTS = new Set(
  `checks discussions issues pull-requests repository-projects security-events statuses attestations
  artifact-metadata models`.split(/\s+/),
)
/** Actions that release and deploy nothing with the token of their job. */
const HARMLESS = new Set(
  `actions/checkout actions/setup-node actions/setup-python actions/setup-go actions/setup-java actions/setup-dotnet
  actions/cache actions/cache/restore actions/cache/save actions/upload-artifact actions/download-artifact
  actions/labeler actions/stale actions/first-interaction actions/dependency-review-action pnpm/action-setup
  oven-sh/setup-bun astral-sh/setup-uv denoland/setup-deno ruby/setup-ruby subosito/flutter-action
  github/codeql-action/init github/codeql-action/autobuild github/codeql-action/analyze
  github/codeql-action/upload-sarif dorny/paths-filter gitleaks/gitleaks-action codecov/codecov-action`.split(/\s+/),
)
/** Those of them that only look, also with a secret of their own, like a license or the key for a report. */
const HARMLESS_WITH_SECRETS = new Set(['gitleaks/gitleaks-action', 'codecov/codecov-action'])

/**
 * What says itself that it puts something live, like the address of a hook, which needs no secret. `cargo build --release`
 * does not.
 */
const PUTS_LIVE = /(?<![a-z])(deploy|publish|semantic-release|release-it)|\bgh\s+release\b|https?:\/\/\S*hooks?[./]/i

/** A variable of the settings of the repository, whose value no file says, that may be the address of such a hook. */
const HIDDEN_ADDRESS = /\$\{\{[^}]*\bvars\b[^}]*(hook|url|deploy|endpoint)/i

/** All that a value of the file says, as one text. */
const textIn = (value: unknown) => JSON.stringify(value ?? null).replace(/\\[nrt]/g, ' ')

/** The secrets that expressions in a value use, but the token of the job itself, whose rights the file says. */
function secretsIn(value: unknown): string[] {
  // GitHub reads these names without regard to case, and over the ends of lines.
  const expressions = textIn(value).match(/\$\{\{.*?\}\}/gs) ?? []
  return expressions.flatMap((expression) =>
    [...expression.matchAll(/\bsecrets\b(?:\.([\w-]+)|\['([\w-]+)'\])?/gi)]
      .map(([, dotted, quoted]) => dotted ?? quoted ?? 'every secret')
      .filter((name) => name.toUpperCase() !== 'GITHUB_TOKEN'),
  )
}

/** Whether a token with these rights could release or deploy, or start what does. */
function couldWrite(permissions: unknown, { readsOnly }: Around): boolean {
  if (permissions === undefined) return !readsOnly
  if (typeof permissions === 'string') return permissions !== 'read-all'
  return Object.entries(fieldsOf(permissions)).some(
    ([right, access]) => access !== 'read' && access !== 'none' && !HARMLESS_RIGHTS.has(right),
  )
}

/** Whether a job runs on machines of GitHub, also when it takes them from its matrix. */
function isHosted(job: Fields): boolean {
  const matrix = fieldsOf(fieldsOf(job.strategy).matrix)
  const labels = listOf(job['runs-on']).flatMap((label): unknown[] => {
    const [, key] = /^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/.exec(textOf(label)) ?? []
    if (key === undefined) return [label]
    const included = listOf(matrix.include).flatMap((one) => listOf(fieldsOf(one)[key]))
    return [...listOf(matrix[key]), ...included]
  })
  const isOfGitHub = /^(ubuntu|macos|windows)-(latest|slim|\d)[\w.-]*$/
  return labels.length > 0 && labels.every((label) => isOfGitHub.test(textOf(label)))
}

/** What the API of GitHub has that releases, deploys, pushes or starts other workflows, and the ways around it. */
const STEERS = [
  /release|deploy|publish|dispatch|createRef|updateRef|createTag|\bmerge\b|\bgraphql\b|\.request\b/i,
  /\bfetch\b|\bexec|\bspawn|child_process|\bimport\b|\beval\b|\bFunction\b|https?:\/\/(?!github\.com\/)/,
]

/**
 * Whether a script of `actions/github-script` releases and deploys nothing, by its text and that of the files that it
 * takes in. They are of the main branch, so whoever wrote them hides nothing: it is enough that they name none of it.
 */
async function isQuiet(script: string, { file }: Around): Promise<boolean> {
  const texts = [script]
  const taken = new Set<string>()
  for (const text of texts) {
    const code = withoutComments(text)
    if (STEERS.some((pattern) => pattern.test(code))) return false
    for (const [, quoted, other] of code.matchAll(/\brequire\s*\(\s*(?:(['"][^'"]+['"])\s*\)|(.))/g)) {
      const path = quoted?.slice(1, -1)
      if (other !== undefined || path === undefined || !path.startsWith('./')) return false
      const place = posix.normalize(path)
      if (taken.has(place)) continue
      taken.add(place)
      const found = place.startsWith('..') ? null : await file(place)
      if (found === null) return false
      texts.push(found)
    }
  }
  return true
}

/** Without the lines and blocks that are only words. An address in a text of the script stays. */
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/**
 * What a workflow could put live when it runs, in words for the user, and `null` when it is not able to. `callers`: the
 * files that call this one, so that none calls itself without an end.
 */
export async function couldPutLive(
  { path, name, permissions, env, jobs }: Workflow,
  around: Around,
  callers: readonly string[] = [],
): Promise<string | null> {
  const file = posix.basename(path)
  if (PUTS_LIVE.test(`${file} ${name}`)) return `${file} deploys or publishes, by its own name`
  for (const [id, job] of jobs) {
    const where = `the job "${id}" of ${file}`
    const steps = listOf(job.steps).map(fieldsOf)
    const said = [id, job.name, job.uses, ...steps.flatMap(({ name, run, uses }) => [name, run, uses])]
    // An address of a hook may also stand in what its steps are given.
    const given = [env, job.env, job.with, ...steps.flatMap((step) => [step.env, step.with])].map(textIn)
    if ([...said.map(textOf), ...given].some((words) => PUTS_LIVE.test(words)))
      return `${where} deploys or publishes, by its own words`
    if ([...said.map(textOf), ...given].some((words) => HIDDEN_ADDRESS.test(words)))
      return `${where} uses an address that only the settings of the repository say`
    if (job.environment !== undefined) return `${where} deploys to an environment`
    if (job.secrets === 'inherit') return `${where} passes every secret on to ${textOf(job.uses)}`
    const rights = job.permissions ?? permissions
    const [shared] = secretsIn([env, job.env, job.container, job.services, job.secrets])
    if (shared) return `${where} gets the secret ${shared}`
    if (job.uses !== undefined) {
      const called = textOf(job.uses)
      const place = called.startsWith('./') && callers.length < 4 ? posix.normalize(called) : null
      const text = place === null || callers.includes(place) ? null : await around.file(place)
      const workflow = place === null || text === null ? null : readWorkflow(place, text)
      if (!workflow) return `${where} calls ${called}, which Vecdo cannot read`
      const inside = { ...workflow, permissions: workflow.permissions ?? rights }
      const found = await couldPutLive(inside, around, [...callers, path])
      if (found) return found
      continue
    }
    if (!isHosted(job)) return `${where} runs on a machine that Vecdo does not know`
    const writes = couldWrite(rights, around)
    for (const step of steps) {
      const action = textOf(step.uses).replace(/@.*$/, '').toLowerCase()
      const [secret] = secretsIn(step)
      if (secret && !HARMLESS_WITH_SECRETS.has(action)) return `${where} gets the secret ${secret}`
      if (!writes || HARMLESS.has(action)) continue
      const script = action === 'actions/github-script' ? fieldsOf(step.with).script : undefined
      if (typeof script === 'string' && (await isQuiet(script, around))) continue
      return `${where} may write to the repository, and Vecdo cannot tell what it does with that`
    }
  }
  return null
}
