import { linesOfReader } from './code-starts.ts'
import { IN_NAMES, split } from './line-forms.ts'
import { mayRunLater } from './line-shown.ts'
import { keepsModules, onlyEdits, onlyReads } from './only-edits.ts'

// Whether code of Python that runs on another computer is all that runs there, for line-runs.ts. What it does itself the
// policy knows by a list already (only-edits.ts). Code that only reads and prints hides nothing. One that writes files counts
// where it writes none in the place of a program. And one that starts programs, but writes nothing itself, counts where
// code-starts.ts can tell each of them: these are looked into like any other line.
//
// A module is only what its name says where Python takes it from its own folder. Without -I it looks first in the folder
// where it runs, and a json.py that lies there runs in the place of its own. The same does code that changes sys.path.

/** Modules that Python has loaded, or has in itself, before it looks into any folder. */
const ALWAYS_THERE = split('sys os time errno itertools')

/** What code of Python does on a computer beside what only reads and prints. */
export interface InPython {
  /** What runs there without its reader being shown it, `null` for nothing. */
  hidden: string | null
  /** The programs that it starts, each as a line of sh, in which its reader has to be shown all as well. */
  starts: readonly string[]
}

/** `isIsolated`: no folder in which somebody else may have put a module is looked at for one. */
export function inPython(code: string, isIsolated: boolean, host: string): InPython {
  const starts = onlyReads(code) ? [] : linesOfReader(code)
  if (starts === null && !(keepsModules(code) && writesData(code)))
    return {
      hidden: `What the Python code runs on ${host}, beside what reads and writes texts and files of data`,
      starts: [],
    }
  const isKnown = isIsolated || statementsOf(code).every(loadsNothing)
  const modules = `The modules that the Python code loads on ${host}: without -I a file of the folder where it runs may be one`
  return { hidden: isKnown ? null : modules, starts: starts ?? [] }
}

/** Whether code only reads, compares and writes texts and files, none of them where it may run later. */
function writesData(code: string): boolean {
  // Between two quotes stands a text or code, and code only begins with a . where it calls something, like .split(
  const texts = ["'", '"'].reduce((all, quote) => all.flatMap((text) => text.split(quote)), [code])
  return onlyEdits(code) && !texts.some((text) => !isCall(text) && mayRunLater(text))
}

function isCall(text: string): boolean {
  const end = text.split('').findIndex((letter, at) => at > 0 && !IN_NAMES.has(letter))
  return text.startsWith('.') && end > 1 && text[end] === '('
}

const statementsOf = (code: string): string[] => code.split('\n').flatMap((line) => line.split(';'))

/** The modules that `import a, b` loads by their own names, `null` for every other statement. */
function modulesIn(statement: string): string[] | null {
  const [first, ...names] = statement.split(',').join(' ').split(' ').filter(Boolean)
  const isOwn = (name: string) => name !== 'as' && [...name].every((letter) => letter === '.' || IN_NAMES.has(letter))
  return first === 'import' && names.every(isOwn) ? names : null
}

/** Whether a statement loads no module, or only those that are always there. */
const loadsNothing = (statement: string): boolean =>
  !statement.includes('import') || modulesIn(statement)?.every((name) => ALWAYS_THERE.has(name)) === true
