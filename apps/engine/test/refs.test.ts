import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { branchesIn, writtenBy } from '../src/refs.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// The names that a repository has for its commits, as its files say them (refs.ts).

function names() {
  const repository = temporaryRepository()
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repository, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
  const at = join(repository, '.git')
  const commit = git('rev-parse', 'HEAD')
  /** A file among the names of git, whatever git would say of it. */
  const put = (name: string, text = `${commit}\n`) => {
    mkdirSync(dirname(join(at, name)), { recursive: true })
    writeFileSync(join(at, name), text)
  }
  return { git, at, commit, put, by: (name: string, gitDir = at) => writtenBy(name, { gitDir, common: at }) }
}

test('a name writes the branch or the tag that is called so, also one that lies packed, and a new one is there soon', () => {
  const { git, by } = names()
  git('branch', 'feature/one')
  git('tag', 'v1')
  const is = () => ['main', 'feature/one', 'v1', 'feature/two'].map((name) => by(name))
  expect(is()).toEqual(['branch', 'branch', 'tag', 'nothing'])
  git('pack-refs', '--all')
  expect(is()).toEqual(['branch', 'branch', 'tag', 'nothing'])
})

test('one that stands for another, or that git finds in another place, says not what it writes', () => {
  const { git, at, commit, put, by } = names()
  git('branch', 'feature/one')
  git('symbolic-ref', 'refs/heads/short', 'refs/heads/main')
  git('symbolic-ref', 'refs/tags/alias', 'refs/heads/main')
  git('symbolic-ref', 'refs/kept/this', 'refs/heads/main')
  put('refs/other/one')
  put('refs/remotes/origin/one')
  put('refs/remotes/upstream/HEAD', 'ref: refs/remotes/upstream/main\n')
  for (const name of ['short', 'alias', 'kept/this', 'other/one', 'origin/one', 'upstream', 'HEAD'])
    expect(by(name), name).toBeNull()
  // A link of the disk in the place of a name, and one that nobody can read.
  symlinkSync(join(at, 'refs', 'heads', 'main'), join(at, 'refs', 'heads', 'linked'))
  put('refs/heads/broken', 'nothing that git knows')
  for (const name of ['linked', 'broken']) expect(by(name), name).toBeNull()
  // What a merge or a fetch leaves there is a name for git too, but a file of its settings is none.
  put('ORIG_HEAD', `${commit}\n`)
  expect(by('ORIG_HEAD')).toBeNull()
  expect(by('config')).toBe('nothing')
  expect(by('feature/one')).toBe('branch')
})

test('a worktree has names of its own beside those that all share', () => {
  const { git, commit, by } = names()
  const folder = join(temporaryFolder(), 'task')
  git('worktree', 'add', '--quiet', '-b', 'task/one', folder)
  const gitDir = readFileSync(join(folder, '.git'), 'utf8').slice('gitdir: '.length).trim()
  expect(by('task/one', gitDir)).toBe('branch')
  mkdirSync(join(gitDir, 'refs', 'worktree'), { recursive: true })
  writeFileSync(join(gitDir, 'refs', 'worktree', 'x'), `${commit}\n`)
  expect(by('worktree/x', gitDir)).toBeNull()
  expect(by('worktree/x')).toBe('nothing')
})

test('the branches of a repository are its own and those of its servers, with the main one of each server', () => {
  const { git, at, commit, put } = names()
  git('branch', 'feature/one')
  put('refs/remotes/origin/develop')
  put('refs/remotes/origin/fix/two')
  put('refs/remotes/origin/HEAD', 'ref: refs/remotes/origin/develop\n')
  // One that leads elsewhere is the main one of nobody.
  put('refs/remotes/upstream/HEAD', 'ref: refs/heads/feature/one\n')
  const all = ['develop', 'feature/one', 'fix/two', 'main']
  const found = () => {
    const { names: known, mains } = branchesIn(at)
    return { names: [...known].sort(), mains: [...mains] }
  }
  expect(found()).toEqual({ names: all, mains: ['develop'] })
  git('pack-refs', '--all')
  appendFileSync(join(at, 'packed-refs'), `${commit} refs/remotes/origin/later\n^${commit}\n`)
  expect(found()).toEqual({ names: [...all, 'later'].sort(), mains: ['develop'] })
  rmSync(at, { recursive: true })
  expect(found()).toEqual({ names: [], mains: [] })
})
