/**
 * The temporary folder that the guard gave the agent of a task, as `TMPDIR` of all that it runs: only its guard knows
 * it, and the policy needs it to find what a command names by it. The last one of a folder counts, as a task may go on
 * with another login, whose guard has another one.
 */
const given = new Map<string, string>()

/** Its variables stand after `env`, in the sandbox of macOS or alone: never what the program itself is given. */
export function givesTemporary(folder: string, command: readonly string[]): void {
  const start = command[0] === '/usr/bin/sandbox-exec' ? 3 : 0
  given.delete(folder)
  if (command[start] !== '/usr/bin/env') return
  for (const word of command.slice(start + 1)) {
    const [, name, value = ''] = /^([A-Za-z_]\w*)=(.*)$/s.exec(word) ?? []
    if (name === undefined) return
    if (name === 'TMPDIR' && value !== '') given.set(folder, value)
  }
}

/** The one that the guard gave the agent of a task, by the folders of the task; else what the engine itself has. */
export function temporaryOf(folders: readonly string[]): string | undefined {
  for (const folder of folders) {
    const found = given.get(folder)
    if (found !== undefined) return found
  }
  return process.env.TMPDIR
}
