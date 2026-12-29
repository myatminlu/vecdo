import { chmodSync, linkSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { type Copies, copiesInWords, copiesOf, goesInto, sameCopies } from '../src/copies.ts'
import { notOnWindowsYet, temporaryFolder } from './helpers.ts'

// Which lines Vecdo reads whole as a copy, and where they really go. Nothing here copies anything. On Windows no copy
// goes outside by the words of the user yet, so nothing reads one there.

/** A folder of a task with a font, and a home folder of a user beside it. */
function places() {
  const top = realpathSync.native(temporaryFolder())
  const [task, home] = [join(top, 'task'), join(top, 'home')]
  const fonts = join(home, 'Library', 'Fonts')
  mkdirSync(join(task, 'build', 'web'), { recursive: true })
  mkdirSync(fonts, { recursive: true })
  writeFileSync(join(task, 'Vector 0.4.ttf'), 'new')
  writeFileSync(join(task, 'Vector.ttf'), 'new')
  writeFileSync(join(task, 'build', 'a.woff2'), 'a')
  writeFileSync(join(task, 'build', 'web', 'b.woff2'), 'b')
  const read = (line: string) => copiesOf(line, { folder: task, own: [task], home })
  const copies = (line: string): Copies => {
    const found = read(line)
    if (!found || 'why' in found) throw new Error(found?.why ?? 'It is no copy')
    return found
  }
  const why = (line: string) => {
    const found = read(line)
    return found && 'why' in found ? found.why : null
  }
  return { top, task, home, fonts, read, copies, why }
}

notOnWindowsYet('one file into a folder of theirs, new or over the one that is there', () => {
  const { task, fonts, copies } = places()
  const to = join(fonts, 'Vector.ttf')
  const first = copies(`cp Vector.ttf ${fonts}/`)
  expect(first).toEqual({
    files: [{ from: join(task, 'Vector.ttf'), to }],
    ...{ over: [], made: [to], goes: [to], takes: [], runs: null },
  })
  writeFileSync(to, 'old')
  const again = copies(`/bin/cp -pf ./Vector.ttf ${to}`)
  expect(again).toMatchObject({ over: [to], made: [], goes: [to] })
  expect(copiesInWords(again)).toContain(`${to.replace(/^\/private/, '')}, which is there already`)
  expect(sameCopies(first, copies(`cp Vector.ttf ${fonts}/`))).toBe(false)
  expect(goesInto(first)).toBe(fonts.replace(/^\/private(?=\/var)/, ''))
})

notOnWindowsYet('names with gaps, the home folder and more than one step of the same line', () => {
  const { task, fonts, home, copies } = places()
  const own = join(home, 'Documents', 'VECTOR Font')
  const line = `cd ${task} && mkdir -p ~/"Documents/VECTOR Font" && cp 'Vector 0.4.ttf' Vector.ttf ~/Documents/VECTOR\\ Font/; cp Vector.ttf ~/Library/Fonts`
  const read = copies(line)
  // Of a new folder only that is said, with all that comes into it.
  expect(read.made).toEqual([join(home, 'Documents'), join(fonts, 'Vector.ttf')])
  expect(read.files.map(({ to }) => to)).toEqual([
    join(own, 'Vector 0.4.ttf'),
    join(own, 'Vector.ttf'),
    join(fonts, 'Vector.ttf'),
  ])
  expect(read.goes).toEqual(read.files.map(({ to }) => to))
  // A new folder is named by what goes into it, and by itself where nothing does.
  const [one, other] = [join(home, 'Documents', 'One'), join(home, 'Documents', 'Other')]
  const both = 'mkdir -p ~/Documents/One ~/Documents/Other && cp Vector.ttf ~/Documents/One/'
  expect(copies(both).goes).toEqual([join(one, 'Vector.ttf'), other])
  // What comes from elsewhere is said too, unless it is of the task.
  writeFileSync(join(home, 'notes.txt'), 'theirs')
  expect(copies('cp ~/notes.txt Vector.ttf ~/Library/Fonts/').takes).toEqual([join(home, 'notes.txt')])
})

notOnWindowsYet('a folder with all that is in it, also into one that is there', () => {
  const { home, copies, why } = places()
  const site = join(home, 'Site')
  mkdirSync(site)
  expect(copies('cp -R build ~/Site').made).toEqual([join(site, 'build')])
  mkdirSync(join(site, 'build', 'web'), { recursive: true })
  writeFileSync(join(site, 'build', 'web', 'b.woff2'), 'old')
  const read = copies('cp -Rp build ~/Site/')
  expect(read.over).toEqual([join(site, 'build', 'web', 'b.woff2')])
  expect(read.made).toEqual([join(site, 'build', 'a.woff2')])
  expect(why('cp build ~/Site/')).toContain('only with -R')
  // cp of macOS would take what is in it, and not the folder.
  expect(why('cp -R build/ ~/Site/')).toContain('without what stands at its end')
})

notOnWindowsYet('what does more than copy is a line like any other', () => {
  const { read } = places()
  for (const line of [
    'cp Vector.ttf ~/Library/Fonts/ && rm Vector.ttf',
    'cp Vector.ttf ~/Library/Fonts/ | sh',
    'cp Vector.ttf ~/Library/Fonts/ & sh x.sh',
    'cp Vector.ttf ~/Library/Fonts/ > ~/.zshrc',
    'cp $(echo Vector.ttf) ~/Library/Fonts/',
    'cp "$FONT" ~/Library/Fonts/',
    'cp *.ttf ~/Library/Fonts/',
    'cp {Vector,Other}.ttf ~/Library/Fonts/',
    'cp Vector.ttf ~root/',
    'cp Vector.ttf "~/Library/Fonts/"',
    'cp -l Vector.ttf ~/Library/Fonts/',
    'cp -RL build ~/Library/Fonts/',
    'cp -i Vector.ttf ~/Library/Fonts/',
    'PATH=. cp Vector.ttf ~/Library/Fonts/',
    './cp Vector.ttf ~/Library/Fonts/',
    'sudo cp Vector.ttf ~/Library/Fonts/',
    'mv Vector.ttf ~/Library/Fonts/',
    'cp Vector.ttf ~/Library/Fonts/ && cd /',
    'cp Vector.ttf ~/Library/Fonts/ # and more',
    `cp Vector.ttf ~/Library/Fonts/\u202e`,
    'cp Vector.ttf',
    'mkdir -p ~/Library/Fonts',
  ])
    expect(read(line), line).toBeNull()
  // Only in the folders of the task, where nobody has to be asked.
  expect(read('cp Vector.ttf build/')).toBeNull()
})

notOnWindowsYet('a way through a link or .. is never hidden', () => {
  const { task, home, fonts, copies, why } = places()
  expect(why('cp Vector.ttf ../home/Library/Fonts/')).toContain('has .. in it')
  // A folder that is a link leads elsewhere, and that is what has to be named.
  const hidden = join(home, 'Hidden')
  mkdirSync(hidden)
  symlinkSync(hidden, join(home, 'Desk'))
  const read = copies('cp Vector.ttf ~/Desk/')
  expect(read.made).toEqual([join(hidden, 'Vector.ttf')])
  expect(read.goes).toEqual(
    [join(home, 'Desk'), hidden.replace(/^\/private/, '')].map((one) => join(one, 'Vector.ttf')),
  )
  // Through a link in the place of a file another file would be written.
  writeFileSync(join(home, 'secret.txt'), 'theirs')
  symlinkSync(join(home, 'secret.txt'), join(fonts, 'Vector.ttf'))
  expect(why(`cp Vector.ttf ${fonts}/`)).toContain('is a link')
  expect(why(`cp Vector.ttf ${join(fonts, 'Vector.ttf')}`)).toContain('is a link to the file')
  // So would one through another name of the same file.
  linkSync(join(home, 'secret.txt'), join(fonts, 'Other.ttf'))
  expect(why(`cp Vector.ttf ${join(fonts, 'Other.ttf')}`)).toContain('another name')
  // And what it copies may not lead elsewhere either.
  symlinkSync(join(home, 'secret.txt'), join(task, 'build', 'link'))
  expect(why('cp -R build ~/Library/')).toContain('is a link')
})

notOnWindowsYet('a place from where something would run later stays closed', () => {
  const { task, home, fonts, read } = places()
  writeFileSync(join(task, 'CLAUDE.md'), 'Do this')
  mkdirSync(join(task, 'repo', '.git', 'hooks'), { recursive: true })
  mkdirSync(join(task, 'husky', '.husky'), { recursive: true })
  writeFileSync(join(task, 'husky', '.husky', 'pre-commit'), 'x')
  for (const line of [
    'cp Vector.ttf ~/.zshrc',
    'cp Vector.ttf ~/.ssh/config',
    'mkdir -p ~/Library/LaunchAgents && cp Vector.ttf ~/Library/LaunchAgents/a.plist',
    'cp Vector.ttf ~/.newtool',
    'cp -R repo ~/Library/',
    'cp -R husky ~/Library/',
    'cp Vector.ttf /bin/ls',
  ])
    expect(read(line), line).toMatchObject({ isTheirs: true })
  expect(read(`cp Vector.ttf ${join(fonts, 'HEAD')}`)).toMatchObject({ isTheirs: true })
  // Whatever else is to say of a file there, like that it is a link or has another name.
  writeFileSync(join(home, 'tool'), 'x')
  linkSync(join(home, 'tool'), join(home, '.linked'))
  symlinkSync(join(home, 'tool'), join(home, '.followed'))
  for (const line of ['cp Vector.ttf ~/.linked', 'cp Vector.ttf ~/.followed'])
    expect(read(line), line).toMatchObject({ isTheirs: true })
  expect(home).not.toBe(homedir())
})

notOnWindowsYet('says when something of it may be run', () => {
  const { home, task, copies } = places()
  for (const name of ['tool.sh', 'index.js', 'Makefile', 'package.json', 'x.plist'])
    writeFileSync(join(task, name), 'x')
  writeFileSync(join(task, 'plain'), 'x')
  for (const name of ['tool.sh', 'index.js', 'Makefile', 'package.json', 'x.plist'])
    expect(copies(`cp ${name} ~/Library/`).runs, name).toBe(name)
  expect(copies('cp plain ~/Library/').runs).toBeNull()
  chmodSync(join(task, 'plain'), 0o755)
  expect(copies('cp plain ~/Library/').runs).toBe('plain')
  mkdirSync(join(task, 'My.app', 'Contents'), { recursive: true })
  writeFileSync(join(task, 'My.app', 'Contents', 'data'), 'x')
  expect(copies('cp -R My.app ~/Library/').runs).toBe('My.app')
  // By the name that it gets there, and by a file that may be run there already, which keeps its rights.
  chmodSync(join(task, 'plain'), 0o644)
  expect(copies('cp plain ~/Library/tool.sh').runs).toBe('plain')
  writeFileSync(join(home, 'Library', 'tool'), 'x', { mode: 0o755 })
  expect(copies('cp plain ~/Library/tool').runs).toBe('plain')
  // And by what is in it, whatever it is called: a script, or a program of any system.
  for (const [name, begins] of [
    ['notes.txt', '#!/bin/sh\nexit 0\n'],
    ['linux', '\x7fELF\x02\x01'],
    ['windows.dat', 'MZ\x90\x00'],
    ['mac', Buffer.from('cffaedfe07000001', 'hex')],
    ['both', Buffer.from('cafebabe00000002', 'hex')],
  ] as const) {
    writeFileSync(join(task, name), begins)
    expect(copies(`cp ${name} ~/Library/`).runs, name).toBe(name)
  }
  writeFileSync(join(task, 'empty'), '')
  writeFileSync(join(task, 'My notes.md'), '# Not a script\n')
  expect(copies('cp empty "My notes.md" ~/Library/').runs).toBeNull()
})

notOnWindowsYet('says why it is no copy that Vecdo can read', () => {
  const { why } = places()
  expect(why('cp Missing.ttf ~/Library/Fonts/')).toContain('is not there')
  expect(why('cp Vector.ttf ~/Library/Nowhere/')).toContain('mkdir -p')
  expect(why('cp Vector.ttf ~/Library/Nowhere/Vector.ttf')).toContain('mkdir -p')
  expect(why('cp Vector.ttf "Vector 0.4.ttf" ~/Library/Nowhere')).toContain('mkdir -p')
  expect(why('cd ~/Nowhere && cp Vector.ttf ~/Library/Fonts/')).toContain('ENOENT')
})
