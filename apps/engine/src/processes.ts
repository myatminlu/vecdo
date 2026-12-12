import * as child from 'node:child_process'
import { promisify } from 'node:util'

// The one way in which the engine, the app and `vecdo` start programs, so that none is forgotten: every program starts
// without a window of its own on Windows. The engine runs without a console there (launch.ts starts it detached), and so
// does the app, which is no program of a console, so every program of a console that either starts, like git, would
// show a console window of its own for as long as it runs, again and again during a turn. Node shows none only with
// `windowsHide`, which it leaves off. Elsewhere it changes nothing. Apart from that these are the functions of
// node:child_process, called as they are: test/processes.test.ts keeps every other file from importing that module.

export type {
  ChildProcess,
  ChildProcessWithoutNullStreams,
  ExecFileOptions,
  SpawnOptions,
  SpawnSyncReturns,
} from 'node:child_process'

type Started = (...parts: unknown[]) => unknown

/** Whether a part of a call is its options, and not its arguments, its callback or a value left out. */
const isOptions = (part: unknown): part is Record<string, unknown> =>
  typeof part === 'object' && part !== null && !Array.isArray(part)

/**
 * The parts of a call after the program, with `windowsHide` in its options: in the options that it has, unless they say
 * otherwise, or else in options of their own before its callback, in place of options left out as `undefined` or `null`.
 * `withArguments`: whether the call may have a list of arguments first, which is never in place of its options.
 */
export function hidden(parts: readonly unknown[], withArguments = true): unknown[] {
  const options = parts.findIndex(isOptions)
  if (options >= 0) {
    const given = parts[options] as Record<string, unknown>
    return parts.with(options, { ...given, windowsHide: given.windowsHide ?? true })
  }
  const callback = parts.findIndex((part) => typeof part === 'function')
  const at = callback >= 0 ? callback : parts.length
  const before = at - 1
  // Like execFile(file, args, undefined, done), but not the arguments left out in spawn(file, undefined).
  if (before >= (withArguments ? 1 : 0) && parts[before] == null) return parts.with(before, { windowsHide: true })
  return [...parts.slice(0, at), { windowsHide: true }, ...parts.slice(at)]
}

const calling =
  (start: Started) =>
  (program: string, ...parts: unknown[]) =>
    start(program, ...hidden(parts))

export const spawn = calling(child.spawn as Started) as typeof child.spawn
export const spawnSync = calling(child.spawnSync as Started) as typeof child.spawnSync
export const execFileSync = calling(child.execFileSync as Started) as typeof child.execFileSync

/** With its form for promisify, which gives `{ stdout, stderr }`, also without a window. */
export const execFile = Object.defineProperty(calling(child.execFile as Started), promisify.custom, {
  value: calling(promisify(child.execFile) as Started),
}) as unknown as typeof child.execFile
