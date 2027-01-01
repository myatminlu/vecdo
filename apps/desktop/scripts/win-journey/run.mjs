// Walks the way of a user of Vecdo on Windows with the real installer: that of a new one (walk.mjs), or that of one who
// is in the middle of the setup of an older Vecdo, when JOURNEY_BEFORE is its installer (over.mjs). It runs only on a
// runner of GitHub Actions (windows-journey.yml), because it takes Git away from the computer and makes a new user on it.
//
//   node run.mjs <Vecdo-Setup-x.y.z.exe>
//
// The runner is an administrator, which most people are not while they work. So this makes a new user without those
// rights, whose folders and settings are as new as on a new computer, and starts the walk as them.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32' || !process.env.GITHUB_ACTIONS) {
  throw new Error('The journey makes a user and takes Git away: it runs only on a runner of GitHub Actions')
}
const [setup = ''] = process.argv.slice(2)
const before = process.env.JOURNEY_BEFORE || null
// Said by who knows the computer, never found out here: a guard that is missing where it should be is what breaks.
const guard = { here: true, none: false }[process.env.JOURNEY_GUARD]
if (guard === undefined) throw new Error('JOURNEY_GUARD says whether this Windows can have the guard: here or none')
for (const file of [setup, before])
  if (file !== null && !existsSync(file)) throw new Error(`There is no installer at ${file}`)
const nameOf = (file) => file.split(/[\\/]/).at(-1)

const here = dirname(fileURLToPath(import.meta.url))
const repository = join(here, '..', '..', '..', '..')
const JOURNEY = 'C:\\journey'
const USER = process.env.JOURNEY_USER || 'newuser'
const MOST_MS = 100 * 60_000
const system = process.env.SystemRoot ?? 'C:\\Windows'
const git = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git')
const powershell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
// Windows PowerShell with its own modules, not those of the PowerShell 7 that the runner uses.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^psmodulepath$/i.test(name)))
const shell = (script, more = {}) =>
  execFileSync(
    powershell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `$ErrorActionPreference = 'Stop'; ${script}`,
    ],
    {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...env, ...more },
    },
  )

console.log('▸ What the walk needs')
for (const folder of ['bin', 'fakes', 'out', 'seed']) mkdirSync(join(JOURNEY, folder), { recursive: true })
const WAY = before ? 'over.mjs' : 'walk.mjs'
for (const file of [WAY, 'user.mjs', 'window.mjs', 'in-guard.mjs']) copyFileSync(join(here, file), join(JOURNEY, file))
copyFileSync(process.execPath, join(JOURNEY, 'bin', 'node.exe'))
const inJourney = (file) => {
  if (file === null) return null
  copyFileSync(resolve(file), join(JOURNEY, nameOf(file)))
  return join(JOURNEY, nameOf(file))
}
writeFileSync(
  join(JOURNEY, 'journey-settings.json'),
  JSON.stringify({ setup: inJourney(setup), before: inJourney(before), guard }),
)
shell(
  'Add-Type -TypeDefinition (Get-Content -Raw -Encoding UTF8 $env:SOURCE) -OutputAssembly $env:TARGET -OutputType ConsoleApplication -ReferencedAssemblies System.Drawing, System.Windows.Forms, System.Management, System.Web.Extensions',
  { SOURCE: join(here, 'desk.cs'), TARGET: join(JOURNEY, 'bin', 'desk.exe') },
)
execFileSync(
  'rustc',
  ['-O', '-C', 'target-feature=+crt-static', '-o', join(JOURNEY, 'bin', 'fake.exe'), join(here, 'fake.rs')],
  {
    stdio: 'inherit',
    env: { ...process.env, JOURNEY },
  },
)
const fakes = join(repository, 'apps', 'engine', 'test', 'fakes')
for (const name of readdirSync(fakes).filter((name) => name.endsWith('.mjs')))
  copyFileSync(join(fakes, name), join(JOURNEY, 'fakes', name))
copyFileSync(join(here, 'fake.mjs'), join(JOURNEY, 'fakes', 'fake.mjs'))
// The journey uses no tool of the hub, whose client is a package that is not there.
writeFileSync(
  join(JOURNEY, 'fakes', 'agent-tools.mjs'),
  "export { askedFor } from './asked-for.mjs'\nexport const hubTools = async () => 'not in the journey'\nexport const callHub = hubTools\nexport const skillsIn = () => ''\n",
)

// A project with Git, made while Git is still here.
const seed = join(JOURNEY, 'seed')
const inSeed = (...args) =>
  execFileSync('git', ['-C', seed, '-c', 'user.name=Journey', '-c', 'user.email=journey@example.com', ...args], {
    stdio: 'inherit',
  })
writeFileSync(join(seed, 'README.md'), '# A project\n')
inSeed('init', '--initial-branch=main', '--quiet')
inSeed('add', '.')
inSeed('commit', '--quiet', '-m', 'The first')

console.log(`▸ The user ${USER}`)
const password = `J-${randomBytes(18).toString('base64url')}9!`
console.log(`::add-mask::${password}`)
shell(
  '$secret = ConvertTo-SecureString $env:JOURNEY_PASSWORD -AsPlainText -Force; New-LocalUser -Name $env:JOURNEY_USER -Password $secret -PasswordNeverExpires | Out-Null; Add-LocalGroupMember -SID S-1-5-32-545 -Member $env:JOURNEY_USER; icacls C:\\journey /grant "*S-1-5-32-545:(OI)(CI)RX" /q | Out-Null; icacls C:\\journey\\out /grant "*S-1-5-32-545:(OI)(CI)M" /q | Out-Null',
  { JOURNEY_USER: USER, JOURNEY_PASSWORD: password },
)

console.log('▸ Edge is the only browser, as on a new computer')
// With more than one, Windows asks a new user with which of them it should open a page. Chrome still starts by its path.
shell(
  "$apps = 'HKLM:\\SOFTWARE\\RegisteredApplications'; (Get-Item $apps).Property | Where-Object { $_ -match 'Chrome|Firefox' } | ForEach-Object { Remove-ItemProperty $apps $_; $_ }",
)
// The first questions of Windows 11 itself, which cover the desktop of the runner. That one of these programs does not
// run is no error.
shell(
  "$oobe = 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\OOBE'; New-Item -Force $oobe | Out-Null; Set-ItemProperty $oobe DisablePrivacyExperience 1 -Type DWord; Get-Process WWAHost, UserOOBEBroker, WebExperienceHostApp -ErrorAction SilentlyContinue | ForEach-Object { $_.ProcessName; Stop-Process $_ -Force -ErrorAction SilentlyContinue }; exit 0",
)
console.log(execFileSync(join(JOURNEY, 'bin', 'desk.exe'), ['windows'], { encoding: 'utf8' }).slice(0, 3_000))

console.log('▸ Git goes away, as on a new computer')
const hidden = `${git}.away`
if (existsSync(git)) renameSync(git, hidden)

console.log('▸ The walk')
const out = join(JOURNEY, 'out')
let code = null
const walk = spawn(
  join(JOURNEY, 'bin', 'desk.exe'),
  ['run-as', USER, JOURNEY, join(JOURNEY, 'bin', 'node.exe'), join(JOURNEY, WAY)],
  { stdio: 'inherit', env: { ...env, JOURNEY_PASSWORD: password } },
)
walk.on('exit', (exit) => {
  code = exit ?? 1
})
const log = join(out, 'walk.log')
let told = 0
const tell = () => {
  if (!existsSync(log)) return
  const words = readFileSync(log, 'utf8')
  process.stdout.write(words.slice(told))
  told = words.length
}
const answer = (what, fn) => {
  const asked = join(out, `ask-${what}`)
  if (!existsSync(asked)) return
  fn()
  rmSync(asked)
}
const last = Date.now() + MOST_MS
while (code === null && Date.now() < last) {
  await sleep(1_000)
  tell()
  // What the user does outside Vecdo and needs an administrator for: Git, as its installer puts it there.
  answer('git', () => {
    if (existsSync(hidden)) renameSync(hidden, git)
  })
  answer('no-git', () => {
    if (existsSync(git)) renameSync(git, `${git}.again`)
  })
}
tell()
if (code === null) console.log(`The walk did not end within ${MOST_MS / 60_000} minutes`)
// Some of them end by themselves meanwhile, which taskkill calls an error.
spawnSync(join(system, 'System32', 'taskkill.exe'), ['/F', '/T', '/FI', `USERNAME eq ${USER}`], { stdio: 'ignore' })

const { steps = [] } = existsSync(join(out, 'journey.json'))
  ? JSON.parse(readFileSync(join(out, 'journey.json'), 'utf8'))
  : {}
const cell = (words) => String(words).replaceAll('|', '\\|').replace(/\s+/g, ' ')
const table = [
  before ? `### ${nameOf(setup)} over the setup of ${nameOf(before)}` : `### A new user with ${nameOf(setup)}`,
  '| Step | Worked | Seconds | Why not |',
  '|---|---|---|---|',
  ...steps.map(
    ({ title, ok, blocks, seconds, error }) =>
      `| ${cell(title)} | ${ok ? 'yes' : blocks ? '**NO**' : 'no'} | ${seconds} | ${cell(error ?? '')} |`,
  ),
].join('\n')
console.log(`\n${table}`)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`)

// What the engine and the app wrote down, for the one who looks for a cause. The user is new and signed in nowhere, but a
// file with the key of the engine or a login of a fake stays here.
const theirs = join('C:\\Users', USER, 'vecdo')
for (const name of ['engine.log', 'logs']) {
  try {
    if (existsSync(join(theirs, name))) cpSync(join(theirs, name), join(out, 'vecdo', name), { recursive: true })
  } catch (error) {
    console.log(`${name} stays there: ${error}`)
  }
}
if (existsSync(hidden) && !existsSync(git)) renameSync(hidden, git)
process.exit(code === 0 ? 0 : 1)
