// A GitHub CLI for the tests of automations. `node gh-watch.mjs <folder> pr view <branch> …` prints the first pull request
// in <folder>/github.json, and
// `node gh-watch.mjs <folder> api -i [-H "If-None-Match: <etag>"] <address>` answers like `gh api -i` from its "api" part, by
// the start of the address, with "304 Not Modified" and an error when the ETag is the same. Each call is written to
// <folder>/calls.log, and answers only once there is no <folder>/hold any more.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const [folder = '', command = '', ...args] = process.argv.slice(2)
let kept = {}
try {
  kept = JSON.parse(readFileSync(join(folder, 'github.json'), 'utf8'))
} catch {
  // nothing set yet
}
// After its answers are read: a test that waits for this call may change them at once for the next one.
appendFileSync(join(folder, 'calls.log'), `${[command, ...args].join(' ')}\n`)
while (existsSync(join(folder, 'hold'))) await wait(10)

if (command === 'pr' && args[0] === 'view') {
  const [pull] = kept.pulls ?? []
  if (!pull) {
    process.stderr.write(`no pull requests found for branch "${args[1]}"\n`)
    process.exit(1)
  }
  const fields = { number: 1, title: 'A pull request', url: 'https://github.com/octo/x/pull/1', isDraft: true }
  process.stdout.write(JSON.stringify({ ...fields, author: { login: 'me' }, headRefName: args[1], ...pull }))
  process.exit(0)
}
if (command === 'api') {
  const address = args.at(-1) ?? ''
  const header = args.indexOf('-H')
  const sent = header === -1 ? null : (args[header + 1] ?? '').replace(/^If-None-Match:\s*/, '')
  const found = Object.entries(kept.api ?? {}).find(([start]) => address.startsWith(start))
  if (!found) {
    process.stderr.write(`gh: Not Found (HTTP 404) for ${address}\n`)
    process.exit(1)
  }
  const [, answer] = found
  if (sent && sent === answer.etag) {
    process.stdout.write(`HTTP/2.0 304 Not Modified\r\nEtag: ${answer.etag}\r\n\r\n`)
    process.exit(1)
  }
  process.stdout.write(`HTTP/2.0 200 OK\r\nEtag: ${answer.etag}\r\n\r\n${JSON.stringify(answer.body)}`)
  process.exit(0)
}
process.stderr.write(`unknown command ${command}\n`)
process.exit(1)
