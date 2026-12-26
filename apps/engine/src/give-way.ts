import { accessSync, constants } from 'node:fs'
import { getPriority, setPriority, constants as system } from 'node:os'
import { isWindows, systemProgram } from './platform.ts'

// What agents and checks run gives way to the user: the app, the engine and every other program get the processor
// first, and a video or a test on every core takes what they leave. What it starts inherits this, also in the guards.
// The engine itself, a sign-in, which may open the browser of the user, and the terminals of the user stay as they are.
//
// On macOS `nice` changes nothing: programs at nice 0 and nice 19 got the same share of a full processor, measured on
// macOS 27 on 2026-12-26. Its own classes of work do: beside "utility", the class for long work that the user does not
// wait for at every moment, other programs got nearly six times as much. Not "background", which also slows the disk.
//
// On a Linux that groups programs by session (`sched_autogroup`), `nice` counts inside each session only, and Linux
// itself shares the processor between the sessions. A container of Docker runs under Docker, which this does not reach.

const { PRIORITY_BELOW_NORMAL } = system.priority

/** What starts a program so that it gives way. Empty on Windows, and where it is not there or may not be used. */
const starter = findStarter()

function findStarter(): string[] {
  if (isWindows) return []
  const isMac = process.platform === 'darwin'
  try {
    // The priority that it has already, which changes nothing: where a sandbox around the engine refuses that, `nice`
    // would only write its complaint into the output of every command.
    if (!isMac) setPriority(getPriority())
    const file = systemProgram(isMac ? 'taskpolicy' : 'nice')
    accessSync(file, constants.X_OK)
    return isMac ? [file, '-c', 'utility'] : [file, '-n', String(PRIORITY_BELOW_NORMAL)]
  } catch {
    return []
  }
}

/**
 * The command, started so that it gives way from its first moment, before it can start anything itself: the program
 * takes the place of what starts it, so it stays the same process. On Windows the command as it is, for `giveWay` after
 * its start.
 */
export const givingWay = (command: string[]): string[] => [...starter, ...command]

/**
 * Lets a program that was just started give way on Windows, which has nothing to start it so. What it starts from then
 * on inherits it: the helper, which starts first, starts the CLI or the shell only after this.
 */
export function giveWay(pid: number | null | undefined): void {
  if (!isWindows || !pid) return
  try {
    // Never above the engine, where that has the lowest class itself.
    setPriority(pid, Math.max(getPriority(), PRIORITY_BELOW_NORMAL))
  } catch {
    // It has ended already, or Windows does not allow it: then it runs as before.
  }
}
