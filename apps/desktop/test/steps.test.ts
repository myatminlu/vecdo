import { expect, test } from 'vitest'
import { diskPathOf } from '../src/renderer/task/places.tsx'
import { fileOfStep, folderOfStep, placeOf, resolvePath, type TaskPlace } from '../src/renderer/task/steps.ts'
import type { ToolStep } from '../src/renderer/task/transcript.ts'
import { shownPath } from '../src/shared/files.ts'

// The files and folders of the steps of an agent, which a click shows: inside the task only.

const places: TaskPlace[] = [
  { repository: null, path: '/Users/me/vecdo/workspaces/shop/login' },
  { repository: '/Users/me/Code/api', path: '/Users/me/vecdo/workspaces/api/login' },
]
const step = (kind: ToolStep['kind'], title: string): ToolStep => ({ id: '1', kind, title, ok: true })

test('paths are read like the shell reads them, from the folder of the task', () => {
  expect(resolvePath('/a/b', 'c/../d/./e')).toBe('/a/b/d/e')
  expect(resolvePath('/a/b', '/x/y/')).toBe('/x/y')
  expect(placeOf('water_bottle/ui', places)).toEqual({ repository: null, path: 'water_bottle/ui' })
  expect(placeOf('/Users/me/vecdo/workspaces/api/login/src/app.ts', places)).toEqual({
    repository: '/Users/me/Code/api',
    path: 'src/app.ts',
  })
  expect(placeOf('../../api/login/README.md', places)).toEqual({ repository: '/Users/me/Code/api', path: 'README.md' })
  expect(placeOf('.', places)).toEqual({ repository: null, path: '' })
  expect(placeOf('/tmp/bprobe/check.py', places)).toBeNull()
  expect(placeOf('~/Library/Caches/x', places)).toBeNull()
})

test('a file that was read or edited in the task opens; one outside it, or a command, does not', () => {
  expect(fileOfStep(step('edit', 'water_bottle/blender/bottle_model.py'), places)).toEqual({
    repository: null,
    path: 'water_bottle/blender/bottle_model.py',
  })
  expect(fileOfStep(step('read', '/Users/me/vecdo/workspaces/shop/login/renders/01_hero.png'), places)).toEqual({
    repository: null,
    path: 'renders/01_hero.png',
  })
  expect(fileOfStep(step('read', '/tmp/bprobe/matcheck.py'), places)).toBeNull()
  expect(fileOfStep(step('command', 'cat README.md'), places)).toBeNull()
})

test('the folder a command goes to first is shown, when it is in the task and not the task itself', () => {
  expect(folderOfStep(step('command', 'cd water_bottle/ui && python3 render.py'), places)).toEqual({
    repository: null,
    path: 'water_bottle/ui',
  })
  expect(folderOfStep(step('command', 'cd "water bottle/ui"; ls'), places)).toEqual({
    repository: null,
    path: 'water bottle/ui',
  })
  expect(folderOfStep(step('command', 'cd /Users/me/vecdo/workspaces/api/login/src && pnpm test'), places)).toEqual({
    repository: '/Users/me/Code/api',
    path: 'src',
  })
  expect(folderOfStep(step('command', 'cd /tmp && ls'), places)).toBeNull()
  expect(folderOfStep(step('command', 'cd . && ls'), places)).toBeNull()
  expect(folderOfStep(step('command', 'ls water_bottle'), places)).toBeNull()
  expect(folderOfStep(step('read', 'cd x'), places)).toBeNull()
})

test('a file or folder of the task is found on the disk, and one that is gone shows the folder above it', () => {
  expect(diskPathOf(places, null, 'water_bottle/ui')).toBe('/Users/me/vecdo/workspaces/shop/login/water_bottle/ui')
  expect(diskPathOf(places, null, '')).toBe('/Users/me/vecdo/workspaces/shop/login')
  expect(diskPathOf(places, '/Users/me/Code/api', 'src/app.ts')).toBe('/Users/me/vecdo/workspaces/api/login/src/app.ts')
  expect(diskPathOf(places, '/Users/me/Code/web', 'x')).toBeNull()
  const there = new Set(['/Users', '/Users/me', '/Users/me/task', '/Users/me/task/src'])
  expect(shownPath('/Users/me/task/src', (path) => there.has(path))).toBe('/Users/me/task/src')
  expect(shownPath('/Users/me/task/src/deleted.ts', (path) => there.has(path))).toBe('/Users/me/task/src')
  expect(shownPath('relative/path', () => true)).toBeNull()
  expect(shownPath('/nowhere/at/all', () => false)).toBeNull()
})
