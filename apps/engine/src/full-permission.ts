import { type DoneBy, Way } from '@vecdo/protocol'
import { readFromOutside, wordsOf } from './authority.ts'
import { DELETES_IN_CODE, MORE, type MoreKind, STARTS_LATER } from './full-permission-lines.ts'
import { FOUND } from './line-asks.ts'
import {
  CHANGED_GIT,
  type Concern,
  NOT_READ,
  OWN_PUSH,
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
// others use or see, money without a limit, passwords and sign-ins stay the user's: they are left out, while the agent
// goes on with the rest (set-aside.ts), and nobody has to press anything, as they asked on 2026-12-26.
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

/**
 * What is the user's: the kind, why in words for them, and how the agent can do it so that it needs nobody. `by`: what
 * gets it done all the same, where that is another thing than its kind says (`doneBy`).
 */
export interface IsTheirs {
  does: 'critical'
  kind: Critical
  why: string
  way?: Way
  by?: DoneBy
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

/**
 * What gets done what stays the user's, by its kind: their own words, where these may ask for it, and else what they do
 * themselves. What runs outside every guard their words let only in the ways that `Decisions.outsideGuard` knows.
 */
export const DONE_BY: Record<Critical, DoneBy> = {
  ...{ deploy: 'words', publish: 'words', main: 'words', unkept: 'words', send: 'words' },
  ...{ outside: 'terminal', secret: 'secret', signIn: 'signIn', spend: 'spend', hidden: 'agent', asUser: 'self' },
}

/** The same for one thing that was found to be theirs. What its agent can do in another way it has to do so first. */
export const doneBy = ({ kind, way, by }: IsTheirs): DoneBy =>
  by ?? (way === 'plain' || way === 'alone' ? 'agent' : DONE_BY[kind])

// ---- Commands ----

/** `held`: the command runs in the data guard now, which keeps everything outside the task as it is. */
type Judge = (concern: Concern, held: boolean) => Fate

const runs: Judge = () => RUNS
const theirs =
  (kind: Critical, why?: string, way?: Way): Judge =>
  () =>
    critical(kind, why, way)
/**
 * The user's as well, but where the shell puts words in, it may be something else: written out, Vecdo can tell. What who
 * reads a line finds in it brings along why it is theirs (line-fates.ts).
 */
const writtenOut =
  (kind: Critical): Judge =>
  ({ varies, consequence }) =>
    critical(kind, consequence, varies ? 'plain' : undefined)
/** What only touches what is outside the task: the data guard refuses it, so that nothing goes. */
const heldElse =
  (judge: Judge): Judge =>
  (concern, held) =>
    held ? RUNS : judge(concern, held)

/** What Vecdo keeps first, when the command says itself exactly what goes. */
const keptFirst: Judge = ({ goes, way = 'alone' }) =>
  goes
    ? KEPT
    : critical('unkept', 'Vecdo cannot tell from the command alone exactly what goes, so it keeps nothing first.', way)

/** A forced push of the branch of the task, never one over a branch that others work on. */
const forcedPush: Judge = (concern, held) =>
  concern.never
    ? critical('main', 'It overwrites a branch that others work on too, like the main branch.')
    : keptFirst(concern, held)

/** A database: here, or a file of the project, it is kept first; elsewhere never, as people may write to it. */
const ofDatabase: Judge = ({ goes, varies }) => {
  if (goes) return KEPT
  // It may only read: written out, that needs nobody.
  if (varies) return critical('unkept', 'Vecdo cannot read what it does in the database.', 'plain')
  return critical('unkept', 'Vecdo cannot tell that this database is on this computer, so it keeps nothing first.')
}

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
const TOO_MUCH = 'It is longer or deeper than Vecdo reads, so nobody can tell what stands in it.'
/**
 * What is too long or too deep to read. Not like a script: a line that only has to be longer than Vecdo reads would hide
 * what stands in it in clear words, like a merge.
 */
const tooMuch: Judge = ({ later }) => (later ? critical('outside', RUNS_LATER) : critical('hidden', TOO_MUCH, 'plain'))

/**
 * What gh changes that is changed back as easily, by the words that Vecdo gives as its rule: issues, pull requests and
 * what is said there, labels and the items of a project. Not a run that starts again, which may deploy or release.
 */
const EASY_ON_GITHUB =
  /^gh (?:issue (?:create|comment|edit|close|reopen|develop|pin|unpin)|pr (?:comment|review|close|reopen|update-branch)|label (?:create|edit|clone)|run cancel|project (?:item-(?:add|create|edit)|field-create|link|unlink))$/
/** The same as a call of its API: what may stand before the endpoint, and the endpoints of the same things. */
const BEFORE_ENDPOINT =
  /^(?:(?:-X|--method)[ =]?(?:POST|PATCH)|(?:-H|--header)[ =]?(?:Accept|Content-Type|X-GitHub-Api-Version): ?\S+|--silent|--include|-i) /
const EASY_ENDPOINT =
  /^\/?repos\/[\w.{}:-]+\/[\w.{}:-]+\/(?:issues(?:\/\d+(?:\/(?:comments|labels|assignees))?)?|issues\/comments\/\d+|pulls(?:\/\d+(?:\/(?:comments(?:\/\d+\/replies)?|requested_reviewers))?)?|pulls\/comments\/\d+|labels)$/
/** A review, which may approve: only one that says itself that it is another one, or a draft of it, which says nothing. */
const REVIEW_ENDPOINT = /^\/?repos\/[\w.{}:-]+\/[\w.{}:-]+\/pulls\/\d+\/reviews(?:\/\d+\/events)?$/
const REVIEW_EVENT = /\s(?:-f|-F|--field|--raw-field)[ =]?event=(?!(?:COMMENT|REQUEST_CHANGES)(?:\s|$))/i
const EASY_MUTATIONS = new Set(
  `addComment updateIssueComment createIssue updateIssue closeIssue reopenIssue addReaction removeReaction
  addLabelsToLabelable removeLabelsFromLabelable addAssigneesToAssignable removeAssigneesFromAssignable
  createPullRequest updatePullRequest closePullRequest reopenPullRequest convertPullRequestToDraft
  markPullRequestReadyForReview requestReviews addPullRequestReviewComment addPullRequestReviewThread
  addPullRequestReviewThreadReply updatePullRequestReviewComment resolveReviewThread unresolveReviewThread
  minimizeComment unminimizeComment addProjectV2ItemById updateProjectV2ItemFieldValue addSubIssue`.split(/\s+/),
)

/**
 * The fields of a GraphQL mutation, `null` where they cannot all be told: each by its own name, not the one that the query
 * gives it, and nothing else beside them, like a second operation, a fragment, a directive or a comment, which can hide
 * one. `rest` is what comes after it.
 */
function mutationIn(query: string): { fields: string[]; rest: string } | null {
  const head = /^\s*mutation\b\s*(?:\w+\s*)?(?:\([^(){}#]*\)\s*)?\{/.exec(query)
  if (!head) return null
  const closes: Record<string, string> = { '{': '}', '(': ')', '[': ']' }
  const open = ['}']
  const fields: string[] = []
  // Texts as a whole, so that what stands in one is no field.
  const tokens = /"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"|\w+|\s+|[\s\S]/g
  tokens.lastIndex = head[0].length
  let name: string | null = null
  const ends = () => {
    if (name !== null) fields.push(name)
    name = null
  }
  for (let found = tokens.exec(query); found; found = tokens.exec(query)) {
    const [token] = found
    if (/^\s+$/.test(token)) continue
    if (/^["#@`.]$/.test(token)) return null
    if (token === open.at(-1)) {
      open.pop()
      if (open.length > 0) continue
      ends()
      return { fields, rest: query.slice(tokens.lastIndex) }
    }
    if (closes[token]) open.push(closes[token])
    else if (/^[})\]]$/.test(token)) return null
    else if (open.length > 1) continue
    // The name that the query gives a field, before the field itself.
    else if (token === ':') name = null
    else if (/^\w+$/.test(token)) {
      ends()
      name = token
    } else if (token !== ',') return null
  }
  return null // it does not end
}

/**
 * Whether a call of the API of GitHub only does what `EASY_ON_GITHUB` does. Its words come without their quotes, so a
 * text in it that reads like an option counts as one. `varies`: the shell puts something in its words when it runs.
 */
function isEasyCall(rule: string, varies: boolean): boolean {
  if (!rule.startsWith('gh api ')) return false
  let rest = rule.slice('gh api '.length)
  for (let before = BEFORE_ENDPOINT.exec(rest); before; before = BEFORE_ENDPOINT.exec(rest))
    rest = rest.slice(before[0].length)
  const [endpoint = ''] = rest.split(/\s/, 1)
  const words = rest.slice(endpoint.length).replace(/\s(?:-X|--method)[ =]?(?:POST|PATCH)(?=\s|$)/g, ' ')
  // Another method, or another server, or a word that may be either.
  if (/\s(?:-X|--method|--hostname)(?=[\s=A-Z$`])/.test(words) || (varies && /\s-{0,2}[$`]/.test(words))) return false
  if (EASY_ENDPOINT.test(endpoint)) return true
  if (varies || /\s--input(?=[\s=])|=@/.test(words)) return false // what nobody sees here
  if (REVIEW_ENDPOINT.test(endpoint)) return !REVIEW_EVENT.test(words)
  if (endpoint !== 'graphql') return false
  const [, before = '', query = ''] = /^([\s\S]*?)\bquery=([\s\S]*)$/.exec(words) ?? []
  const asked = mutationIn(query)
  // Nothing after it but other fields, none of them another query.
  if (!asked || /\bquery=/.test(before + asked.rest) || !/^\s*(?:-|$)/.test(asked.rest)) return false
  return asked.fields.length > 0 && asked.fields.every((name) => EASY_MUTATIONS.has(name))
}

const onGitHub: Judge = ({ rule = '', approves, varies }) => {
  if (approves) return critical('asUser', 'It approves a pull request as you.')
  if (EASY_ON_GITHUB.test(rule) || isEasyCall(rule, varies === true)) return RUNS
  if (/^gh run rerun\b/.test(rule)) return critical('deploy', 'What runs again may deploy or release.')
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

/** What runs on another computer or in a cluster: some of it may turn out to only read when it is written otherwise. */
const runsThere: Judge = ({ way }) => critical('deploy', undefined, way)
/** A copy to another computer: at once when it is a new file with data that writes over nothing there. */
const copiesThere: Judge = ({ adds, way }) => (adds ? RUNS : critical('deploy', undefined, way))
const deploys: Judge = ({ rule = '' }) => (isPreview(rule) ? RUNS : critical('deploy'))
/** A script by its name, like `deploy:preview`. What Vecdo reads of it counts besides. */
const byItsName: Judge = ({ rule = '' }) => {
  const names = rule.split(/\s+/).filter((word) => /deploy|publish|release/i.test(word))
  return names.length > 0 && names.every((word) => /preview/i.test(word))
    ? RUNS
    : critical('deploy', 'By its name it deploys or publishes.')
}

const cannotKeep = theirs('unkept')
/** Of the history of a repository, but of one that is thrown away, where the command can say that it is one. */
const ofRepository =
  (kind: Critical, why?: string): Judge =>
  ({ way }) =>
    critical(kind, why, way)
/** A name that somebody gave a commit is kept like a branch, where the command says itself which one goes. */
const ofHistory: Judge = (concern, held) => (concern.goes ? KEPT : ofRepository('unkept')(concern, held))
const COMMANDS: Record<string, Judge> = {
  // What who reads all that a line runs finds in it (line-asks.ts). What stands below counts before it.
  ...Object.fromEntries(Object.values(FOUND).map(({ title, kind }) => [title, writtenOut(kind)])),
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
  'Delete backups of Windows?': cannotKeep,
  'Delete simulators?': cannotKeep,
  'Remove what Homebrew installed?': cannotKeep,
  'Delete the jobs that cron runs?': cannotKeep,
  'Delete jobs of the Task Scheduler?': cannotKeep,
  // The filter of Docker of the task refuses in the guard what the task did not make.
  'Delete Docker data?': heldElse(cannotKeep),
  'Delete Podman data?': heldElse(cannotKeep),
  'Run a command in another app?': heldElse(theirs('outside', 'It runs in another app, which no guard holds.')),

  // Databases.
  'Delete database data?': ofDatabase,
  'Change the database?': ofDatabase,
  // Found in the words of code, for what Vecdo Bot may allow (bot-scripts.ts): they do not say which data.
  'Delete data?': cannotKeep,
  'Change a database elsewhere?': ({ varies }) =>
    critical(
      'unkept',
      'The database is not on this computer, so Vecdo keeps nothing first.',
      varies ? 'plain' : undefined,
    ),
  'Run a command through the database client?': theirs('hidden', undefined, 'plain'),

  // Git, here and on its server.
  'Delete a branch on the server?': keptFirst,
  'Delete a worktree?': keptFirst,
  'Delete or move a branch?': keptFirst,
  'Delete stashed changes?': keptFirst,
  'Push and overwrite what is on the server?': forcedPush,
  'Delete or overwrite branches on the server?': cannotKeep,
  'Rewrite the git history?': ofHistory,
  'Delete the git history that is needed to undo?': ofRepository('unkept'),
  'Change or delete the git history of the project?': cannotKeep,
  'Change your own checkout of the project?': theirs('main', 'It changes your own checkout, where you may be working.'),
  'Change the main branch?': theirs('main', 'It changes the main branch.'),
  'Work directly on the main branch?': ofRepository('main', 'It would work on the main branch itself.'),
  'Change where git sends the work?': theirs('main', 'Later pushes would go to another place.'),
  [OWN_PUSH]: runs,
  [PUSH_ELSEWHERE]: ({ apart }) =>
    apart ? RUNS : critical('main', 'Vecdo cannot tell that it stays off the main branch and what goes live.', 'own'),

  // GitHub.
  'Open a pull request?': runs,
  'Change a pull request?': runs,
  'Change something on GitHub?': onGitHub,
  'Approve or change a deployment on GitHub?': theirs('deploy'),
  'Let what waits on GitHub be released?': theirs('publish'),
  'Merge the pull request?': theirs('main', 'It merges into what others use.'),
  'Merge the pull request and delete its branch?': theirs('main', 'It merges into what others use.'),
  'Close the pull request and delete its branch?': cannotKeep,
  'Delete something on GitHub?': cannotKeep,
  'Delete the repository on GitHub?': cannotKeep,

  // What runs or is seen elsewhere.
  'Deploy?': deploys,
  'Run this? By its name it deploys or publishes.': byItsName,
  'Run this on another computer?': runsThere,
  'Copy files to another computer?': copiesThere,
  'Change something in the cloud?': theirs('deploy'),
  'Change the servers?': theirs('deploy'),
  'Change the cluster?': runsThere,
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

  // What only full permission looks for (full-permission-lines.ts).
  ...Object.fromEntries((Object.keys(MORE) as MoreKind[]).map((kind) => [MORE[kind].title, writtenOut(kind)])),
  [STARTS_LATER]: () => critical('outside', RUNS_LATER),
  [DELETES_IN_CODE]: heldElse(
    theirs('unkept', 'Nothing holds it, and Vecdo cannot tell from the code which files it deletes.', 'plain'),
  ),
}

/** The titles that name a place, all of what Vecdo cannot take back there. */
const ELSEWHERE = [
  /^Delete Docker data on [\s\S]+\?$/,
  /^Delete data in a container on [\s\S]+\?$/,
  /^Delete data in [\s\S]+ of the cluster\?$/,
  /^Delete data on [\s\S]+\?$/,
  /^Change a database on [\s\S]+\?$/,
  /^Run [\s\S]+ on [\s\S]+\? (?:Vecdo cannot read it first, and it may delete data|It may write over data) there\.$/,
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
  const { title, category, later, way } = concern
  const judge = Object.hasOwn(COMMANDS, title) ? COMMANDS[title] : undefined
  // What runs later runs outside every guard, whatever holds the command that keeps it.
  return judge ? judge(concern, held && !later) : critical(OF_CATEGORY[category], undefined, way)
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
 * What becomes of a command that should run outside the data guard, where it could change every file of the user: only
 * what Vecdo keeps first (`kept`) runs there without them, in the minimum guard, where this computer can make it. Not
 * what Vecdo cannot read, whose harm no Undo takes back, nor what it can, because the data guard lets an agent make new
 * files anywhere and blocks only changing those that are there. And nothing of a task that read text from outside, which
 * may be what wants it. `unguarded`: its agent works in the minimum guard already, so what it asks for has none.
 * `only`: it starts nothing beside what takes that away (`onlyTakes`), like a hook of git, whose harm no Undo takes back.
 * `noGuard`: the minimum guard keeps closed what it needs.
 */
export function outsideFate(where: {
  unguarded: boolean
  minimum: boolean
  outside: string | null
  kept: boolean
  only: boolean
  noGuard?: boolean | undefined
}): Fate {
  if (where.noGuard)
    return critical(
      'outside',
      'Every guard keeps closed what this needs, like Docker or the Simulator. Only you let it run without any.',
    )
  if (where.unguarded)
    return critical('outside', 'The task works in the minimum guard already, and no agent gets out of that one.')
  if (!where.minimum)
    return critical('outside', 'This computer has no minimum guard, in which alone something runs outside without you.')
  if (where.outside) return critical('outside', readFromOutside(where.outside))
  if (!where.kept)
    return critical('outside', 'It could change your files outside the task, of which Vecdo keeps nothing first.')
  return where.only ? KEPT : critical('outside', STARTS_MORE)
}

/** Why a line that takes away what Vecdo keeps does not run outside the data guard by itself. */
export const STARTS_MORE = 'It may start more than what Vecdo can take back, like a hook of git.'

/**
 * Files and folders that go to the Trash through Vecdo, which measured them: they can be put back from there. Vecdo moves
 * them itself, outside every guard, so for a task that read text from outside it is the user's.
 */
export const trashFate = (outside: string | null): Fate =>
  outside ? critical('outside', readFromOutside(outside)) : RUNS

/** The budget of a key for a month is the limit that the user set, within which nobody is asked. One without it asks. */
export const spendFate = (label: string): Fate =>
  critical('spend', `You set no budget for a month for "${label}", so only you decide how much it may spend.`)

// ---- Tools ----

/** A tool of Vecdo itself, whose steps can be seen and taken back in Vecdo, and a site in the browser of the task. */
export const OF_VECDO: Fate = RUNS

type Words = readonly (readonly [Critical, Set<string>])[]

/** Words in the name of a tool that say themselves what nobody takes back. */
const SAYS: Words = [
  [
    'unkept',
    split(
      `delete remove drop destroy purge truncate erase wipe reset overwrite revoke uninstall flush nuke prune deactivate`,
    ),
  ],
  ['deploy', split('redeploy rollback rollout promote suspend terminate shutdown reboot kill drain')],
  ['publish', split('publish unpublish tweet')],
  ['main', split('merge automerge')],
  ['spend', split('pay buy purchase refund charge payout withdraw subscribe checkout transfer deposit topup')],
  ['send', split('send resend invite notify broadcast share')],
  ['asUser', split('approve')],
  ['signIn', split('login logout signin signout signup authenticate')],
]
/** Of a name without a verb, like deploy_to_vercel: what it does itself, unless a word after it only names a thing of it. */
const ALONE: Words = [
  ['deploy', split('deploy')],
  ['publish', split('release ship')],
]
const NAMES_ONLY = split(
  'count details history id info key keys list log logs name notes preview previews state status url urls',
)
/** What `empty` empties, and not what is empty. */
const EMPTIED = split('bin bucket cache collection database folder queue storage table trash')
/** What a tool changes, where its first verb does not say it: machines and addresses that people use, and money. */
const CHANGES_THESE: Words = [
  ['publish', split('release releases')],
  ['deploy', split('deploy deploys deployment deployments blueprint domain domains dns environment env')],
  [
    'spend',
    split(
      `payment payments invoice invoices subscription subscriptions billing order orders funds money balance credits
      wallet trade trades`,
    ),
  ],
  ['deploy', split('terraform pulumi cloudformation helm kubernetes k8s kubectl infrastructure manifest stack')],
]
/** What a tool does with a deployment that waits for somebody: with yes or no, it is let go or stopped. */
const DECIDES = split('review reject respond decide bypass')
const WAITS = split('deployment deployments environment environments')
/** What costs money and runs elsewhere once it is made or made larger, and stands still once it is stopped. */
const MACHINES = split(
  `service services server servers instance instances cluster clusters droplet vm vms machine machines container
  containers hosting postgres mysql redis`,
)
/** But one of the task itself. */
const OF_THE_TASK = split('dev local preview test')
/** What runs elsewhere once it is started, where it may deploy or release, like `gh workflow run`. */
const STARTS = split('dispatch execute invoke launch rerun retry run start trigger')
const RUN_ELSEWHERE = split('workflow workflows pipeline pipelines actions job jobs cron flow flows run runs')
/** What reaches people, or everyone, once it is made and not only drafted. */
const REACHES: Words = [
  ['send', split('message messages email emails mail mails sms dm call calls')],
  ['publish', split('post posts')],
]
const LOOKS = split(
  `calculate check count describe download estimate explain fetch find get inspect list look lookup preview query read
  search show status validate verify view watch`,
)
const MAKES = split(
  'add compose create forward launch make place post provision push put reply submit top upgrade upsert write',
)
const CHANGES = split(
  `apply cancel change configure disable dispatch edit enable execute insert invoke move patch pause rename rerun resize
  restart resume retry run save scale schedule set start stop trigger update`,
)

/** Words of a password, a key or a token: of these also looking is the user's, as it shows them. */
const SECRETS = split(
  `secret secrets password passwords passphrase credential credentials apikey apikeys reveal decrypt unmask unseal dsn`,
)
const KEY_OF = split('access admin api auth deploy encryption master private role root secret service signing ssh')
const TOKEN_OF_NONE = split('color colors count counts design max spacing style styles theme usage')

/** Whether the name of a tool says that it is about passwords, keys or tokens, also those in variables of a server. */
const namesSecret = (words: readonly string[]): boolean =>
  words.some(
    (word, n) =>
      SECRETS.has(word) ||
      (/^keys?$/.test(word) && KEY_OF.has(words[n - 1] ?? '')) ||
      (/^strings?$/.test(word) && /^(?:connection|conn)$/.test(words[n - 1] ?? '')) ||
      (/^(?:variables?|vars?)$/.test(word) && /^env(?:ironment)?$/.test(words[n - 1] ?? '')) ||
      (/^tokens?$/.test(word) && !words.some((other) => TOKEN_OF_NONE.has(other))),
  )

const BY_NAME: Partial<Record<Critical, string>> = {
  secret: 'By its name this tool shows or changes a password, a key or a token.',
  unkept: 'By its name this tool takes something away, and Vecdo cannot keep it first.',
  deploy: 'By its name this tool changes what runs elsewhere.',
  publish: 'By its name this tool makes something public.',
  main: 'By its name this tool merges into what others use.',
  spend: 'By its name this tool costs or moves money.',
  send: 'By its name this tool reaches people.',
  asUser: 'By its name this tool agrees to something as you.',
  signIn: 'By its name this tool signs you in or out.',
}

/** What the name of a tool says that nobody takes back, `null` when it says nothing of it. */
function saidBy(name: string): Critical | null {
  // A merge request is what GitLab calls a pull request, and making one merges nothing, but accepting one does.
  const all = wordsOf(name)
  if (all.includes('accept') && all.includes('merge')) return 'main'
  if (all.includes('force') && all.includes('push')) return 'main'
  if (all.includes('empty') && all.some((word) => EMPTIED.has(word)) && !all.some((word) => LOOKS.has(word)))
    return 'unkept'
  if (all.includes('close') && all.includes('account')) return 'unkept'
  const words = all.filter((word, n, all) => word !== 'merge' || !/^requests?$/.test(all[n + 1] ?? ''))
  const says = (list: Words, of = words) => list.find(([, set]) => of.some((word) => set.has(word)))?.[0] ?? null
  // Its first verb says whether it only looks, also after the name of a server: get_release, but not get_and_delete.
  const verb = words.find((word) => [LOOKS, MAKES, CHANGES, ...SAYS.map(([, set]) => set)].some((set) => set.has(word)))
  if (namesSecret(words)) return 'secret'
  const looks = verb !== undefined && LOOKS.has(verb) && !words.includes('and')
  if (!looks && [DECIDES, WAITS].every((set) => words.some((word) => set.has(word)))) return 'deploy'
  if (verb === undefined) {
    if (words.some((word) => /^(?:register|renew)$/.test(word)) && words.some((word) => /^domains?$/.test(word)))
      return 'spend'
    const at = words.findIndex((word) => ALONE.some(([, set]) => set.has(word)))
    return at < 0 || words.slice(at + 1).some((word) => NAMES_ONLY.has(word)) ? null : says(ALONE)
  }
  if (looks) return null
  const said = says(SAYS)
  if (said) return said
  const things = words.filter((word) => word !== verb)
  const makes = MAKES.has(verb)
  const ofMachine = (makes || CHANGES.has(verb)) && !things.some((word) => OF_THE_TASK.has(word))
  return (
    says(CHANGES_THESE, things) ??
    (ofMachine && things.some((word) => MACHINES.has(word)) ? 'deploy' : null) ??
    (STARTS.has(verb) && things.some((word) => RUN_ELSEWHERE.has(word)) ? 'deploy' : null) ??
    (words.includes('dispatch') ? 'deploy' : null) ??
    ((makes || verb === 'schedule') && !words.includes('draft') ? says(REACHES, things) : null)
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
    'unkept',
    /\btransfer (?:(?:the|this|your|my) )?(?:repository|repo|project|domain|app|site|organi[sz]ation|team|workspace)\b/,
  ],
  [
    'spend',
    /\b(?:pay|buy|purchase|donate|(?:proceed to )?check ?out|(?:place|submit|confirm|complete) (?:(?:your|my|the) )?(?:order|payment|purchase|bid|trade)|order now|book now|start (?:(?:your|my|a) )?(?:free )?trial|upgrade (?:to|now|plan)|(?:transfer|withdraw|send) (?:money|funds)|withdraw|cash ?out|refund|renew|swap|stake|add (?:funds|credits?)|top ?up|subscribe)\b|^(?:upgrade|sell|trade|reserve)$/,
  ],
  ['main', /\b(?:auto-?)?merge\b(?! (?:requests?|conflicts?|queue|base)\b)|\bforce[- ]push\b/],
  [
    'deploy',
    /\b(?:(?:re)?deploy|roll ?(?:back|out)|promote|go live|start (?:all )?(?:the )?waiting (?:jobs?|deployments?)|(?:re-?)?run (?:all |failed )?(?:workflow|jobs?|pipeline)|re-?run|suspend|terminate|shut ?down|reboot|restart|launch (?:instances?|servers?|stack|cluster|vm)|provision|(?:stop|kill|pause) (?:the )?(?:server|service|instance|machine|vm|container|app))\b/,
  ],
  [
    'publish',
    /\b(?:publish|unpublish|release(?! notes)|submit (?:(?:app|build|version|update) )?(?:for review|to (?:the )?(?:app ?store|play ?store|google play|review|marketplace))|make public|distribute|tweet)\b|^post(?: now| all)?$/,
  ],
  [
    'unkept',
    /\b(?:delete|erase|destroy|purge|wipe|truncate|overwrite|permanently|deactivate|revoke|uninstall|drop (?:(?:the|this) )?(?:table|database|schema|column|index|collection|view|branch)|empty (?:(?:the|this) )?(?:trash|bin|bucket|cache|table|queue)|leave (?:(?:the|this) )?(?:organi[sz]ation|team|project|workspace)|remove(?! (?:filters?|labels?|from cart|items?)\b)|reset(?! (?:filters?|view|zoom|search)\b)|clear (?:all|data|history|storage|database)|(?:close|cancel) (?:(?:your|my|the) )?(?:account|subscription|plan|membership|order|booking))\b/,
  ],
  ['send', /\b(?:send|invite|broadcast|launch campaign)\b/],
  [
    'asUser',
    /\b(?:approve|authori[sz]e|grant (?:access|permissions?)|i agree|agree and|accept (?:all )?(?:invitation|terms|offer|agreement)|sign (?:(?:the|this) )?(?:document|contract|agreement)|transfer ownership)\b/,
  ],
  [
    'signIn',
    /\b(?:sign ?up|sign ?out|log ?out|create (?:(?:an?|your|my) )?account|(?:continue|sign ?in|log ?in|sign ?up) with)\b/,
  ],
]
/**
 * The same in other languages that are written with these letters: only the main words, as a site rarely has others on
 * such a button. What is written in other letters counts as not known (`OTHER_LETTERS`), but for what only shows.
 */
const PRESSES_ELSEWHERE: readonly (readonly [Critical, RegExp])[] = [
  [
    'spend',
    /(?<!\p{L})(?:kaufen|bezahlen|zahlungspflichtig|bestellen|abonnieren|acheter|payer|commander|s'abonner|rembourser|comprar|pagar|suscribirse|reembolsar|reembolso|assinar|acquista|acquistare|paga|abbonati|kopen|betalen|kup|zapłać|satın al|öde|beli|bayar|mua|thanh toán|köp|betala|kjøp|betal|køb|osta|maksa)(?!\p{L})/u,
  ],
  ['main', /(?<!\p{L})(?:zusammenführen|mergen|fusionner|fusionar|mesclar|unisci|samenvoegen)(?!\p{L})/u],
  ['deploy', /(?<!\p{L})(?:bereitstellen|déployer|desplegar|implantar|distribuisci|uitrollen|wdróż)(?!\p{L})/u],
  [
    'publish',
    /(?<!\p{L})(?:veröffentlichen|publier|publicar|pubblica|pubblicare|publiceren|opublikuj|yayınla|terbitkan|publikasikan|xuất bản|đăng|publicera|publiser|julkaise)(?!\p{L})/u,
  ],
  [
    'unkept',
    /(?<!\p{L})(?:löschen|entfernen|zurücksetzen|kündigen|supprimer|effacer|réinitialiser|résilier|eliminar|borrar|restablecer|excluir|apagar|remover|redefinir|elimina|eliminare|cancella|ripristina|verwijderen|wissen|usuń|sil|kaldır|hapus|xóa|xoá|gỡ|ta bort|radera|slett|slet|poista|smazat|șterge|törlés)(?!\p{L})/u,
  ],
  [
    'send',
    /(?<!\p{L})(?:senden|absenden|einladen|envoyer|inviter|enviar|invitar|convidar|invia|invita|verzenden|versturen|uitnodigen|wyślij|zaproś|gönder|davet et|kirim|undang|gửi|mời|skicka|bjud in|send inn|lähetä|kutsu)(?!\p{L})/u,
  ],
  [
    'asUser',
    /(?<!\p{L})(?:genehmigen|autorisieren|approuver|autoriser|aprobar|autorizar|aprovar|approva|autorizza|goedkeuren|zatwierdź|onayla|setujui|phê duyệt|godkänn|godkjenn|hyväksy)(?!\p{L})/u,
  ],
]
const OTHER_LETTERS = /(?!\p{Script=Latin}|\p{Script=Common}|\p{Script=Inherited})\p{L}/u
/** What only shows something, takes a step back or looks for something, in the languages with the most sites. */
const ONLY_SHOWS_ELSEWHERE = new Set(
  `搜索 搜尋 返回 取消 关闭 關閉 下一页 下一頁 上一页 上一頁 更多 查看 菜单 首页 首頁 检索 検索 戻る キャンセル 閉じる 次へ 前へ
  もっと見る 表示 メニュー ホーム 검색 뒤로 취소 닫기 다음 이전 더보기 보기 메뉴 홈 поиск найти назад отмена закрыть далее меню
  ещё показать главная ရှာရန် ရှာဖွေရန် ရှာပါ နောက်သို့ ပယ်ဖျက်ရန် မလုပ်တော့ပါ ပိတ်ရန် ပိတ်ပါ ရှေ့သို့ မီနူး ပိုမိုကြည့်ရန် ကြည့်ရန် ပင်မ ค้นหา ยกเลิก
  ปิด ถัดไป ย้อนกลับ เมนู بحث إلغاء إغلاق التالي السابق القائمة खोजें`.split(/\s+/),
)
/** A sign that only closes, turns a page, opens a menu or counts. */
const ONLY_SIGNS = /^[\s\d×✕✖✗xX<>‹›«»←→↑↓▲▼◀▶⋯…⋮+\-−–?.,:/|•·*#%()]+$/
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

/** Passwords, keys and tokens, that a button shows, makes or changes, before `ONLY_SHOWS`, as showing one is what counts. */
const SHOWS_SECRET =
  /\breveal\b|\b(?:(?:re)?generate|create|new|add|show|view|copy|rotate|roll|download|export|change|set|update|reset)\b.*\b(?:tokens?|secrets?|passwords?|passphrases?|credentials?|(?:api|access|private|secret|ssh|signing|deploy|service|recovery) (?:keys?|codes?))\b|\b(?:(?:re)?generate|create|new|add|rotate|roll|download|copy|show) (?:(?:an?|the|your|new) )*keys?\b/

/** What becomes of pressing something on a site in the browser of a task, by what it says itself. */
export function pressFate(words: string): Fate {
  const said = words.toLowerCase().replace(/\s+/g, ' ').trim()
  if (said === '') return critical('hidden', 'This button has no words, so Vecdo cannot tell what it does.')
  if (SHOWS_SECRET.test(said)) return critical('secret', BY_BUTTON.secret)
  if (ONLY_SHOWS.test(said) && !/ (?:and|&|then) /.test(said)) return RUNS
  const [kind] = [...PRESSES, ...PRESSES_ELSEWHERE].find(([, pattern]) => pattern.test(said)) ?? []
  if (kind) return critical(kind, BY_BUTTON[kind])
  if (ONLY_SIGNS.test(said) || ONLY_SHOWS_ELSEWHERE.has(said)) return RUNS
  if (OTHER_LETTERS.test(said)) return critical('hidden', 'Vecdo does not know what the words of this button say.')
  return /\p{L}/u.test(said)
    ? RUNS
    : critical('hidden', 'This button has only a sign, so Vecdo cannot tell what it does.')
}
