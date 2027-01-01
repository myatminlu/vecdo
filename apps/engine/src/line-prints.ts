import { isNumber, split } from './line-forms.ts'

// What a command of this computer prints, by its words, for line-brought.ts: what it prints may be what runs next, as in
// `cat go.sh | sh`, or the name of that, as in `sh "$(cat name)"`. Told by lists of what is known. Of every other program
// nobody can say before it runs what it prints.

/** Programs that print what is in the files that they get, or in what comes in. */
const WHOLE = split('cat tac nl rev head tail paste fold column')
/** Those that have a word of their own before these files, as sed has its script. Where nothing comes in, one is the last. */
const CHANGED = split('sed awk gawk grep egrep fgrep rg jq tr cut sort uniq comm tee envsubst')
/** Those whose words are what they print. */
const SAYS = split('echo printf')
/** Those that only print a part of their words, or where these lead to. */
const OF_WORDS = split('realpath readlink basename dirname')
/** Commands that print nothing, or only a number, a time, who and where they are, or the name of a program or a new file. */
const SILENT =
  split(`: cd pushd popd set shopt export local declare typeset readonly unset shift true false mkdir rm rmdir touch sleep
  wait trap test [ [[ read mapfile readarray for select case return exit break continue cp mv ln chmod chown mktemp which
  type wc seq date pwd id whoami hostname uname arch nproc tty stat du df getopts let kill umask`)
/** Programs that print how a shell is set up for them, as people have it in the files of their own shell. */
const SETS_UP = split('brew ssh-agent fnm direnv pyenv rbenv nodenv mise dircolors opam conda starship zoxide')

/** What a command prints. */
export interface Printed {
  /** The files whose text it prints, which have to be there. */
  files: readonly string[]
  /** Its other words, of which each may be a part of that, or name another file. */
  words: readonly string[]
  /**
   * What becomes of all that. `says`: it prints these words as they stand there. `leads`: only a part of them, or where
   * they lead to. `keeps`: the text of its files, or what comes in. `changes`: something that it makes of that.
   */
  how: 'says' | 'leads' | 'keeps' | 'changes'
}

/** `isFed`: something comes into it. `null`: nobody can say. `'nothing'`: nothing that could run or name what runs. */
export function printsOf(name: string, args: readonly string[], isFed: boolean): Printed | 'nothing' | null {
  if (SILENT.has(name) || SETS_UP.has(name)) return 'nothing'
  // How many lines fit, and where a repository is or which commit.
  if (name === 'grep' && args.includes('-c')) return 'nothing'
  if (name === 'git' && args.includes('rev-parse')) return 'nothing'
  if (SAYS.has(name)) return { files: [], words: args, how: 'says' }
  if (OF_WORDS.has(name)) return { files: [], words: args, how: 'leads' }
  const others = args.filter((word) => !word.startsWith('-') && !isNumber(word))
  if (WHOLE.has(name)) return { files: others, words: [], how: 'keeps' }
  if (!CHANGED.has(name)) return null
  const files = isFed || others.length < (HAS_OWN_WORD.has(name) ? 2 : 1) ? [] : others.slice(-1)
  return { files, words: args, how: 'changes' }
}

/** Those of `CHANGED` that need such a word of their own. */
const HAS_OWN_WORD = split('sed awk gawk grep egrep fgrep rg jq tr')
