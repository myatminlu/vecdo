import { randomUUID } from 'node:crypto'
import { constants, existsSync, lstatSync, readlinkSync, rmSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { isDiskFull } from './downloads.ts'
import { linkOwn, renameOver } from './own-files.ts'
import { realPath } from './platform.ts'

/** A CLI as it was before an update of it. */
export interface CliBefore {
  /** Puts it back in its place. `false` when it cannot, like when the file that its link led to is gone too. */
  putBack(): Promise<boolean>
  /** The update is over, and nothing of it is needed any more. */
  forget(): void
}

/**
 * Keeps the CLI at `path` while its updater runs, so that one that was cancelled or failed, or whose new version does not
 * start on this computer, leaves the one that worked. Where it is a link to a file of its version, like those of Claude
 * Code and Codex on macOS and Linux, only the link is kept: their updaters put a new version beside the old one. A file
 * itself, like that of Antigravity and those on Windows, is copied to `copy`, which takes no time and no room where the
 * disk lets two files share what they have.
 *
 * `null` when it cannot be kept, which is no reason to stay on an old version. Throws only when the disk has no room for
 * it: then it has none for the new version either.
 */
export async function keepBefore(path: string, copy: string): Promise<CliBefore | null> {
  try {
    const file = realPath(path)
    if (lstatSync(path).isSymbolicLink()) {
      const target = readlinkSync(path)
      return { putBack: async () => linkBack(path, target, file), forget: () => {} }
    }
    await copyFile(path, copy, constants.COPYFILE_FICLONE)
    return { putBack: () => copyBack(path, copy, file), forget: () => forget(copy) }
  } catch (error) {
    forget(copy)
    if (isDiskFull(error)) throw error
    return null
  }
}

/** The link as it was, or one to the file itself where it leads through another link that the updater changed. */
function linkBack(path: string, target: string, file: string): boolean {
  if (!existsSync(file)) return false
  const leads = () => {
    try {
      return realPath(resolve(dirname(path), target)) === file
    } catch {
      return false // what it led through is gone
    }
  }
  try {
    linkOwn(path, leads() ? target : file, { root: dirname(path) })
    return true
  } catch {
    return false // its folder is gone, or nobody may write there
  }
}

/**
 * The file in one step, so that no half of it is ever in its place. Not where its folder is a link that leads elsewhere
 * now, like that of Codex on Windows, whose updater tries a new version before it changes that link: a file of the old
 * version does not belong into the folder of the new one.
 */
async function copyBack(path: string, copy: string, file: string): Promise<boolean> {
  const part = join(dirname(path), `.${basename(path)}-${randomUUID().slice(0, 8)}.new`)
  try {
    if (realPath(dirname(path)) !== dirname(file)) return false
    await copyFile(copy, part, constants.COPYFILE_FICLONE)
    renameOver(part, path)
    return true
  } catch {
    forget(part)
    return false
  }
}

function forget(file: string): void {
  try {
    rmSync(file, { force: true, maxRetries: 3 })
  } catch {
    // Held by something, like an antivirus that looks at it: the next update of this CLI writes over it.
  }
}
