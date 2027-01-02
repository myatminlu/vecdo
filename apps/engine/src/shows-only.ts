import { composeStart, dockerGlobals } from './databases.ts'
import { fits, form, split as setOf, takenApart } from './line-forms.ts'
import { isScriptName } from './shell.ts'
import { perlShows } from './shows-perl.ts'

// Programs that only show something, as a line for another computer runs them (`over-there.ts`): each with the words with
// which it neither writes a file, nor changes anything, nor runs another program. By lists of what is known, never of
// what is not: GNU programs take a long option by the start of its name too, like sort --outp=x, so no list here says
// which options are refused where one that is not in it could write.

/** Stands in a word for what nobody can read before the line runs, like "$X" in quotes: one word, but any. */
export const UNKNOWN = '\uE002'

/** Whether a program only shows something with these words. */
type Shows = (args: readonly string[]) => boolean

export const split = (words: string) => new Set(words.split(/\s+/))
const isOption = (arg: string) => /^-./.test(arg)
const others = (args: readonly string[]) => args.filter((arg) => !isOption(arg))
const known = (args: readonly string[]) => !args.some((arg) => arg.includes(UNKNOWN))

/** Its options are all of this kind, the words after them any, and at most `most` of these. */
const only =
  (pattern: RegExp, most = Number.POSITIVE_INFINITY): Shows =>
  (args) =>
    known(args) && args.every((arg) => !isOption(arg) || pattern.test(arg)) && others(args).length <= most
/** Its first word is one of these verbs, after options of `front` alone, so that it is the value of none of them. */
const verb =
  (verbs: RegExp, front: RegExp = /^$/): Shows =>
  (args) => {
    const at = args.findIndex((arg) => !front.test(arg))
    return verbs.test(args[at] ?? '')
  }

/** Each of its words is one of this form, and written out. `one of`: options of which it needs one. */
const inForm = (parts: Parameters<typeof form>[0], needs: readonly string[] = []): Shows => {
  const its = form(parts)
  const has = (args: readonly string[]) => takenApart(args, its)?.options.some(({ name }) => needs.includes(name))
  return (args) => known(args) && fits(args, its) && (needs.length === 0 || has(args) === true)
}
/** Its words are one of these lines. */
const oneOf = (...lines: readonly string[]): Shows => {
  const all = new Set(lines)
  return (args) => all.has(args.join(' '))
}
/** Its first word is one of these, after options of `front` alone. */
const firstOf = (words: string, front = ''): Shows => {
  const [verbs, before] = [setOf(words), setOf(front)]
  return (args) => verbs.has(args.find((arg) => !before.has(arg)) ?? '')
}

/** Programs that only show something whatever words they get. */
const ALWAYS = split(
  `cat head tail ls df du free uptime uname whoami id pwd wc stat which whereis type echo cut ps grep egrep fgrep tr nl
  tac rev paste join comm cmp diff fold expand unexpand column sha1sum sha224sum sha256sum sha384sum sha512sum shasum
  md5sum md5 b2sum cksum basename dirname realpath readlink seq nproc lscpu lsblk lsmem lsmod getconf vmstat mpstat w
  who users groups last locale zcat gzcat xzcat bzcat strings od hexdump netstat findmnt pgrep true false : sleep cd
  pushd popd wait`,
)
/** Whether a program only shows something whatever words it gets, also those that nobody can read first. */
export const showsAlways = (program: string) => ALWAYS.has(program)

/**
 * With which one word alone a program tells its version and ends. Not the same for all: after -v python and mysql say more
 * of what they do, and go on with what comes in, and a make or a node with the word version does what is called so.
 */
const VERSIONS = new Map<string, Set<string>>()
for (const [word, programs] of [
  [
    '--version',
    `node nodejs npm npx pnpm yarn bun deno python python3 pip pip3 ruby gem bundle java javac php composer perl traefik psql
    pg_dump mysql mysqldump mariadb mongod mongosh redis-server redis-cli sqlite3 docker docker-compose podman git curl wget
    rsync tar make gcc cc cargo rustc terraform tofu certbot pm2 systemctl bash zsh sudo ufw jq awk gawk sed grep borg age
    sops wg k3s nft iptables`,
  ],
  [
    '-v',
    'node nodejs npm npx pnpm yarn bun gem php perl nginx docker docker-compose podman redis-server redis-cli pm2 sops nft',
  ],
  [
    '-V',
    'python python3 pip pip3 composer deno cargo rustc nginx psql pg_dump mysql mysqldump mariadb curl wget grep gawk sudo ssh sshd borg jq',
  ],
  ['-version', 'java javac sqlite3 ffmpeg terraform tofu'],
  [
    'version',
    'go docker docker-compose podman helm kubectl terraform tofu openssl caddy traefik rclone restic supervisorctl ufw',
  ],
] as const)
  for (const program of split(programs)) VERSIONS.set(program, (VERSIONS.get(program) ?? new Set()).add(word))

// ---- Containers ----

/** The options of docker in front of its command that only say which engine. Not --config, whose folder has programs. */
const ENGINE = /^(-H|--host|-c|--context|-l|--log-level|-D|--debug|--tls\w*)(=|$)/
const DOCKER = new RegExp(
  `^(${[
    'ps|logs|inspect|images|stats|top|version|info|port|history|diff|events|-v|--version',
    'container (ls|list|ps|logs|inspect|stats|top|port|diff)',
    'image (ls|list|inspect|history)',
    '(network|volume|context|node|service) (ls|list|inspect)',
    'context show|node ps|service (ps|logs)|stack (ls|ps|services)',
    'system (df|info|events)|buildx (ls|version|du)|builder du|plugin ls',
  ].join('|')})(\\s|$)`,
)
const COMPOSE = /^(ls|ps|logs|images|top|port|version|events|stats)$/
/** What config of compose shows without the values of its variables, which can be passwords. */
const COMPOSE_CONFIG = /^(--(services|images|volumes|profiles|quiet|no-interpolate|hash=.*)|-q)$/
const COMPOSE_OPTIONS =
  /^(-f|--file|-p|--project-name|--project-directory|--env-file|--profile|--ansi|--progress|--parallel|--compatibility|--all-resources)(=|$)/

const docker: Shows = (args) => {
  const { options, next } = dockerGlobals(args, 0)
  const isValue = (n: number) =>
    /^(-H|--host|-c|--context|-l|--log-level|--tls(cacert|cert|key))$/.test(options[n] ?? '')
  if (options.some((word, n) => !ENGINE.test(word) && !isValue(n - 1))) return false
  const words = args.slice(next)
  return words[0] === 'compose' ? compose(words.slice(1)) : DOCKER.test(words.join(' '))
}
/** Whether a file of compose may be one that it fetches from a page or a repository. */
const isFetched = (word: string) => /[:@]|(^|=)github\.com\//.test(word) || !known([word])
const compose: Shows = (args) => {
  const { sub, next, options } = composeStart(args, 0)
  if (options.some(isFetched)) return false
  if (sub === '') return /^(-v|--version)$/.test(args.join(' '))
  if (options.some((word, n) => !COMPOSE_OPTIONS.test(word) && !COMPOSE_OPTIONS.test(options[n - 1] ?? '')))
    return false
  const rest = args.slice(next)
  if (sub === 'config') return rest.length > 0 && rest.every((word) => COMPOSE_CONFIG.test(word))
  return COMPOSE.test(sub)
}

const KUBECTL_VALUED = split(
  `-n --namespace --context --kubeconfig --cluster --user -s --server --as --as-group --as-uid --request-timeout -c
  --container -l --selector -o --output -f --filename --cache-dir --certificate-authority --client-certificate
  --client-key --log-flush-frequency --password --profile --profile-output --tls-server-name --token --username -v --v
  --vmodule --kuberc`,
)
/** The words of kubectl without its options, like -n prod, so that its verb comes first. */
export function kubectlWords(args: readonly string[]): string[] {
  const words: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--') {
      words.push(...args.slice(i))
      break
    }
    if (KUBECTL_VALUED.has(arg)) i++
    else if (!arg.startsWith('-')) words.push(arg)
  }
  return words
}
const kubectl: Shows = (args) => {
  const [first = '', ...rest] = kubectlWords(args)
  // In front of its verb only options whose values Vecdo knows, so that no value is taken for the verb.
  const front = args.slice(0, args.indexOf(first))
  if (
    !front.every(
      (arg, n) => /^--?\w[\w-]*=/.test(arg) || KUBECTL_VALUED.has(arg) || KUBECTL_VALUED.has(front[n - 1] ?? ''),
    )
  )
    return false
  // A file of settings may name a program that gives the login: only those in their own places.
  const settings = args.flatMap((arg, n) =>
    arg === '--kubeconfig' ? [args[n + 1] ?? ''] : arg.startsWith('--kubeconfig=') ? [arg.slice(13)] : [],
  )
  if (settings.some((path) => !/^(\/etc|~\/\.kube|\$HOME\/\.kube|\/root\/\.kube)\/[\w./-]+$/.test(path))) return false
  if (args.some((arg) => /^--(output-directory|profile)/.test(arg))) return false
  // Also one of several kinds, by its name, or of the API itself.
  if (/^(get|describe)$/.test(first) && args.some((arg) => /\bsecrets?\b/i.test(arg))) return false
  if (/^(rollout|auth|config)$/.test(first))
    return /^(rollout (status|history)|auth can-i|config (current-context|get-contexts|get-clusters))$/.test(
      `${first} ${rest[0] ?? ''}`,
    )
  return /^(get|describe|logs|top|version|explain|api-resources|api-versions|cluster-info)$/.test(first)
}

// ---- Git ----

const GIT_LISTS =
  /^(-[airvl]+|-n\d*|--(list|all|remotes|verbose|show-current|contains|no-contains|merged|no-merged|points-at|sort|format|column|no-column|color|no-color|abbrev|no-abbrev|ignore-case)(=.*)?)$/
const git: Shows = (args) => {
  let start = 0
  while (/^(-C|--no-pager|-P|--git-dir=.*|--work-tree=.*)$/.test(args[start] ?? ''))
    start += args[start] === '-C' ? 2 : 1
  const [sub = '', ...rest] = args.slice(start)
  // --output=x writes a file, also by the start of its name.
  if (!known([sub]) || rest.some((arg) => /^(-o|--ou(?!rs$|tput-indicator-))/.test(arg))) return false
  switch (sub) {
    case 'branch':
    case 'tag':
      // A name alone makes one: only what lists them, or says which one it is on.
      return (
        known(rest) &&
        rest.every((arg) => !isOption(arg) || GIT_LISTS.test(arg)) &&
        (others(rest).length === 0 ||
          rest.some((arg) => /^(-l|--(list|contains|no-contains|merged|no-merged|points-at))(=|$)/.test(arg)))
      )
    case 'remote':
      // By its name, not by an address, which show would ask.
      return (
        rest.every((arg) => arg === '-v' || arg === '--verbose') ||
        (/^(show|get-url)$/.test(rest[0] ?? '') &&
          rest.slice(1).every((arg) => /^(-n|--all|--push|\w[\w.-]*)$/.test(arg)))
      )
    case 'stash':
      return /^(list|show)$/.test(rest[0] ?? '')
    case 'worktree':
      return rest[0] === 'list'
    case 'grep':
      // -O opens what it finds in a program.
      return known(rest) && !rest.some((arg) => /^-[a-zA-Z]*O|^--op/.test(arg))
    case 'config':
      return /^(--get|--get-all|--list|-l)$/.test(rest[0] ?? '')
    default:
      return /^(log|status|show|diff|rev-parse|describe|blame|shortlog|ls-files|ls-tree|cat-file|rev-list|merge-base|name-rev|for-each-ref|show-ref|count-objects|version|--version)$/.test(
        sub,
      )
  }
}

// ---- Text ----

/**
 * A pattern between two /. One sed or awk sees its end also in brackets, and another does not: so these have no / in them,
 * no ] but the last, a [ only for the name of a class, like [[:space:]], and a \ only before a letter that ends nothing
 * in either way to read it, like [^\t].
 */
const PATTERN = String.raw`(?:[^\/\\\n[]|\\.|\[\^?(?:\[:[a-z]+:\]|\\[a-z.+*$|(){}-]|[^\]\[\n\/\\])+\])*`
const AWK_PATTERN = new RegExp(String.raw`^\/${PATTERN}\/`)

/** The scripts of sed that only print: their addresses, and commands that neither write a file nor run a program. */
const SED_ADDRESS = String.raw`(?:\d+(?:~\d+)?|\$|\/${PATTERN}\/I?)`
const SED_COMMAND = String.raw`(?:[pdqQ=lnNgGhHxDP]|s\/${PATTERN}\/(?:[^\/\\\n]|\\.)*\/[gpiI\d]*|s([|#,:@!~%+])(?:(?!\1)[^\\\n[]|\\.|\[\^?(?:\[:[a-z]+:\](?<!\1\])|\\(?!\1)[a-z.+*$|(){}-]|(?!\1)[^\]\[\n\\])+\])*\1(?:(?!\1)[^\\\n]|\\.)*\1[gpiI\d]*)`
const SED_SCRIPT = new RegExp(`^\\s*(?:${SED_ADDRESS}(?:,[+~]?${SED_ADDRESS})?\\s*!?\\s*)?${SED_COMMAND}\\s*$`)
const sed: Shows = (args) => {
  const scripts: string[] = []
  const rest: string[] = []
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    if (/^(-[nErsuz]*e|--expression)$/.test(arg)) scripts.push(args[++n] ?? '')
    else if (/^-[nErsuz]+$|^--(quiet|silent|regexp-extended|separate|unbuffered|null-data|posix)$/.test(arg)) continue
    else if (isOption(arg)) return false
    else rest.push(arg)
  }
  const all = scripts.length > 0 ? scripts : rest.slice(0, 1)
  // One command, or several of which none has a ; in its own text: else where one ends cannot be told so.
  return (
    known(all) &&
    all.length > 0 &&
    all.every((script) => SED_SCRIPT.test(script) || script.split(/[;\n]/).every((part) => SED_SCRIPT.test(part)))
  )
}

/** After these a / of awk begins a pattern, and after those it divides. After anything else nobody can tell. */
const BEFORE_PATTERN = /^$|^[\n(,~!&|{};=?:*%^<>+-]$|^(print|printf|return|in|case|else|do|exit|delete)$|^(\|\||&&|>=)$/
const BEFORE_SIGN = /^(\w+|["\])]|\+\+|--)$/
/** Where a line of awk ends what it says. After all else, like a comma or an &&, the next line goes on with it. */
const ENDS_STATEMENT = /^(\w+|["\])};{]|\+\+|--|)$/
/**
 * Whether a program of awk only prints: it runs nothing, and writes and reads no file but those that it is given. One
 * with a remark is not read, because its words are no code, and what is a remark would be a guess.
 */
export function awkShows(program: string): boolean {
  // The names of its files may be made by it, and one of them may be a connection.
  if (/system|getline|ENVIRON|PROCINFO|SYMTAB|FUNCTAB|ARG[CV]|\/inet|close|fflush|@|\\\r?\n/.test(program)) return false
  if (program.includes(UNKNOWN)) return false
  let at = 0
  let before = ''
  let prints = false
  /** Of each ( that is open, whether an if, a while or a for asks in it: after its ) something new begins. */
  const asks: boolean[] = []
  while (at < program.length) {
    const rest = program.slice(at)
    const space = /^\s+/.exec(rest)?.[0]
    if (space) {
      at += space.length
      if (!space.includes('\n')) continue
      if (ENDS_STATEMENT.test(before)) prints = false
      before = '\n'
      continue
    }
    const text = /^"(?:[^"\\\n]|\\.)*"/.exec(rest)?.[0]
    if (text !== undefined) {
      before = '"'
      at += text.length
      continue
    }
    if (rest[0] === '/' && BEFORE_PATTERN.test(before)) {
      const pattern = AWK_PATTERN.exec(rest)?.[0]
      if (pattern === undefined) return false
      before = '"'
      at += pattern.length
      continue
    }
    if (rest[0] === '/' && !BEFORE_SIGN.test(before)) return false
    const token = /^(?:\w+|\|\||&&|>=|\+\+|--|[\s\S])/.exec(rest)?.[0] ?? ''
    // A quote that does not end, a remark, and what goes to or comes from a program or, after print, into a file.
    if (/^["|#]$/.test(token) || (token.startsWith('>') && prints)) return false
    if (token === 'print' || token === 'printf') prints = true
    if (/^[;{}]$/.test(token)) prints = false
    if (token === '(') asks.push(/^(if|while|for)$/.test(before))
    before = token === ')' && asks.pop() ? 'else' : token
    at += token.length
  }
  return true
}
const awk: Shows = (args) => {
  let n = 0
  while (isOption(args[n] ?? '')) {
    const arg = args[n] ?? ''
    if (/^-[Fv]$/.test(arg)) n += 2
    else if (/^-[Fv]./.test(arg)) n++
    else return false
  }
  return args[n] !== undefined && awkShows(args[n] ?? '') && !args.some((arg) => arg.includes('/inet'))
}

/** perl for each line of a file or of what comes in: it opens a file of the name x| as a program, so each is plain. */
const perl: Shows = (args) => {
  const codes: string[] = []
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    if (/^-(?:0[0-7]*|[pnlw])*[eE]$/.test(arg)) codes.push(args[++n] ?? '')
    else if (!/^-(?:(?:0[0-7]*|[pnlw])+|C[A-Za-z\d]*|Mutf8)$|^[\w./~][\w./~@%+:,=-]*$/.test(arg)) return false
  }
  return codes.length > 0 && codes.every(perlShows)
}

/** What gzip and the like only show: from what comes in, or with -c, -l or -t. */
const packs: Shows = (args) =>
  only(/^-[cdltvqkT0-9]+$|^--(stdout|decompress|list|test|keep|quiet|verbose)$/)(args) &&
  (others(args).length === 0 || args.some((arg) => /^-[dvqkT0-9]*[clt]|^--(stdout|list|test)$/.test(arg)))

// ---- The shell itself ----

/**
 * A test, which compares, and looks at files. Some shells compute what stands beside -eq and the like, and run what a
 * name with [ ] says then, and -v takes such a name, so there each word has to be known.
 */
const tests: Shows = (args) => {
  const [first = '', second = ''] = args
  if (args.some((arg) => /^-[vR]$/.test(arg))) return false
  if (args.some((arg) => /^-(eq|ne|lt|le|gt|ge)$/.test(arg))) return args.every((arg) => /^[\w./-]*$/.test(arg))
  return known(args) || /^(!|-[a-zA-Z])$/.test(first) || /^(=|==|!=)$/.test(second)
}
const number: Shows = (args) => args.length === 0 || (args.length === 1 && /^\d{1,3}$/.test(args[0] ?? ''))

/**
 * Names of variables that only a script itself looks at (`isScriptName`), and the settings of language, time and of the
 * clients of PostgreSQL that start nothing.
 */
export const isHarmlessName = (name: string): boolean =>
  isScriptName(name) ||
  /^(LANG|LANGUAGE|LC_[A-Z]+|TZ|COLUMNS|LINES|NO_COLOR|PG(HOST|PORT|USER|DATABASE|PASSWORD|SSLMODE|APPNAME|TZ|CONNECT_TIMEOUT)|MYSQL_PWD|SYSTEMD_COLORS)$/.test(
    name,
  )

const reads: Shows = (args) =>
  args.every((arg, n) => /^-[rs]*[ptnd]?$/.test(arg) || isScriptName(arg) || /^-[rs]*[ptnd]$/.test(args[n - 1] ?? ''))
const SET_OPTIONS = /^(pipefail|errexit|nounset|xtrace|verbose|noglob|noclobber)$/
const sets: Shows = (args) =>
  args.length > 0 &&
  args.every((arg, n) =>
    /^[-+][eux]*o$/.test(args[n - 1] ?? '')
      ? SET_OPTIONS.test(arg)
      : /^[-+][euxvCf]+$/.test(arg) || (/^[-+][eux]*o$/.test(arg) && n < args.length - 1),
  )
/** What a system says of itself in variables and nothing else. */
const release: Shows = (args) => args.length === 1 && /^\/(etc|usr\/lib)\/(os|lsb)-release$/.test(args[0] ?? '')

// ---- The network ----

/** ip only shows: an object, and after it nothing or show. Never netns or vrf, which run a program, nor its keys. */
const ip: Shows = (args) => {
  const start = args.findIndex((arg) => !isOption(arg))
  const front = start < 0 ? args : args.slice(0, start)
  const [object = '', command = 'show'] = start < 0 ? [] : args.slice(start)
  return (
    front.every((arg) => /^-(4|6|s|d|o|j|p|h|r|c|br|brief|stats|details|oneline|json|pretty|human|color)$/.test(arg)) &&
    /^(a|ad|addr|address|r|ro|route|l|li|link|n|nei|neigh|neighbour|ru|rule|maddr|maddress)$/.test(object) &&
    // Written out: ip takes the start of a word for the first that begins so, and link s is link set.
    ['show', 'list', 'ls', 'get'].includes(command)
  )
}

/**
 * Programs that ask another computer, which gets each word of theirs. So these stand in the line itself: a variable of
 * the server may be a password, and what find puts in the place of {} is a name there.
 */
const ASKS_ANOTHER = split('curl wget dig host nslookup ping traceroute getent openssl ss lsof snap apk')
const asksAnother = (program: string, args: readonly string[]) =>
  (ASKS_ANOTHER.has(program) && (program !== 'openssl' || args[0] === 's_client')) || namesAnother(program, args)
/** Whether docker or kubectl is told in the line itself which engine, which cluster or which page it asks. */
export function namesAnother(program: string, args: readonly string[]): boolean {
  if (/^(kubectl|oc)$/.test(program)) return args.some((arg) => /^(-s|--server(=|$))|:\/\//.test(arg))
  if (!/^(docker|podman|nerdctl)$/.test(program)) return false
  const { options } = dockerGlobals(args, 0)
  return options.some((word, n) => /^(-H|--host)/.test(word) && !/unix:/.test(`${word} ${options[n + 1] ?? ''}`))
}
/** Whether a text has a variable of the server in it, but for what every system says of itself. */
export const isOfServer = (text: string): boolean =>
  /\$(?!\{?(?:HOME|USER|LOGNAME|HOSTNAME|PWD|OLDPWD)\b)\{?\w/.test(text)
/** Whether a program tells another computer more than what stands in its words. */
export const tellsMore = (program: string, args: readonly string[]): boolean =>
  (asksAnother(program, args) && args.some((arg) => arg.includes('{}') || isOfServer(arg) || !known([arg]))) ||
  // A file of awk may be a connection.
  (/awk$/.test(program) && !known(args)) ||
  (program === 'curl' && (!pagesOf(args)?.every(showsPage) || args.some((arg) => /^-[^-]*L|^--loc/.test(arg)))) ||
  (program === 'wget' && !others(args).every((page) => showsPage(page) && IS_NEAR.test(page)))
/** Whether a program tells another computer a value of the server that the line does not have, or a name that find found. */
export const tellsOfServer = (program: string, args: readonly string[]): boolean =>
  asksAnother(program, args) && args.some((arg) => arg.includes('{}') || isOfServer(arg))
/** Whether a program sends what comes in to another computer. */
export const sendsInput = (program: string, args: readonly string[]): boolean =>
  asksAnother(program, args) && takesInput(program, args)

const CURL_ALONE =
  /^(-[sSfkLIigv46#]+|--(silent|show-error|fail|insecure|location|head|include|get|verbose|compressed|http1\.1|http2|ipv4|ipv6|no-progress-meter|fail-with-body))$/
const CURL_VALUED =
  /^(-[mwHAer]|--(max-time|connect-timeout|write-out|header|user-agent|resolve|retry|retry-delay|max-redirs|range|referer|connect-to|interface))$/
/** Those that name a file: of the answer, and of what comes before it. */
const CURL_FILES = /^--(output|dump-header)$/
/** The addresses of pages, also without http://, where curl guesses from these first names that it is no page. */
const CURL_PAGE =
  /^(?:https?:\/\/\S+|(?!(?:ftp|dict|ldap|imap|smtp|pop3)\.)(?:[\w.-]+|\[[\da-f:.]+\])(?::\d+)?(?:\/\S*)?)$/i
/** The pages that every server has to say how it is, or who it is, with nothing behind them. */
const SHOWS_ITSELF =
  /^(?:https?:\/\/)?[^/?#\s@]+(?:\/(?:api|v\d{1,2}|(?:health|ready|live)(?:z|check)?|alive|status|up|ping|version|metrics|sign-?in|login|robots\.txt|sitemap\.xml|favicon\.ico|index\.html))*\/?$/i
/** What GitHub gives for a GET is only to read. */
const OF_GITHUB = /^https:\/\/(?:raw\.githubusercontent|api\.github)\.com\/[\w./?=&:@+,-]*$/
/** Whether an address is known to only show something: what another one does as soon as it is asked, nobody can tell. */
const showsPage = (address: string) => SHOWS_ITSELF.test(address) || OF_GITHUB.test(address)
/** A server that is near: a page of another one may send wget on to any address, like the one with the keys of a cloud. */
const IS_NEAR = /^https?:\/\/(?:localhost|127\.[\d.]+|\[::1\]|[\w-]+)(?::\d+)?(?:\/|$)/i
/** The pages of curl, whose answer it shows or throws away: `null` where it sends or saves something, or reads options. */
function pagesOf(args: readonly string[]): string[] | null {
  const pages: string[] = []
  if (!known(args)) return null
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    if (CURL_ALONE.test(arg)) continue
    if (!isOption(arg)) {
      if (!CURL_PAGE.test(arg)) return null
      pages.push(arg)
      continue
    }
    const [name = '', inline] = arg.startsWith('--') ? arg.split(/=(.*)/s) : [arg]
    // Letters together, the last of which takes the next word or the rest of its own, like -sSo /dev/null, -sm 5 or -D-.
    const [, last, stuck] = /^-[sSfkLIigv46#]*(?:([omwXD])|([oD])(?:-|\/dev\/null))$/.exec(arg) ?? []
    if (stuck !== undefined) continue
    const value = inline ?? args[++n]
    // A line of its own would be a command for a service that reads each line by itself.
    if (value === undefined || value.startsWith('@') || /%output\{|[\r\n]/.test(value)) return null
    if (name === '--request' || last === 'X') {
      if (!/^(GET|HEAD)$/.test(value)) return null
    } else if (CURL_FILES.test(name) || /^[oD]$/.test(last ?? '')) {
      if (!/^(\/dev\/null|-)$/.test(value)) return null
    } else if (!CURL_VALUED.test(name) && last === undefined) return null
  }
  return pages.length > 0 ? pages : null
}
const curl: Shows = (args) => pagesOf(args) !== null

const JOURNAL =
  /^(-[a-zA-Z\d]+|--(unit|user-unit|since|until|lines|no-pager|follow|reverse|output|output-fields|priority|grep|case-sensitive|boot|list-boots|dmesg|identifier|facility|catalog|quiet|merge|directory|utc|no-hostname|no-full|full|all|no-tail|system|user|disk-usage|fields|field|header|version)(=.*)?)$/
const SORT =
  /^(-[bdfghiMnRrVcCmsuzkt\d,.:;|/]+|-t.|-k[\w,.]+|--(key|field-separator|numeric-sort|reverse|unique|human-numeric-sort|general-numeric-sort|version-sort|ignore-case|month-sort|stable|zero-terminated|check|merge|ignore-leading-blanks)(=.*)?)$/
const SOCKETS =
  /^(-[nrlaoteuipTsbEHOZz46xdwSMQ]+|--(numeric|resolve|all|listening|options|extended|memory|processes|threads|info|summary|tcp|udp|raw|unix|ipv4|ipv6|no-header|oneline))$/
const UNITS = /^(--(no-pager|user|system|all|quiet|full|no-legend|plain|failed|type=[\w,-]+|state=[\w,-]+)|-[aql]+)$/

const UNIT_VERBS = verb(
  /^(status|is-active|is-enabled|is-failed|is-system-running|list-units|list-timers|list-unit-files|list-sockets|list-jobs|list-dependencies|show|cat|get-default)$/,
  UNITS,
)

/** The tools of systemd with a computer or a container of which they ask. */
const elsewhere = (args: readonly string[]) => args.some((arg) => /^-[a-zA-Z]*[HM]|^--(ho|ma)/.test(arg))

/** Programs that only show something with the right words. */
const SHOWS: Record<string, Shows> = {
  arch: (args) => args.length === 0,
  hostname: (args) => args.every((arg) => /^-[sfidaAI]+$/.test(arg)),
  date: (args) =>
    args.every(
      (arg, n) =>
        arg.startsWith('+') ||
        /^(-(u|R|j|I\w*|d|r)|--(utc|universal|rfc-\w+(=\w+)?|iso-\w+(=\w+)?|date(=.*)?|reference(=.*)?))$/.test(arg) ||
        /^(-d|-r|--date|--reference)$/.test(args[n - 1] ?? ''),
    ),
  file: only(/^(-[bhikLsrvzZ0]+|--(brief|mime|mime-type|mime-encoding|dereference|no-dereference))$/),
  rg: (args) => known(args) && !args.some((arg) => /^--(pre|hostname-bin)/.test(arg)),
  zgrep: (args) => known(args) && !args.some((arg) => arg.includes('\n')),
  sort: only(SORT),
  uniq: only(/^(-[cdDuiz]+|--(count|repeated|unique|ignore-case))$/, 1),
  // Also since -10m, which is no option.
  journalctl: (args) =>
    only(JOURNAL)(
      args.filter((arg, n) => !(/^-\d+ ?[a-z]+$/.test(arg) && /^--(since|until)$|^-[SU]$/.test(args[n - 1] ?? ''))),
    ),
  // Without a verb it lists the units, like with --failed.
  systemctl: (args) => !elsewhere(args) && (args.every((arg) => UNITS.test(arg)) || UNIT_VERBS(args)),
  service: (args) => (args.length === 2 && args[1] === 'status') || args.join(' ') === '--status-all',
  loginctl: (args) =>
    args.length === 0 ||
    (!elsewhere(args) && verb(/^(list-\w+|(user|session|seat)-status|show-\w+)$/, /^--no-(pager|legend)$/)(args)),
  timedatectl: (args) =>
    args.length === 0 ||
    (!elsewhere(args) && verb(/^(status|show|list-timezones|timesync-status|show-timesync)$/, /^--no-pager$/)(args)),
  hostnamectl: (args) => args.length === 0 || args.join(' ') === 'status',
  networkctl: (args) =>
    !elsewhere(args) && (args.every((arg) => UNITS.test(arg)) || verb(/^(list|status|lldp)$/, UNITS)(args)),
  ...{ docker, 'docker-compose': compose, kubectl, oc: kubectl, git },
  podman: (args) => DOCKER.test(args.join(' ')),
  ss: only(SOCKETS),
  lsof: only(/^-[anPilUtRVwbclNO\d]+$|^-(p|u|i|c|d|g|s|F)\S*$/),
  ip,
  ifconfig: only(/^-[asl]$/, 1),
  route: only(/^-(n|v|e|ee|4|6)$/, 0),
  arp: only(/^-[anev]+$/, 0),
  iptables: (args) =>
    args.some((arg) => /^-n?v?[LS]n?v?$|^--list(-rules)?$/.test(arg)) &&
    only(/^-[LSnvxtw]+$|^--(list|list-rules|line-numbers|numeric|verbose|exact|table|wait)$/)(args),
  // All of its words are one line for it, in which a ; begins the next command.
  nft: (args) => others(args)[0] === 'list' && args.every((arg) => /^(-(a|n|nn|s|j|y|p)|\w[\w.-]*)$/.test(arg)),
  ufw: (args) => /^(status( (verbose|numbered))?|version|show \w+)$/.test(args.join(' ')),
  'firewall-cmd': (args) =>
    args.length > 0 &&
    args.every((arg) => /^--(list|get|info|query)-[\w-]+(=[\w./-]+)?$|^--(state|permanent|zone=[\w-]+)$/.test(arg)),
  sysctl: (args) => args.length > 0 && args.every((arg) => /^-(a|n|N|e|A|b)$|^\w[\w./-]*$/.test(arg)),
  dmesg: only(
    /^(-[THwxtkuLPr]+|--(ctime|human|level=[\w,]+|facility=[\w,]+|follow|kernel|notime|nopager|decode|raw|json))$/,
    0,
  ),
  crontab: (args) => /^-l( -u [\w-]+)?$|^-u [\w-]+ -l$/.test(args.join(' ')),
  // What asks another computer sends it its words, so each of them is known.
  getent: (args) =>
    known(args) && /^(ahosts\w*|ethers|group|hosts|networks|passwd|protocols|rpc|services)$/.test(args[0] ?? ''),
  // Never -f, which asks for each line of a file, nor -k and -y with a key.
  dig: only(/^-[46hruv]+$|^-[bcpqtx]\S*$/),
  host: only(/^-[46CTUVadilrsvw]+$|^-[NRWcmpt]\S*$/),
  nslookup: (args) => known(args) && others(args).length > 0,
  ping: (args) => args.some((arg) => /^-c\d*$/.test(arg)) && only(/^-(c|i|W|w|s|t|I)\d*$|^-[46nqO]+$/)(args),
  traceroute: only(/^-[46nIT]+$|^-[mqwp]\d*$/),
  curl,
  wget: (args) =>
    known(args) &&
    args.some((arg) => /^(-q?O-|--spider|--output-document=-)$/.test(arg)) &&
    args.every((arg) =>
      isOption(arg)
        ? /^(-q?O-|-q|-S|--spider|--quiet|--output-document=-|--server-response|--no-verbose|--no-check-certificate|--timeout=\d+)$/.test(
            arg,
          )
        : /^https?:\/\/\S+$/.test(arg),
    ),
  jq: (args) =>
    known(args) && !args.some((arg) => /^-[a-zA-Z]*[fL]|^--(from-file|library-path)|\$ENV|\benv\b/.test(arg)),
  ...{ sed, awk, gawk: awk, mawk: awk, perl },
  // A number in its format is computed by some shells, like the words beside -eq.
  printf: (args) =>
    known(args.slice(0, 1)) &&
    /^[^-]/.test(args[0] ?? '') &&
    (/^([^%]|%[-\d.]*s|%%)*$/.test(args[0] ?? '') || args.slice(1).every((arg) => /^[\w.]*$/.test(arg))),
  test: tests,
  '[': (args) => args.at(-1) === ']' && tests(args.slice(0, -1)),
  read: reads,
  set: sets,
  ...{ '.': release, source: release, exit: number, return: number, break: number, continue: number },
  umask: (args) => args.length === 0 || (args.length === 1 && /^(\d{3,4}|-S)$/.test(args[0] ?? '')),
  top: (args) => args.some((arg) => /^-\w*b/.test(arg)) && only(/^-[bcHiSnp\d]+$/)(args),
  mount: (args) => args.length === 0 || args.join(' ') === '-l' || (args.length === 2 && args[0] === '-t'),
  swapon: (args) => /^(--show(=[\w,]+)?|-s)$/.test(args.join(' ')),
  ...{ lvs: only(/^-[ao]$|^--(units|noheadings)(=\w+)?$/), vgs: only(/^-[ao]$/), pvs: only(/^-[ao]$/) },
  zfs: verb(/^(list|get)$/),
  zpool: verb(/^(list|status|get|iostat)$/),
  ...{ fdisk: disks, sfdisk: disks },
  parted: (args) => args.join(' ') === '-l',
  tar: (args) =>
    /^-?[vzjJfa]*t[vzjJfa]*$/.test(args[0] ?? '') &&
    // host:file is one of another computer, to which it signs in.
    !args.some((arg) => /^[^/]+:/.test(arg)) &&
    only(/^-[tvzjJfa]+$|^--(gzip|zstd|xz|bzip2|wildcards|numeric-owner)$/)(args),
  ...{ gzip: packs, gunzip: packs, xz: packs, unxz: packs, bzip2: packs, bunzip2: packs, zstd: packs, unzstd: packs },
  zstdcat: only(/^-[qvT0-9]+$/),
  base64: only(/^(-[dDi]|-w\d*|--(decode|ignore-garbage|wrap=\d+))$/),
  nginx: (args) => /^(-[tT]( -q)?|-tq|-q -[tT])$/.test(args.join(' ')),
  // Only a look at its settings, with -C as they are for one who signs in.
  sshd: (args) =>
    args.some((arg) => /^-q?[tT]$/.test(arg)) &&
    args.every((arg, n) => /^(-q?[tT]|-q|-C)$/.test(arg) || args[n - 1] === '-C'),
  dockerd: (args) => /^--validate( --config-file[ =]\/[\w./-]+)?$/.test(args.join(' ')),
  supervisorctl: (args) => args[0] === 'status',
  // The fingerprints of keys, or which of them a host has. All else of it makes, changes or removes one.
  'ssh-keygen': inForm({ letters: 'lBv', takes: 'fEF', most: 0 }, ['l', 'B', 'F']),
  // What the system wrote down of itself. Never -o, which writes a file.
  sar: inForm({ alone: '--human --pretty', letters: 'AbBdFHhpqrSuvWwyz', takes: 'fiImnPse' }),
  // Never -u, -r and the like, which change what it has written down.
  vnstat: inForm({
    alone: '--oneline --short --json --xml --hours --days --months --years --top --iflist -hg',
    ...{ valued: '--iface --begin --end --limit', letters: '5hdmytsq', takes: 'i' },
  }),
  chage: inForm({ letters: 'l', least: 2, most: 1 }, ['l']),
  // Without a form of its own, in which #( … ) runs something.
  tmux: oneOf('ls', 'list-sessions', 'list-clients', 'list-windows', 'list-windows -a', 'list-panes', 'list-panes -a'),
  screen: oneOf('-ls', '-list'),
  mailq: oneOf(''),
  // Never -t, which starts a test, nor -s, -S, -o and -l, which may set something.
  smartctl: inForm({
    alone: '--all --health --info --xall --attributes --capabilities --scan',
    ...{ valued: '--device', letters: 'aHixAc', takes: 'd' },
  }),
  // Never its parameters, in which the sign-ins to others stand.
  rabbitmqctl: firstOf(
    `status cluster_status version ping list_queues list_exchanges list_bindings list_connections list_channels
    list_consumers list_users list_vhosts list_permissions list_user_permissions list_policies`,
    '-q --quiet',
  ),
  // Never show, jlist and the like, which have all variables of a program.
  pm2: firstOf('ls list status logs ping'),
  apt: apt(/^(list|show|search|policy)$/),
  'apt-cache': apt(/^(policy|show|showpkg|search|madison|depends|rdepends|stats|pkgnames)$/),
  'apt-mark': apt(/^(showhold|showauto|showmanual)$/),
  dpkg: (args) =>
    /^(-[lLsSpC]|--(list|listfiles|status|search|print-avail|print-architecture|get-selections|audit))$/.test(
      args[0] ?? '',
    ),
  'dpkg-query': (args) => /^(-[lLsSW]|--(list|listfiles|status|search|show))$/.test(args[0] ?? ''),
  snap: verb(/^(list|info|version|services|changes)$/),
  // Never -U, which fetches its lists anew, nor -X and -p with a place of its own.
  apk: (args) =>
    verb(/^(info|list|version)$/)(args) &&
    only(/^-[a-zVW]*(?<!p[a-z]*)$|^--(installed|upgradeable|available|orphaned|all|description|size|who-owns|quiet)$/)(
      args,
    ),
  openssl: (args) =>
    (args[0] === 'version' && args.slice(1).every((arg) => OPENSSL_SAYS.has(arg))) ||
    (args[0] === 'x509' && only(X509)(args) && !args.some((arg) => arg.includes('://'))) ||
    (args[0] === 's_client' &&
      only(/^-(connect|servername|showcerts|brief|quiet|tls1_2|tls1_3|starttls|alpn|status)$/)(args)),
}
/** What openssl says of itself. */
const OPENSSL_SAYS = setOf('-a -b -c -d -e -f -m -o -p -r -v')
const X509 =
  /^-(in|noout|dates|subject|issuer|enddate|startdate|text|fingerprint|serial|sha1|sha256|ext|checkend|nameopt|inform|email|hash)$/
function disks(args: readonly string[]): boolean {
  return args[0] === '-l' && args.slice(1).every((arg) => /^\/dev\/[\w/]+$/.test(arg))
}
function apt(verbs: RegExp): Shows {
  return (args) =>
    verb(verbs)(args) &&
    only(/^(-q+|-a|--(installed|upgradable|upgradeable|all-versions|names-only|manual-installed))$/)(args)
}

/** Whether a program only shows something with these words. */
export const showsWith = (program: string, args: readonly string[]): boolean =>
  ALWAYS.has(program) ||
  (args.length === 1 && VERSIONS.get(program)?.has(args[0] ?? '') === true) ||
  (Object.hasOwn(SHOWS, program) && SHOWS[program]?.(args) === true)

/** Whether Vecdo knows the words with which a program only shows something, and not its version alone. */
export const knowsWords = (program: string) => Object.hasOwn(SHOWS, program)
/** Whether a program shows nothing but by words that Vecdo has to know. */
export const showsSome = (program: string) => knowsWords(program) || VERSIONS.has(program)

// ---- What comes in ----

/** The programs that read what comes in when they are given no file, with how many of their first words are none. */
const TAKES: Record<string, number> = {
  ...Object.fromEntries(
    [
      ...split(
        `cat head tail wc nl tac rev paste fold expand unexpand column cut sha1sum sha224sum sha256sum sha384sum
        sha512sum shasum md5sum md5 b2sum cksum zcat gzcat xzcat bzcat zstdcat strings od hexdump sort uniq base64 gzip
        gunzip xz unxz bzip2 bunzip2 zstd unzstd tar`,
      ),
    ].map((name) => [name, 0]),
  ),
  ...{
    grep: 1,
    egrep: 1,
    fgrep: 1,
    zgrep: 1,
    rg: 1,
    sed: 1,
    awk: 1,
    gawk: 1,
    mawk: 1,
    join: 1,
    comm: 1,
    cmp: 1,
    diff: 1,
  },
}
/** Programs that read what comes in whatever they are given, or that Vecdo does not tell it of. */
const TAKES_ALL = split('tr tee read jq openssl nslookup top')
/** Programs that do more than show, and read nothing of it, but to ask a person with -i. */
const TAKES_NOTHING = split(
  `systemctl service mkdir rmdir chmod chown chgrp cp mv rm ln touch kill pkill killall reboot shutdown ufw truncate
  export unset local readonly declare typeset shift ulimit useradd usermod groupadd`,
)

/**
 * Whether a program may read what comes into its line: then the next one does not get it. Only a word that is a path for
 * sure counts as a file that it reads instead, and what Vecdo does not know counts as reading it.
 */
export function takesInput(program: string, args: readonly string[]): boolean {
  if (args.some((arg) => /^-$|^\/dev\/(stdin|fd\/0)$|^\/proc\/self\/fd\/0$|=-$|=@-$/.test(arg))) return true
  if (TAKES_ALL.has(program)) return true
  if (program === 'git') return !git(args) || args.some((arg) => /^(shortlog|cat-file|--stdin|--batch)/.test(arg))
  if (TAKES_NOTHING.has(program)) return args.some((arg) => /^-[a-zA-Z]*[iI]|^--interactive/.test(arg))
  const first = Object.hasOwn(TAKES, program) ? TAKES[program] : undefined
  if (first === undefined) return !showsWith(program, args)
  if (first > 0 && args.some((arg) => /^-[a-zA-Z]*f|^--file/.test(arg))) return true
  return !others(args).some((arg, n) => n >= first && /^(~|\.{1,2})?\/[\w.]/.test(arg))
}
