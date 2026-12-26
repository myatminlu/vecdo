// The sign-in of a CLI in the browser, for the stand-ins of Claude and Codex. It is done at once, but with FAKE_BROWSER:
// - "never": it listens on this computer for a browser that never comes back, like one that refuses the account, and has
//   a program of its own beside it.
// - "ignores": the same, and it does not end when it is asked to.
// - "fails": it fails at once, with an address that has a code in it.
// While it listens, `signing-in.json` in the folder of the login has its programs and its address. A browser that comes
// back there after all signs it in. FAKE_SIGN_IN_PORT: always the same port, like that of Codex.
import { spawn } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const signedInFile = (home) => join(home, 'signed-in')

export function signIn(home, done = () => writeFileSync(signedInFile(home), '')) {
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
  const server = createServer((_, response) => {
    done()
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
    writeFileSync(join(home, 'signing-in.json'), JSON.stringify({ pids: [process.pid, beside.pid], page }))
    console.log(`If the browser did not open, visit: https://claude.ai/oauth/authorize?redirect_uri=${page}`)
  })
}

export function signOut(home) {
  rmSync(signedInFile(home), { force: true })
  process.exit(0)
}
