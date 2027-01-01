// Stands in for the GitHub CLI in the tests of connecting GitHub: whether somebody is signed in is a file in the folder that
// is its first word. What `gh auth login` says without a terminal is what the source of 2.108.0 has.
// - `enter` in that folder: the user entered the code, as the user in it. `refuse`: they cancelled it on the page.
//   `break`: GitHub answers with an error.
// FAKE_GH:
// - "elsewhere": the page is another one. "silent": GitHub gives no code. "clipboard": it says the code in the other way.
// - "broken": the API of GitHub does not answer.

import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [folder, ...args] = process.argv.slice(2)
const how = process.env.FAKE_GH
const file = (name) => join(folder, name)
const user = existsSync(file('signed-in')) ? JSON.parse(readFileSync(file('signed-in'), 'utf8')) : null
const say = (text, code = 0) => process.stdout.write(`${text}\n`, () => process.exit(code))
const fail = (text, code = 1) => process.stderr.write(`${text}\n`, () => process.exit(code))

appendFileSync(file('asked.log'), `${JSON.stringify(args)}\n`)

const [first, second] = args
if (first === '--version') say('gh version 2.108.0 (2026-12-09)')
else if (first === 'auth' && second === 'login') signIn()
else if (first === 'auth' && second === 'git-credential') {
  // Git asks with what it wants and the server, and gets who signs in there and with what.
  if (args[2] === 'get' && user) say(`protocol=https\nhost=github.com\nusername=${user.login}\npassword=not-a-real-one`)
  else process.exit(args[2] === 'get' ? 1 : 0)
} else if (how === 'broken') fail('error connecting to api.github.com')
else if (!user) fail('To get started with GitHub CLI, please run:  gh auth login', 4)
else if (args[1] === '--paginate') say(readFileSync(file('repos'), 'utf8'))
else if (args.at(-1) === '.login') say(user.login)
else say(JSON.stringify(user))

function signIn() {
  if (user) return fail('A sign-in began although somebody is signed in')
  if (how === 'silent') return void setInterval(() => {}, 1_000)
  const page = how === 'elsewhere' ? 'https://github.com.example.net/login/device' : 'https://github.com/login/device'
  const code = 'AB12-CD34'
  const said =
    how === 'clipboard' ? `! One-time code (${code}) copied to clipboard` : `! First copy your one-time code: ${code}`
  process.stderr.write(`\n${said}\nOpen this URL to continue in your web browser: ${page}\n`)
  writeFileSync(file('signing-in.new'), String(process.pid))
  renameSync(file('signing-in.new'), file('signing-in'))
  setInterval(() => {
    const said = 'failed to authenticate via web browser: '
    if (existsSync(file('refuse'))) return fail(`${said}The authorization request was denied. (access_denied)`)
    if (existsSync(file('break'))) return fail(`${said}HTTP 500 for ${code}`)
    if (!existsSync(file('enter'))) return
    writeFileSync(file('signed-in'), readFileSync(file('enter'), 'utf8'))
    fail('✓ Authentication complete.\n✓ Logged in as me', 0)
  }, 20)
}
