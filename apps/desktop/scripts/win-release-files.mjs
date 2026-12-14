// Checks what `pnpm win` made for a release of Vecdo for Windows, before it goes into the draft, and names those files:
// the installer Vecdo-Setup-<version>.exe, latest.yml, which electron-updater of every installed Vecdo reads in the
// newest release, and the blockmap, with which a later update downloads only what changed. electron-updater takes the
// names in latest.yml as they are, and GitHub changes some letters of the names of the files of a release, like a space,
// so they have to be plain. It prints the sha512 and the size of the installer, which a check of the release compares
// with what GitHub then gives. With `--output`, it writes the files for the next step of the job of GitHub.
//
//   node apps/desktop/scripts/win-release-files.mjs 0.1.3
import { createHash } from 'node:crypto'
import { appendFileSync, createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(desktop, '../..')
const dist = join(desktop, 'dist')
const [version] = process.argv.slice(2)
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('usage: node win-release-files.mjs 0.1.3')

const problems = []
const check = (ok, text) => {
  console.log(`${ok ? '✓' : '✗'} ${text}`)
  if (!ok) problems.push(text)
}
async function sha512(file) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('base64')
}

/** latest.yml as electron-builder writes it: plain values, and a list of files with url, sha512 and size. */
function readLatest(text) {
  const top = {}
  const files = []
  for (const line of text.split(/\r?\n/)) {
    const item = /^ {2}- (\w+): (.*)$/.exec(line)
    const more = /^ {4}(\w+): (.*)$/.exec(line)
    const plain = /^(\w+): (.*)$/.exec(line)
    if (item) files.push({ [item[1]]: unquote(item[2]) })
    else if (more && files.length > 0) files[files.length - 1][more[1]] = unquote(more[2])
    else if (plain) top[plain[1]] = unquote(plain[2])
  }
  return { ...top, files }
}
const unquote = (value) => value.trim().replace(/^'(.*)'$/, '$1')

const rootVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
check(rootVersion === version, `the version of the root package.json is ${version} (${rootVersion})`)
const exe = `Vecdo-Setup-${version}.exe`
const blockmap = `${exe}.blockmap`
const names = [exe, 'latest.yml', blockmap]
for (const name of names) check(existsSync(join(dist, name)), `${name} is in apps/desktop/dist`)
// Only letters that GitHub keeps in the name of a file of a release, so that the names in latest.yml stay right.
for (const name of names) check(/^[A-Za-z0-9._-]+$/.test(name), `${name} has a name that GitHub keeps as it is`)

if (names.every((name) => existsSync(join(dist, name)))) {
  const text = readFileSync(join(dist, 'latest.yml'), 'utf8')
  console.log(`latest.yml:\n${text.trimEnd()}`)
  const latest = readLatest(text)
  const file = latest.files[0] ?? {}
  const digest = await sha512(join(dist, exe))
  const size = statSync(join(dist, exe)).size
  check(latest.version === version, `latest.yml: version ${version}`)
  check(latest.files.length === 1 && file.url === exe, `latest.yml: its one file is ${exe}`)
  check(latest.path === exe, `latest.yml: path ${exe}`)
  check(file.sha512 === digest && latest.sha512 === digest, 'latest.yml: the sha512 of the installer')
  check(Number(file.size) === size, `latest.yml: the size of the installer, ${size} bytes`)
  // Without the name of a publisher, an update that nobody signed is not refused (NsisUpdater.verifySignature).
  check(!/publisherName/.test(text), 'latest.yml: no publisher, as the installer is not signed')
  console.log(`The installer: ${exe} sha512 ${digest} size ${size}`)
}

// Where electron-updater of the installed app looks for new versions: in the releases of Vecdo on GitHub, without a
// publisher whose signature it would ask of an update. VECDO_UPDATE_URL is only for the test of updates.
check(!process.env.VECDO_UPDATE_URL, 'VECDO_UPDATE_URL is not set: it is only for the test of updates')
const updateConfig = join(dist, 'app', 'Vecdo-win32-x64', 'resources', 'app-update.yml')
check(existsSync(updateConfig), 'the app has resources\\app-update.yml')
if (existsSync(updateConfig)) {
  const text = readFileSync(updateConfig, 'utf8')
  console.log(`app-update.yml:\n${text.trimEnd()}`)
  check(
    /^provider: github$/m.test(text) && /^owner: myatminlu$/m.test(text) && /^repo: vecdo$/m.test(text),
    'app-update.yml: the releases of myatminlu/vecdo on GitHub',
  )
  check(!/publisherName/.test(text), 'app-update.yml: no publisher whose signature an update must have')
}

if (problems.length > 0) {
  console.error(`\n${problems.length} problems: nothing goes into the release.`)
  process.exit(1)
}
const output = process.argv.includes('--output') ? process.env.GITHUB_OUTPUT : undefined
if (output) appendFileSync(output, `files=${names.map((name) => `apps/desktop/dist/${name}`).join(' ')}\n`)
console.log(`\nReady for the release: ${names.join(', ')}`)
