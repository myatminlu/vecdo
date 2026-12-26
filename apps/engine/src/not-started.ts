import { existsSync } from 'node:fs'
import { isAbsolute, win32 } from 'node:path'

// Why a program did not start, in words for the user that say what they do about it: the CLI of an agent that Windows
// blocks, and the engine itself, of which the app only said where its log is. No other module of the engine here, as the
// app and `vecdo` load this too.

/** The file of windows-helper.ts, which starts all others on Windows. */
const HELPER = 'vecdo-windows.exe'
/** What helps where a part of Vecdo itself is gone or broken. */
const INSTALL_AGAIN =
  'Install Vecdo again over this one: your projects, tasks and settings stay. If it comes back, a virus scanner may take it away.'

/**
 * A program that Windows did not start, or not let start. `retry`: `never` when only the user, or who looks after the
 * computer, can do something about it, `often` when it passes by itself, like while the program is just being updated.
 */
export class NotStarted extends Error {
  readonly retry: 'never' | 'little' | 'often'

  constructor(message: string, retry: 'never' | 'little' | 'often') {
    super(message)
    this.retry = retry
  }
}

/** ERROR_ACCESS_DISABLED_BY_POLICY, of AppLocker and the group policy, and the rules of App Control. */
const BY_RULE = new Set([1260, 4550, 4552, 4553, 4554, 4555])
/** App Control, which is also Smart App Control, that does not trust a program. */
const NOT_TRUSTED = new Set([4551, 4556, 4557, 4558, 4580, 4582])
/** App Control could not ask Microsoft about a program. */
const NOT_ASKED = new Set([4559, 4581])
/** ERROR_VIRUS_INFECTED and ERROR_VIRUS_DELETED. */
const VIRUS = new Set([225, 226])
/** ERROR_BAD_EXE_FORMAT, ERROR_EXE_MACHINE_TYPE_MISMATCH and ERROR_SXS_CANT_GEN_ACTCTX. */
const BROKEN = new Set([193, 216, 14001])
/** ERROR_FILE_NOT_FOUND and ERROR_PATH_NOT_FOUND. */
const GONE = new Set([2, 3])
/** Another program has it open, like an installer that brings a new version, or there is no memory left for a moment. */
const PASSES = new Set([32, 33, 8, 1455])

/** What the helper says of a program that Windows did not start, outside the guard (main.rs) and in it (guard.rs). */
const OUTSIDE = /^Could not start (?:"([^"]*)"|(\S+))[^\n]*: Windows error (\d+)\s*$/m
const IN_GUARD = /^Could not start the program in the guard: ([^\n]*)/m
/** The number in it when Windows did not start the program there, as MXC writes it (launch_diagnostics.rs of its SDK). */
const NOT_IN_GUARD = /\bWIN32_ERROR\((\d+)\)/
/** What MXC says when a rule of the computer lets it make no container: 1260 again, as an HRESULT, and of no program. */
const NO_GUARD = /security environment: .*\b0x800704EC\b/i

const nameOf = (path: string) => win32.basename(path).toLowerCase()

/**
 * What Windows did not start and the number of its error, `null` when nothing says so of `program`. It may be the helper
 * that has to start it, but not what the program started itself, whose words may be in `said` too.
 */
function failureIn(said: string, program: string): { program: string; code: number } | null {
  const outside = OUTSIDE.exec(said)
  if (outside) {
    const named = outside[1] ?? outside[2] ?? ''
    return [nameOf(program), HELPER].includes(nameOf(named)) ? { program: named, code: Number(outside[3]) } : null
  }
  const code = NOT_IN_GUARD.exec(IN_GUARD.exec(said)?.[1] ?? '')
  return code ? { program, code: Number(code[1]) } : null
}

/**
 * Why Windows did not start the program `wanted`, by what the helper `said`. `null` when it did start, and for what the guard says
 * better itself, like which program keeps a file. The most important first: a chat shows only the beginning of it.
 */
export function notStarted(said: string, wanted: string): NotStarted | null {
  if (NO_GUARD.test(IN_GUARD.exec(said)?.[1] ?? ''))
    return new NotStarted(
      'A rule of this computer does not let Vecdo make its data guard, in which agents work (Windows error 1260). Ask who looks after this computer to allow it, then try again.',
      'never',
    )
  const failure = failureIn(said, wanted)
  if (!failure) return null
  const { program, code } = failure
  const name = win32.basename(program)
  const error = `(Windows error ${code})`
  if (BY_RULE.has(code))
    return new NotStarted(
      `A rule of this computer blocks ${name} ${error}. Ask who looks after this computer to allow it, then try again. The program: ${program}`,
      'never',
    )
  if (NOT_TRUSTED.has(code))
    return new NotStarted(
      `Windows does not trust ${name} and blocks it ${error}. On a computer of a company, ask who looks after it to allow the program. On your own, it is Smart App Control: Windows Security › App & browser control. Then try again. The program: ${program}`,
      'never',
    )
  if (VIRUS.has(code))
    return new NotStarted(
      `The virus scanner of this computer blocks ${name} ${error}. In Windows Security › Protection history you see why, and can allow it if you trust it. Then try again. The program: ${program}`,
      'never',
    )
  if (BROKEN.has(code))
    return new NotStarted(
      `Windows cannot run ${name}: its file is damaged, or made for another kind of computer ${error}. Install it again, then try again. The program: ${program}`,
      'never',
    )
  if (NOT_ASKED.has(code))
    return new NotStarted(
      `Windows could not ask Microsoft whether ${name} is safe, so it did not start it ${error}. Look whether this computer is online. The program: ${program}`,
      'little',
    )
  // In the guard Windows says of a damaged program too that it is not there. Tried again a little, as it may have come
  // back just now, like while it was updated.
  if (GONE.has(code) && existsSync(program))
    return new NotStarted(
      `Windows cannot run ${name}, although it is there: its file is damaged, or made for another kind of computer ${error}. Install it again, then try again. The program: ${program}`,
      'little',
    )
  if (GONE.has(code))
    return new NotStarted(
      `${name} is not there any more, or a part of it is missing ${error}. Install it again, then try again. A virus scanner may have taken it away. The program: ${program}`,
      'little',
    )
  // What the guard says of all others itself names the file or the program that is in the way.
  if (IN_GUARD.test(said)) return null
  const words = `Windows did not start ${name} ${error}. The program: ${program}`
  return new NotStarted(words, PASSES.has(code) ? 'often' : 'little')
}

/** The engine did not start: why, and the log in which it said more. */
export class EngineNotStarted extends Error {
  readonly why: string
  readonly log: string

  constructor(why: string, log: string) {
    super(`The engine did not start. ${why} See ${log}`)
    this.why = why
    this.log = log
  }
}

/** How the start of the engine ended. */
export interface EngineEnd {
  /** What it wrote into its log since then. */
  said: string
  dataDir: string
  /** The Node.js that runs it. */
  node: string
  /** The error of the system, when it could not even be started. */
  refused: NodeJS.ErrnoException | null
  code: number | null
  signal: NodeJS.Signals | null
}

/** The error that ended it, from its first line on: what it only told before is not why. */
function lastError(said: string): string {
  const starts = [...said.matchAll(/^\w*Error(?: \[\w+\])?: /gm)].map(({ index }) => index)
  return said.slice(starts.at(-1) ?? 0)
}

/** Exit codes of Windows for a program whose parts are missing, broken or closed: 0xC0000135, 0xC000007B, 0xC0000022. */
const PARTS_MISSING = new Set([0xc0000135, 0xc000007b, 0xc0000022])

/** Why the engine did not start, for the user. Of an error that it does not know it never shows the words. */
export function whyNoEngine({ said, dataDir, node, refused, code, signal }: EngineEnd): string {
  if (refused) {
    if (refused.code !== 'ENOENT')
      return `This computer did not let Vecdo start ${node} (${refused.code}). A virus scanner or a rule of the computer may block it: allow it there, then try again.`
    return isAbsolute(node) || win32.isAbsolute(node)
      ? `A part of Vecdo is missing: ${node}. ${INSTALL_AGAIN}`
      : `${node} is not installed, or not where it was.`
  }
  const error = lastError(said)
  if (/\b(?:ENOSPC|EDQUOT|SQLITE_FULL)\b/.test(error)) return 'The disk is full. Make room on it, then try again.'
  if (/\bSQLITE_(?:NOTADB|CORRUPT)/.test(error))
    return `Its database in ${dataDir} is damaged. Leave that folder as it is, because your tasks are in it, and ask for help with the log.`
  if (/\b(?:EBUSY|SQLITE_BUSY|SQLITE_IOERR)/.test(error))
    return `Another program keeps its files in ${dataDir} open, like a backup or a virus scanner. Close it, then try again.`
  if (/\b(?:EACCES|EPERM|EROFS|SQLITE_CANTOPEN|SQLITE_READONLY|SQLITE_PERM)\b|could not be made/.test(error))
    return `It may not write in its folder, ${dataDir}. Look whether that folder belongs to you, and whether a virus scanner protects it, then try again.`
  const missing = /\b(?:ERR_DLOPEN_FAILED|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)\b|Cannot find (?:module|package)/.test(
    error,
  )
  if (missing || PARTS_MISSING.has(code ?? 0)) return `A part of Vecdo is missing or damaged. ${INSTALL_AGAIN}`
  if (/JavaScript heap out of memory/.test(said) || /\bENOMEM\b/.test(error))
    return 'This computer has no memory left for it. Close some programs, then try again.'
  // Ended well, because another one has the database, but that one does not answer.
  if (code === 0)
    return 'Another engine of Vecdo still runs, but does not answer. Wait a moment and try again. If it stays, restart the computer.'
  if (signal) return `Something on this computer ended it (${signal}). Try again.`
  if (code === null) return 'It did not answer in time. This computer may be very busy: try again in a moment.'
  return 'It ended with an error that Vecdo does not know. Try again, and if it comes back, ask for help with the log.'
}
