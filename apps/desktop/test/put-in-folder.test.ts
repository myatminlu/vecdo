// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Applied } from '@vecdo/protocol'
import { createElement } from 'react'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
import { app, closeAll, fillSetup, open } from './setup-window.ts'

// What a task made in a folder without git is only in its copy until the user puts it into the folder. The line that says
// so writes nothing before their press and never over what they changed themselves, and takes out only what it put in.

let line: typeof import('../src/renderer/task/PutInFolder.tsx')
beforeAll(async () => {
  fillSetup('darwin')
  line = await import('../src/renderer/task/PutInFolder.tsx')
}, 60_000)
afterAll(() => void vi.restoreAllMocks())
afterEach(closeAll)

/** The line after an answer that left these files in the copy. The engine gives each request the next answer. */
async function after(left: string[] | Error, answers: (Partial<Applied> | Error)[] = []) {
  const asked: [string, object][] = []
  const client = {
    request: async (method: string, { id: _, ...more }: { id: string }) => {
      const isLook = method === 'workspace.leftToApply'
      if (!isLook) asked.push([method, more])
      const answer = isLook ? left : answers.shift()
      if (answer instanceof Error) throw answer
      return Array.isArray(answer) ? { files: answer } : { written: [], removed: [], conflicts: [], ...answer }
    },
  } as unknown as EngineClient
  const project = { name: 'my-first-project', path: '/Users/me/Projects/my-first-project' }
  return { asked, ...(await open(() => createElement(line.PutInFolder, { client, workspaceId: 'one', project }))) }
}
const PUT = 'Put into my-first-project'

test('one press puts it into the folder and says where it is, and Undo takes it out again', async () => {
  const written = ['css/style.css', 'index.html']
  const { asked, press, text } = await after(['index.html', 'css/style.css'], [{ written }, { removed: written }])
  expect(text()).toContain('index.html and style.css are only in a copy so far, not in my-first-project.')
  expect(asked).toEqual([])
  await press(PUT)
  expect(asked).toEqual([['workspace.apply', {}]])
  expect(text()).toContain('It is in my-first-project now.')
  await press('Show in Finder')
  expect(app.opened).toEqual(['/Users/me/Projects/my-first-project/css/style.css'])
  await press('Undo')
  expect(asked.slice(1)).toEqual([['workspace.unapply', {}]])
  expect(text()).toContain('are only in a copy so far')
})

test('nothing is said where all of it is in the folder, nor by an engine that cannot tell', async () => {
  expect((await after([])).text()).toBe('')
  expect((await after(new Error('Vecdo does not know this request'))).text()).toBe('')
})

test('of a file that they changed in the folder too they say which one stays, and nothing is put in before', async () => {
  const both = { conflicts: ['index.html'] }
  const mine = await after(['index.html'], [both, {}])
  await mine.press(PUT)
  expect(mine.text()).toContain('You changed index.html in my-first-project too, so nothing was put in yet.')
  await mine.press('Mine')
  expect(mine.asked.slice(1)).toEqual([['workspace.apply', { keep: { 'index.html': 'folder' } }]])
  expect(mine.text()).toBe('Your index.html stayed as it was. Nothing was put into my-first-project.')
  mine.close()

  const theNew = await after(['index.html'], [both, { written: ['index.html'] }])
  await theNew.press(PUT)
  await theNew.press('The new one')
  expect(theNew.asked.slice(1)).toEqual([['workspace.apply', { keep: { 'index.html': 'task' } }]])
  expect(theNew.text()).toContain('It is in my-first-project now.')
})

test('Undo leaves what they changed in the folder since', async () => {
  const answers = [{ written: ['index.html', 'style.css'] }, { conflicts: ['index.html'] }, { removed: ['style.css'] }]
  const { asked, press } = await after(['index.html', 'style.css'], answers)
  await press(PUT)
  await press('Undo')
  expect(asked.slice(1)).toEqual([
    ['workspace.unapply', {}],
    ['workspace.unapply', { keep: { 'index.html': 'folder' } }],
  ])
})

test('what did not come into the folder is said with why, and tried once more with a press', async () => {
  const failed = [{ path: 'index.html', why: 'The disk is full.' }]
  const answers = [new Error('The folder is gone.'), { failed }, { written: ['index.html'] }]
  const { asked, press, text } = await after(['index.html'], answers)
  await press(PUT)
  expect(text()).toContain('The folder is gone.')
  await press('Try again')
  expect(text()).toContain('Not all of it is in my-first-project. index.html: The disk is full.')
  await press('Try again')
  expect(text()).toContain('It is in my-first-project now.')
  expect(asked).toHaveLength(3)
})
