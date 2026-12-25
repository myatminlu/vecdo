import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { realOrNull } from './locate.ts'
import { readItself, removeTree } from './own-files.ts'
import { samePath } from './platform.ts'

/**
 * Git forgets the worktree that was at `path` and is gone, also one that an agent locked. `common`: git's own folder of
 * its repository. `moved`: where the folder is now, when it was only moved away. Only this one: `git worktree prune`
 * forgets every worktree whose folder is not there now, also one that the user has on a disk that is not plugged in,
 * with what was staged in it and its commits of no branch.
 *
 * Which one it is the `.git` file of the folder says, which the guard keeps as the engine made it. Git goes the other
 * way, by the place that it has written down for each: with the place of another worktree in there, `prune` took the one
 * for the other. So only a folder that is not here to ask is found by that place.
 */
export async function forgetWorktree(common: string, path: string, moved?: string | null): Promise<void> {
  // Made again meanwhile, and git knows it by the same name.
  if (existsSync(join(path, '.git'))) return
  const worktrees = join(common, 'worktrees')
  if (!lstatSync(worktrees, { throwIfNoEntry: false })?.isDirectory()) return
  const named = moved ? adminOf(moved, worktrees) : null
  const admins = named === null ? adminsByPlace(worktrees, path) : isOfAnother(named, path) ? [] : [named]
  for (const admin of admins) await removeTree(admin)
}

/**
 * Whether git still knows the worktree that was at `path` and was moved to `moved`. `Workspaces.archive` has git forget it
 * once all in it was kept, and before anything of it is removed.
 */
export function knowsWorktree(common: string, path: string, moved: string): boolean {
  const admin = adminOf(moved, join(common, 'worktrees'))
  return admin !== null && !isOfAnother(admin, path)
}

/** A place on the disk without the links on the way to it, also when nothing is there now. */
export const realPlace = (path: string): string => join(realParent(path), basename(path))

/** The folder that git has of the worktree in `folder`, when it is one of `worktrees` and no link. */
function adminOf(folder: string, worktrees: string): string | null {
  const place = placeIn(join(folder, '.git'), folder, /^gitdir: (.+)$/m)
  if (place === null || !samePath(realParent(place), realOrNull(worktrees) ?? worktrees)) return null
  const admin = join(worktrees, basename(place))
  return lstatSync(admin, { throwIfNoEntry: false })?.isDirectory() ? admin : null
}

/** Whether a worktree that is there, elsewhere than at `path`, has this folder of git, by what both of them say. */
function isOfAnother(admin: string, path: string): boolean {
  const place = placeIn(join(admin, 'gitdir'), admin)
  if (place === null || namesOf(path).some((name) => samePath(place, name))) return false
  const own = placeIn(place, dirname(place), /^gitdir: (.+)$/m)
  return own !== null && samePath(realOrNull(own) ?? own, realOrNull(admin) ?? admin)
}

/** The folders that git has of the worktree at `path`, by the place in them. */
function adminsByPlace(worktrees: string, path: string): string[] {
  const names = namesOf(path)
  return readdirSync(worktrees, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory()) return [] // a link that something put there
    const admin = join(worktrees, entry.name)
    const place = placeIn(join(admin, 'gitdir'), admin)
    return place !== null && names.some((name) => samePath(place, name)) ? [admin] : []
  })
}

/** What git writes down as the place of the worktree at `path`, as it is named and without the links on the way. */
const namesOf = (path: string): string[] => [path, realPlace(path)].map((folder) => join(folder, '.git'))

/** The path in a small file of git, whole or, as a git that is told so writes it since 2.48, from `folder` on. */
function placeIn(file: string, folder: string, form = /^(.+)$/m): string | null {
  const text = readItself(file, { limit: 64 * 1024 })?.toString('utf8')
  const place = text === undefined ? undefined : form.exec(text)?.[1]?.trim()
  return place ? resolve(folder, place) : null
}

/** The folder that a path is in, without the links on the way, also when that is gone too. */
function realParent(path: string): string {
  const parent = dirname(path)
  return realOrNull(parent) ?? (parent === path ? parent : join(realParent(parent), basename(parent)))
}
