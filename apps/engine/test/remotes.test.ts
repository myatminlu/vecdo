import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { ownRepository, remotesOf, repositoriesIn } from '../src/remotes.ts'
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

test('GitHub under another name of the settings of ssh is GitHub, and the server of a company is not', () => {
  for (const host of ['github-work', 'github.com-work', 'work-github', 'work_github', 'ssh.github.com'])
    expect(ownRepository(folderWith(remote('origin', `git@${host}:me/shop.git`))), host).toBe('me/shop')
  // Somebody on GitHub may be called so too.
  expect(ownRepository(folderWith(remote('origin', 'git@github.com:github-tools/shop.git')))).toBe('github-tools/shop')
  for (const host of ['github.example.com', 'my-github.example.com', 'github.com.example', 'git.example.com'])
    expect(ownRepository(folderWith(remote('origin', `git@${host}:me/shop.git`))), host).toBe(`${host}/me/shop`)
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

test('the repositories of a project whose folder has no git of its own are those that lie right in it', () => {
  const shop = temporaryFolder()
  const put = (name: string, settings: string) => {
    mkdirSync(join(shop, name, '.git'), { recursive: true })
    writeFileSync(join(shop, name, '.git', 'config'), settings)
  }
  const found = () => repositoriesIn(shop).toSorted((a, b) => a.folder.localeCompare(b.folder))
  put('app', remote('origin', 'git@github.com:Acme/Shop_App.git'))
  put('backend', remote('origin', 'https://github.com/acme/shop_backend'))
  const both = [
    { folder: join(shop, 'app'), repository: 'acme/shop_app' },
    { folder: join(shop, 'backend'), repository: 'acme/shop_backend' },
  ]
  expect(found()).toEqual(both)
  // Not one that lies deeper, like among packages, nor one without a server.
  put('app/node_modules/tool', remote('origin', 'https://github.com/evil/tool'))
  put('alone', '[core]\n\tbare = false\n')
  // Nor one that is somewhere else: a link to it, a file that says where its git is, as a submodule has it, or a link there.
  const elsewhere = folderWith(remote('origin', 'https://github.com/evil/shop'))
  symlinkSync(elsewhere, join(shop, 'linked'), 'junction')
  for (const name of ['module', 'led', 'set']) mkdirSync(join(shop, name))
  writeFileSync(join(shop, 'module', '.git'), `gitdir: ${join(elsewhere, '.git')}\n`)
  symlinkSync(join(elsewhere, '.git'), join(shop, 'led', '.git'), 'junction')
  mkdirSync(join(shop, 'set', '.git'))
  symlinkSync(join(elsewhere, '.git', 'config'), join(shop, 'set', '.git', 'config'))
  writeFileSync(join(shop, 'notes.txt'), 'no folder')
  expect(found()).toEqual(both)
  // Whoever has very much in one folder has more there than one project, and with git of its own it is one itself.
  for (let n = 0; n < 300; n++) writeFileSync(join(shop, `${n}.txt`), '')
  expect(found()).toEqual([])
  expect(repositoriesIn(join(shop, 'nowhere'))).toEqual([])
  const whole = folderWith(remote('origin', 'https://github.com/acme/shop'))
  mkdirSync(join(whole, 'part', '.git'), { recursive: true })
  writeFileSync(join(whole, 'part', '.git', 'config'), remote('origin', 'https://github.com/evil/part'))
  expect(repositoriesIn(whole)).toEqual([])
})
