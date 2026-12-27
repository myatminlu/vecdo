import { expect, test, vi } from 'vitest'
import { EngineGate } from '../src/main/engine-gate.ts'

const moment = () => new Promise((resolve) => setTimeout(resolve, 5))

test('while a new version is installed the window opens no engine, and gets one when it was not installed after all', async () => {
  const gate = new EngineGate()
  const open = await gate.close()
  const start = vi.fn(async () => 'engine')
  const window = gate.through(start)
  const voice = gate.through(start)
  await moment()
  expect(start).not.toHaveBeenCalled()
  open()
  expect(await Promise.all([window, voice])).toEqual(['engine', 'engine'])
  // Open again, it holds nobody up.
  expect(await gate.through(start)).toBe('engine')
})

test('an engine that is just being opened is there before the gate is closed, so that the restart stops that one too', async () => {
  const gate = new EngineGate()
  let started = (_: string) => {}
  const opening = gate.through(
    () =>
      new Promise<string>((resolve) => {
        started = resolve
      }),
  )
  const closed = vi.fn()
  const closing = gate.close().then(closed)
  await moment()
  expect(closed).not.toHaveBeenCalled()
  started('engine')
  expect(await opening).toBe('engine')
  await closing
  expect(closed).toHaveBeenCalledOnce()
})

test('an engine that does not open keeps no restart waiting for ever, and its error reaches the window', async () => {
  const gate = new EngineGate()
  void gate.through(() => new Promise(() => {}))
  await gate.close(10)

  const other = new EngineGate()
  const failing = other.through(() => Promise.reject(new Error('no engine')))
  const closing = other.close()
  await expect(failing).rejects.toThrow('no engine')
  await closing
})
