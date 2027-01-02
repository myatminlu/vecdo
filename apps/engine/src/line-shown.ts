import { startedByAwk } from './awk-code.ts'
import { type Form, form, setBy, split, type Taken, takenApart } from './line-forms.ts'
import { isPrinted, namesSetBy } from './line-leads.ts'
import { isPrinting, stands } from './plain-lines.ts'
import { type Call, SPREADS } from './shell.ts'

// Whether the words of a program show all that it starts on another computer, for line-runs.ts. That is told by a list of
// programs that are the same on every computer, and never by one of those that may start others: whoever is not on it is
// named to the reader. Those with an option or a text by which they start a program, load code or do what a file says
// stand on it with the options that do none of that, word by word (line-forms.ts). And one that writes a file may put it
// in the place of another program, so where it writes counts too, by a list of the folders in which data lies.
//
// These lists are short on purpose: what is missing on them costs a question as before, and one too many hides a script
// that nobody read. What a value turns out to be, like $1, nobody can tell here, and its reader sees that it is one. But
// where the names in a folder or what a command prints may be an option, no reader sees that either, nor what a value
// becomes that stands in code, like in a script of sed or awk.

/** Programs, and words of the shell, that start nothing and write no file, whatever their words say. */
const READS =
  split(`: [ break continue dirs echo exit false kill let popd pwd return set shift shopt sleep test times true type
  ulimit umask
  for select case
  basename cat cksum cmp comm column cut date df diff dig dirname dmesg du egrep expand fgrep file fold free grep groups
  head host hostname id iostat join jq last logger ls lsblk lscpu md5sum netstat nproc nslookup od paste pgrep ping pkill
  printenv ps pwdx readlink realpath rev seq sha1sum sha256sum sha512sum shasum stat strings sync tac tail top tr uname
  uptime ufw vmstat wc which who whoami yes zcat`)
/** Words with which a group of the shell ends: behind them stands only where its output goes. */
const CLOSES = split('} done fi esac')
/** Those that start nothing and write a file, or go into a folder, where their words say so. */
const WRITES =
  split(`cd pushd base64 chmod chown cp gunzip gzip journalctl ln lsof mkdir mktemp mv rm rmdir shuf ss tee touch tree
  truncate uniq unxz xz`)
/** Words of the shell that set variables, whose names count (line-leads.ts). */
const SETS = split('declare export getopts local mapfile printf read readarray readonly typeset unset wait')

/** A program that may start others, with the options by which it does not. */
interface Rule {
  form: Form
  /** The words that say where it writes. */
  writes?: (taken: Taken) => readonly string[]
  /** What else has to be so. */
  is?: (taken: Taken, args: readonly string[], call: Pick<Call, 'literal'>) => boolean
}

/** The values of some options, each by its letter or its whole name. */
const valuesOf = ({ options }: Taken, names: string): string[] =>
  options.flatMap(({ name, value }) => (names.split(' ').includes(name) ? [value] : []))
const has = ({ options }: Taken, names: string): boolean => options.some(({ name }) => names.split(' ').includes(name))

const RULES: ReadonlyMap<string, Rule> = new Map<string, Rule>([
  // Not --compress-program.
  [
    'sort',
    {
      form: form({
        alone: `--unique --reverse --numeric-sort --human-numeric-sort --version-sort --zero-terminated --stable
          --ignore-case`,
        valued: '--key --field-separator --output --parallel --buffer-size',
        letters: 'bcCdfghiMmnRrsuVz',
        takes: 'koStT',
      }),
      writes: (taken) => valuesOf(taken, 'o --output'),
    },
  ],
  // Not -K and --config, which read its options from a file, --engine, nor -J, by which the server names the file. What
  // -w prints may name one as well, and with an @ it comes from a file. A #1 in a name stands for a part of the address.
  [
    'curl',
    {
      form: form({
        alone: `--silent --show-error --fail --fail-with-body --location --insecure --head --include --get --compressed
          --create-dirs --ipv4 --ipv6 --http1.1 --http2 --no-progress-meter --retry-connrefused --retry-all-errors
          --remote-name --verbose --globoff`,
        valued: `--max-time --connect-timeout --retry --retry-delay --retry-max-time --resolve --request
          --data --data-raw --data-binary --data-urlencode --json --header --output --output-dir --write-out --user-agent
          --user --url --form --form-string --cookie --cookie-jar --referer --range --cacert --noproxy --upload-file`,
        letters: '01246afgGiIjklLnNOpqRsSvZ#',
        takes: 'AbcCdDeFHmoPrTuUwxXyYz',
      }),
      writes: (taken) => [
        ...valuesOf(taken, 'o c D --output --output-dir --cookie-jar'),
        // The end of its address is the name of the file.
        ...(has(taken, 'O --remote-name') ? [...taken.others, ...valuesOf(taken, '--url')] : []),
      ],
      is: (taken) =>
        !taken.options.some(({ value }) => value.includes('%output')) &&
        !valuesOf(taken, 'w --write-out').some((value) => value.startsWith('@')) &&
        !valuesOf(taken, 'o --output').some((file) => file.includes('#')),
    },
  ],
  // Not --to-command, --use-compress-program, --checkpoint-action and the like, -T, which reads options from a file, nor
  // -P, with which it writes outside its folder. A file with a computer in front of it is on that one. Without a - its
  // first word is letters of options, of which each takes one of the next words.
  [
    'tar',
    {
      form: form({
        alone: `--create --extract --get --list --gzip --gunzip --bzip2 --xz --zstd --verbose --no-same-owner
          --no-same-permissions --numeric-owner --overwrite --keep-old-files --one-file-system --totals`,
        valued: '--file --directory --exclude --exclude-from --strip-components --owner --group --mode --mtime',
        letters: 'ctxruzjJavpkmOShwloiB',
        takes: 'fCX',
      }),
      writes: (taken) => valuesOf(taken, 'f C --file --directory'),
      is: (taken, [first = '']) =>
        first.startsWith('-') && !valuesOf(taken, 'f --file').some((file) => file.split('/')[0]?.includes(':')),
    },
  ],
  // Only what its own settings on that computer say, and not where others are.
  [
    'nginx',
    {
      form: form({ letters: 'tTvVq', takes: 's' }),
      is: ({ options, others }) => options.length > 0 && others.length === 0,
    },
  ],
  // Not -H and -M, which mean another computer, nor link, edit and set-environment. A unit by its place may be any file.
  [
    'systemctl',
    {
      form: form({
        alone: `--now --no-pager --quiet --all --failed --full --plain --no-legend --user --runtime --value --no-block
          --system --wait --no-ask-password --force`,
        valued: '--type --state --property --lines --output --signal',
        letters: 'qalf',
        takes: 'tpnos',
      }),
      is: ({ others: [verb, ...units] }) =>
        verb === undefined || (OF_SYSTEMCTL.has(verb) && !units.some((unit) => unit.includes('/'))),
    },
  ],
  // After -i the copy that it keeps may lie in another folder: -i/old/* writes /old/a for a.
  [
    'sed',
    {
      form: form({
        alone: '--quiet --silent --regexp-extended --in-place --null-data --separate --unbuffered --posix --sandbox',
        valued: '--expression --in-place',
        letters: 'nErsuz',
        takes: 'el',
        ends: 'i',
      }),
      writes: (taken) =>
        has(taken, 'i --in-place')
          ? [...ofSed(taken).files, ...valuesOf(taken, 'i --in-place').filter((value) => value.includes('/'))]
          : [],
      is: (taken, _, { literal }) =>
        ofSed(taken).scripts.every((script) => stands(script, literal) && isPrinting(script)),
    },
  ],
  // Not -w, by which it writes a file, -z, which starts a program for each of these, -F and -V, which read what it looks for
  // from one, nor -m and -Z. What it shows may have a password in it, which its reader sees.
  [
    'tcpdump',
    {
      form: form({
        alone:
          '--count --immediate-mode --list-data-link-types --list-interfaces --no-promiscuous-mode --number --print',
        valued: '--buffer-size --direction --interface --snapshot-length --time-stamp-precision',
        letters: 'AbdDefhHIKlLnNOpqStuUvxX#',
        takes: 'BcijQrsTy',
      }),
    },
  ],
  // Not -f, nor another option by which it loads a text. A word like f=/srv/a sets a variable for it.
  [
    'awk',
    {
      form: form({ takes: 'Fv' }),
      writes: (taken) => [...valuesOf(taken, 'v'), ...taken.others.slice(1).filter((word) => setBy(word) !== null)],
      is: ({ others: [program = ''] }, _, { literal }) => isOwnAwk(program, literal),
    },
  ],
])

const OF_SYSTEMCTL =
  split(`start stop restart reload try-restart reload-or-restart status is-active is-enabled is-failed show
  cat enable disable reenable mask unmask daemon-reload list-units list-unit-files list-timers list-sockets
  list-dependencies list-jobs kill reset-failed`)

/** The scripts of sed, and the files that it reads: without -e its first other word is the script. */
function ofSed(taken: Taken): { scripts: readonly string[]; files: readonly string[] } {
  const scripts = valuesOf(taken, 'e --expression')
  const { others } = taken
  return scripts.length > 0 ? { scripts, files: others } : { scripts: [others[0] ?? ''], files: others.slice(1) }
}

/**
 * Whether a program of awk stands there as it is and each command that it starts stands in it (`startsInAwk`), and whether
 * it writes no file where programs may be.
 */
function isOwnAwk(program: string, literal: Call['literal']): boolean {
  if (program === '' || !stands(program, literal) || startedByAwk(program) === null) return false
  return !(program.includes('>') && program.split('"').some((text, n) => n % 2 === 1 && mayRunLater(text)))
}

/** The commands that awk gives a shell there by its own program, for one whose words show all of them (`isShown`). */
export const startsInAwk = (args: readonly string[]): readonly string[] =>
  startedByAwk(takenApart(args, form({ takes: 'Fv' }))?.others[0] ?? '') ?? []

/** Commands of docker that run nothing but a container as it was made. */
const DOCKER =
  split(`ps inspect logs images info version --version stats top port events wait diff start stop restart kill pause
  unpause rename rm rmi`)
/** Those that stand after network, volume, image and container. */
const DOCKER_PARTS = split('network volume image container')
const OF_PARTS = split('ls list connect disconnect prune')
/** Parts of docker that may start what a file there says, and the commands of them that only look. */
const DOCKER_RUNS = split('compose config context node secret service stack swarm system')
const ONLY_LOOKS = split('df events images info inspect list logs ls port ps services show top version')

function isOwnDocker([first = '', second = '', ...more]: readonly string[]): boolean {
  if (DOCKER_RUNS.has(first)) return ONLY_LOOKS.has(second)
  const [verb, rest] = DOCKER_PARTS.has(first) ? [second, more] : [first, [second, ...more]]
  // With -a or -i a container that starts gets what comes in.
  if (verb === 'start') return !rest.some((word) => word.startsWith('-'))
  return DOCKER.has(verb) || (DOCKER_PARTS.has(first) && OF_PARTS.has(verb))
}

/** Whether a program starts nothing by its words, whatever they say, though it may write a file. */
export const startsNothing = (name: string): boolean => READS.has(name) || WRITES.has(name) || CLOSES.has(name)
/** Whether it is one that reads and writes data, and may start another one by some of its options. */
export const mayStart = (name: string): boolean =>
  RULES.has(name) || SETS.has(name) || name === 'docker' || name === 'find' || name === 'trap'

/** Whether the words of a program show all that it starts. `isFed`: xargs puts other words behind them. */
export function isShown(name: string, args: readonly string[], call: Call, isFed: boolean): boolean {
  if (READS.has(name)) return true
  // With this word alone a program says which one it is, and ends.
  if (!isFed && args.length === 1 && args[0] === '--version') return true
  if (CLOSES.has(name)) return args.length === 0
  // In zsh a command may stand right behind the test after which it runs.
  if (name === '[[') return !args.slice(0, -1).includes(']]')
  if (WRITES.has(name)) return !args.some(mayRunLater)
  if (SETS.has(name)) return namesSetBy(name, args) !== null
  if (name === 'docker') return isOwnDocker(args)
  const rule = RULES.get(name)
  const taken = rule && !isFed ? takenApart(args, rule.form) : null
  if (!rule || !taken || taken.others.some(isPrinted) || args.some((word) => isSpread(word, call))) return false
  return !rule.writes?.(taken).some(mayRunLater) && rule.is?.(taken, args, call) !== false
}

/** Whether a word may become the names of files, of which the first letter of the first may be any, as with *. */
export const isSpread = (word: string, { marked }: Call): boolean => {
  const how = marked?.get(word)
  return how === null || how?.startsWith(SPREADS) === true
}

/** Folders of a computer in which data lies, so that nothing in them runs because of its place. */
const OF_DATA = split(`/srv /opt /tmp /home /root /mnt /media /data /backup /backups /dev/shm /var/www /var/log /var/tmp
  /var/backups`)
/**
 * Folders of programs, and those whose files start by themselves, wherever they lie: the hooks of a repository on a server,
 * and Library of a Mac.
 */
const RUNS_THERE = split('bin sbin hooks Library')
/** What keeps nothing of what is written there. */
const KEEPS_NOTHING = split('/dev/null /dev/stdout /dev/stderr /dev/tty')

/**
 * Whether what is written at a place may run later because it is there: in the place of a program that is known by its name,
 * or as something that starts by itself. Every folder of a computer counts as such a one but those of data, and in these
 * what is hidden, like .bashrc, and a folder of programs. So does what lies above a folder that nobody knows, and the
 * folder of a user, because ~bin is /bin.
 */
export function mayRunLater(written: string): boolean {
  const parts = written.split('=').flatMap((each) => each.split('/'))
  const isOther = (part: string) => ['.', '~'].some((sign) => part.startsWith(sign) && part !== sign)
  if (parts.some((part) => RUNS_THERE.has(part) || isOther(part))) return true
  // Also as the value of an option or a variable, like -C/usr, --directory=/usr and f=/usr/a.
  const at = written.indexOf('/')
  const before = written.slice(0, Math.max(at, 0))
  if (at < 0 || !(before === '' || before.startsWith('-') || before.endsWith('='))) return false
  const path = written.slice(at)
  const sign = path.split('').findIndex((letter) => '*?[{$`'.includes(letter))
  const start = sign < 0 ? `${path}/` : path.slice(0, sign)
  return !KEEPS_NOTHING.has(path) && ![...OF_DATA].some((folder) => start.startsWith(`${folder}/`))
}
