import { existsSync, lstatSync, readlinkSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

/**
 * Files with passwords, keys and tokens, which agents never read, as the owner decided on 2026-12-10: of ssh, of cloud
 * tools and CLIs, of the logins of agents and browsers, of the keychain, and Vecdo's own. Matched anywhere in a path,
 * also on a server over ssh, and without telling capitals from small letters, like macOS and Windows do not.
 */
const SECRET_PATTERNS: RegExp[] = [
  /(^|\/)\.ssh\/?$/,
  /(^|\/)\.ssh\/(?!.*\.pub$|config$|known_hosts(\.old)?$|authorized_keys2?$|environment$|rc$)[^/]+$/,
  /(^|\/)\.aws(\/(credentials|sso(\/cache)?(\/.*)?))?\/?$/,
  /(^|\/)\.config\/gcloud(\/(credentials\.db|access_tokens\.db|application_default_credentials\.json|legacy_credentials(\/.*)?))?\/?$/,
  /(^|\/)\.azure\/(msal_token_cache|accesstokens\.json)/,
  /(^|\/)\.(netrc|git-credentials|pypirc|vault-token|pgpass)$/,
  /(^|\/)\.config\/(gh(\/hosts\.yml)?|hub)\/?$/,
  /(^|\/)\.(kube|docker|azure)\/?$/,
  /(^|\/)\.docker\/config\.json$/,
  /(^|\/)\.kube\/config$/,
  /(^|\/)\.cargo\/credentials(\.toml)?$/,
  /(^|\/)\.gem\/credentials$/,
  /(^|\/)\.terraform\.d\/credentials\.tfrc\.json$/,
  /(^|\/)\.(gnupg|password-store)(\/|$)/,
  /(^|\/)\.claude\/\.credentials\.json$/,
  /(^|\/)\.codex\/auth\.json$/,
  /(^|\/)\.gemini\/oauth_creds\.json$/,
  /(^|\/)library\/(keychains|cookies)(\/|$)/,
  /\/(cookies|cookies\.binarycookies|login data|login data for account|web data|logins\.json|key4\.db|cookies\.sqlite)(-journal)?$/,
  // Tokens of more CLIs, as the re-review of the freedom fixes found.
  /(^|\/)\.aws\/cli\/cache(\/|$)/,
  /(^|\/)\.fly\/config\.yml$/,
  /(^|\/)\.config\/(stripe\/config\.toml|github-copilot\/(apps|hosts)\.json|doctl\/config\.yaml|netlify\/config\.json)$/,
  /(^|\/)com\.vercel\.cli\/(data\/)?auth\.json$/,
  /(^|\/)\.(supabase\/access-token|pulumi\/credentials\.json|railway\/config\.json)$/,
  /(^|\/)\.config\/configstore\/firebase-tools\.json$/,
  /(^|\/)privkey[^/]*\.pem$/,
  /\/serviceaccount\/token$/,
  /^\/etc\/(shadow|gshadow|master\.passwd|sudoers)$/,
  /^\/etc\/ssh\/ssh_host_[^/]*_key$/,
  /(^|\/)vecdo\/(engine\.json|data\.db(-wal|-shm)?)$/,
]

/**
 * Whether a path is a file with secrets: as written, as the whole path, and as the real path behind a link. `folder` is
 * where a relative path starts.
 */
export function isSecretPath(path: string, folder = process.cwd()): boolean {
  if (path === '' || /[\n]/.test(path)) return false
  const whole = wholePath(path, folder)
  const candidates = new Set([path, whole])
  try {
    let existing = whole
    while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing)
    candidates.add(realpathSync(existing) + whole.slice(existing.length))
  } catch {
    // Not there.
  }
  // A link, also one to a file that is not there yet, counts by where it leads.
  try {
    if (lstatSync(whole).isSymbolicLink()) candidates.add(resolve(dirname(whole), readlinkSync(whole)))
  } catch {
    // No link.
  }
  const home = homedir().replaceAll('\\', '/').toLowerCase()
  for (const candidate of candidates) {
    const normal = candidate.replaceAll('\\', '/').toLowerCase()
    if (SECRET_PATTERNS.some((pattern) => pattern.test(normal))) return true
    // Files of tools with tokens and passwords that are secrets only in the home folder: a project's own .npmrc is not.
    if (HOME_SECRETS.some((name) => normal === `${home}/${name}`)) return true
  }
  return false
}

/** Files in the home folder with tokens or passwords that the tools read themselves, like npm and mysql. */
const HOME_SECRETS = ['.npmrc', '.yarnrc.yml', '.my.cnf', '.mylogin.cnf']

/** A path with ~ or $HOME for the home folder, or relative to `folder`, as a whole path. */
function wholePath(path: string, folder: string): string {
  const expanded = path
    .replace(/^~(?=[\\/]|$)/, homedir())
    .replace(/^\$HOME(?=[\\/]|$)|^\$\{HOME\}(?=[\\/]|$)/, homedir())
  return isAbsolute(expanded) ? expanded : resolve(folder, expanded)
}

/** Programs whose first word that is not an option is a pattern or a script, unless -e or -f gives it. */
const PATTERN_FIRST = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'sed', 'gsed', 'awk', 'gawk'])

/**
 * The paths with secrets in the words of a command, the values of options like --file=… too, as the re-review of the
 * freedom fixes asked: every word, also one that is relative after cd, but only a file or a folder that is there, or a
 * pattern of them. A word that only names such a path shows nothing, like the pattern of grep, the script of sed or a
 * commit message. `onDisk: false` for the paths of another computer, which are not on this disk.
 */
export function secretWords(
  words: readonly string[],
  folder: string,
  { program = '', onDisk = true }: { program?: string; onDisk?: boolean } = {},
): string[] {
  const name = program.toLowerCase()
  const skip = new Set<number>()
  const given = words.some((word) => /^(-e|--regexp|--expression|-f|--file)(=|$)/.test(word) || /^-e./.test(word))
  if (PATTERN_FIRST.has(name) && !given) {
    const first = words.findIndex((word) => !word.startsWith('-'))
    if (first >= 0) skip.add(first)
  }
  words.forEach((word, at) => {
    if (/^(-e|--regexp|--expression)$/.test(word)) skip.add(at + 1)
    if ((name === 'git' || name === 'gh') && /^(-m|--message|-b|--body|-t|--title|--notes)$/.test(word))
      skip.add(at + 1)
  })
  return words.filter((word, at) => {
    if (skip.has(at)) return false
    const value = word.startsWith('-') ? (word.includes('=') ? word.slice(word.indexOf('=') + 1) : '') : word
    if (value === '') return false
    if (!onDisk) return /[\\/~.]/.test(value) && isSecretPath(value, folder)
    if (/^(-m|--message|--body|--title)=/.test(word) && (name === 'git' || name === 'gh')) return false
    return isSecretPath(value, folder) && (/[*?[]/.test(value) || existsSync(wholePath(value, folder)))
  })
}

/**
 * Whether a file tool of an agent, like Read, Grep or Glob of Claude Code, would read a file with secrets, or search a
 * folder that holds them: they never reach a command, so Vecdo checks what they are given, as the review of #167 asked.
 */
export function secretInToolInput(tool: string, input: Record<string, unknown>, cwd: string): boolean {
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : undefined)
  const base = text('path')
  // A search through a folder that holds them, like the home folder or ~/.config, reads them too.
  if ((tool === 'Grep' || tool === 'Glob') && holdsSecrets(base ?? cwd, cwd)) return true
  const paths = [text('file_path'), text('notebook_path'), base].filter((path): path is string => path !== undefined)
  if (tool === 'Glob' || tool === 'Grep') {
    const pattern = text('pattern')
    if (tool === 'Glob' && pattern) paths.push(isAbsolute(pattern) ? pattern : join(base ?? cwd, pattern))
    const glob = text('glob')
    if (glob) paths.push(join(base ?? cwd, glob))
  }
  return paths.some((path) => isSecretPath(path.replace(/\*\*?\/?/g, ''), cwd) || isSecretPath(path, cwd))
}

/**
 * Whether a folder holds files with secrets among its folders, like the home folder, ~/.config or ~/Library, so that
 * reading all of it, with grep -r, rg, tar or a search of an agent, reads them too, as the re-review of the freedom fixes
 * asked. Not the folders of projects in it.
 */
export function holdsSecrets(path: string, folder: string): boolean {
  if (path === '' || /[\n]/.test(path)) return false
  const home = homedir()
  const whole = wholePath(path.replace(/[\\/]+$/, '') || '/', folder)
  const normal = (candidate: string) => candidate.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase() || '/'
  const target = normal(whole)
  const holders = [
    '',
    '.config',
    '.local',
    '.local/share',
    'Library',
    'Library/Application Support',
    '.aws',
    '.kube',
    '.docker',
    '.gnupg',
    '.ssh',
    '.codex',
    '.claude',
    '.gemini',
    '.fly',
    '.supabase',
    '.azure',
  ].map((name) => normal(name === '' ? home : join(home, name)))
  // Also every folder above the home folder, like /Users or /.
  const above = normal(home)
    .split('/')
    .map((_, at, parts) => parts.slice(0, at).join('/') || '/')
  return holders.includes(target) || above.includes(target) || (existsSync(whole) && isSecretPath(whole, folder))
}
