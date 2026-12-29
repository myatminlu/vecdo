import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { ownRepository, remotesOf } from '../src/remotes.ts'
import { temporaryFolder } from './helpers.ts'

/** A folder with these settings of git. */
function folderWith(settings: string): string {
  const folder = temporaryFolder()
  mkdirSync(join(folder, '.git'))
  writeFileSync(join(folder, '.git', 'config'), settings)
  return folder
}
const remote = (name: string, url: string, more = '') => `[remote "${name}"]\n\turl = ${url}\n${more}`

test('the repository of a project is that of origin, or of its only remote', () => {
  const upstream = remote('upstream', 'https://github.com/team/shop')
  const origin = remote('origin', 'git@github.com:Me/Shop.git', '\tpushurl = https://github.com/me/other.git\n')
  expect(ownRepository(folderWith(`[core]\n\tbare = false\n${upstream}${origin}`))).toBe('me/shop')
  expect(ownRepository(folderWith(upstream))).toBe('team/shop')
  expect(ownRepository(folderWith(remote('origin', 'https://Git.Example.com/me/shop.git')))).toBe(
    'git.example.com/me/shop',
  )
  // Which one of several it is nobody can tell, nor what a folder on this computer is on a server.
  expect(ownRepository(folderWith(`${upstream}${remote('fork', 'https://github.com/me/shop')}`))).toBeNull()
  expect(ownRepository(folderWith(remote('origin', '/srv/git/shop.git')))).toBeNull()
  // Only a remote counts, and not what another part of the settings has.
  expect(
    ownRepository(folderWith('[url "https://github.com/evil/shop"]\n\turl = https://github.com/evil/x\n')),
  ).toBeNull()
  expect(ownRepository(temporaryFolder())).toBeNull()
})

test('all remotes of a folder are found, also of a worktree and where only pushes go there', () => {
  const folder = folderWith(
    `${remote('origin', 'https://github.com/me/shop', '\tpushurl = "https://github.com/me/live"\n')}`,
  )
  const both = [
    { name: 'origin', repository: 'me/shop', isPush: false },
    { name: 'origin', repository: 'me/live', isPush: true },
  ]
  expect(remotesOf(folder)).toEqual(both)
  const worktree = temporaryFolder()
  writeFileSync(join(worktree, '.git'), `gitdir: ${join(folder, '.git', 'worktrees', 'one')}\n`)
  expect(remotesOf(worktree)).toEqual(both)
})
