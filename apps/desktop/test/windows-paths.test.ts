import { expect, test } from 'vitest'
import { pathOfCode, pathOfHref, pathsIn, whereOf } from '../src/renderer/task/paths.ts'
import { diskPathOf } from '../src/renderer/task/places.tsx'
import { fileOfStep, folderOfStep, placeOf, resolvePath, type TaskPlace } from '../src/renderer/task/steps.ts'
import type { ToolStep } from '../src/renderer/task/transcript.ts'
import { below, folderOf, isOfWindows, lastName, namesIn, wayFrom } from '../src/shared/paths.ts'

// The paths of Windows in the window, which were read as if `/` alone divided folders: a repository was cloned into the
// newest project instead of beside it, folders were named by their whole path, and no file of a chat could be clicked.

const HOME = 'C:\\Users\\Myat Min'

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
