import { putsInto } from './line-puts.ts'
import { type Call, callsIn, type Dialect } from './shell.ts'

// Lines that only look, which run at once, without a model that reads them first (line-reader.ts). It is a short list of
// what is known, compared word by word: a program, its command and each of its options have to stand on it exactly as they
// are written. There is no pattern in it on purpose, because one that fits a little too much lets through what nobody
// thought of, while a word that is not on a list only costs the seconds in which the line is read.
//
// It says nothing of a line that is not on it, and it opens no guard: which files a program may read or write the guard of
// its task decides, and what the policy finds in a line is asked as before, whatever stands here. So is what the settings
// of a repository start, like core.fsmonitor at each git status, which the policy reads in the folder where git runs.

/** The words of a list, which may stand on several lines. */
function split(words: string): ReadonlySet<string> {
  const found = new Set<string>()
  let word = ''
  for (const letter of `${words} `) {
    if (letter !== ' ' && letter !== '\n') word += letter
    else {
      if (word !== '') found.add(word)
      word = ''
    }
  }
  return found
}

/** What may stand after a program, or after a command of it, so that it only looks. */
interface Form {
  /** Whole options without a value, like --stat. */
  alone?: ReadonlySet<string>
  /** Whole options with a value, after a = or as the next word, like --format, but for one that looks like an option. */
  valued?: ReadonlySet<string>
  /** Letters that may stand alone or together after one -, like l and a in -la. */
  letters?: string
  /** Letters whose value is the rest of the word, or the next one, like n in -n5 and -n 5. */
  takes?: string
  /** -5 for a number of lines. */
  numbers?: true
  /** How many other words there may be. */
  most?: number
  /** How many words of any kind there have to be: without any, \`set\` prints all variables. */
  least?: number
  /** What each other word has to be. Without it, it only may not begin with what the shell puts in. */
  word?: (word: string) => boolean
}

/** Any word after it: none of its options writes, runs or sends anything, also one that a variable brings. */
const ANY = 'any'
type Known = typeof ANY | Form | ReadonlyMap<string, typeof ANY | Form>

const form = (parts: { [Key in keyof Form]: Key extends 'alone' | 'valued' ? string : Form[Key] }): Form => ({
  ...parts,
  alone: split(parts.alone ?? ''),
  valued: split(parts.valued ?? ''),
})
const commands = (entries: Record<string, typeof ANY | Form>): ReadonlyMap<string, typeof ANY | Form> =>
  new Map(Object.entries(entries))

/** Without $ or `, so that it is what stands there. */
const isWritten = (word: string): boolean => !word.includes('$') && !word.includes('`')
/** Which commits, branches or files git looks at: its beginning stands there, so that no value makes it an option. */
const REVISION = (word: string): boolean => !word.startsWith('$') && !word.startsWith('`')
/** One that the shell reads as a number, in which zsh and bash may run what a value has in it. */
const isAmount = (word: string): boolean => isNumber(word) || word === '$?'

/** What log, show and diff of git have in common. */
const HISTORY = {
  alone: `--oneline --stat --shortstat --numstat --name-only --name-status --cached --staged --check --quiet --cc
    --first-parent --all --no-merges --merges --graph --not --reverse --decorate --no-patch --patch --remerge-diff
    --word-diff --no-index --no-renames --binary --no-color --abbrev-commit --relative --text --minimal
    --left-right --no-prefix --full-index --topo-order --summary`,
  valued: `--format --pretty --date --since --until --after --before --grep --author --diff-filter --unified --color
    --max-count --skip --word-diff-regex --stat-width --find-renames`,
  letters: 'psmwzbiqEcgR',
  takes: 'nUSGMCLO',
  numbers: true,
  word: REVISION,
} as const

const GIT = commands({
  status: form({
    alone: '--short --branch --porcelain --ignored --long --verbose --ahead-behind --no-ahead-behind --porcelain=v2',
    valued: '--untracked-files --ignore-submodules --porcelain',
    letters: 'sbvz',
    takes: 'u',
    word: REVISION,
  }),
  log: form(HISTORY),
  show: form(HISTORY),
  diff: form(HISTORY),
  grep: form({
    alone: '--untracked --cached --name-only --count --line-number --ignore-case --and --or --not --all-match',
    valued: '--max-depth --color',
    letters: 'niElwcoFIhHvPGaqLzpW',
    takes: 'eABCf',
    word: REVISION,
  }),
  'rev-parse': form({
    alone: `--verify --show-toplevel --git-dir --git-common-dir --absolute-git-dir --is-inside-work-tree --abbrev-ref
      --symbolic-full-name --quiet --short --is-bare-repository --show-prefix`,
    valued: '--short --path-format --git-path --abbrev-ref',
    letters: 'q',
    word: REVISION,
  }),
  'ls-files': form({
    alone: `--exclude-standard --others --ignored --cached --modified --deleted --stage --directory --error-unmatch
      --unmerged --full-name`,
    letters: 'ocmdisztuv',
    word: REVISION,
  }),
  'ls-tree': form({ alone: '--name-only --long --full-tree --full-name', letters: 'rldtz', word: REVISION }),
  'merge-base': form({ alone: '--is-ancestor --all --fork-point --octopus', letters: 'a', word: REVISION }),
  'rev-list': form({
    alone: '--count --left-right --first-parent --merges --no-merges --all --not --reverse --quiet --objects',
    valued: '--max-count --since --until --author --grep',
    takes: 'n',
    numbers: true,
    word: REVISION,
  }),
  'cat-file': form({ letters: 'tesp', most: 2, word: REVISION }),
  blame: form({ alone: '--porcelain --line-porcelain', letters: 'wsef', takes: 'LMC', word: REVISION }),
  describe: form({
    alone: '--tags --always --all --dirty --long --exact-match',
    valued: '--abbrev --match',
    word: REVISION,
  }),
  shortlog: form({ letters: 'sne', word: REVISION }),
  'for-each-ref': form({ valued: '--format --sort --count --contains --merged --no-merged', word: REVISION }),
  'merge-tree': form({
    alone: '--write-tree --name-only --messages --no-messages',
    valued: '--merge-base',
    letters: 'z',
    word: REVISION,
  }),
  'show-ref': form({ alone: '--heads --tags --hash --verify --branches', letters: 'dsq', word: REVISION }),
  'check-ignore': form({ alone: '--verbose --no-index', letters: 'vqn', word: REVISION }),
  // Of these a word that is no option may make something, like the name of a new branch.
  branch: form({
    alone: '--show-current --list --all --remotes --merged --no-merged --verbose',
    valued: '--contains --no-contains --merged --no-merged --format --sort --points-at',
    letters: 'arv',
    most: 0,
  }),
  tag: form({ alone: '--list', valued: '--sort --contains --format --points-at --merged', letters: 'l', most: 0 }),
  remote: form({ letters: 'v', most: 0 }),
  // It only asks the server of the repository, by its name here and never by an address, which may name a program.
  'ls-remote': form({ alone: '--heads --tags --refs --quiet --exit-code', letters: 'htq', word: isName }),
  // Not with --prune, which forgets branches that only their name here still holds.
  fetch: form({ alone: '--quiet --all --tags --no-tags --dry-run', letters: 'q', word: isName }),
})
const LISTS = form({})
/** What docker lists of the containers and images that are here. */
const LISTED = form({
  alone: '--all --quiet --no-trunc --size',
  valued: '--filter --format --last',
  letters: 'aqsl',
  takes: 'fn',
  most: 0,
})

/** What each command of GitHub that only looks may have. None opens a browser. */
const ON_GITHUB = {
  repo: '--repo --json --jq --template',
  list: '--limit --state --author --assignee --label --search --created --user',
}
const view = (parts: { alone?: string; valued?: string; letters?: string; takes?: string } = {}): Form =>
  form({
    alone: parts.alone ?? '',
    valued: `${ON_GITHUB.repo} ${parts.valued ?? ''}`,
    letters: parts.letters ?? '',
    takes: `Rqt${parts.takes ?? ''}`,
    word: isWritten,
  })
const GITHUB = commands({
  'pr view': view({ alone: '--comments', letters: 'c' }),
  'pr list': view({ valued: `${ON_GITHUB.list} --head --base`, takes: 'LsHBAS' }),
  'pr checks': view({ alone: '--watch --required --fail-fast', valued: '--interval', takes: 'i' }),
  'pr diff': view({ alone: '--name-only --patch', valued: '--color' }),
  'run view': view({
    alone: '--log --log-failed --exit-status --verbose',
    valued: '--job --attempt',
    letters: 'v',
    takes: 'ja',
  }),
  'run list': view({
    alone: '--all',
    valued: `${ON_GITHUB.list} --branch --workflow --commit --status --event`,
    takes: 'Lbwcseu',
  }),
  'run watch': view({ alone: '--exit-status --compact', valued: '--interval', takes: 'i' }),
  'issue view': view({ alone: '--comments', letters: 'c' }),
  'issue list': view({ valued: ON_GITHUB.list, takes: 'LsAalS' }),
  'release view': view(),
  'release list': view({ alone: '--exclude-drafts --exclude-pre-releases', valued: '--limit --order', takes: 'LO' }),
  'repo view': view({ valued: '--branch', takes: 'b' }),
  'workflow list': view({ alone: '--all', valued: '--limit', letters: 'a', takes: 'L' }),
  // Only a GET: each option that sends a field, a body or another method is not here.
  api: form({
    alone: '--paginate --slurp --include --silent',
    valued: '--jq --template --cache',
    letters: 'i',
    takes: 'qt',
    most: 1,
    word: isWritten,
  }),
})

/** Programs that print what is in the files that they are given, so which files these are counts, see `keepsSecrets`. */
const SHOWS = split('cd cat head tail cut tr nl tac rev fold cmp comm diff grep egrep fgrep sed awk sort uniq git')
/** Of these the first word that is no option is what they look for or do, and no file. */
const PATTERN_FIRST = split('grep egrep fgrep sed awk')

const PROGRAMS: ReadonlyMap<string, Known> = new Map<string, Known>([
  ...Array.from(
    split(`cat head tail wc cut tr nl tac rev fold basename dirname realpath readlink stat du df pwd ls uptime which
      whoami id uname sw_vers nproc echo seq cmp comm diff shasum sha256sum md5 cksum sleep pgrep vm_stat
      grep egrep fgrep true false : cd wait type`),
    (program): [string, Known] => [program, ANY],
  ),
  ...Array.from(split('exit return break continue shift'), (program): [string, Known] => [
    program,
    { most: 1, word: isAmount },
  ]),
  // Without -j a word that is no + sets the clock.
  ['date', form({ letters: 'uRn', takes: 'vrI', most: 1, word: (word) => word.startsWith('+') })],
  ['sort', form({ alone: '--unique --reverse', letters: 'bdfghiMnRrVcCsuz', takes: 'kt', word: REVISION })],
  ['uniq', form({ alone: '--count', letters: 'cdiu', takes: 'fsw', most: 1, word: isWritten })],
  ['set', form({ letters: 'euxo', least: 1, word: (word) => word === 'pipefail' })],
  ['read', form({ letters: 'r', takes: 'dnt', word: isOwnName })],
  ['git', GIT],
  ['gh', GITHUB],
  ['docker', commands({ ps: LISTED, images: LISTED })],
  ['pmset', commands({ '-g': form({ word: isName }) })],
  ['sysctl', form({ letters: 'na', least: 1, word: (word) => isWritten(word) && !word.includes('=') })],
  // Not -D, which writes a file of what it found.
  ['lsof', form({ letters: 'nPtabl', takes: 'ispcudF', word: isWritten })],
])

/** The words of sh around commands, which run nothing themselves. */
const SYNTAX = split('done fi esac }')

/** Letters, digits and what stands between them in a plain name, like origin, main or fix/cart-2. */
function isName(word: string): boolean {
  if (word === '' || word.startsWith('-')) return false
  for (const letter of word) if (!NAMES.has(letter)) return false
  return true
}
const IN_NAMES = new Set('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_')
const NAMES = new Set([...IN_NAMES, '-', '.', '/'])

/** Names of variables that no program and no shell reads, as agents call values of their own: also one letter alone. */
const OWN_NAMES = split('file line name dir id sha pr port ref pid url br ms at out')
function isOwnName(name: string): boolean {
  return (name.length === 1 && isName(name) && !isNumber(name)) || OWN_NAMES.has(name)
}

/** Whether each word after a program is one that its form knows. */
function fits(args: readonly string[], known: typeof ANY | Form): boolean {
  if (known === ANY) return true
  const {
    alone,
    valued,
    letters = '',
    takes = '',
    numbers,
    most = Number.POSITIVE_INFINITY,
    least = 0,
    word: is = REVISION,
  } = known
  if (args.length < least) return false
  let others = 0
  let options = true
  /**
   * The value of an option, when it is the next word. One that looks like an option is judged as one: some take a value
   * only behind a =, so that in git diff -M --output=x the last word is an option of its own. So may be a variable.
   */
  const isValue = (word = '') => word === '-' || (!word.startsWith('-') && REVISION(word))
  for (let n = 0; n < args.length; n++) {
    const word = args[n] ?? ''
    if (!options || word === '-' || !word.startsWith('-')) {
      others++
      if (others > most || (options && !is(word))) return false
      continue
    }
    if (word === '--') {
      options = false
      continue
    }
    if (word.startsWith('--')) {
      const at = word.indexOf('=')
      const name = at < 0 ? word : word.slice(0, at)
      if (at < 0 && alone?.has(name)) continue
      if (!valued?.has(name)) return false
      if (at < 0 && isValue(args[n + 1])) n++
      continue
    }
    if (numbers && isNumber(word.slice(1))) continue
    // -la, or -n5, or -qn 5.
    const short = word.slice(1)
    let at = 0
    while (at < short.length && letters.includes(short[at] ?? '')) at++
    if (at === short.length) continue
    if (!takes.includes(short[at] ?? '')) return false
    if (at === short.length - 1 && isValue(args[n + 1])) n++
  }
  return true
}

const isNumber = (text: string): boolean => text !== '' && [...text].every((letter) => letter >= '0' && letter <= '9')

/** Whether what it reads with < is a file, and no address, which /dev/tcp/… of bash is. */
const readsFiles = ({ inputs = [] }: Call): boolean =>
  inputs.every((path) => (path === '/dev/null' || !path.startsWith('/dev/')) && !keepsSecrets(path))

/** Whether what a line writes goes nowhere, or into a file for itself in a temporary folder. */
function writesNowhere({ outputs = [] }: Call): boolean {
  return outputs.every(
    (path) =>
      path === '/dev/null' ||
      path === '/dev/stderr' ||
      path === '/dev/stdout' ||
      (TEMPORARY.some((folder) => path.startsWith(folder)) && isWritten(path.slice(1)) && !path.includes('..')),
  )
}
const TEMPORARY = ['/tmp/', '/private/tmp/', '$TMPDIR/']

/** A value that the line gives a name of its own, like n=5. */
const isOwnValue = (word: string): boolean => {
  const at = word.indexOf('=')
  return at > 0 && isOwnName(word.slice(0, at))
}

/** The words of a command without the files of < and >, which stand among them too. */
function wordsOf({ words, inputs = [], outputs = [] }: Call): string[] {
  const files = [...inputs, ...outputs]
  return words.filter((word) => {
    const at = files.indexOf(word)
    if (at >= 0) files.splice(at, 1)
    return at < 0
  })
}

/** What the variables of the user and of the system lead to, as a word in their place. */
const FOLDERS: Values = new Map([
  ['HOME', new Set(['~'])],
  ['TMPDIR', new Set(['/tmp'])],
  ['PWD', new Set(['.'])],
])
/** All that the variables of a line may be. */
type Values = ReadonlyMap<string, ReadonlySet<string>>

/**
 * What each variable of a line may be: all values that the line gives it, like a and b in for f in a b. Not those whose
 * value nobody sees there, like of $(…) and read, or whose value begins with what the shell looks for.
 */
function valuesOf(calls: readonly Call[]): Values {
  const values = new Map<string, Set<string>>()
  for (const [name, all] of FOLDERS) values.set(name, new Set(all))
  const hidden = new Set<string>()
  let size = -1
  const give = (name: string, word: string) => {
    const all = isWritten(word) ? [word] : (spellings([word], values)?.map(([one = '']) => one) ?? ['$'])
    const known = values.get(name) ?? new Set()
    for (const value of all) {
      const isLong = value.length > LONGEST_VALUE
      if (isLong || !isWritten(value) || ['*', '?', '['].some((sign) => value.startsWith(sign))) hidden.add(name)
      if (!isLong) known.add(value)
    }
    values.set(name, known)
  }
  // Once more while it finds others, because in a loop a value may come from one that is given further down. One that
  // makes itself longer each time never ends.
  const count = () => [...values.values()].reduce((sum, all) => sum + all.size, 0)
  for (let turns = 0; size !== count(); turns++) {
    size = count()
    if (turns > MOST_TURNS) return FOLDERS
    for (const call of calls) {
      const [program = '', ...args] = wordsOf(call)
      const [name = '', , ...each] = args
      if (program === 'read') for (const word of args) hidden.add(word)
      else if (program === 'for' || program === 'select')
        for (const word of args[1] === 'in' ? each : ['$']) give(name, word)
      else if (isOwnValue(program)) {
        const at = program.indexOf('=')
        give(program.slice(0, at), call.literal?.get(program) === true ? '$' : program.slice(at + 1))
      }
    }
  }
  for (const name of hidden) values.delete(name)
  return values
}

/** All that words may be with the values of their variables: null for more than anybody would write. */
function spellings(words: readonly string[], values: Values): string[][] | null {
  const names = new Set(words.flatMap(namesIn).filter((name) => values.has(name)))
  let all: ReadonlyMap<string, string>[] = [new Map()]
  for (const name of names) {
    all = all.flatMap((given) => [...(values.get(name) ?? [])].map((value) => new Map([...given, [name, value]])))
    if (all.length > MOST_SPELLINGS) return null
  }
  return all.map((given) => words.map((word) => filled(word, given)))
}
const MOST_SPELLINGS = 60
const MOST_TURNS = 4
const LONGEST_VALUE = 2_000

/** The variables that a word names, like f of $f.ts and ${f}, and what stands before, between and after them. */
function partsOf(word: string): { text: string; name: string | null }[] {
  const parts: { text: string; name: string | null }[] = []
  let text = ''
  for (let at = 0; at < word.length; ) {
    const from = word[at + 1] === '{' ? at + 2 : at + 1
    let end = from
    while (word[at] === '$' && IN_NAMES.has(word[end] ?? '')) end++
    const isOne = end > from && (from === at + 1 || word[end] === '}')
    if (!isOne) {
      text += word[at++]
      continue
    }
    if (text !== '') parts.push({ text, name: null })
    text = ''
    const stop = from === at + 1 ? end : end + 1
    parts.push({ text: word.slice(at, stop), name: word.slice(from, end) })
    at = stop
  }
  return text === '' ? parts : [...parts, { text, name: null }]
}
const namesIn = (word: string): string[] => partsOf(word).flatMap(({ name }) => (name === null ? [] : [name]))
const filled = (word: string, given: ReadonlyMap<string, string>): string =>
  partsOf(word)
    .map(({ text, name }) => (name === null ? text : (given.get(name) ?? text)))
    .join('')

/** Which counts as text of a word also where it stands in "…", see `Call.literal`. */
const HOME = new Map([['HOME', '~']])

/** A command as each value of its variables makes it, so that what it does with them stands in its words. */
function asFilled(call: Call, values: Values): Call[] | null {
  const own = (word: string) => call.literal?.get(word) !== true
  const files = [...(call.inputs ?? []), ...(call.outputs ?? [])]
  const those = [...call.words, ...files]
  return (
    spellings(those.filter(own), values)?.map((spelled) => {
      let next = 0
      const all = those.map((word) => (own(word) ? (spelled[next++] ?? word) : filled(word, HOME)))
      const from = call.words.length
      const to = from + (call.inputs?.length ?? 0)
      return { ...call, words: all.slice(0, from), inputs: all.slice(from, to), outputs: all.slice(to) }
    }) ?? null
  )
}

/** Whether one command only looks. `into` are the words of the commands into which the shell may put others. */
function looks(call: Call, into: ReadonlySet<string>): boolean {
  if (!writesNowhere(call) || !readsFiles(call)) return false
  const words = wordsOf(call)
  let first = 0
  while (first < words.length && isOwnValue(words[first] ?? '')) first++
  // A value alone is for the line itself. Before a program it would be for that one, which may read it.
  if (first === words.length) return !words.some(keepsSecrets)
  if (first > 0) return false
  const [program = '', ...args] = words
  if (SYNTAX.has(program)) return true
  if (words.some(namesSecret)) return false
  if (program === 'for' || program === 'select') return isOwnName(args[0] ?? '') && !args.some(keepsSecrets)
  if (program === 'case') return !args.some(keepsSecrets)
  if (SHOWS.has(program)) {
    const shown = filesOf(program, args)
    // Nor one by a name that nobody sees, like of $(ls -a): it may be the one with the passwords.
    if (shown.some((word) => !isWritten(word) || keepsSecrets(word) || mayFindSecrets(word))) return false
  }
  if (program === '[[') return compares(args)
  const known = PROGRAMS.get(program)
  if (known === ANY) return true
  // The words of all others count, so each has to stand there.
  if (into.has(program)) return false
  if (program === 'test' || program === '[') return compares(args) && isTest(args)
  if (program === 'ps') return listsProcesses(args)
  if (program === 'sed') return sedPrints(args, call.literal)
  if (program === 'find') return findPrints(args)
  if (program === 'awk') return awkPrints(args, call.literal)
  if (program === 'printf') return printsText(args)
  if (program === 'curl') return getsHere(args)
  if (known === undefined) return false
  if (!(known instanceof Map)) return fits(args, known as Form)
  let rest = args
  if (program === 'git') {
    while (rest[0] === '-C' || rest[0] === '--no-pager' || rest[0] === '--no-optional-locks')
      rest = rest.slice(rest[0] === '-C' ? 2 : 1)
    const of = known.get(rest[0] ?? '')
    return of ? fits(rest.slice(1), of) : listsOnly(rest)
  }
  // jq of gh shows the variables of the program with env, and the key of gh is one of them.
  if (program === 'gh' && args.some((word) => word.toLowerCase().includes('env'))) return false
  // Also a file of a repository, by its address there.
  if (program === 'gh' && rest[0] === 'api' && args.some((word) => word.includes('/') && keepsSecrets(word)))
    return false
  const two = known.get(rest.slice(0, 2).join(' '))
  if (two) return fits(rest.slice(2), two)
  const one = known.get(rest[0] ?? '')
  return one !== undefined && rest[1] !== 'graphql' && fits(rest.slice(1), one)
}

/** curl that only gets a page of this computer. One elsewhere may start something as soon as it is opened. */
function getsHere(args: readonly string[]): boolean {
  const others: string[] = []
  for (let n = 0; n < args.length; n++) {
    const word = args[n] ?? ''
    // -o and -w, also after letters without a value, like in -so.
    const letters = word.startsWith('--') || !word.startsWith('-') ? '' : word.slice(1)
    const last = letters.at(-1) ?? ''
    if (last !== 'o' && last !== 'w') others.push(word)
    else {
      if (letters.length > 1) others.push(`-${letters.slice(0, -1)}`)
      const value = args[++n] ?? ''
      // It may write what it says into a file, or say what is in one.
      if (last === 'o' ? value !== '/dev/null' : value.startsWith('@') || value.includes('%output')) return false
      if (!isWritten(value)) return false
    }
  }
  return fits(others, CURL)
}
const CURL = form({
  alone: '--silent --show-error --fail --location --head --compressed --include',
  valued: '--max-time --connect-timeout --retry',
  letters: 'sSfLIi',
  takes: 'm',
  word: isHere,
})

/** An address of this computer: in http://localhost:80@example.com the first words are only the name of a user. */
function isHere(word: string): boolean {
  const address = word.startsWith('http://') ? word.slice('http://'.length) : word
  const name = ['localhost', '127.0.0.1'].find((host) => address.startsWith(`${host}:`))
  if (name === undefined || !isWritten(word)) return false
  let at = name.length + 1
  while (isNumber(address[at] ?? '')) at++
  return at > name.length + 1 && (at === address.length || address[at] === '/')
}

/** printf that puts text into text. A number in it zsh works out, and may run what a value has in it. */
function printsText([format = '', ...args]: readonly string[]): boolean {
  if (format.startsWith('-') || !isWritten(format)) return false
  if (args.every((word) => isWritten(word) && !word.includes('['))) return true
  for (let at = format.indexOf('%'); at >= 0; at = format.indexOf('%', at + 1)) {
    at++
    while ('-+ #0123456789.'.includes(format[at] ?? '.')) if (at++ >= format.length) return false
    if (!'sbqc%'.includes(format[at] ?? '')) return false
  }
  return true
}

const mayShow = ({ words, inputs = [] }: Call): boolean => inputs.length > 0 || SHOWS.has(words[0] ?? '')
/** Whether a command prints a file that may keep a secret, by its name. */
function showsSecrets(call: Call): boolean {
  const [program = '', ...args] = wordsOf(call)
  return (call.inputs ?? []).some(keepsSecrets) || (SHOWS.has(program) && filesOf(program, args).some(keepsSecrets))
}

/** What a program that prints files is given besides its options, without the text that it looks for. */
function filesOf(program: string, args: readonly string[]): readonly string[] {
  if (!PATTERN_FIRST.has(program)) return args
  const first = args.findIndex((arg) => !arg.startsWith('-'))
  // With -r a whole home folder would be read, also what keeps secrets in it.
  return args.filter((_, n) => n !== first).map((word) => (HOMES.has(word) ? '~/.' : word))
}
const HOMES = split('~ ~/ $HOME $HOME/ / /Users /Users/')

/** Hidden files and folders that agents read all day and that keep no secrets. Any other may. */
const HIDDEN = split(`.context .data .git .github .gitignore .gitattributes .gitmodules .dockerignore .prettierignore
  .prettierrc .prettierrc.json .eslintrc .eslintrc.json .eslintrc.js .editorconfig .nvmrc .node-version .next .next-e2e
  .pnpm .bin .build .turbo .vite .expo .maestro .venv .cache .DS_Store .env.example .env.sample .env.template
  .env.development.example .env.local.example .env.production.example .tmp .test .jobs .state .work .vscode .husky
  .changeset .storybook .swiftpm .dart_tool .fvmrc .python-version .tool-versions .pnpmfile.cjs .mjs .js .ts .json .md`)
/** What the name of a file or a folder has in it that may keep a secret. */
const KEEPS =
  split(`secret credential passphrase apikey api_key api-key private_key private-key privatekey id_rsa id_dsa
  id_ecdsa id_ed25519 keystore keychain netrc npmrc pypirc kubeconfig service-account serviceaccount adminsdk .key .pem
  engine.json data.db turn-keys device-keys`)
/** The same of a file that is no code: a page for passwords is called so too. */
const KEEPS_AS_DATA = split('token passw cookie wallet vault shadow')
const CODE = split(
  '.ts .tsx .js .jsx .mjs .cjs .css .scss .dart .kt .swift .java .py .go .rs .rb .php .vue .svelte .html',
)
const KEEPS_BY_END = split('.p12 .p8 .pfx .jks .kdbx .gpg .asc .tfstate .tfvars .ovpn')
/** Whole names, like those of the logins of programs. */
const KEEPS_BY_NAME = split('auth.json hosts.yml logins.json key4.db key')
/** The variables of a program, as code names them. */
const VARIABLES = split('process.env import.meta.env bun.env deno.env')

const some = (words: ReadonlySet<string>, is: (word: string) => boolean): boolean => [...words].some(is)

/** Whether a word may name a file that keeps passwords or keys: by its parts, and never by where it leads. */
function keepsSecrets(word: string): boolean {
  let part = ''
  for (const letter of `${word}/`) {
    if (!' /:=,\'"()'.includes(letter)) {
      part += letter
      continue
    }
    if (partKeeps(part)) return true
    part = ''
  }
  // The name of the file itself, whose ending tells code from what it is read as.
  const file = part === '' ? (word.split('/').at(-1) ?? '').toLowerCase() : ''
  if (some(KEEPS_AS_DATA, (each) => file.includes(each)) && !some(CODE, (end) => file.endsWith(end))) return true
  return word === '~/.'
}

function partKeeps(written: string): boolean {
  const part = written.toLowerCase()
  // A hidden name that nobody knows, and one that the shell looks for, like .s*h. Not ..HEAD, between two commits.
  if (part.length > 1 && part.startsWith('.') && !part.startsWith('..') && !HIDDEN.has(written)) return true
  // Also prod.env and api.env.local.
  if (part.includes('.env') && !HIDDEN.has(written) && !VARIABLES.has(part)) return true
  if (KEEPS_BY_NAME.has(part)) return true
  return some(KEEPS, (each) => part.includes(each)) || some(KEEPS_BY_END, (end) => part.endsWith(end))
}

/** Whether the shell looks for the files of a word, and may find one that keeps secrets: not by *.ts. */
function mayFindSecrets(word: string): boolean {
  if (!['*', '?', '['].some((sign) => word.includes(sign))) return false
  return !some(CODE, (end) => word.endsWith(end)) && !['.md', '.txt', '.log'].some((end) => word.endsWith(end))
}

/** What the name of a variable has in it that may be a secret, like $GH_TOKEN. */
const SECRETS = ['token', 'secret', 'passw', 'pwd', 'key', 'cred', 'auth', 'cookie', 'session']

/** Whether the shell puts a variable into a word that may be a secret by its name. */
function namesSecret(word: string): boolean {
  for (let at = word.indexOf('$'); at >= 0; at = word.indexOf('$', at + 1)) {
    let end = word[at + 1] === '{' ? at + 2 : at + 1
    const from = end
    while (end < word.length && NAMES.has(word[end] ?? '') && !'-./'.includes(word[end] ?? '')) end++
    const name = word.slice(from, end).toLowerCase()
    if (name !== 'pwd' && name !== 'oldpwd' && SECRETS.some((part) => name.includes(part))) return true
  }
  return false
}

/** Whether a comparison only compares. In a[$(…)] the shell runs a command, and so may a number that it works out. */
function compares(args: readonly string[]): boolean {
  if (args.some((word) => word.includes('[') && (word.includes('$') || word.includes('`')))) return false
  if (args.some((word) => NUMBERS.has(word)) && !args.every((word) => isWritten(word) || isAmount(word))) return false
  return !args.includes('-v') && !args.includes('-R')
}
/** The signs by which [[ compares numbers, and [ only what is a number already. */
const NUMBERS = split('-eq -ne -lt -le -gt -ge')

/** Whether test and [ have as many words as make clear which of them is the sign, so that no value is taken for -v. */
function isTest(args: readonly string[]): boolean {
  let words = args.at(-1) === ']' ? args.slice(0, -1) : args
  if (words[0] === '!') words = words.slice(1)
  if (words.every(isWritten)) return true
  if (words.length === 1) return true
  if (words.length === 2) return isWritten(words[0] ?? '$')
  return words.length === 3 && SIGNS.has(words[1] ?? '')
}
const SIGNS = split('= == != -eq -ne -lt -le -gt -ge -nt -ot -ef')

/** ps that lists programs without the variables that they were started with, which its letters e and E would show. */
function listsProcesses(args: readonly string[]): boolean {
  for (let n = 0; n < args.length; n++) {
    const word = args[n] ?? ''
    const letters = word.startsWith('-') ? word.slice(1) : word
    if (n > 0 && !word.startsWith('-') && !isNumber(word)) return false
    if (letters.includes('E') || (letters.includes('e') && !word.startsWith('-'))) return false
    const last = letters.at(-1) ?? ''
    // The value of -o, -p, -u and the like is the next word.
    if (!isNumber(word) && 'opugtUG'.includes(last)) n++
  }
  return true
}

/** What git lists with two words, like git stash list. */
const listsOnly = ([command = '', what = '', ...rest]: readonly string[]): boolean =>
  (command === 'stash' || command === 'worktree') && what === 'list' && fits(rest, LISTS)

/** Whether a script stands in the line as it is, and no variable puts something into it: $p is also the last line of sed. */
const stands = (script: string, literal: Call['literal']): boolean => isWritten(script) || literal?.get(script) === true

/** sed that prints lines, or puts a text in the place of another one in what it prints, and writes no file. */
function sedPrints(args: readonly string[], literal: Call['literal']): boolean {
  const scripts: string[] = []
  const others: string[] = []
  for (let n = 0; n < args.length; n++) {
    const word = args[n] ?? ''
    if (word === '-n' || word === '-E' || word === '-r' || word === '-nE' || word === '-En') continue
    if (word === '-e' || word === '-ne') scripts.push(args[++n] ?? '')
    else if (word.startsWith('-')) return false
    else others.push(word)
  }
  if (scripts.length === 0) scripts.push(others.shift() ?? '')
  return scripts.every((script) => stands(script, literal) && isPrinting(script)) && others.every(REVISION)
}

/** A script of sed with only lines to print, to leave out, or with a text put in the place of another. */
function isPrinting(script: string): boolean {
  let at = 0
  const letter = () => script[at] ?? ''
  const skip = (those: string) => {
    while (at < script.length && those.includes(letter())) at++
  }
  /**
   * Past the text up to the next of its marks, which a \ before it does not end. Whether one in [ … ] ends it, each sed
   * says in its own way, so what stands after it could be a command: such a script is not on the list.
   */
  const past = (mark: string): boolean => {
    let set = false
    while (at < script.length) {
      if (letter() === '\\') at += 2
      else if (letter() === mark) {
        at++
        return !set
      } else if (letter() === '[') {
        set = true
        at++
      } else if (letter() === ']') {
        set = false
        at++
      } else at++
    }
    return false
  }
  if (script === '' || script.includes('`')) return false
  for (;;) {
    skip(' ;\n')
    if (at >= script.length) return true
    // Which lines: 5 or 5,10 or $ or /text/ or a value of the line itself, like 1,$n p.
    for (let ends = 0; ends < 2; ends++) {
      if (letter() === '/') {
        at++
        if (!past('/')) return false
        skip('I')
      } else skip('0123456789$+~')
      skip(' ')
      if (letter() !== ',') break
      at++
      skip(' ')
    }
    skip(' !')
    const command = letter()
    at++
    if (command === 'p' || command === 'd' || command === '=' || command === 'q') continue
    if (command !== 's') return false
    const mark = letter()
    at++
    if (mark === '' || mark === '\\' || mark === '\n' || !past(mark) || !past(mark)) return false
    skip('gpIi0123456789')
    if (at < script.length && !' ;\n'.includes(letter())) return false
  }
}

const FIND_ALONE = split(
  '-print -print0 -prune -o -or -a -and -not ! ( ) -empty -L -H -P -xdev -quit -true -false -depth -ls',
)
const FIND_VALUED = split(`-name -iname -path -ipath -wholename -type -maxdepth -mindepth -size -newer -newermt -mtime
  -mmin -ctime -cmin -atime -perm -user -regex -iregex`)

/** find that only lists: what it may run or delete is not on the list of its words. */
function findPrints(args: readonly string[]): boolean {
  for (let n = 0; n < args.length; n++) {
    const word = args[n] ?? ''
    if (FIND_VALUED.has(word)) n++
    else if (!FIND_ALONE.has(word) && (word.startsWith('-') || !REVISION(word))) return false
  }
  return true
}

/** awk whose program has nothing by which it runs a command, or writes or reads a file of its own choice. */
function awkPrints(args: readonly string[], literal: Call['literal']): boolean {
  let program: string | null = null
  for (let n = 0; n < args.length; n++) {
    const word = args[n] ?? ''
    if (program !== null) {
      if (!REVISION(word)) return false
    } else if (word === '-F' || word === '-v') n++
    else if (word.startsWith('-F') || word.startsWith('-v')) continue
    else if (word.startsWith('-')) return false
    else program = word
  }
  return program !== null && stands(program, literal) && !AWK_DOES.some((sign) => program.includes(sign))
}
const AWK_DOES = ['|', '>', '<', '`', '@', 'system', 'getline', 'close', 'ENVIRON', 'PROCINFO', 'include', 'load']

/** Whether a whole line only looks: every command of it, also those in $( … ), is on the list. */
export function onlyLooks(line: string, dialect: Dialect = 'sh'): boolean {
  if (dialect !== 'sh') return false
  try {
    const calls = callsIn(line, dialect)
    const values = valuesOf(calls)
    const plain = [...values].filter(([, all]) => [...all].every((value) => value === '~' || isName(value)))
    const into = putsInto(line, new Set(plain.map(([name]) => name)))
    if (into === null || calls.length === 0) return false
    // A variable that the line sets only later is empty before that, which may make another name of a file.
    const before = new Map([...values].map(([name, all]) => [name, FOLDERS.has(name) ? all : new Set(['', ...all])]))
    if (calls.some((call) => mayShow(call) && asFilled(call, before)?.some(showsSecrets) !== false)) return false
    return calls.every((call) => asFilled(call, values)?.every((one) => looks(one, into)) === true)
  } catch {
    return false // it cannot be taken apart
  }
}
