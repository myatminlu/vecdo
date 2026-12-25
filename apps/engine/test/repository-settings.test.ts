import { expect, test } from 'vitest'
import { areHarmless, isHarmless } from '../src/repository-settings.ts'

// Which settings of a repository Vecdo knows as harmless (repository-settings.ts). What it does not know is not.

test('what many repositories have is harmless', () => {
  for (const [key, value] of [
    ['core.repositoryformatversion', '0'],
    ['core.ignorecase', 'true'],
    ['core.hookspath', '.husky/_'],
    ['core.fsmonitor', 'true'],
    ['core.sshcommand', 'ssh -i ~/.ssh/id_work -o IdentitiesOnly=yes -F /dev/null'],
    ['core.sshcommand', "ssh -i '/Users/me/my keys/id' -p 2222"],
    ['remote.origin.url', 'git@github.com:me/shop.git'],
    ['remote.origin.url', 'https://github.com/me/shop.git'],
    ['remote.origin.url', '../shop.git'],
    ['remote.my.fork.pushurl', 'ssh://git@github.com/me/shop.git'],
    ['remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'],
    ['branch.main.merge', 'refs/heads/main'],
    ['branch.main.vscode-merge-base', 'origin/main'],
    ['branch.feature/a.b.remote', 'origin'],
    ['branch.main.description', 'Two\nlines'],
    ['submodule.lib.url', 'https://example.com/lib.git'],
    ['submodule.lib.update', 'rebase'],
    ['user.email', 'me@example.com'],
    ['commit.gpgsign', 'true'],
    ['gpg.format', 'ssh'],
    ['rerere.enabled', 'true'],
    ['extensions.worktreeconfig', 'true'],
    ['extensions.refstorage', 'reftable'],
    ['alias.x', '!anything'],
    ['credential.helper', 'osxkeychain'],
    ['credential.https://example.com.helper', ''],
    ['credential.https://example.com.username', 'me'],
    ['filter.lfs.clean', 'git-lfs clean -- %f'],
    ['filter.lfs.process', 'git-lfs filter-process'],
    ['filter.lfs.required', 'true'],
    ['lfs.https://example.com/me/shop.git/info/lfs.access', 'basic'],
    ['merge.ours.driver', 'true'],
    ['http.postbuffer', '524288000'],
  ] as const)
    expect(isHarmless(key, value), `${key}=${value}`).toBe(true)
})

test('what starts a program or sends something elsewhere is not, nor what nobody knows', () => {
  for (const [key, value] of [
    ['core.fsmonitor', 'bad'],
    ['extensions.refstorage', 'files:///elsewhere/.git'],
    ['core.sshcommand', 'bad'],
    ['core.sshcommand', 'ssh -o ProxyCommand=bad'],
    ['core.sshcommand', 'ssh -F ./config'],
    ['core.sshcommand', 'ssh -i key; bad'],
    ['core.sshcommand', 'ssh -i "$(bad)"'],
    ['core.gitproxy', 'bad'],
    ['core.askpass', 'bad'],
    ['core.alternaterefscommand', 'bad'],
    ['core.attributesfile', '/tmp/a'],
    ['credential.helper', '!bad'],
    ['credential.helper', 'store --file /tmp/a'],
    ['credential.https://example.com.helper', '/tmp/bad'],
    ['diff.external', 'bad'],
    ['diff.bad.command', 'bad'],
    ['diff.bad.textconv', 'bad'],
    ['filter.bad.clean', 'bad'],
    ['filter.bad.smudge', 'bad'],
    ['filter.bad.process', 'bad'],
    ['filter.lfs.clean', 'bad'],
    ['filter.lfs.clean', 'git-lfs clean -- %f; bad'],
    ['gc.recentobjectshook', 'bad'],
    ['gpg.program', 'bad'],
    ['gpg.ssh.program', 'bad'],
    ['gpg.ssh.defaultkeycommand', 'bad'],
    ['hook.bad.command', 'bad'],
    ['hook.bad.event', 'pre-commit'],
    ['http.proxy', 'http://example.com'],
    ['http.sslverify', 'false'],
    ['http.cookiefile', '/tmp/a'],
    ['http.extraheader', 'a: b'],
    ['http.https://example.com.proxy', 'http://example.com'],
    ['include.path', '../more'],
    ['includeif.onbranch:other.path', '../more'],
    ['interactive.difffilter', 'bad'],
    ['lfs.url', 'https://example.com'],
    ['lfs.customtransfer.bad.path', 'bad'],
    ['lfs.extension.bad.clean', 'bad'],
    ['merge.bad.driver', 'bad %A'],
    ['merge.autostash', 'true'],
    ['branch.main.mergeoptions', '--strategy=bad'],
    ['pack.packsizelimit.bad', 'bad'],
    ['protocol.ext.allow', 'always'],
    ['protocol.allow', 'always'],
    ['remote.origin.proxy', 'http://example.com'],
    ['remote.origin.receivepack', 'bad'],
    ['remote.origin.uploadpack', 'bad'],
    ['remote.origin.url', 'ext::bad'],
    ['remote.origin.pushurl', 'bad::address'],
    ['remote.origin.url', '-bad'],
    ['remote.origin.url', 'https://example.com/a\nb'],
    ['remote.origin.vcs', 'bad'],
    ['sendemail.smtpserver', '/tmp/bad'],
    ['submodule.lib.update', '!bad'],
    ['submodule.lib.url', 'ext::bad'],
    ['tar.bad.command', 'bad'],
    ['uploadpack.packobjectshook', 'bad'],
    ['url.https://example.com/.insteadof', 'https://github.com/'],
    ['remote.a\tb.url', 'https://example.com'],
    ['nobody.knows', 'this'],
    ['core.nobodyknows', 'this'],
    ['nothing', ''],
  ] as const)
    expect(isHarmless(key, value), `${key}=${value}`).toBe(false)
})

test('all own settings count, and none of the user, as git lists them', () => {
  const listed = (...settings: [string, string][]) => settings.map((each) => `${each.join('\0')}\0`).join('')
  expect(areHarmless(listed(['local', 'core.bare\nfalse'], ['global', 'filter.mine.clean\nmine']))).toBe(true)
  expect(areHarmless(listed(['system', 'core.sshcommand\nmine'], ['local', 'core.bare']))).toBe(true)
  expect(areHarmless(listed(['local', 'core.bare\nfalse'], ['local', 'filter.bad.clean\nbad']))).toBe(false)
  expect(areHarmless(listed(['worktree', 'filter.bad.clean\nbad']))).toBe(false)
  // A setting without a value means yes.
  expect(areHarmless(listed(['local', 'core.fsmonitor']))).toBe(true)
  expect(areHarmless('')).toBe(true)
})
