// Node.js opens its debugger when a process sends it SIGUSR1, and on Windows when one asks it with
// `process._debugProcess`: on a port of this computer, where any program reads the memory of the engine and runs code
// in it, as the user. Also a program in the data guard, which lets signals through and reaches the ports of this
// computer: with the key of the engine from its memory, a task would answer its own questions and give its project Full
// access (measured on 2026-12-19 with the guard of macOS). So the engine never runs without this flag.

/** The flag of Node.js that keeps a signal from opening its debugger. */
export const NO_DEBUGGER = '--disable-sigusr1'

/** The command that starts `program` with `node` so that no signal opens a debugger in it. */
export function withoutDebugger(node: string, program: string): string[] {
  return [node, NO_DEBUGGER, program]
}

/** Whether a Node.js that was started with these flags and this environment opens its debugger on a signal. */
export function opensDebugger(flags: readonly string[] = process.execArgv, env = process.env): boolean {
  return !flags.includes(NO_DEBUGGER) && !(env.NODE_OPTIONS ?? '').split(/\s+/).includes(NO_DEBUGGER)
}

/**
 * Keeps a signal from opening the debugger of a process that Node.js started without the flag: the app, whose Electron
 * reads no flags of Node.js, and `vecdo`, which the user starts with a plain `node`. Both run outside the data guard
 * and hold the key of the engine, so a task that sends them SIGUSR1 would read it from their memory. While the process
 * listens to the signal itself, Node.js does not take it. Windows has no such signal.
 */
export function refuseDebuggerSignal(): void {
  if (process.platform !== 'win32') process.on('SIGUSR1', () => {})
}

/** Set once this process has started itself again, so that a Node.js that drops the flag is not started forever. */
const TRIED = 'VECDO_NO_DEBUGGER'

/**
 * Starts this process again in its own place, with the same number, when it was started without the flag: by the
 * service of an older Vecdo, whose file still names the engine without it, or by hand. Windows cannot replace a
 * process, and has no service of the engine: there the app and `vecdo` start it, with the flag.
 */
export function startWithoutDebugger(): void {
  if (!opensDebugger()) {
    // What the engine starts does not need to know that it started again.
    delete process.env[TRIED]
    return
  }
  // Windows has `process.execve` too, but it only throws there.
  if (process.env[TRIED] || process.platform === 'win32' || typeof process.execve !== 'function') return
  const [program = '', ...rest] = process.argv.slice(1)
  try {
    process.execve(process.execPath, [process.execPath, NO_DEBUGGER, ...process.execArgv, program, ...rest], {
      ...process.env,
      [TRIED]: '1',
    })
  } catch (error) {
    // It goes on as it is rather than not at all, and the log says so.
    console.error(`The engine could not start itself again with ${NO_DEBUGGER}`, error)
  }
}
