import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appKeyFile, publicOf } from '@vecdo/engine/device-key'
import { expect, onTestFinished, test } from 'vitest'
import { type Keeper, loadDevice, noteDevice } from '../src/main/device-store.ts'

// Where the app keeps the key of its device, with a keeper that seals as the keychain would: never a real key.

function folder(): string {
  const made = mkdtempSync(join(tmpdir(), 'vecdo-device-'))
  onTestFinished(() => rmSync(made, { recursive: true, force: true }))
  return made
}

/** Seals by turning the text around, so that a test sees whether the key itself is in the file. */
function keeper(available: boolean, secret = 'a'): Keeper {
  return {
    available: () => available,
    seal: (text) => Buffer.from(`${secret}:${[...text].reverse().join('')}`),
    open: (sealed) => {
      const [by, text = ''] = sealed.toString().split(':')
      if (by !== secret) throw new Error('Not sealed for this app')
      return [...text].reverse().join('')
    },
  }
}

test('the app makes its key once, for the user alone, and seals it as soon as the system can', () => {
  const file = appKeyFile(folder(), 'Vecdo')
  expect(file.endsWith(join('device-keys', 'Vecdo.key'))).toBe(true)
  const first = loadDevice(file, keeper(false))
  expect(first).toMatchObject({ sealed: false, adopted: false, wasAccepted: false })
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  // The same device at every start.
  expect(loadDevice(file, keeper(false))).toEqual(first)

  // Once the system seals for this app, the key is no longer in the file as it is.
  expect(readFileSync(file, 'utf8')).toContain(first.privateKey)
  const sealed = loadDevice(file, keeper(true))
  expect(sealed).toEqual({ ...first, sealed: true })
  expect(readFileSync(file, 'utf8')).not.toContain(first.privateKey)
  expect(loadDevice(file, keeper(true))).toEqual(sealed)
  expect(publicOf(sealed.privateKey)).toBe(publicOf(first.privateKey))
})

test('a key that can no longer be opened is gone: the app is a new device', () => {
  const file = appKeyFile(folder(), 'Vecdo')
  const first = loadDevice(file, keeper(true))
  // Another program, or the keychain after it lost what sealed the key.
  const now = loadDevice(file, keeper(true, 'b'))
  expect(now.id).not.toBe(first.id)
  expect(publicOf(now.privateKey)).not.toBe(publicOf(first.privateKey))
  expect(now).toMatchObject({ adopted: false, wasAccepted: false })
  // Nor is a file that something else wrote a device.
  writeFileSync(file, '{"id":7,"sealed":false,"key":""}')
  expect(loadDevice(file, keeper(true)).id).toMatch(/^[0-9a-f-]{36}$/)
})

test('what the app learned about itself stays with the same key', () => {
  const file = appKeyFile(folder(), 'Vecdo (development)')
  const seals = keeper(true)
  const first = loadDevice(file, seals)
  const noted = noteDevice(file, first, { wasAccepted: true }, seals)
  expect(noted).toEqual({ ...first, wasAccepted: true })
  expect(loadDevice(file, seals)).toEqual(noted)
  expect(noteDevice(file, noted, { adopted: true }, seals)).toEqual({ ...noted, adopted: true })
  expect(loadDevice(file, seals)).toMatchObject({ id: first.id, adopted: true, wasAccepted: true })
})

test('the name of an app never leads out of the folder of the keys', () => {
  const data = folder()
  expect(appKeyFile(data, '../../engine')).toBe(join(data, 'device-keys', '.._.._engine.key'))
  expect(appKeyFile(data, '')).toBe(join(data, 'device-keys', 'app.key'))
})
