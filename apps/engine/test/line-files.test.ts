import { mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { lineFiles, MOST } from '../src/line-files.ts'
import { temporaryFolder } from './helpers.ts'

// What the reader of a line is given to read: the files that the line runs as they are on the disk, and whether that is
// all of it. Nothing is run here.

// The lines and folders are those of macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

function folder(files: Record<string, string>): string {
  const path = temporaryFolder()
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(path, name)), { recursive: true })
    writeFileSync(join(path, name), text)
  }
  return path
}
const look = (line: string, cwd: string) => lineFiles(line, { folder: cwd, folders: [cwd] })
const names = (line: string, cwd: string) => look(line, cwd).files.map(({ name }) => name)

posix('a line comes with the scripts that it runs, and with what these load and start', () => {
  const cwd = folder({
    'scripts/ship.mjs': `import { send } from './lib/send.mjs'\nimport { x } from './lib/other'\nspawn('sh', ['scripts/go.sh'])\n`,
    'scripts/lib/send.mjs': 'export const send = () => fetch("https://example.com")\n',
    'scripts/lib/other.ts': 'export const x = 1\n',
    'scripts/go.sh': 'echo go\n',
    'scripts/unused.mjs': 'nobody names it\n',
  })
  const { files, hidden, whole, command } = look('node scripts/ship.mjs --fast', cwd)
  expect(files.map(({ name }) => name).toSorted()).toEqual([
    ...['scripts/go.sh', 'scripts/lib/other.ts', 'scripts/lib/send.mjs', 'scripts/ship.mjs'],
  ])
  expect(files[0]).toEqual({ name: 'scripts/ship.mjs', text: readFileSync(join(cwd, 'scripts/ship.mjs'), 'utf8') })
  expect({ hidden, whole, command }).toEqual({ hidden: [], whole: true, command: 'node scripts/ship.mjs --fast' })
})

posix('modules of Python and scripts of package.json are followed too', () => {
  const cwd = folder({
    'tools/run.py': 'import json, helper\nfrom parts.deep import go\nprint(1)\n',
    'tools/helper.py': 'x = 1\n',
    'tools/parts/deep.py': 'def go(): pass\n',
    'package.json': JSON.stringify({ scripts: { ship: 'node tools/ship.mjs' }, devDependencies: { a: '1' } }),
    'tools/ship.mjs': 'console.log(1)\n',
  })
  expect(names('python3 tools/run.py', cwd).toSorted()).toEqual([
    ...['tools/helper.py', 'tools/parts/deep.py', 'tools/run.py'],
  ])
  const { files } = look('pnpm ship', cwd)
  expect(files.map(({ name }) => name).toSorted()).toEqual(['package.json', 'tools/ship.mjs'])
  const list = files.find(({ name }) => name === 'package.json')
  expect(list?.less).toBe('its lists of other packages')
  expect(list?.text).not.toContain('devDependencies')
})

posix('what cannot be shown is named, and then it is not all of it', () => {
  const cwd = folder({
    'long.mjs': `// ${'x'.repeat(450_000)}\n`,
    'binary.mjs': 'a\0b',
  })
  for (const [line, why] of [
    ['node long.mjs', 'long.mjs: it is too long'],
    ['node binary.mjs', 'binary.mjs: it is no text'],
  ] as const) {
    const { hidden, whole, files } = look(line, cwd)
    expect({ line, hidden, whole, files }).toEqual({ line, hidden: [why], whole: false, files: [] })
  }
  // One that is not there runs nothing, and once it is there the line has another mark, so it is read anew.
  const before = look('node nowhere.mjs', cwd)
  expect(before).toMatchObject({ files: [], hidden: [], whole: true })
  writeFileSync(join(cwd, 'nowhere.mjs'), 'console.log(1)\n')
  expect(look('node nowhere.mjs', cwd).mark).not.toBe(before.mark)
})

posix('what is loaded further down than it looks is named, so that nothing hides behind a chain of files', () => {
  const cwd = folder({
    'a.mjs': "import './b.mjs'\n",
    'b.mjs': "import './c.mjs'\n",
    'c.mjs': "import './d.mjs'\n",
    'd.mjs': 'console.log(1)\n',
  })
  const { files, hidden, whole } = look('node a.mjs', cwd)
  expect(files.map(({ name }) => name)).toEqual(['a.mjs', 'b.mjs', 'c.mjs'])
  expect({ hidden, whole }).toEqual({ hidden: ['d.mjs: loaded further down'], whole: false })
  expect(look('node b.mjs', cwd)).toMatchObject({ hidden: [], whole: true })
})

posix('a script that another branch or an archive may change before it runs is not shown as it will be', () => {
  const cwd = folder({ 'a.sh': 'echo a\n' })
  for (const line of ['git checkout other && sh a.sh', 'git stash pop; sh a.sh', 'tar xf a.tar && sh a.sh'])
    expect({ line, whole: look(line, cwd).whole }).toEqual({ line, whole: false })
  for (const line of ['git stash list; sh a.sh', 'git status && sh a.sh', 'git checkout other'])
    expect({ line, whole: look(line, cwd).whole }).toEqual({ line, whole: true })
})

posix('make and the like come with the file that they read by themselves', () => {
  const cwd = folder({ Makefile: 'build:\n\techo build\n', Dockerfile: 'FROM scratch\n' })
  expect(names('make build', cwd)).toEqual(['Makefile'])
  expect(names('docker build .', cwd)).toEqual(['Dockerfile'])
  expect(names('docker ps', cwd)).toEqual([])
})

posix('of an env file it says the names, never a value, and only where nothing of it could run', () => {
  const cwd = folder({
    '.env': `# the login of ann\nexport NAME="ann b"\nPORT=3000\nEMPTY=\nKEY=sk-12345678\nDB=postgres://me:pw@localhost:5432/a\nAPI="https://api.example.com/x?a=1&b=2"\n`,
    '.env.local': 'A=1\nB=$(sh x.sh)\n',
    '.env.test': 'A=1; sh x.sh\n',
    'loads.sh': 'set -a; . ./.env; set +a\nnode x.mjs\n',
    'tricky.sh': '. ./.env.local\n',
    'also.sh': '. ./.env.test\n',
    'x.mjs': 'console.log(1)\n',
  })
  const { files, whole } = look('sh loads.sh', cwd)
  expect(whole).toBe(true)
  expect(files.find(({ name }) => name === '.env')).toEqual({
    name: '.env',
    text: [
      ...['NAME=[a value]', 'PORT=[a value]', 'EMPTY=[empty]', 'KEY=[a value]', 'DB=[an address of this computer]'],
      'API=[an address elsewhere]',
    ].join('\n'),
    less: 'every value, and its comments',
  })
  for (const [line, name] of [
    ['sh tricky.sh', '.env.local'],
    ['sh also.sh', '.env.test'],
  ] as const) {
    const { files, whole, hidden } = look(line, cwd)
    expect(hidden).toContain(`${name}: it may keep passwords, and it does more than to name values`)
    expect({ line, whole, files: files.length }).toEqual({ line, whole: false, files: 1 })
  }
})

posix('it stops at a number of files and letters, and says so', () => {
  const many = Object.fromEntries(
    Array.from({ length: MOST.files + 6 }, (_, n) => [`part${n}.mjs`, `export const a = ${n}\n`]),
  )
  const cwd = folder({
    ...many,
    'all.mjs': Object.keys(many)
      .map((name) => `import './${name}'`)
      .join('\n'),
  })
  const { files, whole, hidden } = look('node all.mjs', cwd)
  expect({ files: files.length, whole, hidden: hidden.length }).toEqual({ files: MOST.files, whole: false, hidden: 7 })
})

posix('passwords are taken out, and a command that hides behind one makes it less than all', () => {
  const cwd = folder({ 'a.sh': 'echo a\n' })
  const plain = look('DB_PASSWORD=hunter2hunter2 node a.mjs', cwd)
  expect(plain.command).not.toContain('hunter2')
  expect(plain.whole).toBe(true)
  const tricky = look('DB_PASSWORD="$(sh a.sh)" node a.mjs', cwd)
  expect([tricky.whole, tricky.command.includes('$(sh a.sh)')]).not.toEqual([true, false])
  expect(
    lineFiles('echo my-own-word', { folder: cwd, folders: [cwd], hides: (text) => text.replace('my-own-word', '🔑') }),
  ).toMatchObject({ command: 'echo 🔑' })
})

posix(
  'the mark changes with the line, its place and each letter of its files, also of those that are only named',
  () => {
    const cwd = folder({ 'a.mjs': "import './b.mjs'\n", 'b.mjs': 'one\n', 'c.mjs': `//${'x'.repeat(450_000)}` })
    const mark = (line = 'node a.mjs', place = cwd) => lineFiles(line, { folder: place, folders: [cwd] }).mark
    const first = mark()
    expect(mark()).toBe(first)
    expect(mark('node a.mjs ')).not.toBe(first)
    expect(mark('node a.mjs', join(cwd, 'sub'))).not.toBe(first)
    writeFileSync(join(cwd, 'b.mjs'), 'two\n')
    const second = mark()
    expect(second).not.toBe(first)
    rmSync(join(cwd, 'b.mjs'))
    expect([first, second]).not.toContain(mark())
    const long = mark('node c.mjs')
    utimesSync(join(cwd, 'c.mjs'), 1, 1)
    expect(mark('node c.mjs')).not.toBe(long)
  },
)

posix('a link is read where it leads, and never a file that keeps secrets', () => {
  const cwd = folder({ 'real/x.mjs': 'console.log("behind")\n', 'home/.ssh/id_ed25519': 'a key\n' })
  symlinkSync(join(cwd, 'real/x.mjs'), join(cwd, 'x.mjs'))
  symlinkSync(join(cwd, 'home/.ssh/id_ed25519'), join(cwd, 'y.mjs'))
  expect(look('node x.mjs', cwd).files).toEqual([{ name: 'x.mjs', text: 'console.log("behind")\n' }])
  const key = look('node y.mjs', cwd)
  expect(JSON.stringify(key)).not.toContain('a key')
  expect(key.whole).toBe(false)
})
