import { AsyncLocalStorage } from 'node:async_hooks'
import {
  execFile as nodeExecFile,
  execFileSync as nodeExecFileSync,
  spawn as nodeSpawn,
  spawnSync as nodeSpawnSync,
} from 'node:child_process'
import { promisify } from 'node:util'

// The one way in which the engine, the app and `vecdo` start programs, so that none is forgotten: every program starts
// without a window of its own on Windows. The engine runs without a console there (launch.ts starts it detached), and so
// does the app, which is no program of a console, so every program of a console that either starts, like git, would
// show a console window of its own for as long as it runs, again and again during a turn. Node shows none only with
// `windowsHide`, which it leaves off. Elsewhere it changes nothing. Apart from that these are the functions of
// node:child_process, called as they are: test/processes.test.ts keeps every other file from importing that module.

import type {
  ChildProcess,
  ChildProcessWithoutNullStreams,
  ExecFileException,
  ExecFileOptions,
  SpawnOptions,
  SpawnSyncReturns,
} from 'node:child_process'

export type {
  ChildProcess,
  ChildProcessWithoutNullStreams,
  ExecFileException,
  ExecFileOptions,
  SpawnOptions,
  SpawnSyncReturns,
}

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

/** When the programs end that the work which is going on started with `execFile`, see `endingIn`. */
const ends = new AsyncLocalStorage<AbortSignal>()

/**
 * `work`, whose programs of `execFile` are ended after `ms`, so that each fails then instead of never: git waits without
 * an end where something in the guard put a pipe in the place of one of its files, and all that comes after it with it.
 */
export const endingIn = <T>(ms: number, work: () => Promise<T>): Promise<T> => ends.run(AbortSignal.timeout(ms), work)

/**
 * `work` that writes what the next look builds on, like the first copy of a folder with large files: whoever waits for it
 * waits only as long as they have, see `endingIn`, and it goes on without them, for `ms` at most. Cut off with them, it
 * would begin from nothing each time, never come to its end, and leave what it had written on the disk.
 */
export function goingOn<T>(ms: number, work: () => Promise<T>): Promise<T> {
  const signal = ends.getStore()
  const result = endingIn(ms, work)
  if (!signal) return result
  return new Promise<T>((resolve, reject) => {
    const end = () => reject(signal.reason)
    if (signal.aborted) end()
    signal.addEventListener('abort', end, { once: true })
    result.then(resolve, reject).finally(() => signal.removeEventListener('abort', end))
  })
}

/** The parts of a call of `execFile`, which ends when the work that it is a part of has no more time. */
function limited(parts: readonly unknown[]): unknown[] {
  const all = hidden(parts)
  const signal = ends.getStore()
  return signal ? all.map((part) => (isOptions(part) ? { signal, ...part } : part)) : all
}

// Each calls the function of Node with the parts of its call, as a typed tuple of none, which TypeScript takes for every
// form of the call: the types of the exports are those of Node.
const promised = promisify(nodeExecFile)

export const spawn = ((program: string, ...parts: unknown[]) =>
  nodeSpawn(program, ...(hidden(parts) as []))) as typeof nodeSpawn
export const spawnSync = ((program: string, ...parts: unknown[]) =>
  nodeSpawnSync(program, ...(hidden(parts) as []))) as typeof nodeSpawnSync
export const execFileSync = ((program: string, ...parts: unknown[]) =>
  nodeExecFileSync(program, ...(hidden(parts) as []))) as typeof nodeExecFileSync

/** With its form for promisify, which gives `{ stdout, stderr }`, also without a window. */
export const execFile = Object.defineProperty(
  (program: string, ...parts: unknown[]) => nodeExecFile(program, ...(limited(parts) as [])),
  promisify.custom,
  { value: (program: string, ...parts: unknown[]) => promised(program, ...(limited(parts) as [])) },
) as unknown as typeof nodeExecFile
