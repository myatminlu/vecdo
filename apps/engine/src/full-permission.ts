import { dollars, Way } from '@vecdo/protocol'
import { readFromOutside, wordsOf } from './authority.ts'
import {
  CHANGED_GIT,
  type Concern,
  NOT_READ,
  PUSH_ELSEWHERE,
  SHARED,
  TOO_DEEP,
  TOO_LONG,
  UNREADABLE,
} from './policy.ts'
import { ASSIGNMENT, type Call, callsIn, programOf, withoutShell } from './shell.ts'
import { DESTROYS_DATA } from './sql.ts'

// What becomes of each kind of permission while full permission is on (`Settings.fullPermission`), as the owner decided
// on 2026-12-25: nothing waits for the user, and agents go on until they are done. Nearly all of it runs, and the log
// says so (`Passed`). What takes something away runs only once Vecdo has kept it first. What no Undo brings back, what
// others use or see, money without a limit, passwords and sign-ins stay the user's: they are set aside for them, while
// the agent goes on with the rest (set-aside.ts).
//
// This is the one table of it, and it is pure: it goes by what the engine itself found about a command or a tool, never
// by what an agent says. A question that comes later gets its place here, or a test of the titles of policy.ts fails, and
// what has none is never let through. It opens no guard: what a guard blocks stays blocked, whatever stands here.

/** Why something stays the user's, also with full permission. */
export type Critical =
  /** It changes what runs elsewhere, like production or a server. */
  | 'deploy'
  /** It makes something public, like a release or a package. */
  | 'publish'
  /** It reaches the main branch, or another one that others use. */
  | 'main'
  /** It shows a password, a key or a token. */
  | 'secret'
  | 'signIn'
  /** It takes away what Vecdo cannot keep first. */
  | 'unkept'
  /** It would run where nothing holds it. */
  | 'outside'
  /** It costs money for which the user set no limit. */
  | 'spend'
  /** It reaches people, like a mail. */
  | 'send'
  /** Its words look like something of the others, and Vecdo cannot tell what it does. */
  | 'hidden'
  /** It decides or agrees as the user. */
  | 'asUser'

/** What is the user's: the kind, why in words for them, and how the agent can do it so that it needs nobody. */
export interface IsTheirs {
  does: 'critical'
  kind: Critical
  why: string
  way?: Way
}

/**
 * What becomes of something that is asked without full permission. `runs`: at once, `unread` when Vecdo could not read
 * what runs. `kept`: once Vecdo has kept what goes and proved the copy, else it is the user's (`unkept`).
 */
export type Fate = { does: 'runs'; unread?: true } | { does: 'kept' } | IsTheirs

const RUNS: Fate = { does: 'runs' }
const UNREAD: Fate = { does: 'runs', unread: true }
const KEPT: Fate = { does: 'kept' }

const WHY: Record<Critical, string> = {
  deploy: 'It changes what runs elsewhere, and nothing takes that back.',
  publish: 'What is public once cannot be taken back.',
  main: 'It changes what others use on a server, and no backup takes that back.',
  secret: 'It shows a password, a key or a token.',
  signIn: 'Only you sign in.',
  unkept: 'Vecdo cannot keep first what goes, so no Undo brings it back.',
  outside: 'Nothing would hold it.',
  spend: 'It costs money, and you set no limit for it.',
  send: 'It reaches people, and nothing takes that back.',
  hidden: 'Vecdo cannot tell what it does, and its words look like something that only you decide.',
  asUser: 'It would decide something as you.',
}

/** Something that stays the user's: the `why` of its kind, or a better one. */
export const critical = (kind: Critical, why = WHY[kind], way?: Way): IsTheirs => ({
  ...{ does: 'critical', kind, why },
  ...(way ? { way } : {}),
})

// ---- Commands ----

/** `held`: the command runs in the data guard now, which keeps everything outside the task as it is. */
type Judge = (concern: Concern, held: boolean) => Fate

const runs: Judge = () => RUNS
const theirs =
  (kind: Critical, why?: string, way?: Way): Judge =>
  () =>
    critical(kind, why, way)
/** What only touches what is outside the task: the data guard refuses it, so that nothing goes. */
const heldElse =
  (judge: Judge): Judge =>
  (concern, held) =>
    held ? RUNS : judge(concern, held)

/** What Vecdo keeps first, when the command says itself exactly what goes. */
const keptFirst: Judge = ({ goes }) =>
  goes
    ? KEPT
    : critical(
        'unkept',
        'Vecdo cannot tell from the command alone exactly what goes, so it keeps nothing first.',
        'alone',
      )

/** A forced push of the branch of the task, never one over a branch that others work on. */
const forcedPush: Judge = (concern, held) =>
  concern.never
    ? critical('main', 'It overwrites a branch that others work on too, like the main branch.')
    : keptFirst(concern, held)

/** A database: here, or a file of the project, it is kept first; elsewhere never, as people may write to it. */
const ofDatabase: Judge = ({ goes }) =>
  goes
    ? KEPT
    : critical('unkept', 'Vecdo cannot tell that this database is on this computer, so it keeps nothing first.')

const RUNS_LATER = 'It runs later, when no guard holds it.'
const COMES_IN = 'What it runs comes from elsewhere, and no guard holds it.'

/** What Vecdo cannot read first: scripts, builds, tests and installs, which are most of what agents do. */
const unreadOne: Judge = ({ unread, still, later }, held) => {
  if (later) return critical('outside', RUNS_LATER)
  // Without a word of why, it drives other apps, like osascript.
  if (!still) return unread || held ? UNREAD : critical('outside', 'It drives other apps, which no guard holds.')
  if (still.live)
    return critical(
      'unkept',
      'It names a database that people may use, and Vecdo cannot read what it does there.',
      'plain',
    )
  if (still.says === null) return critical('hidden', undefined, 'plain')
  // What it may run is named in the line, so that counts.
  for (const said of still.says ?? []) {
    const fate = fateOf(said, held)
    if (fate.does === 'critical') return { ...fate, way: 'plain' }
    if (fate.does === 'kept') return critical('unkept', undefined, 'plain')
  }
  return still.comes && !held ? critical('outside', COMES_IN, 'plain') : UNREAD
}
/** What is too long or too deep to read is like a script that Vecdo cannot read. */
const tooMuch: Judge = ({ later }) => (later ? critical('outside', RUNS_LATER) : UNREAD)

/**
 * What gh changes that is changed back as easily, by the words that Vecdo gives as its rule: issues, pull requests and
 * what is said there, labels, the items of a project, and running a check again.
 */
const EASY_ON_GITHUB =
  /^gh (?:issue (?:create|comment|edit|close|reopen|develop|pin|unpin)|pr (?:comment|review|close|reopen|update-branch)|label (?:create|edit|clone)|run (?:rerun|cancel)|project (?:item-(?:add|create|edit)|field-create|link|unlink))$/
/** The same as a call of its API: what may stand before the endpoint, and the endpoints of the same things. */
const BEFORE_ENDPOINT =
  /^(?:(?:-X|--method)[ =]?(?:POST|PATCH)|(?:-H|--header)[ =]?(?:Accept|Content-Type|X-GitHub-Api-Version): ?\S+|--silent|--include|-i) /
const EASY_ENDPOINT =
  /^\/?repos\/[\w.{}:-]+\/[\w.{}:-]+\/(?:issues(?:\/\d+(?:\/(?:comments|labels|assignees))?)?|issues\/comments\/\d+|pulls(?:\/\d+(?:\/(?:comments(?:\/\d+\/replies)?|requested_reviewers))?)?|pulls\/comments\/\d+|labels)$/
/** A review, which may approve, so all that it says has to be there. */
const REVIEW_ENDPOINT = /^\/?repos\/[\w.{}:-]+\/[\w.{}:-]+\/pulls\/\d+\/reviews(?:\/\d+\/events)?$/
const EASY_MUTATIONS = new Set(
  `addComment updateIssueComment createIssue updateIssue closeIssue reopenIssue addReaction removeReaction
  addLabelsToLabelable removeLabelsFromLabelable addAssigneesToAssignable removeAssigneesFromAssignable
  createPullRequest updatePullRequest closePullRequest reopenPullRequest convertPullRequestToDraft
  markPullRequestReadyForReview requestReviews addPullRequestReviewComment addPullRequestReviewThread
  addPullRequestReviewThreadReply updatePullRequestReviewComment resolveReviewThread unresolveReviewThread
  minimizeComment unminimizeComment addProjectV2ItemById updateProjectV2ItemFieldValue addSubIssue`.split(/\s+/),
)

/**
 * Whether a call of the API of GitHub only does what `EASY_ON_GITHUB` does. Its words come without their quotes, so a
 * text in it that reads like an option counts as one.
 */
function isEasyCall(rule: string): boolean {
  if (!rule.startsWith('gh api ')) return false
  let rest = rule.slice('gh api '.length)
  for (let before = BEFORE_ENDPOINT.exec(rest); before; before = BEFORE_ENDPOINT.exec(rest))
    rest = rest.slice(before[0].length)
  const [endpoint = ''] = rest.split(/\s/, 1)
  const words = rest.slice(endpoint.length).replace(/\s(?:-X|--method)[ =]?(?:POST|PATCH)(?=\s|$)/g, ' ')
  // Another method, or another server.
  if (/\s(?:-X|--method|--hostname)(?=[\s=A-Z])/.test(words)) return false
  if (EASY_ENDPOINT.test(endpoint)) return true
  if (/\s--input(?=[\s=])|=@/.test(words)) return false // what nobody sees here
  if (REVIEW_ENDPOINT.test(endpoint)) return !/\bAPPROVE\b/i.test(words)
  if (endpoint !== 'graphql') return false
  // Each of its mutations, which all take an `input`.
  const names = [...words.matchAll(/(\w+)\s*\(\s*input\b/g)].map(([, name = '']) => name)
  return names.length > 0 && names.every((name) => EASY_MUTATIONS.has(name))
}

const onGitHub: Judge = ({ rule = '', approves }) => {
  if (approves) return critical('asUser', 'It approves a pull request as you.')
  if (EASY_ON_GITHUB.test(rule) || isEasyCall(rule)) return RUNS
  if (/^gh workflow\b/.test(rule)) return critical('deploy', 'It starts a workflow, which may deploy or release.')
  if (/^gh (?:release|gist)\b/.test(rule)) return critical('publish')
  return critical('main', 'Vecdo cannot tell that this can be changed back on GitHub.')
}

/** The options of a deploy that Vecdo knows to leave it a preview: those that stand alone, and those with a value. */
const PREVIEWS: Record<string, { alone: Set<string>; valued: Set<string> }> = {
  vercel: {
    alone: new Set(
      `--prebuilt --yes -y --confirm --force -f --with-cache --no-wait --public -p --logs -l --no-logs --debug -d
      --no-color --no-clipboard --non-interactive`.split(/\s+/),
    ),
    valued: new Set(
      `--env -e --build-env -b --meta -m --name -n --regions --scope -S --team -T --token -t --cwd --local-config -A
      --global-config -Q --archive`.split(/\s+/),
    ),
  },
  netlify: {
    alone: new Set('--build --no-build --json --skip-functions-cache --debug --open -o'.split(' ')),
    valued: new Set(
      `--alias -a --auth --branch -b --dir -d --functions -f --message -m --site -s --timeout --filter
      --team`.split(/\s+/),
    ),
  },
}

/** Whether a deploy only makes a preview, beside what people use: by the words that it does without an option for more. */
function isPreview(rule: string): boolean {
  const [program = '', ...args] = rule.split(/\s+/)
  const known = PREVIEWS[program]
  if (!known) return false
  const words: string[] = []
  for (let n = 0; n < args.length; n++) {
    const [name = '', ...value] = (args[n] ?? '').split('=')
    if (!name.startsWith('-')) {
      words.push(args[n] ?? '')
      continue
    }
    const given = value.length > 0 ? value.join('=') : args[n + 1]
    if (name === '--target') {
      if (given !== 'preview') return false
    } else if (!known.valued.has(name)) {
      if (!known.alone.has(name) || value.length > 0) return false
      continue
    }
    // The value itself, and no option in its place. A variable alone is one value, like a token.
    if (value.length === 0 && (given === undefined || given.startsWith('-'))) return false
    if (/[$`]/.test(given ?? '') && !/^\$(?:\w+|\{\w+\})$/.test(given ?? '')) return false
    if (value.length === 0) n++
  }
  if (words.some((word) => /[$`]/.test(word))) return false
  const [first] = words
  return first === 'deploy' || (program === 'vercel' && (first === undefined || /^[./~]/.test(first)))
}

const deploys: Judge = ({ rule = '' }) => (isPreview(rule) ? RUNS : critical('deploy'))
/** A script by its name, like `deploy:preview`. What Vecdo reads of it counts besides. */
const byItsName: Judge = ({ rule = '' }) => {
  const names = rule.split(/\s+/).filter((word) => /deploy|publish|release/i.test(word))
  return names.length > 0 && names.every((word) => /preview/i.test(word))
    ? RUNS
    : critical('deploy', 'By its name it deploys or publishes.')
}

const cannotKeep = theirs('unkept')
const COMMANDS: Record<string, Judge> = {
  [UNREADABLE]: unreadOne,
  [CHANGED_GIT]: unreadOne,
  [TOO_LONG]: tooMuch,
  [NOT_READ]: tooMuch,
  [TOO_DEEP]: tooMuch,

  // Files, which arise only where nothing holds them, or for a job that runs later.
  'Delete files?': heldElse(keptFirst),
  'Delete folders?': heldElse(keptFirst),
  'Empty files?': heldElse(keptFirst),
  'Discard changes in a checkout outside the task?': heldElse(keptFirst),
  // It can be put back from there.
  'Move to the Trash?': runs,
  'Empty the Trash?': cannotKeep,
  'Erase a disk?': cannotKeep,
  'Delete backups of Time Machine?': cannotKeep,
  'Delete simulators?': cannotKeep,
  'Remove what Homebrew installed?': cannotKeep,
  'Delete the jobs that cron runs?': cannotKeep,
  // The filter of Docker of the task refuses in the guard what the task did not make.
  'Delete Docker data?': heldElse(cannotKeep),
  'Delete Podman data?': heldElse(cannotKeep),
  'Run a command in another app?': heldElse(theirs('outside', 'It runs in another app, which no guard holds.')),

  // Databases.
  'Delete database data?': ofDatabase,
  'Change the database?': ofDatabase,
  // Found in the words of code, for what Vecdo Bot may allow (bot-scripts.ts): they do not say which data.
  'Delete data?': cannotKeep,
  'Change a database elsewhere?': theirs(
    'unkept',
    'The database is not on this computer, so Vecdo keeps nothing first.',
  ),
  'Run a command through the database client?': theirs('hidden', undefined, 'plain'),

  // Git, here and on its server.
  'Delete a branch on the server?': keptFirst,
  'Delete a worktree?': keptFirst,
  'Delete or move a branch?': keptFirst,
  'Delete stashed changes?': keptFirst,
  'Push and overwrite what is on the server?': forcedPush,
  'Delete or overwrite branches on the server?': cannotKeep,
  'Rewrite the git history?': cannotKeep,
  'Delete the git history that is needed to undo?': cannotKeep,
  'Change or delete the git history of the project?': cannotKeep,
  'Change your own checkout of the project?': theirs('main', 'It changes your own checkout, where you may be working.'),
  'Change the main branch?': theirs('main', 'It changes the main branch.'),
  'Work directly on the main branch?': theirs('main', 'It would work on the main branch itself.'),
  'Change where git sends the work?': theirs('main', 'Later pushes would go to another place.'),
  'Push its own branch?': runs,
  [PUSH_ELSEWHERE]: ({ apart }) =>
    apart ? RUNS : critical('main', 'Vecdo cannot tell that it stays off the main branch and what goes live.', 'own'),

  // GitHub.
  'Open a pull request?': runs,
  'Change a pull request?': runs,
  'Change something on GitHub?': onGitHub,
  'Merge the pull request?': theirs('main', 'It merges into what others use.'),
  'Merge the pull request and delete its branch?': theirs('main', 'It merges into what others use.'),
  'Close the pull request and delete its branch?': cannotKeep,
  'Delete something on GitHub?': cannotKeep,
  'Delete the repository on GitHub?': cannotKeep,

  // What runs or is seen elsewhere.
  'Deploy?': deploys,
  'Run this? By its name it deploys or publishes.': byItsName,
  'Run this on another computer?': theirs('deploy'),
  'Copy files to another computer?': theirs('deploy'),
  'Change something in the cloud?': theirs('deploy'),
  'Change the servers?': theirs('deploy'),
  'Change the cluster?': theirs('deploy'),
  'Publish a release?': theirs('publish'),
  'Publish a package?': theirs('publish'),
  'Change a package or its owners on the registry?': theirs('publish'),
  'Publish an image?': theirs('publish'),
  'Publish the extension?': theirs('publish'),
  'Publish a chart?': theirs('publish'),
  'Send the app to users?': theirs('publish'),
  'Run fastlane? It can send the app to users.': theirs('publish'),

  // Passwords, keys and tokens.
  'Read a password or key?': theirs('secret'),
  'Read files with passwords or keys?': theirs('secret', 'It reads a folder with files that have passwords or keys.'),
  'Show a password of git?': theirs('secret'),
  'Show the key of GitHub?': theirs('secret'),
  'Show the keys of Kubernetes?': theirs('secret'),
  'Read a password from the keychain?': theirs('secret'),
  'Show or change the secrets of envchain?': theirs('secret'),
  'Show a password or key of AWS?': theirs('secret'),
  'Show a password or key of Google Cloud?': theirs('secret'),
  'Show a password or key of Azure?': theirs('secret'),
  'Show a password of 1Password?': theirs('secret'),
  'Show the secrets of Heroku?': theirs('secret'),
  'Show a key of Fly?': theirs('secret'),
  'Show a secret of Vault?': theirs('secret'),
  'Show the secrets of Doppler?': theirs('secret'),
  'Answer or decide as you, through vecdo?': theirs('asUser'),
}

/** The titles that name a place, all of what Vecdo cannot take back there. */
const ELSEWHERE = [
  /^Delete Docker data on [\s\S]+\?$/,
  /^Delete data in a container on [\s\S]+\?$/,
  /^Delete data in [\s\S]+ of the cluster\?$/,
  /^Delete data on [\s\S]+\?$/,
  /^Run [\s\S]+ on [\s\S]+\? Vecdo cannot read it first, and it may delete data there\.$/,
]

/** What is not in the table yet, by its category: never let through. */
const OF_CATEGORY: Record<Concern['category'], Critical> = {
  ...{ data: 'unkept', history: 'unkept', push: 'main', deploy: 'deploy', publish: 'publish', secret: 'secret' },
  ...{ spend: 'spend', signIn: 'signIn', guard: 'outside', tool: 'hidden' },
}

/** Whether the table knows what becomes of a question, by its title. */
export const isKnown = (title: string): boolean =>
  Object.hasOwn(COMMANDS, title) || ELSEWHERE.some((pattern) => pattern.test(title))

/** What becomes of one thing that a command is asked for. `held`: the command runs in the data guard. */
export function fateOf(concern: Concern, held: boolean): Fate {
  const { title, category, later } = concern
  const judge = Object.hasOwn(COMMANDS, title) ? COMMANDS[title] : undefined
  // What runs later runs outside every guard, whatever holds the command that keeps it.
  return judge ? judge(concern, held && !later) : critical(OF_CATEGORY[category])
}

/**
 * What becomes of a whole line, by the worst of all that it is asked for: `kept` only for the one thing that it does,
 * because beside others nobody can tell what is there when it runs.
 */
export function fateOfLine(concerns: readonly Concern[], held: boolean): Fate {
  const fates = concerns.map((concern) => fateOf(concern, held))
  const worst = fates.filter((fate) => fate.does === 'critical')
  const [first] = worst
  if (first) {
    const { way: _, ...rest } = first
    const way = wayOf(fates)
    return way ? { ...rest, way } : rest
  }
  if (fates.some(({ does }) => does === 'kept'))
    return fates.length === 1
      ? KEPT
      : critical('unkept', 'The line does more than what Vecdo would keep first.', 'alone')
  return fates.some((fate) => fate.does === 'runs' && fate.unread) ? UNREAD : RUNS
}

/** How all of a line can be done so that it needs nobody: only when that is so for each part that does. */
function wayOf(fates: readonly Fate[]): Way | null {
  const ways = fates.flatMap((fate) => (fate.does === 'critical' ? [fate.way] : fate.does === 'kept' ? ['alone'] : []))
  return ways.every(Boolean) ? (Way.options.find((way) => ways.includes(way)) ?? null) : null
}

const split = (words: string) => new Set(words.split(/\s+/))

/**
 * Programs that need what every guard keeps closed: container engines, the Simulator and Shortcuts, and what asks macOS
 * to run something. In the minimum guard they fail, some of them halfway, like Homebrew, which cannot link there.
 */
const NEEDS_NO_GUARD = split(
  `docker docker-compose podman podman-compose nerdctl colima limactl orb simctl shortcuts osascript launchctl open
  brew`,
)
/** What only looks, or starts another program after it. */
const BEFORE_PROGRAM = split('sudo env command exec time nice nohup')

/**
 * Whether a command needs what also the minimum guard keeps closed, as far as its line says it. One that Vecdo cannot
 * read is tried there first, and its agent says when the guard stopped it (`noGuard`).
 */
export function closedInEveryGuard(command: string): boolean {
  let calls: Call[]
  try {
    calls = callsIn(withoutShell(command))
  } catch {
    return false
  }
  return calls.some(({ words }) => {
    const [name = '', ...args] = words.slice(
      words.findIndex((word) => !ASSIGNMENT.test(word) && !word.startsWith('-') && !BEFORE_PROGRAM.has(word)),
    )
    const program = programOf(name)
    return NEEDS_NO_GUARD.has(program) || (program === 'xcrun' && args.includes('simctl'))
  })
}

/**
 * What becomes of a command that should run outside the data guard: in the minimum guard, where this computer can make
 * it, and never for a task that read text from outside, which may be what wants it. `unguarded`: its agent works in the
 * minimum guard already, so what it asks for has none. `noGuard`: the minimum guard keeps closed what it needs.
 */
export function outsideFate(where: {
  unguarded: boolean
  minimum: boolean
  outside: string | null
  noGuard?: boolean | undefined
}): Fate {
  if (where.noGuard)
    return critical(
      'outside',
      'Every guard keeps closed what this needs, like Docker or the Simulator. Only you let it run without any.',
    )
  if (where.unguarded)
    return critical(
      'outside',
      'The task works in the minimum guard already, and only you let something run without any.',
    )
  if (!where.minimum)
    return critical('outside', 'This computer has no minimum guard, in which alone something runs outside without you.')
  return where.outside ? critical('outside', readFromOutside(where.outside)) : RUNS
}

/**
 * Files and folders that go to the Trash through Vecdo, which measured them: they can be put back from there. Vecdo moves
 * them itself, outside every guard, so for a task that read text from outside it is the user's.
 */
export const trashFate = (outside: string | null): Fate =>
  outside ? critical('outside', readFromOutside(outside)) : RUNS

/** The budget of a key for a month is the limit that the user set: what is `left` of it needs nobody. */
export const spendFate = (label: string, left: number, budget: number): Fate =>
  left > 0
    ? RUNS
    : critical('spend', `Nothing is left of the ${dollars(budget)} that you set for "${label}" this month.`)

// ---- Tools ----

/** A tool of Vecdo itself, whose steps can be seen and taken back in Vecdo, and a site in the browser of the task. */
export const OF_VECDO: Fate = RUNS

type Words = readonly (readonly [Critical, Set<string>])[]

/** Words in the name of a tool that say themselves what nobody takes back. */
const SAYS: Words = [
  ['unkept', split('delete remove drop destroy purge truncate erase wipe reset overwrite revoke uninstall')],
  ['deploy', split('redeploy rollback rollout promote suspend terminate shutdown')],
  ['publish', split('publish unpublish tweet')],
  ['main', split('merge automerge')],
  ['spend', split('pay buy purchase refund charge payout withdraw subscribe')],
  ['send', split('send resend invite notify broadcast share')],
  ['asUser', split('approve')],
]
/** What a tool changes, where its first verb does not say it: machines and addresses that people use, and money. */
const CHANGES_THESE: Words = [
  ['publish', split('release releases')],
  ['deploy', split('deploy deploys deployment deployments blueprint domain domains dns environment env')],
  ['spend', split('payment payments invoice invoices subscription subscriptions billing')],
]
/** What costs money and runs elsewhere once it is made or made larger. */
const MACHINES = split('service services server servers instance cluster droplet vm hosting postgres mysql redis')
/** What runs elsewhere once it is started, where it may deploy or release, like `gh workflow run`. */
const STARTS = split('dispatch execute invoke launch run start trigger')
const RUN_ELSEWHERE = split('workflow workflows pipeline pipelines actions job jobs cron flow flows run runs')
/** What reaches people, or everyone, once it is made and not only drafted. */
const REACHES: Words = [
  ['send', split('message messages email emails mail mails sms dm')],
  ['publish', split('post posts')],
]
const LOOKS = split(
  `calculate check count describe download estimate explain fetch find get inspect list look lookup preview query read
  search show status validate verify view watch`,
)
const MAKES = split('add compose create forward launch make post provision push put reply submit upgrade upsert write')
const CHANGES = split(
  `apply cancel change configure disable dispatch edit enable execute insert invoke move patch rename rerun restart
  resume run save schedule set start stop trigger update`,
)

const BY_NAME: Partial<Record<Critical, string>> = {
  unkept: 'By its name this tool takes something away, and Vecdo cannot keep it first.',
  deploy: 'By its name this tool changes what runs elsewhere.',
  publish: 'By its name this tool makes something public.',
  main: 'By its name this tool merges into what others use.',
  spend: 'By its name this tool costs or moves money.',
  send: 'By its name this tool reaches people.',
  asUser: 'By its name this tool agrees to something as you.',
}

/** What the name of a tool says that nobody takes back, `null` when it says nothing of it. */
function saidBy(name: string): Critical | null {
  // A merge request is what GitLab calls a pull request, and making one merges nothing.
  const words = wordsOf(name).filter((word, n, all) => word !== 'merge' || !/^requests?$/.test(all[n + 1] ?? ''))
  const says = (list: Words, of = words) => list.find(([, set]) => of.some((word) => set.has(word)))?.[0] ?? null
  // Its first verb says whether it only looks, also after the name of a server: get_release, but not get_and_delete.
  const verb = words.find((word) => [LOOKS, MAKES, CHANGES, ...SAYS.map(([, set]) => set)].some((set) => set.has(word)))
  if (verb === undefined || (LOOKS.has(verb) && !words.includes('and'))) return null
  const said = says(SAYS) ?? (words.includes('accept') && /merge/i.test(name) ? 'main' : null)
  if (said) return said
  const things = words.filter((word) => word !== verb)
  const makes = MAKES.has(verb)
  return (
    says(CHANGES_THESE, things) ??
    (makes && things.some((word) => MACHINES.has(word)) ? 'deploy' : null) ??
    (STARTS.has(verb) && things.some((word) => RUN_ELSEWHERE.has(word)) ? 'deploy' : null) ??
    (words.includes('dispatch') ? 'deploy' : null) ??
    (makes && !words.includes('draft') ? says(REACHES, things) : null)
  )
}

/** SQL that changes something, in the words that only SQL has. */
const CHANGES_DATA =
  /\binsert\s+into\b|\bupdate\s+[\w."`[\]]+\s+set\b|\bdelete\s+from\b|\bmerge\s+into\b|\breplace\s+into\b|\btruncate\s+(?:table\s+)?["`\w]|\b(?:create|alter|drop)\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+|unique\s+|materialized\s+)?(?:table|view|index|schema|database|type|extension|role|user|policy|sequence|function|procedure|trigger)\b|\b(?:grant|revoke)\s+[\w\s,]+\s+on\s/i
const SQL_ARGUMENT = /^(?:sql|query|queries|statements?|command|script|migration)$/i
const SQL_TOOL = split('sql query execute database db postgres mysql sqlite migration migrate')

/** All texts of what a tool is given, each with the name of its argument. */
function* textsOf(value: unknown, name = ''): Generator<[string, string]> {
  if (typeof value === 'string') yield [name, value]
  else if (Array.isArray(value)) for (const each of value) yield* textsOf(each, name)
  else if (value && typeof value === 'object')
    for (const [key, each] of Object.entries(value)) yield* textsOf(each, key)
}

/**
 * What becomes of one use of a tool of an MCP server, by what its server says of it, its name and what it is given. Only
 * what says itself that nobody takes it back is the user's: a tool with a name that says nothing runs, as the owner
 * decided. `deletes`: the server says that it may delete or overwrite something (`destructiveHint`).
 */
export function toolFate(
  name: string,
  { deletes, args = {} }: { deletes?: boolean | undefined; args?: Record<string, unknown> | undefined },
): Fate {
  if (deletes === true) return critical('unkept', 'The tool says that it may delete or overwrite something.')
  const said = saidBy(name)
  if (said) return critical(said, BY_NAME[said])
  const words = wordsOf(name)
  if (writesToMain(words, args)) return critical('main', 'It would change the main branch, or one that others use.')
  const isSql = words.some((word) => SQL_TOOL.has(word))
  for (const [argument, text] of textsOf(args)) {
    if ((isSql || SQL_ARGUMENT.test(argument)) && (CHANGES_DATA.test(text) || DESTROYS_DATA.test(text)))
      return critical('unkept', 'It changes a database, and Vecdo cannot keep first what goes.')
  }
  return RUNS
}

/** Whether a tool writes files into a repository on a server, on a branch that others use or on the one it has first. */
function writesToMain(words: readonly string[], args: Record<string, unknown>): boolean {
  if (!words.some((word) => MAKES.has(word) || CHANGES.has(word))) return false
  if (!words.some((word) => /^(?:files?|commits?|ref|contents?)$/.test(word))) return false
  const named = (...names: string[]) => names.map((name) => args[name]).find((value) => value !== undefined)
  if (named('repo', 'repository', 'project_id', 'projectId', 'owner') === undefined) return false
  const branch = named('branch', 'branch_name', 'branchName', 'ref')
  return typeof branch !== 'string' || SHARED.test(branch.replace(/^refs\/heads\//, ''))
}

// ---- The browser of a task ----

/**
 * What a button on a site says of itself that nobody takes back, in the words that such sites use. With full permission
 * nobody was asked about the site, where the user is signed in, so the same is theirs there as in a command.
 */
const PRESSES: readonly (readonly [Critical, RegExp])[] = [
  [
    'spend',
    /\b(?:pay|buy|purchase|donate|(?:proceed to )?check ?out|(?:place|submit|confirm|complete) (?:(?:your|my|the) )?(?:order|payment|purchase)|order now|start (?:(?:your|my|a) )?(?:free )?trial|upgrade (?:to|now|plan)|(?:transfer|withdraw|send) (?:money|funds)|add (?:funds|credits?)|subscribe)\b/,
  ],
  ['main', /\b(?:auto-?)?merge\b(?! (?:requests?|conflicts?|queue|base)\b)/],
  ['deploy', /\b(?:(?:re)?deploy|roll ?back|promote|go live|run workflow|suspend|terminate|shut ?down)\b/],
  [
    'publish',
    /\b(?:publish|unpublish|release(?! notes)|submit (?:app )?for review|make public|tweet)\b|^post(?: now| all)?$/,
  ],
  [
    'unkept',
    /\b(?:delete|erase|destroy|purge|wipe|permanently|deactivate|revoke|(?:close|cancel) (?:(?:your|my|the) )?(?:account|subscription|plan|membership|order|booking))\b/,
  ],
  ['send', /\b(?:send|invite|broadcast)\b/],
  ['asUser', /\b(?:approve|authori[sz]e|i agree|agree and|accept (?:all )?(?:invitation|terms)|transfer ownership)\b/],
  ['signIn', /\b(?:sign ?up|create (?:(?:an?|your|my) )?account|(?:continue|sign ?in|log ?in|sign ?up) with)\b/],
]
/** The first word of a button that only shows something, or takes a step back. */
const ONLY_SHOWS =
  /^(?:about|back|(?:cancel|close)(?! (?:(?:your|my|the) )?(?:account|subscription|plan|membership|order|booking)\b)|collapse|compare|copy|download|draft|edit|expand|filter|hide|learn|no|not|open|preview|read|save (?:as )?draft|search|see|show|sort|view)\b/

const BY_BUTTON: Record<Critical, string> = {
  deploy: 'By its words this button changes what runs elsewhere.',
  publish: 'By its words this button makes something public.',
  main: 'By its words this button merges into what others use.',
  secret: 'By its words this button shows a password, a key or a token.',
  signIn: 'By its words this button signs you in or makes an account for you.',
  unkept: 'By its words this button takes something away, and Vecdo cannot keep it first.',
  outside: WHY.outside,
  spend: 'By its words this button costs or moves money.',
  send: 'By its words this button reaches people.',
  hidden: WHY.hidden,
  asUser: 'By its words this button agrees to something as you.',
}

/** What becomes of pressing something on a site in the browser of a task, by what it says itself. */
export function pressFate(words: string): Fate {
  const said = words.toLowerCase().replace(/\s+/g, ' ').trim()
  if (ONLY_SHOWS.test(said)) return RUNS
  const [kind] = PRESSES.find(([, pattern]) => pattern.test(said)) ?? []
  return kind ? critical(kind, BY_BUTTON[kind]) : RUNS
}

/**
 * Whether a script for a page presses or sends something itself, which Vecdo cannot see there as it sees a button. It
 * catches what an agent does in passing, not what one hides.
 */
export const actsItself = (script: string): boolean =>
  /\.\s*(?:click|submit|requestSubmit|dispatchEvent|sendBeacon)\s*\(|\bXMLHttpRequest\b|\bmethod\s*:\s*['"`](?!GET\b|HEAD\b)/i.test(
    script,
  )
