import { IN_NAMES, split } from './line-forms.ts'
import { mayRunLater } from './line-shown.ts'
import { onlyEdits } from './only-edits.ts'

// Whether code of Python that runs on another computer is all that runs there, for line-runs.ts. What it does itself the
// policy knows by a list already (`onlyEdits`): only code that reads, compares and writes texts and files counts here, so
// one that starts a program or loads a module of its own never does.
//
// A module is only what its name says where Python takes it from its own folder. Without -I it looks first in the folder
// where it runs, and a json.py that lies there runs in the place of its own. The same does code that changes sys.path.

/** Modules that Python has loaded, or has in itself, before it looks into any folder. */
const ALWAYS_THERE = split('sys os time errno itertools')
/** What code may use of sys: nothing that says where modules come from, nor sys itself by another name. */
const OF_SYS = split('argv exit stdin stdout stderr version_info platform maxsize')

/** What of a code of Python runs on a computer without its reader being shown it, `null` for nothing. */
export function hiddenInPython(code: string, isIsolated: boolean, host: string): string | null {
  // Between two quotes stands a text or code, and code only begins with a . where it calls something, like .split(
  const texts = ["'", '"'].reduce((all, quote) => all.flatMap((text) => text.split(quote)), [code])
  if (!onlyEdits(code) || !keepsSys(code) || texts.some((text) => !isCall(text) && mayRunLater(text)))
    return `What the Python code runs on ${host}, beside what reads and writes texts and files of data`
  return isIsolated || statementsOf(code).every(loadsNothing)
    ? null
    : `The modules that the Python code loads on ${host}: without -I a file of the folder where it runs may be one`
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

/** Whether each `sys` of a code stands where it is loaded by this name, or in front of what it may use of it. */
function keepsSys(code: string): boolean {
  return statementsOf(code).every((statement) => {
    const parts = statement.split('sys')
    return parts.slice(1).every((after, n) => {
      const before = parts.slice(0, n + 1).join('sys')
      // Another name, like system.
      if (IN_NAMES.has(before.at(-1) ?? '') || IN_NAMES.has(after[0] ?? '')) return true
      const used = [...OF_SYS].find((name) => after.startsWith(`.${name}`))
      if (used !== undefined) return !IN_NAMES.has(after[used.length + 1] ?? '')
      return modulesIn(statement) !== null
    })
  })
}
