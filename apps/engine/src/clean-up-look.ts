import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { readFile, statfs } from 'node:fs/promises'
import { release } from 'node:os'
import { basename, dirname, join, posix, relative } from 'node:path'
import { gitWith, listedIn } from './backups.ts'
import { nameOf } from './computer.ts'
import { type ComputerEyes, canAskDocker, hasDockerDesktop, machineOf, type Running } from './computer-look.ts'
import { type LocalEyes, type SeenContainer, said } from './local-look.ts'
import { findOnPath, foundProgram, isInside, isWindows, realPath, systemProgram } from './platform.ts'
import { count } from './vecdo-bot-lines.ts'
import { mainOf, workIn } from './workspaces.ts'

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
/** The refs that each worktree has for itself, which go with it, unlike the branches and the stash. */
const OF_WORKTREE = ['refs/worktree/', 'refs/bisect/', 'refs/rewritten/']

/** The commit that a folder is at. Throws when git cannot say it. */
export async function headOf(folder: string): Promise<string> {
  const [head = ''] = await git(folder, ['rev-parse', '--verify', 'HEAD'])
  if (!head) throw new Error(`Git does not say where ${folder} is`)
  return head
}

/** A folder of a task, with its branch and those that it made there besides. */
export interface TaskPlace {
  path: string
  branch: string
  made: readonly string[]
}

/**
 * Why git keeps a folder whose work is all in the main branch, in words like "it has 2 stashed changes", `null` when it
 * does not. `brief`: without the name of a branch, which an agent chose. Throws when git cannot say it.
 */
export async function keptByGit({ made, ...task }: TaskPlace): Promise<{ why: string; brief: string } | null> {
  const log = await logOf(task.path)
  // Also those that nobody wrote down, like of an agent with Full access or of the user in its terminal.
  const place = { ...task, made: [...new Set([...made, ...(await madeBy(task.path, log))])] }
  const open = await openBranchOf(place)
  const isNot = (what: string) => `${what} is not in the main branch`
  if (open) return { why: isNot(`its branch ${open}`), brief: isNot('another branch of it') }
  const why = await onlyInGit(place, log)
  return why === null ? null : { why, brief: why }
}

/** What git did in a folder, from its log there, the newest first. None when it has no log. */
interface Entry {
  commit: string
  /** Like "commit: Fix the form" or "checkout: moving from main to fix". */
  what: string
}
const commitOf = ({ commit }: Entry): string => commit
const logOf = async (path: string): Promise<Entry[]> =>
  (await git(path, ['log', '-g', '--format=%H%x09%gs', 'HEAD', '--']).catch(() => [])).map((line) => {
    const at = line.indexOf('\t')
    return { commit: line.slice(0, at), what: line.slice(at + 1) }
  })

/** What git writes down of a commit that was made there. A merge that only moved a branch forward made none. */
const MADE = /^(?:(?:commit|rebase|cherry-pick|revert|am)\b|(?:merge|pull)\b[^:]*: Merge made)/

/**
 * The branches that a folder was on and whose newest commit was made in it. Not one that it only looked at, like one of
 * the user.
 */
async function madeBy(path: string, log: Entry[]): Promise<string[]> {
  const own = new Set(log.filter(({ what }) => MADE.test(what)).map(commitOf))
  const names = new Set(log.flatMap(({ what }) => /^checkout: moving from (\S+) to (\S+)$/.exec(what)?.slice(1) ?? []))
  const made: string[] = []
  for (const name of names) {
    const [tip] = await git(path, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).catch(() => [])
    if (tip !== undefined && own.has(tip)) made.push(name)
  }
  return made
}
/**
 * What git writes down of the steps of a rebase: each makes a commit that is a copy of one that was there before, alone
 * or put together, and those of a rebase that was given up, or that came before the last of a few, are on no branch.
 * Not `continue`: that commit has what somebody wrote where the rebase stopped, like how a conflict was solved.
 */
const COPIED = /^(?:rebase|pull)\b[^:]*\((?:start|pick|fixup|squash|reword|finish|abort)\):/

/**
 * Another branch that a task made and that is not in the main branch, like that of a second pull request. It stays in the
 * repository when the folder goes, but the work on it is not over.
 */
async function openBranchOf({ path, branch, made }: TaskPlace): Promise<string | null> {
  const main = await mainOf(path)
  if (!main) return null
  for (const name of new Set(made)) {
    if (name === branch) continue
    const [tip] = await git(path, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).catch(() => [])
    const isIn = async (ref: string) => tip === undefined || workIn(path, tip, ref)
    if (!(await isIn(main.ref)) && !(await isIn(`refs/heads/${main.name}`))) return name
  }
  return null
}

/** What git has of the work in a folder that no commit of a branch has, or that goes with the folder. */
async function onlyInGit({ path, branch, made }: TaskPlace, log: Entry[]): Promise<string | null> {
  const [own = ''] = await git(path, ['rev-parse', '--absolute-git-dir'])
  if (!own) throw new Error(`Git does not say where it keeps ${path}`)
  if (IN_THE_MIDDLE.some((name) => existsSync(join(own, name)))) return 'git is in the middle of something in it'
  if (existsSync(join(own, 'locked'))) return 'somebody locked it in git'
  if ((await git(path, ['for-each-ref', '--count=1', '--format=%(refname)', ...OF_WORKTREE])).length > 0)
    return 'git has refs that go with its folder'
  // Git keeps the branches of such a repository in files of its own, and Vecdo does not put one back in there yet.
  const [format] = await git(path, ['rev-parse', '--show-ref-format']).catch(() => [])
  if (format === 'reftable') return 'git keeps its branches in a way in which Vecdo cannot restore it yet'
  // The commits of a submodule are in the folder that git has of the worktree, and nobody knows whether they are pushed.
  // Those of a repository that was cloned into it are in there, and git does not say what is not committed in either.
  const isFull = (folder: string) => existsSync(folder) && readdirSync(folder).length > 0
  const listed = await listedIn(path)
  const others = listed.filter(({ submodule }) => submodule)
  if (isFull(join(own, 'modules')) || others.some((one) => isFull(join(path, one.path)))) return 'it has submodules'
  // One that was begun in a folder of the project, whose files are in the commits of the project too: git never names it.
  const folders = new Set<string>()
  for (const one of listed.filter(({ submodule }) => !submodule))
    for (let at = posix.dirname(one.path); at !== '.' && !folders.has(at); at = posix.dirname(at)) folders.add(at)
  if ([...folders].some((folder) => lstatSync(join(path, folder, '.git'), { throwIfNoEntry: false })))
    return 'another repository of git is in it'

  // Another worktree in it, like one that an agent made there: git would forget it with the folder. Only one that is
  // there, because any task can write another place down for its own.
  const worktrees = (await git(path, ['worktree', 'list', '--porcelain']))
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))
  if (worktrees.some((other) => isWithin(path, other) && !isWithin(other, path) && existsSync(join(other, '.git'))))
    return 'another worktree of git is in it'

  const been = log.map(commitOf)
  // Not one that is empty by now: git leaves out what is some months old, and does not keep such commits either.
  if (been.length === 0) return 'git has no log of what was done in it'
  const [now] = await git(path, ['branch', '--show-current'])
  const known = [...new Set([branch, ...made, ...(now ? [now] : [])])]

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
  const had = (branch: string) => git(path, ['log', '-g', '--format=%H', `refs/heads/${branch}`, '--']).catch(() => [])
  const before = (await Promise.all(known.map(had))).flat()
  const done = log.filter(({ what }) => !COPIED.test(what)).map(commitOf)
  const asked = [...new Set(done), ...[...new Set(before)].map((commit) => `^${commit}`)].join('\n')
  const args = ['rev-list', '--count', '--ignore-missing', '--stdin', '--not', '--glob=*']
  const [said] = await git(path, args, `${asked}\n`)
  const nowhere = Number(said)
  if (!said || !Number.isSafeInteger(nowhere)) throw new Error(`Git does not say which commits only ${path} has`)
  return nowhere > 0 ? `${count(nowhere, 'commit')} made in it ${nowhere === 1 ? 'is' : 'are'} on no branch` : null
}

/**
 * What of the paths that a task handed over only its folder has: those that are there and that git ignores, like the
 * installer that it built in dist/, also when git ignores only what is in dist/. Nobody made a copy of them, and nothing
 * brings them back. By their names in it.
 */
export async function handedOnlyHere(folder: string, handed: readonly string[]): Promise<string[]> {
  const real = realPath(folder)
  const names = handed.flatMap((path) => {
    if (!lstatSync(path, { throwIfNoEntry: false })) return []
    // By where the path itself is, not by what a link in its place leads to: that stays.
    const at = join(realPath(dirname(path)), basename(path))
    return isInside(real, at) && at !== real ? [relative(real, at)] : []
  })
  // What git does not ignore is in a commit, or was found before as not committed.
  // With the letters that they wrote, big or small, by which a Mac finds it all the same, and git does not by itself. It
  // knows only those of English as the same, so the rules are asked for that name too.
  const args = ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '--']
  const ignored = await Promise.all(names.map((name) => git(folder, [...args, `:(icase,literal)${name}`])))
  const byRule = await ruledOut(folder, names)
  return names.filter((name, n) => (ignored[n] ?? []).length > 0 || byRule.has(name))
}

/** Which of these names git ignores in a folder, by its rules alone. */
async function ruledOut(folder: string, names: string[]): Promise<Set<string>> {
  if (names.length === 0) return new Set()
  const args = ['--no-optional-locks', 'check-ignore', '-z', '--stdin']
  const said = await gitWith(folder, args, names.map((name) => `${name}\0`).join('')).catch((error) => {
    if ((error as { code?: unknown }).code === 1) return '' // it ignores none of them
    throw error
  })
  return new Set(said.split('\0'))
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
 * Whether another disk is in `folder`. By the names alone, as the system says them: to look at the place of a share whose
 * server does not answer would hold up all of Vecdo.
 */
export const hasDisk = (folder: string, mounts: readonly string[]): boolean =>
  namesOf(folder).some((one) => mounts.some((at) => isInside(one, at)))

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
    // The name of a share can have " on " in it too: each place that it could be counts. So does the other name of what
    // is on the disk of the user, under which a folder of theirs is not known.
    return [...named.matchAll(/ on (?=\/)/g)].flatMap(({ index }) => {
      const at = named.slice(index + ' on '.length)
      return at.startsWith(`${DATA_DISK}/`) ? [at, at.slice(DATA_DISK.length)] : [at]
    })
  })
}
/** Where macOS has the disk of the user, whose folders it shows as if they were on the one of the system. */
const DATA_DISK = '/System/Volumes/Data'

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
  /** `null`: some may run and nobody can say which, or Docker did not say it. */
  containers: SeenContainer[] | null
  /** Why that is not known, in words like "Docker did not say which containers use its folder". */
  unseen: string
}

/**
 * What runs now, `null` when the system did not say it or not in which folders: a computer that is very busy does not
 * always answer in time, so it is asked again once.
 */
export async function runsNow(
  eyes: ComputerEyes,
  docker: LocalEyes['containers'],
  { hasDocker = isDockerThere, dockerOutside = whereDockerIs }: Partial<typeof DOCKER> = {},
): Promise<Runs | null> {
  const look = async () => {
    const seen = await eyes.programs()
    return seen?.placed ? seen.all : null
  }
  const programs = (await look()) ?? (await look())
  if (!programs) return null
  // Docker is asked only where that wakes nothing. Something else that may have containers cannot be asked at all.
  const outside = eyes.system === 'linux' ? dockerOutside(programs) : 'none'
  const desktop = hasDockerDesktop(programs)
  const known = canAskDocker(programs, eyes.system)
  // On Windows nothing tells whether the machine of Docker Desktop sleeps, which it hardly ever does there: it is asked.
  const asks =
    known || outside === 'asks' || (desktop && eyes.system === 'windows') || (outside === 'unseen' ? null : known)
  const unseen = asks === null ? OTHER_CONTAINERS : 'Docker did not say which containers use its folder'
  if (asks === null) return { programs, unseen, containers: null }
  // A computer without Docker, on which some other virtual machine runs, has no containers that see its folders.
  const isNone = () => !hasDocker() && !desktop && outside === 'none' && machineOf(programs).length === 0
  if (!asks || isNone()) return { programs, unseen, containers: [] }
  const containers = (await docker(true)) ?? (await docker(true))
  return { programs, unseen, containers: containers?.filter(({ running }) => running) ?? null }
}

const isDockerThere = (): boolean =>
  (foundProgram('docker') ?? findOnPath(isWindows ? 'docker.exe' : 'docker')) !== null

/**
 * A Docker on Linux whose server is not among the programs that Vecdo sees. `asks`: it can be asked, because its server is
 * outside, where a question starts nothing: that of Docker Desktop, beside a Linux of Windows, or that of the computer
 * around the container that Vecdo runs in. `unseen`: the system shows no programs of others, so it may run or not.
 */
function whereDockerIs(programs: readonly Running[]): 'none' | 'asks' | 'unseen' {
  if (!existsSync('/var/run/docker.sock') && !process.env.DOCKER_HOST) return 'none'
  if (/microsoft/i.test(release()) || existsSync('/.dockerenv')) return 'asks'
  return programs.some(({ id }) => id === 1) ? 'none' : 'unseen'
}
const DOCKER = { hasDocker: isDockerThere, dockerOutside: whereDockerIs }

const OTHER_CONTAINERS =
  'something that is not Docker may run containers now, like Podman or a virtual machine, and Vecdo cannot see whether one uses its folder'

/**
 * What uses a folder of a task, by names: the programs that work in it or were started from it, like an app that was built
 * there, and the containers that the task made, that compose started from it or that see something in it. Not what the
 * engine itself has there and what ends with the folder: its own git, and `shells`, the terminals of the task in which
 * nothing runs. On Windows no program says where it works, but the folder of one that runs cannot be moved there, so that
 * one stays too, and a task with an open terminal is not asked for here at all.
 */
export function usersOf(
  { programs, containers }: Pick<Runs, 'programs' | 'containers'>,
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
      ...programs
        .filter((one) => (isThere(one.folder) || isThere(one.file)) && !isOwn(one))
        .map(({ file }) => nameOf(file)),
      ...(containers ?? [])
        .filter((one) => one.task === task.id || isThere(one.folder) || one.mounts.some(isThere))
        .map(({ name }) => `the container ${name}`),
    ]),
  ]
}

/**
 * Whether somebody else has folders in `folder`, like what a container of root built there on Linux: Vecdo may move the
 * folder, but not remove what is in those. `null` when it cannot be seen.
 */
export async function hasForeign(folder: string, own = process.getuid?.()): Promise<boolean | null> {
  if (process.platform !== 'linux' && own === process.getuid?.()) return false
  // One of the user's own that they closed to themselves says nothing, and is not gone into: it is not removed either.
  const closed = ['-type', 'd', '-user', String(own), '!', '-perm', '-500', '-prune']
  const args = [folder, '-xdev', ...closed, '-o', '-type', 'd', '!', '-user', String(own), '-print', '-quit']
  return said(systemProgram('find'), args, { ms: MEASURE_MS }).then(
    (out) => out.trim() !== '',
    () => null,
  )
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
