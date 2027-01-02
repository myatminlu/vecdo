// `codex login --device-auth` for the stand-in of Codex, which gives a code for a page of OpenAI and asks OpenAI whether it
// was entered. What it says is what 0.180.0 was seen to say on 2026-12-27, also with a stand-in for OpenAI. That one is
// behind the address in `signing-in.json` here: `/enter` is a user who enters the code, `/refuse` one who may not.
// FAKE_DEVICE:
// - "off": OpenAI gives no code. "silent": it does not answer.
// - "elsewhere": the page is another one. "odd": what stands there for a code is none.
// - "slowly": what it says comes in pieces.

import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect, createServer as createPipe } from 'node:net'
import { join } from 'node:path'

const DEVICE_PAGE = 'https://auth.openai.com/codex/device'
const [BLUE, GREY, PLAIN] = ['\x1b[94m', '\x1b[90m', '\x1b[0m']

/**
 * Whether a program of `programs.log` still runs. On Windows its pipe says so, which answers until the program has ended,
 * and never its number, which Windows soon gives to another program.
 */
function runs({ pid, pipe }) {
  if (pipe)
    return new Promise((resolve) => {
      const socket = connect(pipe, () => {
        socket.destroy()
        resolve(true)
      })
      socket.on('error', () => resolve(false))
    })
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Notes in `programs.log` which way this sign-in goes, and which programs of those before it still run. */
export async function noteProgram(home, way) {
  const file = join(home, 'programs.log')
  const lines = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []
  const before = lines.map((line) => JSON.parse(line))
  const run = await Promise.all(before.map(runs))
  const stillRun = before.filter((_, n) => run[n]).map(({ pid }) => pid)
  const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\vecdo-${randomUUID()}` : null
  if (pipe) {
    const server = createPipe((socket) => socket.on('error', () => {}).destroy())
    await new Promise((resolve) => server.listen(pipe, resolve))
    server.unref()
  }
  appendFileSync(file, `${JSON.stringify({ way, pid: process.pid, pipe, stillRun })}\n`)
}

const letters = (n) => randomUUID().replaceAll('-', '').toUpperCase().slice(0, n)

export function deviceSignIn(home) {
  const how = process.env.FAKE_DEVICE
  const fail = (why) => process.stderr.write(`Error logging in: ${why}\n`, () => process.exit(1))
  if (how === 'off')
    return fail(
      'device code login is not enabled for this Codex server. Use the browser login or verify the server URL.',
    )
  const code = `${letters(4)}-${letters(5)}`
  const server = createServer((request, response) => {
    // Only once the answer is on its way: Windows takes away what is not when the program that sent it ends.
    response.setHeader('connection', 'close').end('', () => {
      if (request.url === '/refuse') return fail('device auth failed with status 400 Bad Request')
      writeFileSync(join(home, 'signed-in'), '')
      process.stderr.write('Successfully logged in\n', () => process.exit(0))
    })
  })
  server.listen(0, '127.0.0.1', async () => {
    const page = `http://127.0.0.1:${server.address().port}`
    if (how !== 'silent') await sayCode(how, code)
    writeFileSync(join(home, 'signing-in.json'), JSON.stringify({ pids: [process.pid], page, code }))
  })
}

async function sayCode(how, code) {
  const page = how === 'elsewhere' ? 'https://auth.openai.com.example.net/codex/device' : DEVICE_PAGE
  const said = `
Welcome to Codex [v${GREY}0.180.0${PLAIN}]
${GREY}OpenAI's command-line coding agent${PLAIN}

Follow these steps to sign in with ChatGPT using device code authorization:

1. Open this link in your browser and sign in to your account
   ${BLUE}${page}${PLAIN}

2. Enter this one-time code ${GREY}(expires in 15 minutes)${PLAIN}
   ${BLUE}${how === 'odd' ? 'ask your admin' : code}${PLAIN}

${GREY}Continue only if you started this login in Codex. If a website or another person gave you this code, cancel.${PLAIN}

`
  if (how !== 'slowly') return void process.stdout.write(said)
  for (const part of said.match(/[\s\S]{1,7}/g)) {
    process.stdout.write(part)
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}
