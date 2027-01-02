// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { DiffView } from '../src/renderer/panel/DiffView.tsx'
import { type Content, pictureFrom, usePicture } from '../src/renderer/parts/picture.ts'
import type { EngineState } from '../src/renderer/state/engine-state.ts'
import { arrive, good, holds } from './pictures.ts'

// The pictures of the window give their memory back (picture.ts). On 2027-01-02 each screenshot that somebody had looked
// at stayed in the window until it was closed, 2.5 MB for one of a whole screen: 128 of them left 480 MB behind.

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  good.clear()
})
const flush = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))))

/** A page with one thing in it, which the test draws again with other words. */
function page(draw: () => ReturnType<typeof createElement> | null) {
  const holder = document.createElement('div')
  const root = createRoot(holder)
  const again = () => act(() => root.render(draw()))
  again()
  unmounts.push(() => act(() => root.unmount()))
  return { again, address: () => holder.querySelector('img')?.getAttribute('src') ?? null }
}

const shot = (id: string, name = 'shot.png', mediaType = 'image/png') => ({ id, name, mediaType })

/** A file of a chat, as its picture once that is there. */
function Shows({ file, read }: { file: ReturnType<typeof shot> | null; read: (id: string) => Promise<Content> }) {
  const picture = usePicture(file, read)
  return picture ? createElement('img', { src: picture }) : null
}

test('a picture is given out once it is there, so that it is drawn at once, and is gone when it is given back', async () => {
  holds.loading = true
  let ready = false
  const making = pictureFrom(new Uint8Array([1, 2, 3]), 'image/png')
  making.then(() => {
    ready = true
  })
  await flush()
  expect([ready, good.size]).toEqual([false, 1])
  arrive()
  const picture = await making
  expect([good.get(picture.address), picture.size]).toEqual(['image/png', 3])
  picture.drop()
  expect(good.size).toBe(0)
})

test('a picture of a chat gives its memory back when it goes, also before it was there', async () => {
  const reads: string[] = []
  const read = async (id: string): Promise<Content> => {
    reads.push(id)
    if (id === 'gone') throw new Error('There is no such file')
    return { mediaType: 'application/octet-stream', data: btoa(id) }
  }
  let file: ReturnType<typeof shot> | null = shot('a')
  const { again, address } = page(() => createElement(Shows, { file, read }))
  expect(address()).toBeNull()
  await flush()
  const a = address() ?? ''
  // By its name, where the engine does not say what it is.
  expect(good.get(a)).toBe('image/png')
  // Drawn again, it is neither read nor made again.
  file = shot('a')
  again()
  await flush()
  expect([address(), reads]).toEqual([a, ['a']])

  // Another one: the first stays until it is there, so that nothing blinks.
  holds.loading = true
  file = shot('b', 'photo.jpg')
  again()
  await flush()
  expect(address()).toBe(a)
  await act(async () => arrive())
  const b = address() ?? ''
  expect([good.get(b), good.has(a)]).toEqual(['image/jpeg', false])

  // It goes before the next one is there: that one is given back as soon as it is.
  file = shot('c')
  again()
  await flush()
  file = null
  again()
  expect(address()).toBeNull()
  await act(async () => arrive())
  expect([address(), good.size]).toEqual([null, 0])

  // What is no picture is not read, and one that the engine has no more leaves the place to its name.
  holds.loading = false
  for (const other of [shot('notes', 'notes.pdf', 'application/pdf'), shot('gone')]) {
    file = other
    again()
    await flush()
    expect(address()).toBeNull()
  }
  expect(reads).toEqual(['a', 'b', 'c', 'gone'])
  expect(good.size).toBe(0)
})

test('a picture of a task that its agent draws again takes the place of the one before it, which is given back', async () => {
  let version = 1
  const request = async () => ({ text: null, isCut: false, picture: { mediaType: 'image/png', data: btoa('x') } })
  const state = { client: { request } } as unknown as EngineState
  const { again, address } = page(() =>
    createElement(DiffView, {
      ...{ state, workspaceId: 'w', repository: null, path: 'out/render.png', version },
      onAsk: () => {},
    }),
  )
  await flush()
  const first = address() ?? ''
  expect(good.get(first)).toBe('image/png')
  holds.loading = true
  version++
  again()
  await flush()
  expect(address()).toBe(first)
  await act(async () => arrive())
  expect(address()).not.toBe(first)
  expect([good.has(address() ?? ''), good.size]).toEqual([true, 1])
  unmounts.pop()?.()
  expect(good.size).toBe(0)
})

test('no part of the window gives a picture a `data:` address, whose text Chromium never lets go', () => {
  const folder = join(import.meta.dirname, '../src')
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name))
  expect(files.length).toBeGreaterThan(300)
  // One that is made or written out, and not the word in a comment.
  const found = files.filter((name) => /[`'"]data:[^`'" ]/.test(readFileSync(join(folder, name), 'utf8')))
  expect(found).toEqual([])
})
