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
  /\/(cookies|cookies\.binarycookies|login data|web data|logins\.json|key4\.db|cookies\.sqlite)(-journal)?$/,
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
  const expanded = path
    .replace(/^~(?=[\\/]|$)/, homedir())
    .replace(/^\$HOME(?=[\\/]|$)|^\$\{HOME\}(?=[\\/]|$)/, homedir())
  const whole = isAbsolute(expanded) ? expanded : resolve(folder, expanded)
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
  for (const candidate of candidates) {
    const normal = candidate.replaceAll('\\', '/').toLowerCase()
    if (SECRET_PATTERNS.some((pattern) => pattern.test(normal))) return true
  }
  return false
}

/** The paths with secrets in the words of a command, the values of options like --file=… too. */
export function secretWords(words: readonly string[], folder: string): string[] {
  return words.filter((word) => {
    const value = word.startsWith('-') ? (word.includes('=') ? word.slice(word.indexOf('=') + 1) : '') : word
    return value !== '' && /[\\/~.]/.test(value) && isSecretPath(value, folder)
  })
}

/**
 * Whether a file tool of an agent, like Read, Grep or Glob of Claude Code, would read a file with secrets, or search a
 * folder that holds them: they never reach a command, so Vecdo checks what they are given, as the review of #167 asked.
 */
export function secretInToolInput(tool: string, input: Record<string, unknown>, cwd: string): boolean {
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : undefined)
  const base = text('path')
  const paths = [text('file_path'), text('notebook_path'), base].filter((path): path is string => path !== undefined)
  if (tool === 'Glob' || tool === 'Grep') {
    const pattern = text('pattern')
    if (tool === 'Glob' && pattern) paths.push(isAbsolute(pattern) ? pattern : join(base ?? cwd, pattern))
    const glob = text('glob')
    if (glob) paths.push(join(base ?? cwd, glob))
  }
  return paths.some((path) => isSecretPath(path.replace(/\*\*?\/?/g, ''), cwd) || isSecretPath(path, cwd))
}
