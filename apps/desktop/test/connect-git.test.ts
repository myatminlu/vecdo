// @vitest-environment jsdom
import { createElement } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { type Begins, closeAll, fillSetup, lookedOf, open, pretend, stopTime } from './setup-window.ts'

// A folder that began without git gets it later on the page of its project. Its first commit is made only with the press,
// with a name that the user gave to git or gives here, and never with one that git makes up from this computer.

let page: typeof import('../src/renderer/project/ConnectGit.tsx')
beforeAll(async () => {
  fillSetup('darwin')
  page = await import('../src/renderer/project/ConnectGit.tsx')
}, 60_000)
afterAll(() => void vi.restoreAllMocks())
beforeEach(() => void stopTime())
afterEach(() => {
  closeAll()
  vi.useRealTimers()
})

async function folder(begins: Begins = {}) {
  const path = '/Users/me/Projects/my-first-project'
  const engine = pretend({ folders: [lookedOf(path)], ...begins })
  const project = await engine.client.request('project.add', { id: 'one', path })
  const names = new Map([['task', 'Make a web page']])
  const opened = await open(() => createElement(page.ConnectGit, { client: engine.client, project, names }))
  return { engine, project, connected: () => engine.asked('project.connectGit'), ...opened }
}

test('one press connects it where git knows their name, and then nothing is left to say', async () => {
  const { again, connected, press, text } = await folder()
  expect(connected()).toEqual([])
  await press('Connect git')
  expect(connected()).toEqual([{ id: 'one', anyway: false }])
  await again()
  expect(text()).toBe('')
})

test('where nobody said a name to git it is asked for, and nothing is made before', async () => {
  const { alerts, connected, press, text, type } = await folder({ author: null })
  await press('Connect git')
  expect(text()).toContain('Git writes both beside each version.')
  await type('Your name', 'Aye Aye')
  await press('Connect git')
  expect(alerts()).toEqual(['Git needs your name and an email address, like ayeaye@example.com.'])
  expect(connected()).toEqual([])
  await type('Email', 'ayeaye@example.com')
  await press('Connect git')
  expect(connected()).toEqual([{ id: 'one', anyway: false, author: { name: 'Aye Aye', email: 'ayeaye@example.com' } }])
})

test('on a Mac without git it waits for the press that installs git', async () => {
  const { button, connected, engine, press } = await folder({ git: false })
  expect(button('Connect git')?.disabled).toBe(true)
  expect(engine.installed()).toEqual([])
  await press('Install git')
  expect(engine.installed()).toEqual(['git'])
  await engine.ends('git')
  await press('Connect git')
  expect(connected()).toHaveLength(1)
})

test('a task whose changes are not in the folder yet is named first, and it goes on only with their word', async () => {
  const { alerts, connected, engine, press, project, text } = await folder()
  const left = [{ workspaceId: 'task', files: ['index.html'] }]
  vi.spyOn(engine.client, 'request').mockResolvedValueOnce({ project, left } as never)
  await press('Connect git')
  expect(alerts()[0]).toContain('A task has 1 change that is not in the folder yet: Make a web page.')
  await press('Cancel')
  expect(text()).not.toContain('Make a web page')
  vi.spyOn(engine.client, 'request').mockResolvedValueOnce({ project, left } as never)
  await press('Connect git')
  await press('Connect anyway')
  expect(connected()).toEqual([{ id: 'one', anyway: true }])
})
