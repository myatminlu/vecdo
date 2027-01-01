import { beginsWritten, type Form, form, formsOf, IN_NAMES, setBy, split, takenApart } from './line-forms.ts'
import { startedBy, withoutValues } from './line-starts.ts'
import { AS_TEXT, type Call, ownWords } from './shell.ts'

// What a command of a script sets by which something else runs later than its words say, for line-runs.ts: the folders in
// which a name is looked for, a library that comes first, the program that shows a long text, or the computer whose Docker
// is meant. And a text that is kept with code in it: bash runs $( … ) also between the [ and ] of a word with which it
// only counts, as in `x='a[$(./go.sh)]'; echo $((x))`.

/** Variables of that kind, by their names and by how these begin. */
const LEADS = split(`PATH ENV SHELL HOME CDPATH FPATH ZDOTDIR PAGER MANPAGER EDITOR VISUAL BROWSER TAR_OPTIONS TAPE
  CURL_HOME SHELLOPTS BASHOPTS`)
const LEADS_BY = split(`LD_ DYLD_ BASH_ PS PROMPT DOCKER_ PYTHON PERL SYSTEMD_ AWK LESS SUDO_ XDG_ GCONV_ SSH_ OPENSSL_
  TEXTDOMAIN`)
/**
 * Those of zsh, which in bash are names like any other: the same as some in capitals, its lists of what each name runs,
 * where its own modules are, and what runs where a line has only a < file.
 */
const LEADS_IN_ZSH = split(`path fpath cdpath aliases galiases saliases functions commands module_path MODULE_PATH
  NULLCMD READNULLCMD`)
/** Those that begin like this and only say how something looks. */
const HARMLESS = split(`DOCKER_BUILDKIT PYTHONUNBUFFERED PYTHONIOENCODING PYTHONUTF8 PYTHONDONTWRITEBYTECODE
  SYSTEMD_COLORS`)
/** Where the programs of a system are. */
const PROGRAMS = split(`/bin /sbin /usr/bin /usr/sbin /usr/local/bin /usr/local/sbin /snap/bin $PATH \${PATH}`)

/** Whether a variable of this name does that with a value, `null` for one that nobody sees. */
function leads(name: string, value: string | null, isBash: boolean): boolean {
  if (HARMLESS.has(name)) return false
  if (name.endsWith('PAGER') && (value === '' || value === 'cat')) return false
  if (name === 'PATH' && value !== null) {
    const folders = value.split('"').join('').split(':')
    return !folders.every((folder) => PROGRAMS.has(folder))
  }
  return LEADS.has(name) || [...LEADS_BY].some((by) => name.startsWith(by)) || (!isBash && LEADS_IN_ZSH.has(name))
}

const DECLARES = form({ letters: 'aAfFgiIlprtux' })
const READS_LINES = form({ letters: 't', takes: 'dnOsu' })
/** Words of the shell after which the names of variables stand that they set, or that they give to other programs. */
const NAMES: ReadonlyMap<string, Form> = formsOf({
  // Not -n, which gives a variable the name of another one.
  ...{ declare: DECLARES, typeset: DECLARES, local: DECLARES },
  export: form({ letters: 'fnp' }),
  getopts: form({}),
  // Not -C, which starts a command for some of the lines.
  ...{ mapfile: READS_LINES, readarray: READS_LINES },
  printf: form({ takes: 'v' }),
  read: form({ letters: 'ers', takes: 'adinNptu' }),
  readonly: form({ letters: 'aAfp' }),
  unset: form({ letters: 'fnv' }),
  wait: form({ letters: 'fn', takes: 'p' }),
})
/** Those that set nothing by the name alone, like `export PATH`. */
const KEEPS_VALUE = split('export readonly')
/** Those of which only an option names a variable. */
const BY_OPTION = split('printf wait')

/**
 * The names of the variables that a word of the shell sets: none for every other program, and `null` where nobody can tell
 * them, by an option that Vecdo does not know or as a value or a command gives them.
 */
export function namesSetBy(program: string, args: readonly string[]): readonly string[] | null {
  if (program === 'for' || program === 'select') return args.slice(0, 1)
  // In fish it sets a variable, like `set -x PATH /tmp/bin`.
  if (program === 'set') return args
  const known = NAMES.get(program)
  if (!known) return []
  const taken = takenApart(args, known, program === 'printf')
  if (!taken) return null
  const inOptions = taken.options.flatMap(({ name, value }) => ('avp'.includes(name) && value !== '' ? [value] : []))
  const names = BY_OPTION.has(program) ? inOptions : [...inOptions, ...taken.others]
  if (!names.every(beginsWritten)) return null
  return KEEPS_VALUE.has(program) ? inOptions : names
}

/** Whether a word begins with what a command prints, so that it may be any option or name. */
export const isPrinted = (word: string): boolean => word.startsWith('$(') || word.startsWith('`')

/** Whether a text speaks of such a variable anywhere. */
export function speaksOfLead(text: string): boolean {
  const names = [...text]
    .map((letter) => (IN_NAMES.has(letter) ? letter : ' '))
    .join('')
    .split(' ')
  return names.some((name) => name !== '' && leads(name, null, true))
}

/** The variables that ${NAME=x} and ${NAME:=x} set, wherever they stand in a text. */
const setInBraces = (text: string): string[] =>
  text
    .split('${')
    .slice(1)
    .flatMap((piece) => {
      const name = nameIn(piece)
      return ['=', ':='].some((sign) => piece.startsWith(sign, name.length)) ? [name] : []
    })

/** The name with which a word begins, like PATH of PATH[0]. */
function nameIn(word: string): string {
  let end = 0
  while (IN_NAMES.has(word[end] ?? '')) end++
  return word.slice(0, end)
}

/** Words of the shell that may count with the words after them, or give them to a variable. */
const COUNTS = split(
  '[[ [ test let set for select declare typeset local export readonly read unset mapfile readarray getopts printf',
)

/** Whether a word has code in it that nothing ran yet: a $( or ` that is only text, or may be that. */
function keepsCode(word: string, { marked }: Call): boolean {
  const how = marked?.get(word)
  if (how === null) return word.includes('$(') || word.includes('`')
  return how !== undefined && (how.includes(`${AS_TEXT}$(`) || how.includes(`${AS_TEXT}\``))
}

/** The first word by which a command does that, if any. `isBash`: not another shell. */
export function leadIn(call: Call, isBash: boolean): string | undefined {
  const words = ownWords(call)
  const [program = '', ...args] = startedBy(words).words
  const isLed = (name: string) => leads(nameIn(name), null, isBash)
  const values = words.slice(0, words.length - withoutValues(words).length)
  const counted = COUNTS.has(program) ? [...values, ...args] : values
  const texts = call.expands ? [...words, call.stdin] : words
  return (
    words.find((word) => {
      const set = setBy(word)
      return set !== null && leads(set.name, set.value, isBash)
    }) ??
    namesSetBy(program, args)?.find(isLed) ??
    // ${x@P} of bash and ${(e)x} of zsh run the code that stands in the value of x.
    texts.find((text) => text.includes('@P}') || text.includes('${(') || setInBraces(text).some(isLed)) ??
    counted.find((word) => keepsCode(word, call))
  )
}
