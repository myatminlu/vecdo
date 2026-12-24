import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { readFile, statfs } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { gitWith } from './backups.ts'
import { nameOf } from './computer.ts'
import { type ComputerEyes, canAskDocker, type Running } from './computer-look.ts'
import { type LocalEyes, type SeenContainer, said } from './local-look.ts'
import { isInside, isWindows, realPath, systemProgram } from './platform.ts'
import { count } from './vecdo-bot-lines.ts'

// What keeps the folder of a finished task from going, beside what `Workspaces.leftIn` finds in it, for the card with
// which Vecdo Bot offers to clean up (clean-up.ts). Each part only reads, from git, the disk and the system, never
// from what an agent says, and what cannot be read keeps the folder: nothing here ever guesses that it may go.

/** A program that hangs is not waited for longer. */
const ASK_MS = 10_000
/** A folder with a few hundred thousand files, on a disk that is busy. */
const MEASURE_MS = 60_000

const lines = (text: string): string[] => text.split('\n').filter(Boolean)

/** What git says in a folder, in lines. It takes no lock, and runs nowhere that a link leads to (`unguardedGit`). */
const git = async (folder: string, args: string[], input = ''): Promise<string[]> =>
  lines(await gitWith(folder, ['--no-optional-locks', ...args], input))

/**
 * What git has in its own folder of a worktree while it is in the middle of something. All of it goes with the worktree:
 * a rebase with `--autostash` keeps what was not committed only there, in no stash and in no commit of a branch.
 */
const IN_THE_MIDDLE = [
  ...['rebase-merge', 'rebase-apply', 'sequencer', 'MERGE_HEAD', 'MERGE_AUTOSTASH', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'],
  ...['BISECT_LOG', 'index.lock'],
]

/** The commit that a folder is at. Throws when git cannot say it. */
export async function headOf(folder: string): Promise<string> {
  const [head = ''] = await git(folder, ['rev-parse', '--verify', 'HEAD'])
  if (!head) throw new Error(`Git does not say where ${folder} is`)
  return head
}

/** A folder of a task, with the branches that it made there. */
export interface TaskPlace {
  path: string
  branches: string[]
}

/**
 * Why git keeps a folder whose work is all in the main branch, in words like "it has 2 stashed changes", `null` when it
 * does not. Throws when git cannot say it.
 */
export async function keptByGit({ path, branches }: TaskPlace): Promise<string | null> {
  const [own = ''] = await git(path, ['rev-parse', '--absolute-git-dir'])
  if (!own) throw new Error(`Git does not say where it keeps ${path}`)
  if (IN_THE_MIDDLE.some((name) => existsSync(join(own, name)))) return 'git is in the middle of something in it'
  // The commits of a submodule are in the folder that git has of the worktree, and nobody knows whether they are pushed.
  if (existsSync(join(own, 'modules')) && readdirSync(join(own, 'modules')).length > 0) return 'it has submodules'

  // Another worktree in it, like one that an agent made there: git would forget it with the folder.
  const others = (await git(path, ['worktree', 'list', '--porcelain']))
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))
  if (others.some((other) => isWithin(path, other) && !isWithin(other, path) && existsSync(other)))
    return 'another worktree of git is in it'

  /** The commits that a log of git has named, the newest first. Without one, like of a branch that is gone, none. */
  const logOf = (ref: string): Promise<string[]> => git(path, ['log', '-g', '--format=%H', ref, '--']).catch(() => [])
  const been = await logOf('HEAD')
  const [now] = await git(path, ['branch', '--show-current'])
  const known = [...new Set([...branches, ...(now ? [now] : [])])]

  // One stash for all worktrees of a repository, so `git stash list` shows here what other tasks put there too. An entry
  // says on which branch it was made, and one that was made on none counts for every task whose folder was there then.
  // None of them goes with the folder, but it is work of the task that nobody committed.
  const stashed: string[] = await git(path, ['log', '-g', '--format=%P%x09%gs', 'refs/stash', '--']).catch(() => [])
  const mine = stashed.filter((line) => {
    const [parents = '', message = ''] = line.split('\t')
    const branch = /^(?:WIP on|On) (.+?): /.exec(message)?.[1]
    if (branch && branch !== '(no branch)') return known.includes(branch)
    return been.includes(parents.split(' ')[0] ?? '')
  }).length
  if (mine > 0) return `it has ${count(mine, 'stashed change')}`

  // Commits that were made on no branch, or on one that was deleted: the log of the folder alone still names them, and
  // that goes with it. What a branch had before, like before an amend, the log of the branch names, which stays. Not
  // `--all`, which has the commit that the folder is at now too, also when that one is on no branch.
  const before = (await Promise.all(known.map((branch) => logOf(`refs/heads/${branch}`)))).flat()
  const asked = [...new Set(been), ...[...new Set(before)].map((commit) => `^${commit}`)].join('\n')
  const args = ['rev-list', '--count', '--ignore-missing', '--stdin', '--not', '--glob=*']
  const [said] = await git(path, args, `${asked}\n`)
  const nowhere = Number(said)
  if (!said || !Number.isSafeInteger(nowhere)) throw new Error(`Git does not say which commits only ${path} has`)
  return nowhere > 0 ? `${count(nowhere, 'commit')} made in it ${nowhere === 1 ? 'is' : 'are'} on no branch` : null
}

/**
 * What of the paths that a task handed over only its folder has: those that are there and that git ignores, like the
 * installer that it built in dist/. Nobody made a copy of them, and nothing brings them back. By their names in it.
 */
export async function handedOnlyHere(folder: string, handed: readonly string[]): Promise<string[]> {
  const inIt = handed.filter((path) => existsSync(path) && isWithin(folder, path) && !isWithin(path, folder))
  const names = inIt.map((path) => relative(realPath(folder), realPath(path)))
  const ignored = await Promise.all(
    // Git ends with 1 for one that it does not ignore: that is in a commit, or was found before as not committed.
    names.map((name) => git(folder, ['check-ignore', '--', name]).then((found) => found.length > 0, isOne)),
  )
  return names.filter((_, n) => ignored[n])
}

/** An answer of git that is no error: it ended with 1. */
function isOne(error: unknown): false {
  if ((error as { code?: unknown }).code !== 1) throw error
  return false
}

/**
 * What an agent wrote straight into `.context` of its folder, beside Vecdo's notes, which are links to where they stay.
 * Git ignores all of it, and `Workspaces.leftIn` takes it for the notes.
 */
export function besideNotes(folder: string): string[] {
  const notes = join(folder, '.context')
  if (!lstatSync(notes, { throwIfNoEntry: false })?.isDirectory()) return []
  return readdirSync(notes, { withFileTypes: true })
    .filter((one) => (one.isDirectory() ? readdirSync(join(notes, one.name)).length > 0 : one.isFile()))
    .filter(({ name }) => name !== '.gitignore' && name !== '.DS_Store')
    .map(({ name }) => `.context/${name}`)
}

/** The names of a folder: as it is known, and as the system names it, without the links in its way. */
function namesOf(folder: string): string[] {
  try {
    return [...new Set([folder, realPath(folder)])]
  } catch {
    return [folder]
  }
}

/** Whether `path` is `folder` or in it, also when one of them is named through a link. */
export const isWithin = (folder: string, path: string): boolean =>
  namesOf(folder).some((one) => namesOf(path).some((other) => isInside(one, other)))

/**
 * The folders in which another disk or a share is, `null` when the system did not say it. What is in such a folder is on
 * the other disk, and removing the folder around it would empty that. On Windows it is behind a link, which nothing
 * follows that removes.
 */
export async function mounted(): Promise<string[] | null> {
  if (isWindows) return []
  try {
    return process.platform === 'linux'
      ? linuxMountsIn(await readFile('/proc/self/mountinfo', 'utf8'))
      : macMountsIn(await said(systemProgram('mount'), [], { ms: ASK_MS }))
  } catch {
    return null
  }
}

/** `mount` on macOS: "/dev/disk4s1 on /Volumes/My Disk (apfs, local)". */
export function macMountsIn(out: string): string[] {
  return lines(out).flatMap((line) => {
    const named = /^(.*) \([^()]*\)$/.exec(line)?.[1] ?? ''
    // The name of a share can have " on " in it too: each place that it could be counts.
    return [...named.matchAll(/ on (?=\/)/g)].map(({ index }) => named.slice(index + ' on '.length))
  })
}

/** /proc/self/mountinfo, whose fifth word is the folder, with a space in it as \040. */
export function linuxMountsIn(out: string): string[] {
  return lines(out).flatMap((line) => {
    const folder = line.split(' ')[4]
    return folder ? [folder.replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(Number.parseInt(code, 8)))] : []
  })
}

/** What runs on this computer at one moment, for as many tasks as are looked at. */
export interface Runs {
  programs: Running[]
  /** `null`: Docker runs and did not say which containers do. */
  containers: SeenContainer[] | null
}

/**
 * What runs now, `null` when the system did not say it or not in which folders: a computer that is very busy does not
 * always answer in time, so it is asked again once.
 */
export async function runsNow(eyes: ComputerEyes, docker: LocalEyes['containers']): Promise<Runs | null> {
  const look = async () => {
    const seen = await eyes.programs()
    return seen?.placed ? seen.all : null
  }
  const programs = (await look()) ?? (await look())
  if (!programs) return null
  // Docker is asked only where that wakes nothing, and what sleeps has no containers that run.
  if (canAskDocker(programs, eyes.system) !== true) return { programs, containers: [] }
  const containers = (await docker()) ?? (await docker())
  return { programs, containers: containers?.filter(({ running }) => running) ?? null }
}

/**
 * What uses a folder of a task, by names: the programs that work in it, and the containers that the task made, that
 * compose started from it or that see something in it. Not what the engine itself has there and what ends with the
 * folder: its own git, and `shells`, the terminals of the task in which nothing runs. On Windows no program says where it
 * works, but the folder of one that runs cannot be moved there, so that one stays too.
 */
export function usersOf(
  { programs, containers }: Runs,
  task: { id: string; folders: readonly string[]; shells: readonly number[] },
  engine: number = process.pid,
): string[] {
  const byId = new Map(programs.map((one) => [one.id, one]))
  const isOwn = (one: Running): boolean => {
    if (task.shells.includes(one.id)) return true
    const seen = new Set<number>()
    for (let up: Running | undefined = one; up && !seen.has(up.id); up = byId.get(up.parent)) {
      if (up.parent === engine) return nameOf(up.file) === 'git'
      seen.add(up.id)
    }
    return false
  }
  const names = task.folders.flatMap(namesOf)
  const isThere = (folder: string | null) => folder !== null && names.some((name) => isInside(name, folder))
  return [
    ...new Set([
      ...programs.filter((one) => isThere(one.folder) && !isOwn(one)).map(({ file }) => nameOf(file)),
      ...(containers ?? [])
        .filter((one) => one.task === task.id || isThere(one.folder) || one.mounts.some(isThere))
        .map(({ name }) => `the container ${name}`),
    ]),
  ]
}

/**
 * The file systems of Linux on which files never share their parts: ext4 and its like, f2fs, and the one in memory. On
 * others, like btrfs and xfs, two files can, and the system does not say it as macOS does.
 */
const SHARE_NOTHING = [0xef53, 0xf2f52010, 0x01021994]

/**
 * Adds up what only the files of a folder have, in bytes. A file with several names, like a package that pnpm linked, is
 * free only with the last of them, so it counts when all of them are in the folder. macOS copies a file without copying
 * what is in it (`clonefile`), as pnpm does there too: what such a file shares with others stays with these, and
 * getattrlist(2), 220, says how much is its own, ATTR_CMNEXT_PRIVATESIZE of sys/attr.h. `du` counts all of both in full.
 * It follows no link and leaves out what is on another disk.
 */
const FREES = `use strict;
my ($root, $clones) = @ARGV;
my @top = lstat $root or exit 1;
my ($sum, %named) = (0);
my @folders = ($root);
my $asked = pack 'S2 L5', 5, 0, 0x80000000, 0, 0, 0, 8;
while (defined(my $folder = pop @folders)) {
  opendir my $open, $folder or next;
  for my $name (readdir $open) {
    next if $name eq '.' or $name eq '..';
    my $path = "$folder/$name";
    my @file = lstat $path or next;
    if (-d _) { push @folders, $path if $file[0] == $top[0]; next }
    next unless -f _;
    my $size = $file[12] * 512;
    if ($clones) {
      my $said = "\\0" x 40;
      if (syscall(220, $path, $asked, $said, 40, 0x21) != 0) { next if $! == 2; exit 2 }
      my ($which, $own) = unpack 'x20 L Q', $said;
      exit 2 unless $which & 8;
      $size = $own;
    }
    if ($file[3] == 1) { $sum += $size; next }
    my $one = $named{$file[1]} ||= [0, $file[3], $size];
    $one->[0]++;
  }
}
for my $one (values %named) { $sum += $one->[2] if $one->[0] >= $one->[1] }
print $sum;`

/**
 * What surely gets free when a folder goes, in bytes: often far less than it takes, like 29 of 415 MB for a task of
 * Vecdo itself, whose packages every other task has too. `null` where the system does not say it, never 0.
 */
export async function freesOf(folder: string): Promise<number | null> {
  try {
    if (isWindows || lstatSync(folder).isSymbolicLink()) return null
    const mac = process.platform === 'darwin'
    if (!mac && !SHARE_NOTHING.includes(Number((await statfs(folder)).type))) return null
    // Nothing of the environment of the engine changes what the script does.
    const out = await said(systemProgram('perl'), ['-e', FREES, folder, mac ? '1' : ''], { ms: MEASURE_MS, env: {} })
    return /^\d+$/.test(out) ? Number(out) : null
  } catch {
    return null
  }
}
