import { type Form, form, formsOf, setBy, takenApart } from './line-forms.ts'
import { type Call, ownWords, programOf, SPLITS, SPREADS } from './shell.ts'
import { behindPerl } from './shell-words.ts'

// What a command starts in the end, like docker in `sudo -u nginx timeout 5 docker ps`. Some programs start the one that
// stands after their options, and the value of an option may be called like a program too: kill in `timeout -s kill 5
// ./go.sh`. So which word belongs to which option is told by the options that each of them has, and never by how a word
// looks. One with an option that does not stand here counts as the program itself, because nobody can tell what it starts.

const TIMEOUT = form({
  alone: '--preserve-status --foreground --verbose',
  valued: '--signal --kill-after',
  letters: 'vfp',
  takes: 'sk',
})
const LOCKF = form({ letters: 'knsw', takes: 't' })
/** These have a word of their own before the program: how long it may take, or the file that is locked. */
const HAS_OWN: ReadonlySet<Form> = new Set([TIMEOUT, LOCKF])

/** Programs, and words of the shell, that start the command after them, with the options that they may have before it. */
const STARTERS: ReadonlyMap<string, Form> = formsOf({
  // As in `time { ls; }`, which comes as one command.
  '{': form({}),
  arch: form({ alone: '-arm64 -arm64e -x86_64 -x86_64h -i386 -32 -64', valued: '-arch', letters: 'c', takes: 'de' }),
  builtin: form({}),
  caffeinate: form({ letters: 'dimsu', takes: 'tw' }),
  command: form({ letters: 'pvV' }),
  doas: form({ letters: 'n', takes: 'u' }),
  // Not -S, by which one word is a whole command, nor -P, which says where the program is looked for.
  env: form({ alone: '--ignore-environment --null --debug', valued: '--unset --chdir', letters: 'i0v', takes: 'uC' }),
  exec: form({ letters: 'cl', takes: 'a' }),
  ionice: form({ alone: '--ignore', valued: '--class --classdata', letters: 't', takes: 'cn' }),
  lockf: LOCKF,
  nice: form({ valued: '--adjustment', takes: 'n', numbers: true }),
  nohup: form({}),
  // Not -m and the like, with which the files are those of a container, nor -a, which has all of it.
  nsenter: form({ alone: '--net --ipc --uts', valued: '--target', letters: 'niu', takes: 't' }),
  'sandbox-exec': form({ takes: 'Dfnp' }),
  stdbuf: form({ valued: '--input --output --error', takes: 'ioe' }),
  // Not -i, -s and -e, which start a shell and an editor, -A and -R, which name a program and a folder of programs, -h,
  // which names another computer, and -S, which reads the first line of what comes in.
  sudo: form({
    alone: `--preserve-env --set-home --non-interactive --background --reset-timestamp --remove-timestamp --bell
      --preserve-groups`,
    valued: '--user --group --prompt --close-from --chdir --command-timeout --preserve-env',
    letters: 'EHnbkKBP',
    takes: 'ugpCDT',
  }),
  // Not -p, which names a program that runs already.
  taskpolicy: form({ letters: 'bBas', takes: 'cdgjlmSt' }),
  time: form({
    alone: '--portability --verbose --append',
    valued: '--format --output',
    letters: 'pvalhq',
    takes: 'fo',
  }),
  timeout: TIMEOUT,
  // Not --process-slot-var, which sets a variable for the program.
  xargs: form({
    alone: `--null --no-run-if-empty --verbose --interactive --exit --show-limits --open-tty --replace --max-lines --eof`,
    valued: `--arg-file --delimiter --max-args --max-procs --max-chars --replace --max-lines --eof`,
    letters: '0rtpxo',
    takes: 'aEILnPsd',
    ends: 'ile',
  }),
})
/** After the options of these may stand variables for the program. */
const GIVES = new Set(['env', 'sudo'])
/** The options by which these start it in another folder. */
const LEADS = new Map([
  ['env', new Set(['C', '--chdir'])],
  ['sudo', new Set(['D', '--chdir'])],
])

/** Whether a program starts the command after it, by its name. */
export const isStarter = (program: string): boolean => STARTERS.has(programOf(program))

export interface Started {
  /** The words of what runs in the end, from its name on: none where nothing does, as after `env` alone. */
  words: readonly string[]
  /** The words before that, from the first program on. */
  before: readonly string[]
  /** What starts it, each as it stands there, like sudo: one at a place of its own may be another program. */
  by: readonly string[]
  /** What xargs puts other words in the place of, like {}. */
  fills: readonly string[]
  /** The values of the options of what starts it, like the folder in which it runs. */
  values: readonly string[]
  /** That folder alone, where one of them names it. */
  folders: readonly string[]
}

/** What a command starts in the end, whatever that is. */
export function startedBy(all: readonly string[]): Started {
  const by: string[] = []
  const fills: string[] = []
  const values: string[] = []
  const folders: string[] = []
  const from = withoutValues(all)
  const started = (words: readonly string[], end = words): Started => ({
    ...{ words, before: from.slice(0, from.length - end.length) },
    ...{ by, fills, values, folders },
  })
  let words = from
  for (;;) {
    const [program = '', ...args] = words
    const name = programOf(program)
    const behind = behindPerl(words)
    // One word alone it gives a shell, as a line.
    if (behind > 0 && behind < words.length - 1) {
      by.push(program)
      words = words.slice(behind)
      continue
    }
    const known = STARTERS.get(name)
    const taken = known ? takenApart(args, known, true) : null
    if (!taken) return started(words)
    by.push(program)
    for (const { name: option, value } of taken.options) {
      // `command -v docker` only asks where it is.
      if (name === 'command' && option.toLowerCase() === 'v') return started([], words)
      values.push(value)
      if (LEADS.get(name)?.has(option)) folders.push(value)
      if (name !== 'xargs') continue
      if (option === 'I') fills.push(value)
      if (option === 'i' || option === '--replace') fills.push(value || '{}')
    }
    const rest = known && HAS_OWN.has(known) ? taken.others.slice(1) : taken.others
    words = GIVES.has(name) ? withoutValues(rest) : rest
  }
}

const known = new WeakMap<Call, Started>()

/** The same of a command of a line, kept with it: whoever follows a long line asks for each of them many times. */
export function startedIn(call: Call): Started {
  const before = known.get(call)
  if (before) return before
  const started = startedBy(ownWords(call))
  known.set(call, started)
  return started
}

/**
 * Whether one of some words may become several, so that what stands after it is another word than it looks: a value
 * outside quotes, like the $T of `timeout $T ls` with "5 ./go.sh" in it, the names of files, and a list like "$@".
 */
export const mayBecomeMore = (
  words: readonly string[],
  { marked, literal }: Pick<Call, 'marked' | 'literal'>,
): boolean =>
  words.some((word) => {
    if (word === '{') return false
    const how = marked?.get(word)
    if (how === null || [SPLITS, SPREADS].some((sign) => how?.includes(sign))) return true
    return literal?.get(word) === false && word.includes('@')
  })

/** The words of a command from its program on, without the variables that it sets for it, like NAME=x. */
export function withoutValues(words: readonly string[]): readonly string[] {
  const at = words.findIndex((word) => setBy(word) === null)
  return at < 0 ? [] : words.slice(at)
}
