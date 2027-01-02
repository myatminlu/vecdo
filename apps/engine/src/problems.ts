import { existsSync } from 'node:fs'
import { hostname } from 'node:os'
import { extname, isAbsolute, win32 } from 'node:path'
import { redacted } from './diagnostics.ts'
import { findOnPath, gitProgram, isWindows } from './platform.ts'

// Why something did not work, in words for the user, where all that was said before is "Internal error", as on a Windows
// without git on 2026-12-26: the first task of a project ended with these two words, before any agent had started. The
// whole error stays in engine.log. Of an error that Vecdo does not know only its kind is told, never its words, which
// can be anything, like the start of a file with a key that is no valid JSON.

/** How much of what a program said is shown. */
const SAID_LINES = 3
const SAID_LENGTH = 300

const INSTALL_GIT = isWindows
  ? 'Install Git for Windows from https://git-scm.com/downloads/win, then try again. If it is installed already, restart this computer, so that Vecdo finds it.'
  : process.platform === 'darwin'
    ? 'Press "Install git" in a new conversation, and Vecdo gets it for you.'
    : 'Install it with the package manager of this system, then try again.'

/** What every task needs, also in a folder without git, whose files Vecdo keeps with it. */
export const NO_GIT = `Git is not installed on this computer, or Vecdo cannot find it. Every task needs it, whichever agent works on it. ${INSTALL_GIT}`

const DISK_FULL = 'The disk is full. Make room on it, then try again.'

const NOT_KNOWN =
  'Something went wrong inside Vecdo, so this was not done. What exactly is at the end of its log, engine.log, which "Save diagnostics" in Settings › General shows.'

/** What macOS says in the place of a git that is not there yet: its /usr/bin/git only offers to install one. */
const GIT_OF_MACOS = /xcode-select: |xcrun: error/

/** What the errors of the system and of programs have besides their words. */
interface Details {
  code?: unknown
  syscall?: unknown
  path?: unknown
  /** Of a program that ended with an error: the line that started it, and after that line in `message` what it said. */
  cmd?: unknown
  message?: unknown
}

/** Why something that a client asked for did not work, for an error that nobody wrote for the user. */
export const problemOf = (error: unknown): string => known(error) ?? NOT_KNOWN

function known(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const { code, syscall, path, cmd, message } = error as Details
  if (code === 'ENOSPC' || code === 'EDQUOT' || code === 'SQLITE_FULL') return DISK_FULL
  if (typeof syscall === 'string' && syscall.startsWith('spawn')) return notStarted(code, path)
  if (typeof cmd === 'string') {
    // Only what git says: other programs, like that of the keychain, may say what nobody should read here.
    const failed = `Command failed: ${cmd}`
    if (!cmd.startsWith(`${gitProgram()} `) || typeof message !== 'string' || !message.startsWith(failed)) return null
    return gitFailed(message.slice(failed.length))
  }
  if (typeof code !== 'string' || typeof path !== 'string') return null
  const place = shown(path)
  if (code === 'ENOENT' || code === 'ENOTDIR') return `${place} is not there any more.`
  if (['EACCES', 'EPERM', 'EBUSY', 'EROFS'].includes(code))
    return `This computer did not let Vecdo use ${place}: another program has it open, or it may not be changed. Close what uses it, then try again.`
  return null
}

/** A program that did not start. Node says ENOENT also when the program is there, but not the folder to start it in. */
function notStarted(code: unknown, path: unknown): string | null {
  if (typeof path !== 'string') return null
  const name = win32.basename(path).replace(/\.exe$/i, '')
  if (code !== 'ENOENT') return `This computer did not let Vecdo start ${shown(name)} (${String(code)}).`
  const file = isWindows && !extname(path) ? `${path}.exe` : path
  if (isAbsolute(path) ? existsSync(path) : findOnPath(file))
    return 'A folder that this needs is not there any more. Look whether the folder of the project was moved or deleted, or is on a disk that is not connected.'
  return path === gitProgram() ? NO_GIT : `${shown(name)} is not installed, or not where it was.`
}

function gitFailed(output: string): string {
  if (GIT_OF_MACOS.test(output)) return NO_GIT
  if (/no space left on device/i.test(output)) return DISK_FULL
  const lines = output.split('\n').filter((line) => line.trim())
  const errors = lines.filter((line) => /^(?:fatal|error): /.test(line))
  const said = shown((errors.length > 0 ? errors : lines).slice(-SAID_LINES).join(' '))
  return said ? `Git could not do its part: ${said}` : 'Git could not do its part, and did not say why.'
}

/**
 * Words of a program or a path as they may be shown: without secrets, email addresses, the home folder and names. It
 * never fails, as on a computer without a name: a client or an agent waits for the answer that it is a part of.
 */
function shown(text: string): string {
  try {
    const clean = redacted(text, [], { computer: hostname() }).trim()
    return clean.length > SAID_LENGTH ? `${clean.slice(0, SAID_LENGTH)}…` : clean
  } catch {
    return '[hidden]'
  }
}

/** The texts of JSON-RPC for its own codes, which say nothing about what happened. */
const BARE =
  /^(?:internal(?: server)? error|invalid (?:params|request)|parse error|server error|unknown error|error)\.?$/i

/**
 * What the CLI of an agent said of an error. Where its words are only a text like "Internal error", with the details that
 * it gave beside them, as the protocol of Antigravity does, or with that it gave none.
 */
export function withDetails(message: string, details: unknown): string {
  if (!BARE.test(message.trim())) return message
  const words = wordsOf(details)
  return words ? `${message}: ${shown(words)}` : `${message} (the agent gave no reason)`
}

/** The words in the details of an error, which are a text or have it under one of the usual names. */
function wordsOf(details: unknown): string | null {
  if (typeof details === 'string') return details.trim() || null
  if (typeof details !== 'object' || details === null) return null
  const { details: more, message, error, reason } = details as Record<string, unknown>
  for (const each of [more, message, error, reason]) if (typeof each === 'string' && each.trim()) return each.trim()
  return null
}
