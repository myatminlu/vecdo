import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import type { DecisionCategory } from '@vecdo/protocol'
import { readItself } from './own-files.ts'
import { isInside as isWithin, realPath } from './platform.ts'
import { type Call, callsIn, type Dialect, powerShellScript, programOf } from './shell.ts'

/** Why the user is asked before a command runs. */
export interface Concern {
  category: Exclude<DecisionCategory, 'question'>
  title: string
  /**
   * What "Always allow in this project" allows from then on: a kind of action, like `gh pr merge` for every pull request,
   * or else this command, without the rest of its line.
   */
  rule?: string
  /** The task's own branch or its pull request, which can be undone: asked only when the user wants that. */
  own?: true
}

/** Scripts call scripts. Deeper than this is not followed. */
const MAX_DEPTH = 4

/**
 * Looks for things that cannot be undone or leave this computer: pushing, publishing, deploying, deleting data or git
 * history. Everything else an agent does in its workspace needs no permission.
 *
 * Agents are told to ask as well. This catches what they forget, it does not stop someone who hides a command.
 * `workspace` is the folder of the task, or all its folders with its own first, when it changes other repositories too.
 * `folder` is where the command starts, when that is not the task's own folder. `computer`: a chat of This computer, where
 * deleting anything outside the agent's own folder is asked too.
 */
export function concernOf(
  command: string,
  workspace: string | readonly string[],
  folder?: string,
  computer = false,
): Concern | null {
  return concernsOf(command, workspace, folder, 0, computer)[0] ?? null
}

/** Every concern of a command line, in the order of its parts, so that none hides behind another. */
export function concernsOf(
  command: string,
  workspace: string | readonly string[],
  folder?: string,
  depth = 0,
  computer = false,
  dialect: Dialect = 'sh',
): Concern[] {
  if (depth > MAX_DEPTH) return []
  const calls = callsIn(command, dialect)
  const found: Concern[] = []
  const folders = typeof workspace === 'string' ? [workspace] : workspace
  let at: Place = { workspace: folders, folder: folder ?? folders[0] ?? '', computer, dialect }
  for (const call of calls) {
    found.push(...concernsOfCall(call, at, depth, dialect))
    const [program = '', ...rest] = call.words
    // Options of cd: -P of sh, /d of cmd, -Path of PowerShell.
    const target = rest.find((word) => !(dialect === 'sh' ? /^-/ : /^[-/]/).test(word))
    if (CHANGES_FOLDER.has(dialect === 'sh' ? program : program.toLowerCase()) && target) at = inFolder(at, target)
  }
  // SQL can come from anywhere in the line, for example through a pipe.
  if (calls.some(({ words }) => words.some((w) => DATABASE_CLIENTS.has(programOf(w)))) && DESTROYS_DATA.test(command))
    found.push({ category: 'data', title: 'Delete database data?' })
  return found
}

interface Place {
  /** The folders of the task, its own first. */
  workspace: readonly string[]
  folder: string
  /** In a chat of This computer, see `COMPUTER_RULES`. */
  computer: boolean
  /** The language of the command: sh, or the PowerShell and cmd of Windows. */
  dialect: Dialect
}

/** What changes the folder of the next commands: cd of sh and cmd, and Set-Location of PowerShell. */
const CHANGES_FOLDER = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl', 'push-location'])

/** Where a command is after `cd target`. An unknown target, like a variable, changes nothing. */
function inFolder(at: Place, target: string): Place {
  const path = target.replace(/^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, homedir())
  return /^-|\$|%/.test(path) ? at : { ...at, folder: resolve(at.folder, path) }
}

const SHELL_WORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', 'time', 'function'])
const WRAPPERS = new Set([
  'sudo',
  'env',
  'command',
  'exec',
  'nohup',
  'nice',
  'timeout',
  'xargs',
  'caffeinate',
  'npx',
  'bunx',
])
const RUNNERS = new Set([
  'npm exec',
  'pnpm exec',
  'pnpm dlx',
  'yarn exec',
  'yarn dlx',
  'bun x',
  'bundle exec',
  'uv run',
  'poetry run',
])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish'])
const DATABASE_CLIENTS = new Set(['psql', 'mysql', 'mariadb', 'sqlite3', 'mongosh', 'redis-cli', 'duckdb', 'sqlcmd'])
const DESTROYS_DATA =
  /\b(drop\s+(table|database|schema|view|column|type|role|user)\b|truncate\s+["\w]|delete\s+from\b|flushall|flushdb|dropDatabase|deleteMany)|\.drop\(/i

function concernsOfCall({ words, stdin }: Call, at: Place, depth: number, dialect: Dialect): Concern[] {
  let rest = words
  // What stands in front of the program that really runs.
  for (;;) {
    const [first = '', second = ''] = rest
    if (SHELL_WORDS.has(first) || /^\w+=/.test(first)) rest = rest.slice(1)
    else if (WRAPPERS.has(programOf(first))) {
      rest = rest.slice(1)
      while (/^(-.*|\w+=.*|\d+[smh]?)$/.test(rest[0] ?? '')) rest = rest.slice(1)
    } else if (RUNNERS.has(`${first} ${second}`)) {
      rest = rest.slice(2)
      while (rest[0]?.startsWith('-')) rest = rest.slice(1)
    } else break
  }
  const [path = '', ...args] = rest
  // PowerShell and cmd do not tell capitals from small letters in the names of programs.
  const program = dialect === 'sh' ? programOf(path) : programOf(path).toLowerCase()

  if (program === 'powershell' || program === 'pwsh') {
    const inner = powerShellScript(args) ?? (stdin || null)
    return inner ? concernsOf(inner, at.workspace, at.folder, depth + 1, at.computer, 'powershell') : []
  }
  if (program === 'cmd') {
    const option = args.findIndex((arg) => /^\/[ck]$/i.test(arg))
    const inner = option >= 0 ? args.slice(option + 1).join(' ') : stdin
    return inner ? concernsOf(inner, at.workspace, at.folder, depth + 1, at.computer, 'cmd') : []
  }
  if (program === 'invoke-expression' || program === 'iex') {
    return concernsOf(args.join(' '), at.workspace, at.folder, depth + 1, at.computer, 'powershell')
  }
  // A script of the project, named with its folder, like .\deploy.ps1: what it runs counts. Not npm.cmd of PATH.
  const isScript = /^(\.{0,2}[\\/]|[a-z]:[\\/])/i.test(path)
  if (isScript && /\.ps1$/i.test(path)) {
    return concernsOf(read(path, at.folder) ?? '', at.workspace, at.folder, depth + 1, at.computer, 'powershell')
  }
  if (isScript && /\.(cmd|bat)$/i.test(path)) {
    return concernsOf(read(path, at.folder) ?? '', at.workspace, at.folder, depth + 1, at.computer, 'cmd')
  }

  if (SHELLS.has(program)) {
    const option = args.findIndex((arg) => /^-\w*c\w*$/.test(arg))
    const inner =
      option >= 0
        ? args[option + 1]
        : stdin ||
          read(
            args.find((arg) => !arg.startsWith('-')),
            at.folder,
          )
    return inner ? concernsOf(inner, at.workspace, at.folder, depth + 1, at.computer) : []
  }
  if (program === 'eval') return concernsOf(args.join(' '), at.workspace, at.folder, depth + 1, at.computer)
  if (/^\.{0,2}\//.test(path) && /\.(ba|z)?sh$/.test(path)) {
    return concernsOf(read(path, at.folder) ?? '', at.workspace, at.folder, depth + 1, at.computer)
  }
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(program)) return concernsOfPackage(program, args, at, depth)

  const concern = RULES[program]?.(args, at) ?? (at.computer ? (COMPUTER_RULES[program]?.(args, at) ?? null) : null)
  return concern ? [{ ...concern, rule: concern.rule ?? [program, ...args].join(' ') }] : []
}

/** `npm run something`, where what counts is the command behind it. */
function concernsOfPackage(program: string, args: string[], at: Place, depth: number): Concern[] {
  if (args.includes('--dry-run') || args.includes('--help')) return []
  const folders = ['-C', '--dir', '--prefix', '--cwd']
  const packages = ['-F', '--filter', '--workspace', ...(program === 'npm' ? ['-w'] : [])]
  let place = at
  let words: string[] = []
  for (let i = 0; i < args.length; i++) {
    const [option = '', value] = args[i]?.split('=', 2) ?? []
    if (!option.startsWith('-')) words.push(option)
    if (folders.includes(option)) place = inFolder(place, value ?? args[i + 1] ?? '')
    if (value === undefined && [...folders, ...packages].includes(option)) i++
  }
  if (words[0] === 'workspace') words = words.slice(2) // of yarn
  const name = words[words[0] === 'run' || words[0] === 'run-script' ? 1 : 0] ?? ''
  let scripts: Record<string, string> = {}
  try {
    scripts = JSON.parse(read('package.json', place.folder) ?? '{}').scripts ?? {}
  } catch {
    // Not valid right now, the agent may be editing it.
  }
  const script = Object.hasOwn(scripts, name) && scripts[name]
  if (script) return concernsOf(script, place.workspace, place.folder, depth + 1, place.computer)
  const concern = registry(words, place) ?? byName([name], place)
  return concern ? [{ ...concern, rule: concern.rule ?? [program, ...args].join(' ') }] : []
}

function read(file: string | undefined, cwd: string): string | null {
  try {
    // Opened once, so that a pipe put in its place after a look never keeps the engine waiting.
    return readItself(resolve(cwd, file ?? ''), { limit: 200_000, follow: true })?.toString('utf8') ?? null
  } catch {
    return null
  }
}

type Rule = (args: string[], at: Place) => Concern | null

const push = (title: string): Concern => ({ category: 'push', title })
const publish = (title: string): Concern => ({ category: 'publish', title })
const deploy = (title: string): Concern => ({ category: 'deploy', title })
const data = (title: string): Concern => ({ category: 'data', title })
const history = (title: string): Concern => ({ category: 'history', title })

/** Asks for everything except the words that only look. */
const unless = (concern: Concern, ...harmless: string[]): Rule => {
  const words = new Set([...harmless, 'help', 'version', 'login', 'logout', 'whoami', 'auth'])
  return (args) => {
    if (args.some((arg) => ['--help', '-h', '--version', '-v', '--dry-run'].includes(arg))) return null
    const verbs = args.filter((arg) => !arg.startsWith('-'))
    return verbs.length > 0 && verbs.slice(0, 2).some((verb) => words.has(verb)) ? null : concern
  }
}

/** Asks when the arguments start with one of the given words, like "compose down". */
const when = (...cases: [RegExp, Concern][]): Rule => {
  return (args) => {
    if (args.includes('--dry-run') || args.includes('--help')) return null
    const line = args.join(' ')
    return cases.find(([pattern]) => pattern.test(line))?.[1] ?? null
  }
}

/**
 * Whether a folder is in a checkout that a folder of the task was made from. That one belongs to the user, and is usually
 * on the main branch.
 */
function isOfUser({ workspace, folder }: Place): boolean {
  const isInside = (parent: string) => isWithin(real(parent), real(folder))
  if (workspace.some(isInside)) return false
  return workspace.some((task) => {
    const checkout = /^gitdir: (.+)\/\.git\/worktrees\//.exec(read('.git', task) ?? '')?.[1]
    return checkout !== undefined && isInside(checkout)
  })
}

function real(path: string): string {
  try {
    return realPath(path)
  } catch {
    return path
  }
}

const CHANGES_CHECKOUT = new Set(
  'am apply checkout cherry-pick clean commit merge mv pull rebase reset restore revert rm stash switch'.split(' '),
)

const git: Rule = (all, start) => {
  let args = all
  let at = start
  while (args[0]?.startsWith('-')) {
    if (args[0] === '-C' || args[0] === '--work-tree') at = inFolder(at, args[1] ?? '')
    args = args.slice(['-C', '-c', '--git-dir', '--work-tree'].includes(args[0]) ? 2 : 1)
  }
  const [command = '', ...rest] = args
  const has = (...options: string[]) => rest.some((arg) => options.includes(arg))
  if (CHANGES_CHECKOUT.has(command) && isOfUser(at)) return history('Change your own checkout of the project?')
  switch (command) {
    case 'fetch':
      return rest.some((arg) => /:(refs\/heads\/)?(main|master)$/.test(arg)) ? history('Change the main branch?') : null
    case 'push': {
      if (has('--dry-run', '-n')) return null
      if (has('--delete', '-d') || rest.some((arg) => /^:./.test(arg))) return data('Delete a branch on the server?')
      const forced = rest.some((arg) => /^(-f|--force.*|--mirror|\+.+)$/.test(arg))
      // Not the same category, so that a standing permission to push does not cover it.
      if (forced) return data('Push and overwrite what is on the server?')
      const current = ownBranch(at)
      const targets = pushTargets(rest, current)
      if (current && targets?.every((target) => target === current))
        return { ...push('Push its own branch?'), own: true, rule: 'git push of its own branch' }
      return { ...push('Push to the server?'), ...(targets ? { rule: `git push to ${targets.join(' ')}` } : {}) }
    }
    case 'switch':
    case 'checkout':
      return has('main', 'master') && !has('--', '-b', '-B', '-c', '-C')
        ? history('Work directly on the main branch?')
        : null
    case 'branch':
      return has('-D', '-M', '-f', '--force') ? history('Delete or move a branch?') : null
    case 'update-ref':
    case 'filter-branch':
    case 'filter-repo':
      return history('Rewrite the git history?')
    case 'reflog':
      return has('expire', 'delete') ? history('Delete the git history that is needed to undo?') : null
    case 'gc':
      return rest.some((arg) => arg.startsWith('--prune'))
        ? history('Delete the git history that is needed to undo?')
        : null
    case 'stash':
      return has('drop', 'clear') ? history('Delete stashed changes?') : null
    case 'worktree':
      return has('remove', 'prune') ? history('Delete a worktree?') : null
  }
  return null
}

const gh: Rule = (args, at) => {
  const [group = '', verb = ''] = args.filter((arg) => !arg.startsWith('-'))
  if (group === 'api') {
    const writes = args.some((arg) => /^(-f|-F|--field|--raw-field|--input)/.test(arg))
    const method = /(?:-X|--method)[ =]?(\w+)/.exec(args.join(' '))?.[1]?.toUpperCase()
    return (method ?? (writes ? 'POST' : 'GET')) === 'GET' ? null : push('Change something on GitHub?')
  }
  // Its own pull request can be closed again, like its branch can be deleted.
  if (group === 'pr' && verb === 'create') return { ...push('Open a pull request?'), own: true, rule: 'gh pr create' }
  if (group === 'pr' && (verb === 'edit' || verb === 'ready'))
    return { ...push('Change a pull request?'), own: true, rule: `gh pr ${verb}` }
  if (group === 'pr' && verb === 'merge')
    return {
      ...push('Merge the pull request?'),
      rule: args.includes('--admin') ? 'gh pr merge --admin' : 'gh pr merge',
    }
  if (group === 'release' && verb === 'create') return { ...publish('Publish a release?'), rule: 'gh release create' }
  if (group === 'repo' && verb === 'delete') return data('Delete the repository on GitHub?')
  const looks = ['view', 'list', 'status', 'diff', 'checks', 'watch', 'download', 'clone', 'checkout', 'browse']
  const concern = unless(
    push('Change something on GitHub?'),
    ...looks,
    'search',
    'config',
    'alias',
    'extension',
    'completion',
  )(args, at)
  // Like a comment on any issue or pull request. A call of the API stays this one call.
  return concern && group && verb ? { ...concern, rule: `gh ${group} ${verb}` } : concern
}

/** Branches that others work on too. A push to them is never only the task's own business. */
const SHARED =
  /^(main|master|trunk|develop|development|dev|staging|stage|production|prod|release|gh-pages)$|^(release|hotfix)\//

/**
 * The branch that a worktree of the task is on, when the command runs in it and the branch is not one that others work
 * on too, like main or the default branch of the server.
 */
function ownBranch({ workspace, folder }: Place): string | null {
  const task = workspace.find((path) => isWithin(real(path), real(folder)))
  if (!task) return null
  const pointer = /^gitdir: (.+)$/m.exec(read('.git', task) ?? '')?.[1]?.trim()
  const gitDir = pointer ? resolve(task, pointer) : join(task, '.git')
  const branch = /^ref: refs\/heads\/(.+)$/m.exec(read('HEAD', gitDir) ?? '')?.[1]?.trim()
  if (!branch || SHARED.test(branch)) return null
  const common = resolve(gitDir, read('commondir', gitDir)?.trim() ?? '.')
  const defaults = /^ref: refs\/remotes\/[^/]+\/(.+)$/m
    .exec(read('refs/remotes/origin/HEAD', common) ?? '')?.[1]
    ?.trim()
  return branch === defaults ? null : branch
}

/**
 * The branches a `git push` writes to: those of its refspecs, or the branch it is on without any. `null` when that is
 * unclear, like for tags or all branches.
 */
function pushTargets(args: string[], current: string | null): string[] | null {
  const words: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (['--all', '--branches', '--tags', '--follow-tags', '--mirror', '--prune'].includes(arg)) return null
    if (['--repo', '-o', '--push-option', '--receive-pack', '--exec'].includes(arg)) i++
    else if (!arg.startsWith('-')) words.push(arg)
  }
  const refspecs = words.slice(1) // after the remote
  if (refspecs.length === 0) return current ? [current] : null
  const targets = refspecs.map((spec) => {
    const target = spec.includes(':') ? spec.slice(spec.indexOf(':') + 1) : spec
    return target === 'HEAD' || target === '' ? current : target.replace(/^refs\/heads\//, '')
  })
  return targets.every((target): target is string => target !== null && !target.startsWith('refs/')) ? targets : null
}

const registry = when([/^(npm )?(publish|unpublish|deprecate)\b/, publish('Publish a package?')])
/** For tasks that are defined where this does not look. */
const byName = when([
  /(^|[\s:#])((deploy|publish|release)(:\S*)?|deploy[-_]\S*)(\s|$)/,
  deploy('Run this? By its name it deploys or publishes.'),
])
const containers = when(
  [/^push\b/, publish('Publish an image?')],
  [/^(volume (rm|prune)|system prune)\b/, data('Delete Docker data?')],
  [/^compose\b.* down\b.*( -v| --volumes)\b/, data('Delete Docker data?')],
)
const cloud: Rule = (args) => {
  const reads =
    /^(list|ls|describe|get|show|help|version|info|lookup|wait|tail|filter|sts|configure|config|sso|auth|login)/
  const verbs = args.filter((arg) => !arg.startsWith('-') && !arg.includes('/')).slice(0, 4)
  return verbs.length === 0 || verbs.some((verb) => reads.test(verb)) ? null : deploy('Change something in the cloud?')
}
const otherComputer: Rule = () => deploy('Run this on another computer?')
const copy: Rule = (args) =>
  args.some((arg) => /^[\w.@-]+:/.test(arg)) ? deploy('Copy files to or from another computer?') : null
const sql = data('Delete database data?')
const site = deploy('Deploy?')

const RULES: Record<string, Rule> = {
  git,
  gh,
  make: byName,
  just: byName,
  task: byName,
  turbo: byName,
  nx: byName,
  cargo: when([/^(publish|yank)\b/, publish('Publish a package?')]),
  gem: when([/^(push|yank)\b/, publish('Publish a package?')]),
  twine: when([/^upload\b/, publish('Publish a package?')]),
  uv: when([/^publish\b/, publish('Publish a package?')]),
  poetry: when([/^publish\b/, publish('Publish a package?')]),
  dart: when([/^pub publish\b/, publish('Publish a package?')]),
  flutter: when([/^pub publish\b/, publish('Publish a package?')]),
  pod: when([/^trunk push\b/, publish('Publish a package?')]),
  vsce: when([/^publish\b/, publish('Publish the extension?')]),
  eas: when([/^(submit|update)\b/, publish('Send the app to users?')]),
  fastlane: () => publish('Run fastlane? It can send the app to users.'),
  docker: containers,
  podman: containers,
  vercel: unless(
    site,
    'ls',
    'list',
    'logs',
    'inspect',
    'env',
    'dev',
    'build',
    'link',
    'pull',
    'git',
    'teams',
    'switch',
  ),
  netlify: when([/^(deploy|sites:delete|env:(set|unset))\b/, site]),
  wrangler: when([/^(deploy|publish|delete|rollback)\b/, site], [/^d1 .*--remote\b/, sql], [/^secret\b/, site]),
  firebase: when([/^(deploy|hosting:disable|firestore:delete|database:remove)\b/, site]),
  fly: unless(site, 'status', 'logs', 'apps', 'list', 'info', 'proxy'),
  flyctl: unless(site, 'status', 'logs', 'apps', 'list', 'info', 'proxy'),
  railway: when([/^(up|down|redeploy|delete)\b/, site]),
  heroku: when([/^(container:release|pg:reset|apps:destroy|releases:rollback|run)\b/, site]),
  supabase: when([/^db (reset|push)\b/, sql], [/^(functions deploy|secrets set|projects delete)\b/, site]),
  serverless: when([/^(deploy|remove)\b/, site]),
  sls: when([/^(deploy|remove)\b/, site]),
  sst: when([/^(deploy|remove)\b/, site]),
  cdk: when([/^(deploy|destroy)\b/, site]),
  terraform: when([/^(apply|destroy|import|state (rm|push))\b/, deploy('Change the servers?')]),
  tofu: when([/^(apply|destroy|import|state (rm|push))\b/, deploy('Change the servers?')]),
  pulumi: when([/^(up|update|destroy)\b/, deploy('Change the servers?')]),
  'ansible-playbook': () => deploy('Change the servers?'),
  kubectl: when([
    /^(apply|delete|create|replace|patch|scale|rollout (restart|undo)|drain|edit|set|exec)\b/,
    deploy('Change the cluster?'),
  ]),
  helm: when(
    [/^(install|upgrade|uninstall|rollback)\b/, deploy('Change the cluster?')],
    [/^push\b/, publish('Publish a chart?')],
  ),
  aws: cloud,
  gcloud: cloud,
  az: cloud,
  ssh: otherComputer,
  diskutil: when([
    /^(erase\w*|zeroDisk|randomDisk|secureErase|reformat|partitionDisk|apfs (deleteVolume|deleteContainer|eraseVolume))\b/,
    data('Erase a disk?'),
  ]),
  tmutil: when([/^(delete|deletelocalsnapshots|thinlocalsnapshots)\b/, data('Delete backups of Time Machine?')]),
  security: when([
    /^(find-(generic|internet)-password|dump-keychain|export)\b/,
    { category: 'secret', title: 'Read a password from the keychain?' },
  ]),
  scp: copy,
  rsync: copy,
  dropdb: () => sql,
  prisma: when(
    [/^migrate reset\b|--accept-data-loss\b|--force-reset\b/, sql],
    [/^migrate deploy\b/, data('Change the database?')],
  ),
  'drizzle-kit': when([/^(drop|push\b.* --force)\b/, sql]),
  sequelize: when([/^db:(drop|migrate:undo:all)\b/, sql]),
  knex: when([/^migrate:rollback\b/, sql]),
  rails: when([/^db:(drop|reset|migrate:reset|schema:load)\b/, sql]),
  rake: when([/^db:(drop|reset|migrate:reset|schema:load)\b/, sql]),
  artisan: when([/^(migrate:(fresh|reset|refresh)|db:wipe)\b/, sql]),
  php: (args, at) => (basename(args[0] ?? '') === 'artisan' ? (RULES.artisan?.(args.slice(1), at) ?? null) : null),
}

/**
 * In a chat of This computer, as the owner decided on 2026-12-10, everything outside the agent's own folder belongs to the
 * user and Vecdo keeps no copy of it: whatever deletes there is asked, with the command, also a cache, so that the user
 * sees what goes. Temporary folders stay free.
 */
const COMPUTER_RULES: Record<string, Rule> = {
  rm: (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  rmdir: (args, at) => (deletesOutside(cmdOperands(operands(args)), at) ? data('Delete folders?') : null),
  unlink: (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  srm: (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  shred: (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  trash: (args, at) => (deletesOutside(operands(args), at) ? data('Move to the Trash?') : null),
  // PowerShell and cmd of Windows, whose program names come here in small letters.
  'remove-item': (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  ri: (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  del: (args, at) => (deletesOutside(cmdOperands(args), at) ? data('Delete files?') : null),
  erase: (args, at) => (deletesOutside(cmdOperands(args), at) ? data('Delete files?') : null),
  rd: (args, at) => (deletesOutside(cmdOperands(args), at) ? data('Delete folders?') : null),
  'trash-put': (args, at) => (deletesOutside(operands(args), at) ? data('Move to the Trash?') : null),
  gio: (args, at) =>
    args[0] === 'trash' && deletesOutside(operands(args.slice(1)), at) ? data('Move to the Trash?') : null,
  mv: (args, at) => {
    const [target] = operands(args).slice(-1)
    return target !== undefined && isInside(placeOf(target, at), join(homedir(), '.Trash'))
      ? data('Move to the Trash?')
      : null
  },
  find: (args, at) => {
    const deletes = args.some(
      (arg, n) =>
        arg === '-delete' ||
        (/^-(exec|execdir|ok|okdir)$/.test(arg) && /^(rm|rmdir|unlink|trash)$/.test(basename(args[n + 1] ?? ''))),
    )
    // The folders it searches come before its first test, like -name.
    const roots = args
      .slice(
        0,
        Math.max(
          0,
          args.findIndex((arg) => /^[-(!]/.test(arg)),
        ),
      )
      .filter(Boolean)
    return deletes && deletesOutside(roots.length > 0 ? roots : ['.'], at) ? data('Delete files?') : null
  },
  docker: when([
    /^((container|image|builder|buildx|network|volume|system) )?(prune|rm|rmi)\b/,
    data('Delete Docker data?'),
  ]),
  podman: when([/^((container|image|builder|network|volume|system) )?(prune|rm|rmi)\b/, data('Delete Podman data?')]),
  xcrun: when([/^simctl (delete|erase)\b/, data('Delete simulators?')]),
  brew: when([/^(cleanup|uninstall|remove|rm|rmtree|autoremove|untap)\b/, data('Remove what Homebrew installed?')]),
  osascript: (args) => (/\bempty\s+(the\s+)?trash\b/i.test(args.join(' ')) ? data('Empty the Trash?') : null),
}

/** The words of a command that are not its options. After "--" every word is one. */
function operands(args: string[]): string[] {
  const end = args.indexOf('--')
  const before = end === -1 ? args : args.slice(0, end)
  return [...before.filter((arg) => !arg.startsWith('-')), ...(end === -1 ? [] : args.slice(end + 1))]
}

/** The operands of a command of cmd, without its switches like /s, /q or /a:h. */
function cmdOperands(args: string[]): string[] {
  return operands(args).filter((arg) => !/^\/[a-z](:\S*)?$/i.test(arg))
}

/** Whether one of these paths is outside the folders of the task and the temporary folders, or cannot be known. */
function deletesOutside(paths: string[], at: Place): boolean {
  // /tmp and the like are temporary in sh, also in Git Bash on Windows, which keeps its own there. In PowerShell and cmd
  // /tmp is C:\tmp, a folder like any other.
  const temporary = at.dialect === 'sh' ? ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders'] : []
  const own = [...at.workspace, tmpdir(), ...temporary]
  return paths.some((path) => {
    if (/[$`]/.test(path.replace(/^(\$HOME|\$\{HOME\})(?=\/|$)/, ''))) return true // a variable it cannot know
    const place = placeOf(path, at)
    // Resolved like the place, from the folder of the command, which on Windows puts /tmp on the drive of that folder
    // on both sides, like C:\tmp.
    return !own.some((folder) => isInside(place, resolve(at.folder, folder)))
  })
}

/** A path of a command as a whole path, with ~ and $HOME as the home folder. */
function placeOf(path: string, at: Place): string {
  return resolve(at.folder, path.replace(/^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, homedir()))
}

function isInside(path: string, folder: string): boolean {
  const whole = real(path)
  return [folder, real(folder)].some((parent) => `${whole}${sep}`.startsWith(`${parent}${sep}`))
}
