import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

// What tells two versions of the engine apart, so that a client of this computer does not talk to an engine of another
// version, like one that still runs after an update. Two copies of the same version have the same, like the app and the
// terminal command.

let known: string | undefined

export function codeOf(): string {
  known ??= hashOf(folders())
  return known
}

/**
 * The files that make the code of an engine: its own, its migrations, and the protocol it speaks. Found like the engine
 * is started, because the desktop app bundles this file into its own, in another folder.
 */
function folders(): string[] {
  const engine = dirname(fileURLToPath(import.meta.resolve('@vecdo/engine/main')))
  return [engine, join(engine, '../drizzle'), dirname(fileURLToPath(import.meta.resolve('@vecdo/protocol')))]
}

function hashOf(folders: string[]): string {
  const hash = createHash('sha256')
  for (const folder of folders) {
    const files = readdirSync(folder, { withFileTypes: true, recursive: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
    for (const file of files)
      hash
        .update(`${relative(folder, file)}\0`)
        .update(readFileSync(file))
        .update('\0')
  }
  return hash.digest('hex').slice(0, 16)
}
