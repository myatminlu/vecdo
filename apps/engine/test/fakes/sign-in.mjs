// The sign-in of a CLI in the browser, for the stand-ins of Claude and Codex. It is done at once, but with FAKE_BROWSER:
// - "never": it listens on this computer for a browser that never comes back, like one that refuses the account, and has
//   a program of its own beside it.
// - "ignores": the same, and it does not end when it is asked to.
// - "fails": it fails at once, with an address that has a code in it.
// While it listens, `signing-in.json` in the folder of the login has its programs and its address. A browser that comes
// back there after all signs it in. FAKE_SIGN_IN_PORT: always the same port, like that of Codex.
// `takesCode`: beside the browser it takes a code from its input, as Claude Code 2.1.358 was seen to do on 2026-12-27.
// `signing-in.json` has the right one too, and the BROWSER that it would open its own page with.

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const signedInFile = (home) => join(home, 'signed-in')

export function signIn(home, done = () => writeFileSync(signedInFile(home), ''), { takesCode = false } = {}) {
  const how = process.env.FAKE_BROWSER
  if (!how) {
    done()
    process.exit(0)
  }
  if (how === 'fails') {
    console.error('Login failed: 403 from https://claude.ai/oauth/token?code=never-show-this')
    process.exit(1)
  }
  if (how === 'ignores') for (const signal of ['SIGTERM', 'SIGINT', 'SIGBREAK', 'SIGHUP']) process.on(signal, () => {})
  const beside = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  // Only what comes first counts, the browser or a code, and `signed-in-times` has a dot for each time that one did.
  let taken = false
  const take = () => {
    if (taken) return false
    taken = true
    appendFileSync(join(home, 'signed-in-times'), '.')
    done()
    return true
  }
  const server = createServer((_, response) => {
    if (!take()) return void response.setHeader('connection', 'close').end('Sign-in is already finishing.')
    response.setHeader('connection', 'close').end('Signed in')
    // One that does not hear that it should end goes on, also after the browser came back. The others end once the browser
    // has its answer: Windows takes away what is still on its way when the program that sent it ends.
    if (how !== 'ignores')
      server.close(() => {
        beside.kill()
        process.exit(0)
      })
  })
  server.on('error', (error) => {
    beside.kill()
    console.error(`Error: ${error.message}`)
    process.exit(1)
  })
  server.listen(Number(process.env.FAKE_SIGN_IN_PORT ?? 0), '127.0.0.1', () => {
    const page = `http://127.0.0.1:${server.address().port}/callback`
    const code = `${randomUUID()}#${randomUUID()}`
    const { BROWSER: browser = null } = process.env
    const found = { pids: [process.pid, beside.pid], page, ...(takesCode ? { code, browser } : {}) }
    if (takesCode) {
      console.log(`If the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?${randomUUID()}`)
      process.stdout.write('Paste code here if prompted > ') // no whole line
      createInterface({ input: process.stdin }).on('line', (line) => read(line, code))
    } else console.log(`If the browser did not open, visit: https://claude.ai/oauth/authorize?redirect_uri=${page}`)
    writeFileSync(join(home, 'signing-in.json'), JSON.stringify(found))
  })

  function read(line, code) {
    if (taken) return
    // It says so and goes on waiting. "again" is one that only the CLI finds something wrong with.
    if (!/^[^#]+#[^#]+$/.test(line) || line.startsWith('again'))
      return console.error(
        `That doesn't look like the full code (${line}). Copy all of it, including the # in the middle.`,
      )
    const right = line === code
    if (right) take()
    taken = true
    server.close()
    server.closeAllConnections()
    // The real one asks Anthropic first.
    setTimeout(() => {
      beside.kill()
      if (right) process.stdout.write('Login successful.\n', () => process.exit(0))
      else {
        const why = `Couldn't log in: That code wasn't accepted (${line}). Sign in again to get a new code.\n`
        process.stderr.write(why, () => process.exit(1))
      }
    }, 100)
  }
}

export function signOut(home) {
  rmSync(signedInFile(home), { force: true })
  process.exit(0)
}
