import { execFileSync } from 'node:child_process'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, onTestFinished, vi } from 'vitest'
import { notOnWindowsYet, temporaryFolder, temporaryRepository } from './helpers.ts'
import { commitIn, git, startKeeping } from './kept-setup.ts'

// What a forced push takes away on a server is fetched from there first, also from one that wants a sign-in.

vi.setConfig({ testTimeout: 180_000 })

/** A server of git that gives the repositories of a folder to read, only with a name and a password. */
async function privateServer(folder: string): Promise<string> {
  const allowed = `Basic ${Buffer.from('test:let-me-in').toString('base64')}`
  const server = createServer(({ url = '', headers }, answer) => {
    if (headers.authorization !== allowed) {
      answer.writeHead(401, { 'WWW-Authenticate': 'Basic realm="test"' }).end()
      return
    }
    const file = join(folder, new URL(url, 'http://localhost').pathname)
    if (statSync(file, { throwIfNoEntry: false })?.isFile()) answer.writeHead(200).end(readFileSync(file))
    else answer.writeHead(404).end()
  })
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
  onTestFinished(() => void server.close())
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

notOnWindowsYet(
  "a forced push of the task's own branch is kept first where only the settings of the system know the sign-in",
  async () => {
    // As Xcode's git has it: the program that knows the sign-in of the user is named in the settings of the system alone.
    const settings = join(temporaryFolder(), 'gitconfig')
    const helper = '!f() { echo username=test; echo password=let-me-in; }; f'
    writeFileSync(settings, `[credential]\n\thelper = "${helper}"\n`)
    vi.stubEnv('GIT_CONFIG_SYSTEM', settings)
    onTestFinished(() => void vi.unstubAllEnvs())

    const servers = temporaryFolder()
    const server = join(servers, 'shop.git')
    const repository = temporaryRepository()
    execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', server])
    git(repository, 'remote', 'add', 'origin', server)
    git(repository, 'push', '--quiet', '-u', 'origin', 'main')
    const { say, backups, workspace } = await startKeeping(repository)
    const { path, branch } = workspace
    const there = commitIn(path, 'first-try')
    git(path, 'push', '--quiet', 'origin', branch)
    git(server, 'update-server-info')
    git(path, 'reset', '--quiet', '--hard', 'main')
    commitIn(path, 'second-try')
    git(path, 'remote', 'set-url', 'origin', `${await privateServer(servers)}/shop.git`)

    // The server only reads, so the push itself is left to the asking: what it takes away is kept by then.
    const said = await say(`ask git push --force-with-lease origin ${branch}`)
    expect(said).toMatchObject({ text: 'ran', asked: [] })
    const [backup] = await backups()
    expect(backup).toMatchObject({
      ...{ kind: 'push', what: `Branch ${branch} on origin`, status: 'kept' },
      detail: '1 commit that the push takes away',
    })
    expect(there).toHaveLength(40)
  },
)
