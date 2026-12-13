import { execFileSync } from 'node:child_process'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { type Concern, concernsOf, forReadOnlyTurns, type Outside } from '../src/policy.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// R5-3 of the re-review of 65dbce5: B1's "unknown writer" asked about common lines that change no script, like
// git pull && ./gradlew build. Now git asks only when the script differs between the disk and what the command brings
// in, an archive tool writes only into its folder, and a call that only reads a file, like git add x.sh or bash -n x.sh,
// or the script itself, writes nothing to it by its name.

const concerns = (command: string, folder: string, computer: Outside = false): Concern[] =>
  concernsOf(command, folder, undefined, 0, computer, 'sh')
/** What a line asks, each once, as the question lists it. */
const titles = (command: string, folder: string, computer: Outside = false) => [
  ...new Set(
    concerns(command, folder, computer)
      .filter((concern) => !concern.told)
      .map(({ title }) => title),
  ),
]
const UNREADABLE = 'Run a script that Vecdo cannot read first?'
const PUSH = 'Push and overwrite what is on the server?'

const git = (folder: string, ...args: string[]) =>
  execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function write(folder: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
}

const SCRIPTS = {
  'scripts/test.sh': 'echo test\n',
  'scripts/dev.sh': 'echo dev\n',
  'deploy.sh': 'echo deploy\n',
  gradlew: '#!/bin/sh\necho build\n',
  'push.sh': 'git push --force origin main\n',
}

/** A clone of a repository with scripts, on main, which follows origin/main. */
function project(): { server: string; work: string } {
  const server = temporaryRepository()
  write(server, SCRIPTS)
  git(server, 'add', '-A')
  git(server, 'commit', '--quiet', '-m', 'Scripts')
  const work = join(temporaryFolder(), 'work')
  execFileSync('git', ['-c', 'core.autocrlf=false', 'clone', '--quiet', '-c', 'core.autocrlf=false', server, work], {
    stdio: 'pipe',
  })
  git(work, 'config', 'user.name', 'Test')
  git(work, 'config', 'user.email', 'test@example.com')
  return { server, work }
}

/** A commit on a branch of `folder` with these files, made without changing its work tree. */
function branchWith(folder: string, branch: string, files: Record<string, string>) {
  const index = join(temporaryFolder(), 'index')
  const env = { ...process.env, GIT_INDEX_FILE: index }
  const run = (...args: string[]) =>
    execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', env, stdio: ['pipe', 'pipe', 'pipe'] }).trim()
  run('read-tree', 'HEAD')
  for (const [path, text] of Object.entries(files)) {
    const blob = execFileSync('git', ['-C', folder, 'hash-object', '-w', '--stdin'], { input: text, encoding: 'utf8' })
    run('update-index', '--add', '--cacheinfo', `100755,${blob.trim()},${path}`)
  }
  const tree = run('write-tree')
  const commit = run('commit-tree', tree, '-p', 'HEAD', '-m', branch)
  git(folder, 'update-ref', `refs/heads/${branch}`, commit)
}

test('R5-3: the common lines of the re-review that change no script ask nothing, and reviewers may run them', () => {
  const { work } = project()
  git(work, 'branch', 'same')
  // So that git checkout - goes back to same.
  git(work, 'checkout', '--quiet', 'same')
  git(work, 'checkout', '--quiet', 'main')
  write(work, { 'fixtures.zip': '', 'fixtures.tgz': '' })
  mkdirSync(join(work, 'fixtures'))
  for (const line of [
    'git pull && ./gradlew build',
    'git pull --rebase && ./scripts/test.sh',
    'git pull origin main && ./scripts/test.sh',
    'git switch -c feature && ./scripts/dev.sh',
    'git checkout -b feature && ./scripts/dev.sh',
    'git stash && ./scripts/test.sh && git stash pop',
    'git fetch && git merge origin/main && ./gradlew test',
    'git add deploy.sh && ./deploy.sh',
    'git commit -m "Run deploy.sh" deploy.sh && ./deploy.sh',
    'git diff deploy.sh && ./deploy.sh',
    'unzip -o fixtures.zip -d fixtures && ./scripts/test.sh',
    'tar xzf fixtures.tgz -C fixtures && ./scripts/test.sh',
    'tar -xzf fixtures.tgz --directory=fixtures && ./scripts/test.sh',
    'bash -n deploy.sh && ./deploy.sh',
    'sh -n "$X" && ./deploy.sh',
    './scripts/test.sh && ./scripts/test.sh',
    'bash scripts/test.sh && bash scripts/test.sh',
    'git reset --hard && ./scripts/test.sh',
    'git reset --hard origin/main && ./scripts/test.sh',
    'git checkout -- scripts/test.sh && ./scripts/test.sh',
    'git restore scripts/test.sh && ./scripts/test.sh',
    'git checkout - ; git checkout same && ./scripts/test.sh',
  ]) {
    expect(titles(line, work), line).toEqual([])
    expect(titles(line, work, 'full'), line).toEqual([])
    expect(titles(line, work, true), line).toEqual([])
    if (!/git (pull|fetch)/.test(line)) expect(forReadOnlyTurns(line, work), line).toBe(true)
  }
})

test('R5-3: where there is no repository, git changes no script', () => {
  const folder = temporaryFolder()
  write(folder, SCRIPTS)
  for (const line of ['git pull && ./gradlew build', 'git stash && ./scripts/test.sh && git stash pop']) {
    expect(titles(line, folder), line).toEqual([])
  }
  // Unless the line makes one.
  for (const line of [
    'git init && git fetch ../x && git reset --hard FETCH_HEAD && ./scripts/test.sh',
    'git clone ../x . && ./scripts/test.sh',
    'mkdir .git && git reset --hard && ./scripts/test.sh',
  ]) {
    expect(titles(line, folder), line).toEqual([UNREADABLE])
  }
})

test('R5-3: a script that runs twice, or after bash -n, is read each time and asked once', () => {
  const { work } = project()
  for (const line of ['./push.sh && ./push.sh', 'bash -n push.sh && ./push.sh', 'sh push.sh && sh push.sh']) {
    expect(titles(line, work), line).toEqual([PUSH])
  }
  // What a script writes into another is in its own lines.
  write(work, { 'gen.sh': "echo 'git push --force origin main' > scripts/test.sh\n" })
  expect(titles('./gen.sh && ./scripts/test.sh', work)).toEqual([PUSH])
  // bash -i runs what it reads, also with -n.
  expect(titles('bash -ni push.sh', work)).toEqual([PUSH])
})

test('R5-3: git asks when the script that it brings in differs, or when Vecdo cannot tell', () => {
  const { server, work } = project()
  branchWith(work, 'other', { 'scripts/test.sh': 'git push --force origin main\n' })
  git(work, 'branch', 'same')
  // The server has another test.sh, which git fetch brought.
  write(server, { 'scripts/test.sh': 'git push --force origin main\n' })
  git(server, 'commit', '--quiet', '-am', 'Push')
  git(work, 'fetch', '--quiet')
  for (const line of [
    'git pull && ./scripts/test.sh',
    'git merge origin/main && ./scripts/test.sh',
    'git reset --hard origin/main && ./scripts/test.sh',
    'git rebase origin/main && ./scripts/test.sh',
    'git switch other && ./scripts/test.sh',
    'git checkout other && ./scripts/test.sh',
    'git checkout other -- scripts/test.sh && ./scripts/test.sh',
    'git restore --source other scripts/test.sh && ./scripts/test.sh',
    // A branch that is only on the server, which git would make here from there.
    'git switch elsewhere && ./scripts/test.sh',
    // Options that Vecdo does not know, and what changes where git looks or what it brings in.
    'git pull -s ours && ./scripts/test.sh',
    'git -c core.hooksPath=x checkout same && ./scripts/test.sh',
    'GIT_DIR=../x/.git git checkout same && ./scripts/test.sh',
    'cp other-index .git/index && git checkout -- scripts/test.sh && ./scripts/test.sh',
    "printf 'ref: refs/heads/other\\n' > .git/HEAD && git reset --hard && ./scripts/test.sh",
    'git update-ref refs/heads/same other && git reset --hard same && ./scripts/test.sh',
    'git branch -f same other && git checkout same && ./scripts/test.sh',
    'ln -s x y && git checkout same && ./scripts/test.sh',
    'git cherry-pick other && ./scripts/test.sh',
    'git checkout @{1} && ./scripts/test.sh',
  ]) {
    expect(titles(line, work), line).toContain(UNREADABLE)
    expect(forReadOnlyTurns(line, work), line).toBe(false)
  }
})

test('R5-3: what the disk, the index or a stash holds counts too', () => {
  const { work } = project()
  // Changed on the disk: git stash puts back the one of HEAD.
  write(work, { 'scripts/test.sh': 'echo changed\n' })
  expect(titles('git stash && ./scripts/test.sh', work)).toEqual([UNREADABLE])
  write(work, SCRIPTS)
  // Another one in the index, which git checkout -- puts on the disk.
  write(work, { 'scripts/test.sh': 'git push --force origin main\n' })
  git(work, 'add', 'scripts/test.sh')
  write(work, SCRIPTS)
  expect(titles('git checkout -- scripts/test.sh && ./scripts/test.sh', work)).toEqual([UNREADABLE])
  git(work, 'reset', '--quiet')
  expect(titles('git checkout -- scripts/test.sh && ./scripts/test.sh', work)).toEqual([])
  // A stash with another one, which git stash pop brings back.
  write(work, { 'scripts/test.sh': 'git push --force origin main\n' })
  git(work, 'stash', '--quiet')
  expect(titles('git stash pop && ./scripts/test.sh', work)).toEqual([UNREADABLE])
  expect(titles('git stash && ./scripts/test.sh && git stash pop', work)).toEqual([UNREADABLE])
  git(work, 'stash', 'drop', '--quiet')
  expect(titles('git stash && ./scripts/test.sh && git stash pop', work)).toEqual([])
})

test.runIf(process.platform === 'darwin' || process.platform === 'win32')(
  'R5-3: where the file system does not tell capitals apart, Test.sh of a branch is test.sh',
  () => {
    const { work } = project()
    branchWith(work, 'other', { 'scripts/Test.sh': 'git push --force origin main\n' })
    expect(titles('git checkout other && ./scripts/test.sh', work)).toEqual([UNREADABLE])
  },
)

test('R5-3: an archive tool asks when it may write the script, or where Vecdo cannot tell', () => {
  const { work } = project()
  mkdirSync(join(work, 'fixtures'))
  for (const line of [
    'unzip -o fixtures.zip && ./scripts/test.sh',
    'unzip -o fixtures.zip -d scripts && ./scripts/test.sh',
    'unzip -o fixtures.zip -d . && ./scripts/test.sh',
    'unzip -: fixtures.zip -d fixtures && ./scripts/test.sh',
    'unzip -o fixtures.zip -d "$OUT" && ./scripts/test.sh',
    'tar xzf fixtures.tgz && ./scripts/test.sh',
    'tar xzf fixtures.tgz -C scripts && ./scripts/test.sh',
    'tar xzfC fixtures.tgz scripts && ./scripts/test.sh',
    'tar -xzf fixtures.tgz -Cscripts && ./scripts/test.sh',
    'tar -xzf fixtures.tgz --dir scripts && ./scripts/test.sh',
    'tar -xPzf fixtures.tgz -C fixtures && ./scripts/test.sh',
    'tar -xzf fixtures.tgz -C fixtures --transform s/x/y/ && ./scripts/test.sh',
    'tar -xzf fixtures.tgz -C fixtures -C .. && ./scripts/test.sh',
    'tar -xzf fixtures.tgz -C fixtures -T list.txt && ./scripts/test.sh',
    'tar -xzf fixtures.tgz -C fixtures --files-from=list.txt && ./scripts/test.sh',
    '7z x fixtures.7z && ./scripts/test.sh',
    '7z x fixtures.7z -ofixtures -spf && ./scripts/test.sh',
    // Something else that changes files in the line, which could put a link where it writes.
    'ln -s ../scripts fixtures/x && unzip -o fixtures.zip -d fixtures && ./scripts/test.sh',
    'tar xf a.tar -C fixtures && unzip -o b.zip -d fixtures && ./scripts/test.sh',
    'git checkout -b x && unzip -o b.zip -d fixtures && ./scripts/test.sh',
  ]) {
    expect(titles(line, work), line).toEqual([UNREADABLE])
  }
  expect(titles('7z x fixtures.7z -ofixtures && ./scripts/test.sh', work)).toEqual([])
  expect(titles('tar -xzf fixtures.tgz -O > out.txt && ./scripts/test.sh', work)).toEqual([])
  // A folder that leads to the one of the script.
  symlinkSync(join(work, 'scripts'), join(work, 'tools'), process.platform === 'win32' ? 'junction' : 'dir')
  expect(titles('unzip -o fixtures.zip -d tools && ./scripts/test.sh', work)).toEqual([UNREADABLE])
})
