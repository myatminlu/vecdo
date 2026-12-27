import type { Account } from '@vecdo/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { plainOf } from '../src/renderer/composer/chips.ts'
import { fitting } from '../src/renderer/composer/mentions.ts'
import { withPicked } from '../src/renderer/first-launch/plan.ts'
import { cloneFolder, isProject } from '../src/renderer/new-conversation/plan.ts'
import { shortCommand } from '../src/renderer/settings/kept.ts'
import { pathOfCode, pathOfHref, pathsIn, whereOf } from '../src/renderer/task/paths.ts'
import { diskPathOf } from '../src/renderer/task/places.tsx'
import { fileOfStep, folderOfStep, placeOf, resolvePath, type TaskPlace } from '../src/renderer/task/steps.ts'
import { fromFolder, type ToolStep, withoutFolder } from '../src/renderer/task/transcript.ts'
import {
  below,
  folderOf,
  homeOf,
  isOfWindows,
  isSamePath,
  lastName,
  namesIn,
  shortPath,
  wayFrom,
} from '../src/shared/paths.ts'

// The paths of Windows in the window, which were read as if `/` alone divided folders: a repository was cloned into the
// newest project instead of beside it, folders were named by their whole path, and no file of a chat could be clicked.

const HOME = 'C:\\Users\\Myat Min'

afterEach(() => vi.unstubAllGlobals())

test('a folder has a name and a folder around it, on Windows and elsewhere', () => {
  expect(lastName('C:\\Code\\shop')).toBe('shop')
  expect(lastName('C:/Code/shop/')).toBe('shop')
  expect(lastName('/Users/me/Code/shop/')).toBe('shop')
  // `\` may be a part of a name where it divides nothing.
  expect(lastName('/tmp/a\\b')).toBe('a\\b')
  expect(folderOf('C:\\Code\\shop')).toBe('C:\\Code')
  expect(folderOf('C:\\shop')).toBe('C:\\')
  expect(folderOf('C:\\')).toBe('C:\\')
  expect(folderOf('\\\\server\\share\\shop')).toBe('\\\\server\\share')
  expect(folderOf('/Users/me/Code/shop')).toBe('/Users/me/Code')
  expect(folderOf('/shop')).toBe('/')
  expect(namesIn('C:\\Code\\shop')).toEqual(['C:', 'Code', 'shop'])
  expect(['C:\\x', 'c:/x', 'C:', '\\\\server\\x'].every(isOfWindows)).toBe(true)
  expect(['/C:/x', 'x\\y', 'https://x', '//server/x'].some(isOfWindows)).toBe(false)
})

test('a repository is cloned beside the newest project, never into it', () => {
  expect(below(folderOf('C:\\Users\\Myat Min\\Code\\shop'), 'api')).toBe('C:\\Users\\Myat Min\\Code\\api')
  expect(below(folderOf('D:\\shop'), 'api')).toBe('D:\\api')
  expect(below(folderOf('/Users/me/Code/shop'), 'api')).toBe('/Users/me/Code/api')
  expect(below(folderOf('/shop'), 'api')).toBe('/api')
})

test('a repository of GitHub that is a project already is not offered again', () => {
  const projects = [{ path: 'C:\\Code\\shop' }, { path: 'C:\\Code\\Api' }, { path: '/Users/me/web' }, { path: '/tool' }]
  const beside = (path: string, name: string) =>
    isProject(cloneFolder({ path }, `https://github.com/me/${name}.git`), projects)
  expect(cloneFolder({ path: 'C:\\Code\\shop' }, 'git@github.com:me/api.git')).toBe('C:\\Code\\api')
  expect(cloneFolder({ path: 'C:\\Code\\shop' }, 'D:\\repos\\api')).toBe('C:\\Code\\api')
  expect(beside('C:\\Code\\shop', 'api')).toBe(true)
  expect(beside('c:/code/shop', 'shop')).toBe(true)
  expect(beside('C:\\Code\\shop', 'web')).toBe(false)
  expect(beside('/Users/me/shop', 'web')).toBe(true)
  expect(beside('/Users/me/shop', 'Web')).toBe(false)
  expect(beside('/shop', 'tool')).toBe(true)
  expect(isSamePath('C:\\Code\\Api', 'c:/code/api/')).toBe(true)
  expect(isSamePath('/Users/me/Api', '/Users/me/api')).toBe(false)
})

test('a project is found by a folder that it is in, and is the same one in other letters', () => {
  const web = { kind: 'project' as const, name: 'Web shop', detail: '~\\Work\\client\\web' }
  expect(fitting([web], 'client')).toEqual([web])
  const found = { name: 'web', path: 'c:\\Work\\web', git: true, worktrees: 2, families: [], chats: 1, lastUsedAt: 1 }
  const picked = { id: crypto.randomUUID(), name: 'web', path: 'C:\\Work\\Web', git: true, branch: null }
  const rest = { usedAt: null, createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded' as const }
  const projects = withPicked([{ ...found, id: crypto.randomUUID(), use: false, added: false }], {
    ...picked,
    ...rest,
    computer: false,
  })
  expect(projects).toHaveLength(1)
  expect(projects[0]).toMatchObject({ use: true, added: true, worktrees: 2 })
})

test('a command is shown without the folder of its task, however an agent writes that on Windows', () => {
  const folder = 'C:\\Users\\Myat Min\\vecdo\\fix (1)'
  const short = (command: string) => withoutFolder(command, folder)
  expect(short(`cd "${folder}"; git push`)).toBe('git push')
  expect(short(`cd /d "${folder}" && npm test`)).toBe('npm test')
  expect(short(`Set-Location '${folder}'; npm test`)).toBe('npm test')
  expect(short(`Get-Content "${folder}\\src\\a.ts"`)).toBe('Get-Content "src\\a.ts"')
  expect(short('cat "c:/users/myat min/vecdo/fix (1)/src/a.ts"')).toBe('cat "src/a.ts"')
  expect(short('cat "/c/Users/Myat Min/vecdo/fix (1)/src/a.ts"')).toBe('cat "src/a.ts"')
  expect(short(`ls "${folder}"`)).toBe('ls .')
  // Another folder stays as it is, also one whose name only begins the same or has it at its end.
  for (const other of [`ls "${folder}-2\\src"`, 'ls "D:/c/Users/Myat Min/vecdo/fix (1)/src"', 'ls C:\\Users']) {
    expect(short(other)).toBe(other)
  }
  expect(fromFolder(`node ${folder}\\a.js`, `${folder}\\`)).toBe('node a.js')
  expect(fromFolder('sh /task/a.sh /Task/b.sh', '/task/')).toBe('sh a.sh /Task/b.sh')
  expect(fromFolder('type \\\\server\\share\\task\\a.ts', '\\\\server\\share\\task')).toBe('type a.ts')
})

test('what a command does with the folder of its task itself is always seen, also in quotes in quotes', () => {
  const folder = 'C:\\Users\\Myat Min\\vecdo\\fix (1)'
  const inBash = '/c/Users/Myat Min/vecdo/fix (1)'
  const short = (command: string) => withoutFolder(command, folder)
  expect(short(`pwsh -Command "Remove-Item -Recurse \\"${folder}\\""`)).toBe(
    'pwsh -Command "Remove-Item -Recurse \\".\\""',
  )
  expect(short(`pwsh -c "rm \\"${folder}\\\\\\" -Recurse"`)).toBe('pwsh -c "rm \\".\\" -Recurse"')
  expect(short(`pwsh -c "rm \\"${folder}\\src\\""`)).toBe('pwsh -c "rm \\"src\\""')
  expect(short(`powershell -Command "Remove-Item -Recurse '${folder}'"`)).toBe(
    'powershell -Command "Remove-Item -Recurse ."',
  )
  // With a slash at its end.
  expect(short(`Remove-Item -Recurse ${folder}\\`)).toBe('Remove-Item -Recurse .')
  expect(short(`git -C "${folder}\\" clean -fdx`)).toBe('git -C . clean -fdx')
  expect(short(`rm -rf '${inBash}/' x`)).toBe('rm -rf . x')
  expect(short(`cd ${folder}\\ && rm -rf *`)).toBe('rm -rf *')
  expect(short(`rmdir /s /q ${folder}\\ & del ${folder}`)).toBe('rmdir /s /q . & del .')
  // A name that a command would read as something else stays whole.
  expect(short(`rm ${folder}\\-rf`)).toBe(`rm ${folder}\\-rf`)
  expect(short(`rm ${folder}\\~`)).toBe(`rm ${folder}\\~`)
  expect(short(`& { rm ${folder}\\}`)).toBe(`& { rm ${folder}\\}`)
  expect(short(`cmd /c rd ^"${folder}\\^"`)).toBe(`cmd /c rd ^"${folder}\\^"`)
  // In the middle of a longer path it is another folder.
  for (const other of [`rm -rf ~${inBash}/src`, `rm -rf "$OUT"${inBash}/src`, `rm -rf \\\\?\\${folder}\\src`]) {
    expect(short(other)).toBe(other)
  }
  expect(short(`tool --in=${inBash}/a.ts > "${inBash}/b.ts"`)).toBe('tool --in=a.ts > "b.ts"')
  // The same elsewhere.
  const there = (command: string) => withoutFolder(command, '/work/task')
  expect(there('rm -rf /work/task/')).toBe('rm -rf .')
  expect(there('git -C "/work/task/" clean -fdx')).toBe('git -C . clean -fdx')
  expect(there('cd /work/task/ && rm -rf /work/task/*')).toBe('rm -rf *')
  expect(there('sh -c "rm -rf \\"/work/task\\""')).toBe('sh -c "rm -rf \\".\\""')
  expect(there('sh -c "rm -rf \\"/work/task/src\\""')).toBe('sh -c "rm -rf \\"src\\""')
  expect(fromFolder('rm -rf /work/task/ /work/task/a', '/work/task')).toBe('rm -rf /work/task/ a')
})

test('the way from a folder is written as git writes it, and Windows tells no capitals from small letters', () => {
  expect(wayFrom('C:\\Task', 'c:\\task\\src\\app.ts')).toBe('src/app.ts')
  expect(wayFrom('C:\\Task', 'C:\\Task')).toBe('')
  expect(wayFrom('C:\\Task', 'C:\\Task-2\\app.ts')).toBeNull()
  expect(wayFrom('/task', '/task/src/app.ts')).toBe('src/app.ts')
  expect(wayFrom('/task', '/Task/src/app.ts')).toBeNull()
})

test('paths of Windows in an answer are links, also with a drive, and an address is none', () => {
  expect(pathsIn('See C:\\Code\\shop\\a.ts, C:/Code/b.ts:42 and src\\c.ts.', true).map(({ path }) => path)).toEqual([
    'C:\\Code\\shop\\a.ts',
    'C:/Code/b.ts:42',
    'src\\c.ts',
  ])
  for (const no of ['https://example.com/a/b', '\\\\server\\share\\x', '//server/share', 'vscode://x/y', 'D:']) {
    expect(pathsIn(no, true)).toEqual([])
  }
  expect(pathOfCode('src\\login.ts:12', true)).toBe('src\\login.ts:12')
  expect(pathOfCode(`${HOME}\\Desktop\\report.pdf`, true)).toBe(`${HOME}\\Desktop\\report.pdf`)
  expect(pathOfCode('pnpm check', true)).toBeNull()
  expect(pathOfHref('C:/Code/shop/a.ts:12', true)).toBe('C:/Code/shop/a.ts:12')
  // As Markdown writes `C:\Code\a.ts` in a link.
  expect(pathOfHref('C:%5CCode%5Ca.ts', true)).toBe('C:\\Code\\a.ts')
  expect(pathOfHref('file:///C:/Users/Myat%20Min/a.pdf', true)).toBe('C:/Users/Myat Min/a.pdf')
  // As VS Code writes an address, and as the path of one stands in a link.
  expect(pathOfHref('file:///c%3A/Users/Myat%20Min/a.pdf', true)).toBe('c:/Users/Myat Min/a.pdf')
  expect(pathOfHref('/C:/Code/shop/a.ts', true)).toBe('C:/Code/shop/a.ts')
  expect(pathOfHref('/c/Code/shop/a.ts', true)).toBe('/c/Code/shop/a.ts')
  for (const other of ['file://server/share/x', 'javascript:alert(1)', 'mailto:me@example.com', '#usage']) {
    expect(pathOfHref(other, true)).toBeNull()
  }
  // Elsewhere nothing of this changes.
  expect(pathsIn('C:\\Code\\a.ts C:/Code/a.ts src\\c.ts', false)).toEqual([])
  expect(pathOfHref('C:/Code/a.ts', false)).toBeNull()
})

test('the steps of an agent open their files on Windows, however its shell writes them', () => {
  const places: TaskPlace[] = [
    { repository: null, path: `${HOME}\\vecdo\\workspaces\\shop\\login` },
    { repository: 'C:\\Code\\api', path: `${HOME}\\vecdo\\workspaces\\api\\login` },
  ]
  const step = (kind: ToolStep['kind'], title: string): ToolStep => ({ id: '1', kind, title, ok: true })
  expect(resolvePath('C:\\a\\b', 'c/../d\\.\\e')).toBe('C:\\a\\b\\d\\e')
  expect(resolvePath('C:\\a\\b', '/d/x')).toBe('D:\\x')
  expect(resolvePath('C:\\a\\b', '\\x')).toBe('C:\\x')
  expect(resolvePath('\\\\server\\share\\a', 'b')).toBe('\\\\server\\share\\a\\b')
  expect(fileOfStep(step('edit', 'src\\login.ts'), places)).toEqual({ repository: null, path: 'src/login.ts' })
  expect(fileOfStep(step('read', `${HOME}\\vecdo\\workspaces\\api\\login\\src\\app.ts`), places)).toEqual({
    repository: 'C:\\Code\\api',
    path: 'src/app.ts',
  })
  expect(fileOfStep(step('read', 'C:\\Windows\\win.ini'), places)).toBeNull()
  const inBash = '/c/Users/Myat Min/vecdo/workspaces/shop/login/ui'
  expect(folderOfStep(step('command', `cd "${inBash}" && pnpm test`), places)).toEqual({ repository: null, path: 'ui' })
  expect(placeOf('..\\other', places)).toBeNull()
  expect(diskPathOf(places, null, 'src/login.ts')).toBe(`${HOME}\\vecdo\\workspaces\\shop\\login\\src\\login.ts`)
  const named = places.map(({ path }, n) => ({ name: n === 0 ? 'shop' : 'api', path }))
  expect(whereOf(`${places[0]?.path}\\docs\\brand\\kit.zip`, named, HOME)).toBe('shop › docs › brand')
  expect(whereOf(`${HOME}\\Desktop\\report.pdf`, named, HOME)).toBe('~ › Desktop')
  expect(whereOf('D:\\shots\\a.png', named, HOME)).toBe('D:\\shots')
})

test('the home folder of Windows is known to the window, which nothing there calls HOME', () => {
  expect(homeOf('win32', { USERPROFILE: HOME })).toBe(HOME)
  // Git Bash gives what it starts a home of its own way of writing.
  expect(homeOf('win32', { USERPROFILE: HOME, HOME: '/c/Users/Myat Min' })).toBe(HOME)
  expect(homeOf('darwin', { HOME: '/Users/me' })).toBe('/Users/me')
  expect(homeOf('linux', {})).toBeNull()
})

test('a path in the home folder is short on Windows too, on every screen', () => {
  expect(shortPath(`${HOME}\\Code\\shop`, HOME)).toBe('~\\Code\\shop')
  expect(shortPath('c:/users/myat min/Code/shop', HOME)).toBe('~\\Code\\shop')
  expect(shortPath(HOME, `${HOME}\\`)).toBe('~')
  expect(shortPath(`${HOME}-2\\shop`, HOME)).toBe(`${HOME}-2\\shop`)
  expect(shortPath('D:\\shop', HOME)).toBe('D:\\shop')
  expect(shortPath('/Users/me/Code/shop', '/Users/me/')).toBe('~/Code/shop')
  expect(shortPath('/Users/meg/shop', '/Users/me')).toBe('/Users/meg/shop')
  // A word of a command that only looks like the way to the home folder.
  expect(shortPath('Users/me/shop', '/Users/me')).toBe('Users/me/shop')
  expect(plainOf([{ k: 'folder', path: `${HOME}\\shop` }], () => null, HOME)).toBe('~\\shop')
  expect(shortCommand(`del ${HOME}\\shop\\a.txt ${HOME}/b.txt`, HOME)).toBe('del ~\\shop\\a.txt ~/b.txt')
  expect(shortCommand('rm "/c/users/myat min/a.txt" "c:/Users/Myat Min/b.txt"', HOME)).toBe('rm "~/a.txt" "~/b.txt"')
  expect(shortCommand(`rd ${HOME}-2\\shop D:/c/Users/Myat Min/x`, HOME)).toBe(
    `rd ${HOME}-2\\shop D:/c/Users/Myat Min/x`,
  )
})

test('the details of a key name the place where Windows keeps it', async () => {
  vi.resetModules()
  vi.stubGlobal('window', { vecdo: { platform: 'win32', home: HOME } })
  const { detailsOf } = await import('../src/renderer/settings/plan.ts')
  const key: Partial<Account> = { id: 'k', family: 'claude', kind: 'key', home: null, info: null, budget: 5 }
  expect(detailsOf(key as Account, [], { macOS: false, home: HOME })[1]).toEqual({
    label: 'Kept in',
    value: 'The Credential Manager of Windows',
  })
})

test('what goes to the Trash goes to the Recycle Bin on Windows', async () => {
  vi.resetModules()
  vi.stubGlobal('window', { vecdo: { platform: 'win32', home: HOME } })
  const { theTrash } = await import('../src/renderer/where.ts')
  expect(theTrash()).toEqual({ trash: 'Recycle Bin', back: 'Windows' })
  expect(theTrash('darwin')).toEqual({ trash: 'Trash', back: 'the Finder' })
})
