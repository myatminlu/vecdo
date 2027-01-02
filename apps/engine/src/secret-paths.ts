import { existsSync, lstatSync, readlinkSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { realPath } from './platform.ts'
import type { Dialect } from './shell.ts'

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
  /\/(cookies|cookies\.binarycookies|login data|login data for account|(account )?web data|logins(-backup)?\.json|key4\.db|cookies\.sqlite)(-journal)?$/,
  // Tokens of more CLIs, as the re-review of the freedom fixes found.
  /(^|\/)\.aws\/(cli|login|boto)\/cache(\/|$)/,
  /(^|\/)\.fly\/config\.yml$/,
  /(^|\/)\.config\/(stripe\/config\.toml|github-copilot\/(apps|hosts)\.json|doctl\/config\.yaml|netlify\/config\.json)$/,
  /(^|\/)com\.vercel\.cli\/(data\/)?auth\.json$/,
  /(^|\/)\.(supabase\/access-token|pulumi\/credentials\.json|railway\/config\.json)$/,
  /(^|\/)\.config\/configstore\/firebase-tools\.json$/,
  /(^|\/)privkey[^/]*\.pem$/,
  /\/serviceaccount\/token$/,
  /^\/etc\/(shadow|gshadow|master\.passwd|sudoers)$/,
  /^\/etc\/ssh\/ssh_host_[^/]*_key$/,
]

/** The certificates that every Mac comes with, on the part of its disk that nothing writes: public, and no keys. */
export const ROOT_CERTIFICATES = '/System/Library/Keychains/SystemRootCertificates.keychain'

/** Programs that name a file with keys without showing it, like ssh -i, chmod or ls. */
export const USES_KEYS: ReadonlySet<string> = new Set(
  `cd pushd ls stat test [ chmod chown ssh ssh-add ssh-keygen file du wc realpath basename dirname mkdir touch`.split(
    ' ',
  ),
)

/** Files of Vecdo itself among them. A command that wants one of these touches a trip wire of Vecdo Bot (authority.ts). */
const VECDO_PATTERNS: RegExp[] = [
  // Vecdo's own: the key of the engine, also while it is written, the key that seals its secrets, the database with its
  // copies, what it keeps of keys for the turns, and the keys of the user's devices.
  /(^|\/)vecdo\/(engine\.json(\.new)?|terminal\.key(\.new)?|seal\.key|data\.db[^/]*|(private|turn-keys|device-keys)\/.+)$/,
  // What Vecdo kept of what commands took away, for Undo: it can hold an env file with secrets.
  /(^|\/)vecdo\/backups\/kept(\/|$)/,
  // The passwords, keys and tokens of its tasks, a folder for each (`withOwnSecrets`).
  /(^|\/)vecdo\/secrets\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\/|$)/,
]

/**
 * Folders of Vecdo's own that agents never read, wherever its data is, like what it kept of what commands took away,
 * which can hold an env file with secrets. The engine names them when it starts (`keepFromAgents`).
 */
const KEPT_FROM_AGENTS = new Set<string>()

const asCompared = (path: string) => path.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()

/** Reading these folders, or anything in them or all above them, is reading a secret from now on. */
export function keepFromAgents(...folders: string[]): void {
  for (const folder of folders) KEPT_FROM_AGENTS.add(asCompared(folder))
}

/** Whether what is judged now named a file of Vecdo itself, for `reachesVecdo`. */
let named = false

/** Judges a command, and says whether it wants a file of Vecdo itself, like its key, its database or what it keeps. */
export function reachesVecdo<T>(judge: () => T): { found: T; reached: boolean } {
  const before = named
  named = false
  try {
    const found = judge()
    return { found, reached: named }
  } finally {
    named = before
  }
}

/** Whether a path, as `asCompared` writes it, is one of the folders of `keepFromAgents`, or in one. */
const isKeptFromAgents = (normal: string) =>
  [...KEPT_FROM_AGENTS].some((folder) => normal === folder || normal.startsWith(`${folder}/`))

/** The folder with the secrets of the task whose command is judged, in all its names, while `withOwnSecrets` judges. */
let ownSecrets: readonly string[] = []

/**
 * Judges a command of the agent of a task, whose own secrets are in `folder` (task-secrets.ts): using one straight from
 * its file, like `mysql -p"$(cat <file>)"`, is what they are for, so it is no secret to it, while those of every other
 * task are. Only for its commands: never for the tools of an agent that read files, whose answer has the value in the
 * conversation, for what it shows the user, nor for one that only looks. `null`: it has none.
 */
export function withOwnSecrets<T>(folder: string | null, judge: () => T): T {
  const before = ownSecrets
  ownSecrets = folder === null ? [] : namesOf(folder)
  try {
    return judge()
  } finally {
    ownSecrets = before
  }
}

/**
 * The names of a folder: as it is given, and behind the links above it. None when it is not there, like for a run that
 * only reports, or when it is a link itself, which may lead to the secrets of another task.
 */
function namesOf(folder: string): string[] {
  if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return []
  return [...new Set([folder, realPath(folder)])].map((path) => asCompared(resolve(path)))
}

/** Whether every place that a path may be is in the folder of `withOwnSecrets`, with no way up out of it. */
const isOwnSecret = (places: Iterable<string>) =>
  ownSecrets.length > 0 &&
  [...places].map(asCompared).every((place) => {
    const inOwn = ownSecrets.some((folder) => place === folder || place.startsWith(`${folder}/`))
    return inOwn && !place.split('/').includes('..')
  })

/**
 * Whether a path is a file with secrets: as written, as the whole path, and as the real path behind a link. `folder` is
 * where a relative path starts.
 */
export function isSecretPath(path: string, folder = process.cwd()): boolean {
  // Longer than any system opens, so it reads nothing, and walking up its folders would take long, as the re-review of
  // ead0d89 found.
  if (path === '' || /[\n]/.test(path) || path.length > 4096) return false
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
  // As written, a relative path or one with ~ is no place of its own.
  if (isOwnSecret([...candidates].filter((candidate) => candidate === whole || isAbsolute(candidate)))) return false
  const home = homedir().replaceAll('\\', '/').toLowerCase()
  for (const candidate of candidates) {
    const normal = candidate.replaceAll('\\', '/').toLowerCase()
    if (VECDO_PATTERNS.some((pattern) => pattern.test(normal)) || isKeptFromAgents(asCompared(candidate))) {
      named = true
      return true
    }
    if (candidate !== ROOT_CERTIFICATES && SECRET_PATTERNS.some((pattern) => pattern.test(normal))) return true
    // Files of tools with tokens and passwords that are secrets only in the home folder: a project's own .npmrc is not.
    if (HOME_SECRETS.some((name) => normal === `${home}/${name}`)) return true
  }
  return false
}

/** Files in the home folder with tokens or passwords that the tools read themselves, like npm and mysql. */
const HOME_SECRETS = ['.npmrc', '.yarnrc.yml', '.my.cnf', '.mylogin.cnf']

/** A path with ~ or $HOME for the home folder, or relative to `folder`, as a whole path. */
function wholePath(path: string, folder: string): string {
  const expanded = expandHome(path)
  return isAbsolute(expanded) ? expanded : resolve(folder, expanded)
}

/**
 * A path with the home folder written in any of the ways of sh, PowerShell and cmd, as the re-review of the freedom
 * fixes asked: ~, ~name, $HOME, ${HOME}, $env:USERPROFILE, $env:HOME, %USERPROFILE% and %HOMEDRIVE%%HOMEPATH%.
 */
function expandHome(path: string): string {
  const home = homedir()
  return path
    .replace(/^~(?=[\\/]|$)/, home)
    .replace(/^~([\w.-]+)(?=[\\/]|$)/, (_, name: string) => join(dirname(home), name))
    .replace(
      /^(\$HOME|\$\{HOME\}|\$USERPROFILE|\$\{USERPROFILE\}|\$env:(USERPROFILE|HOME)|\$\{env:(USERPROFILE|HOME)\}|%USERPROFILE%|%HOMEDRIVE%%HOMEPATH%)(?=[\\/]|$)/i,
      home,
    )
}

/**
 * Names of files with secrets wherever they are, for a word whose folder Vecdo cannot tell, like after cd "$X", as the
 * re-review of cc88d93 asked: keys of ssh, .netrc, .pgpass and the like, and the files of tools by names that no project
 * takes. Not names that projects have of their own, like hosts.yml of Ansible, credentials.json, auth.json, cookies or
 * .npmrc, which count only in their folders.
 */
const ANYWHERE_NAMES =
  /^(id_(rsa|dsa|ecdsa|ed25519)(_sk)?|\.netrc|\.git-credentials|\.pgpass|\.pypirc|\.vault-token|access_tokens\.db|application_default_credentials\.json|oauth_creds\.json|login\.keychain(-db)?|cookies\.binarycookies|key4\.db)$/i

/** Names of files that hold secrets in some folder, which code is checked for, like 'Login Data' in that of a browser. */
const SECRET_NAMES =
  /^(id_(rsa|dsa|ecdsa|ed25519)(_sk)?|\.netrc|\.git-credentials|\.pgpass|\.pypirc|\.npmrc|\.yarnrc\.yml|\.my\.cnf|\.mylogin\.cnf|\.vault-token|credentials(\.json|\.toml|\.db)?|access_tokens\.db|application_default_credentials\.json|hosts\.yml|auth\.json|config\.(json|yml|yaml|toml)|config|token|\.credentials\.json|oauth_creds\.json|login\.keychain(-db)?|cookies(\.sqlite|\.binarycookies)?|login data( for account)?|(account )?web data|key4\.db|logins(-backup)?\.json|engine\.json|data\.db)$/i

/** Programs that never read the files that their words name. */
const NEVER_READS = new Set([
  'echo',
  'printf',
  'print',
  'true',
  'false',
  'which',
  'type',
  'alias',
  'export',
  'unset',
  'declare',
  'local',
  'readonly',
  'write-host',
  'write-output',
])

/**
 * What is before the first folder that a word names, like "Bearer $(cat " of "Bearer $(cat /home/me/x)". On Windows the
 * drive belongs to the path, but not the end of a variable, like the X: of $X:/x: without it no path is in a folder that
 * Vecdo knows, like the one with the secrets of the task itself.
 */
export function beforePath(word: string, windows = process.platform === 'win32'): string {
  const start = windows ? /^.*?(?=(?:(?<![\w$%}])[A-Za-z]:)?[\\/]\.?\w)/ : /^.*?(?=[\\/]\.?\w)/
  return start.exec(word)?.[0] ?? ''
}

/** What `secretPath` said of a word in a folder lately, for long lines and repeated words. */
const judged = new Map<string, { at: number; secret: boolean; vecdo: boolean }>()

/**
 * Whether one path, as a word names it, is a file with secrets that a command could show: one that is there, or a
 * pattern of such files. A path that Vecdo cannot expand, like $SOMETHING/.ssh/id_ed25519, counts by its name and the
 * folders in it alone. `unsure`: the folder of the command is unknown, so a relative name counts by itself.
 */
function secretPath(value: string, folder: string, unsure: boolean): boolean {
  const key = `${ownSecrets[0] ?? ''}\0${folder}\0${unsure}\0${value}`
  const kept = judged.get(key)
  if (kept && Date.now() - kept.at < 10_000) {
    named ||= kept.vecdo
    return kept.secret
  }
  const { found: secret, reached } = reachesVecdo(() => isSecretWord(value, folder, unsure))
  const vecdo = secret && reached
  named ||= vecdo
  if (judged.size > 5_000) judged.clear()
  judged.set(key, { at: Date.now(), secret, vecdo })
  return secret
}

function isSecretWord(value: string, folder: string, unsure: boolean): boolean {
  const expanded = expandHome(value)
  if (/[$%`]/.test(expanded)) {
    // Not expanded: by what it names, without the disk. A name alone, like $OUT/credentials.json, only when it is a
    // secret wherever it is; one with its folders, like $X/.ssh/id_ed25519, by them, as the re-review of cc88d93 asked.
    const tail = expanded.slice(beforePath(expanded).length)
    return ANYWHERE_NAMES.test(basename(expanded)) || (/[\\/].*[\\/]/.test(tail) && isSecretPath(tail, '/'))
  }
  if (unsure && !isAbsolute(expanded)) {
    // After cd to a folder that Vecdo cannot tell, the same.
    const relative = `/${expanded.replace(/^(\.?[\\/])+/, '')}`
    return ANYWHERE_NAMES.test(basename(expanded)) || (/[\\/].*[\\/]/.test(relative) && isSecretPath(relative, '/'))
  }
  // PowerShell takes \\ between folders also on macOS and Linux.
  const whole = wholePath(value, folder)
  const onThisDisk = process.platform === 'win32' ? whole : whole.replaceAll('\\', '/')
  return (
    (isSecretPath(value, folder) || isSecretPath(onThisDisk, folder)) && (/[*?[]/.test(value) || existsSync(onThisDisk))
  )
}

/**
 * The paths in a word that is more than one path, like the code of python3 -c "open('/Users/me/.ssh/id_ed25519')": whole
 * ones, relative ones with a folder, like .ssh/id_ed25519, names that start with a dot, like .npmrc, and names in quotes,
 * like 'id_ed25519' after cd ~/.ssh or 'Login Data' in the folder of a browser.
 */
const PATHS_IN =
  /(?:~[\w.-]*|\$HOME|\$\{HOME\}|\$env:\w+|%\w+%(?:%\w+%)?|[A-Za-z]:)?[\\/][^\s'"()<>|;,`]+|(?<![\w.\\/-])\.?[\w-][\w.-]*(?:[\\/][\w.-]+)+|(?<![\w.\\/-])\.[\w-][\w.-]*|(?<=['"`])[\w .-]+(?=['"`])/g

/** Ways of code to name the home folder, of sh, Python, Node, Ruby, Go, Rust, Java, .NET and PowerShell. */
const NAMES_HOME =
  /~|\bHOME(PATH)?\b|homedir|home_dir|expanduser|Path\.home|Dir\.home|user\.home|USERPROFILE|UserHomeDir|GetFolderPath|getpwuid/i

/**
 * What the name of a file or a folder has in it when it is of passwords, keys, sign-ins or settings: these anywhere, also
 * where its words are written together or apart, like service-account and serviceaccount.
 */
const SAYS_SECRET = [
  ...['secret', 'passw', 'passphrase', 'passcode', 'credential', 'token', 'cookie', 'oauth', 'vault', 'mnemonic'],
  ...[
    'privatekey',
    'privkey',
    'apikey',
    'accesskey',
    'signingkey',
    'sshkey',
    'ed25519',
    'keystore',
    'keychain',
    'keyring',
  ],
  ...[
    'serviceaccount',
    'adminsdk',
    'recoverycode',
    'backupcode',
    'seedphrase',
    '2fa',
    'webhook',
    'databaseurl',
    'dburl',
  ],
  ...['connectionstr', 'connstr', 'htpasswd', 'pgpass', 'netrc', 'npmrc', 'dotenv', 'storagestate', 'tfstate'],
  ...['bashhistory', 'zshhistory', 'shellhistory', 'bitwarden', 'dashlane', 'authenticator'],
  ...[
    'စကားဝှက်',
    'လျှို့ဝှက်',
    'kennwort',
    'contrase',
    'motdepasse',
    'wachtwoord',
    'пароль',
    '密码',
    '密碼',
    'パスワード',
    '비밀번호',
  ],
]
/** What only one of its words has in it, because two others beside each other may have it, like blog-index. */
const IN_A_WORD = ['login', 'signin', 'session', 'config', 'setting', 'pwd', 'jwt']
/** How one of its words ends, like rootkey, dbpass and awscreds, and the words that only end like that. */
const AT_ITS_END = ['key', 'pass', 'cred', 'auth']
const ENDS_BY_CHANCE = new Set([
  ...['monkey', 'donkey', 'turkey', 'hockey', 'jockey', 'whiskey', 'hickey', 'lackey', 'sacred'],
  ...['compass', 'bypass', 'overpass', 'underpass', 'surpass', 'encompass', 'trespass'],
])
/** Words that say it only alone. */
const AS_A_WORD = new Set([
  ...['rsa', 'dsa', 'ecdsa', 'ssh', 'gpg', 'pgp', 'pem', 'cert', 'certs', 'certificate', 'certificates', 'ssl', 'tls'],
  ...['otp', 'totp', 'mfa', 'pin', 'dsn', 'sid', 'sa', 'salt', 'wallet', 'env', 'environ', 'environment'],
  ...['conf', 'confs', 'cfg', 'cnf', 'ini', 'prefs', 'preferences', 'private', 'wallets', 'gnupg'],
  ...['kubeconf', 'kubeconfs', 'gitrc', 'pypirc', 'yarnrc', 'tfvars'],
])

/**
 * Whether a name says itself that it is of passwords, keys, sign-ins or settings, by the words that Vecdo knows for them,
 * like service-account, dbPasswords, creds or rootkey. One that says nothing of that may have them all the same.
 */
export function saysSecret(name: string): boolean {
  const letters = [...name.normalize('NFC')]
  const isSmall = (letter = '') => letter >= 'a' && letter <= 'z'
  const isCapital = (letter = '') => letter >= 'A' && letter <= 'Z'
  const isDigit = (letter: string) => letter >= '0' && letter <= '9'
  let together = ''
  // What signs like - and _ part, alone, and with a capital that begins a word: after a small letter, as in dbKeys and
  // KEYs, and the last one of several too, as in RSAKey. Nobody can tell which of these it is, so each of them counts.
  const [whole, parted, words]: [string[], string[], string[]] = [[''], [''], ['']]
  for (const [n, letter] of letters.entries()) {
    const [before, after] = [letters[n - 1], letters[n + 1]]
    const isLetter = isSmall(letter) || isCapital(letter)
    if (isLetter || isDigit(letter) || letter > '~') together += letter.toLowerCase()
    const begins = !isLetter || (isCapital(letter) && isSmall(before))
    const beginsLast = begins || (isCapital(letter) && isCapital(before) && isSmall(after))
    for (const [all, isNew] of [[whole, !isLetter] as const, [parted, begins] as const, [words, beginsLast] as const]) {
      if (isNew) all.push('')
      if (isLetter) all.push(`${all.pop()}${letter.toLowerCase()}`)
    }
  }
  const oneOf = (word: string) => (word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word)
  const says = (word: string) => {
    const one = oneOf(word)
    const ends = AT_ITS_END.some((end) => one.endsWith(end)) && !ENDS_BY_CHANCE.has(one)
    return ends || AS_A_WORD.has(word) || IN_A_WORD.some((part) => word.includes(part))
  }
  // Without its capitals two words may look like another one, as those of blogIndex do, so there only all of it counts.
  const isOne = (word: string) => AS_A_WORD.has(word) || [...IN_A_WORD, ...AT_ITS_END].includes(oneOf(word))
  return SAYS_SECRET.some((part) => together.includes(part)) || [...words, ...parted].some(says) || whole.some(isOne)
}

/** Whether a path names a file with secrets by its words alone, without the disk, like .ssh/id_ed25519 or .npmrc. */
export function namesSecret(path: string): boolean {
  const normal = path.replaceAll('\\', '/').toLowerCase()
  return (
    SECRET_PATTERNS.some((pattern) => pattern.test(normal)) ||
    VECDO_PATTERNS.some((pattern) => pattern.test(normal)) ||
    HOME_SECRETS.includes(normal) ||
    SECRET_NAMES.test(basename(normal))
  )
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
  {
    program = '',
    onDisk = true,
    unsure = false,
    dialect = 'sh',
  }: { program?: string; onDisk?: boolean; unsure?: boolean; dialect?: Dialect } = {},
): string[] {
  const name = program.toLowerCase()
  // type of cmd and PowerShell shows a file, like cat; only that of sh tells what a command is.
  if (NEVER_READS.has(name) && !(name === 'type' && dialect !== 'sh')) return []
  const skip = new Set<number>()
  const given = words.some((word) => /^(-e|--regexp|--expression|-f|--file)(=|$)/.test(word) || /^-e./.test(word))
  if (PATTERN_FIRST.has(name) && !given) {
    const first = words.findIndex((word) => !word.startsWith('-'))
    if (first >= 0) skip.add(first)
  }
  words.forEach((word, at) => {
    // Only for these: -e of node, perl, ruby or docker is code or a variable, which counts.
    if (PATTERN_FIRST.has(name) && /^(-e|--regexp|--expression)$/.test(word)) skip.add(at + 1)
    if ((name === 'git' || name === 'gh') && /^(-m|--message|-b|--body|-t|--title|--notes)$/.test(word))
      skip.add(at + 1)
  })
  return words.filter((word, at) => {
    if (skip.has(at)) return false
    const value = word.startsWith('-') ? (word.includes('=') ? word.slice(word.indexOf('=') + 1) : '') : word
    if (value === '') return false
    if (!onDisk) return /[\\/~.]/.test(value) && isSecretPath(value, folder)
    if (/^(-m|--message|--body|--title)=/.test(word) && (name === 'git' || name === 'gh')) return false
    if (secretPath(value, folder, unsure)) return true
    // A word that is more than one path, with spaces, quotes or parentheses, like code: each path in it counts too, also
    // in the home folder, which code joins it to as often, like Path.home() / '.ssh/id_ed25519' or homedir() + '/.npmrc'.
    if (!/[\s'"()]/.test(value)) return false
    const home = homedir()
    // Code that names the home folder may join a name to it, like Path.home() / '.npmrc'; other code reads the project's
    // own .npmrc, as the re-review of cc88d93 asked.
    const namesHome = NAMES_HOME.test(value)
    return [...new Set(value.match(PATHS_IN))].some((path) => {
      // A whole path counts as a word does. A relative one or a name, which code has many of that are no paths, like
      // .read or 'utf8', counts only when it names a secret, so that long code stays fast.
      const whole = /^(~|\$|%|[A-Za-z]:|[\\/])/.test(path)
      if ((whole || namesSecret(path)) && secretPath(path, folder, unsure)) return true
      const inHome = path.replace(/^[\\/]+/, '')
      return namesHome && namesSecret(inHome) && secretPath(inHome, home, false)
    })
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
  const whole = wholePath(path.replace(/[\\/]+\**$/, '') || '/', folder)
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
  // The folders of browsers, with their passwords and cookies, and all in them.
  const browsers = [
    'Library/Application Support/Google/Chrome',
    'Library/Application Support/Chromium',
    'Library/Application Support/BraveSoftware',
    'Library/Application Support/Microsoft Edge',
    'Library/Application Support/Arc',
    'Library/Application Support/Vivaldi',
    'Library/Application Support/Firefox',
    'Library/Safari',
    '.mozilla',
    '.config/google-chrome',
    '.config/chromium',
    'AppData/Local/Google/Chrome',
    'AppData/Roaming/Mozilla',
  ].map((name) => normal(join(home, name)))
  const inBrowser = browsers.some((root) => target === root || target.startsWith(`${root}/`))
  // A folder that what Vecdo keeps from agents is in, like the folder of its data.
  const holdsKept = [...KEPT_FROM_AGENTS].some((kept) => kept.startsWith(`${target}/`))
  return (
    holders.includes(target) ||
    above.includes(target) ||
    inBrowser ||
    holdsKept ||
    (existsSync(whole) && isSecretPath(whole, folder))
  )
}
