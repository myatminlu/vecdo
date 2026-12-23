import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import {
  canonical,
  challengeText,
  covers,
  deviceSubject,
  introductionText,
  methods,
  phoneMethods,
  phoneSubject,
  phoneText,
  requestText,
} from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { isPhoneKey, makeKey, phoneSigned, signed, signText } from '../src/device-key.ts'
import { makePhone } from './phone-setup.ts'

// The key of a phone of the user, a P-256 one, which the hardware of phones can keep. Neither it nor one of an app ever
// counts in the place of the other (`device-key.ts`).

test('a signature of a phone counts as the browser and the hardware of phones write it, and nothing else does', async () => {
  // With another implementation of the same: what the pretended phone in a browser uses.
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  const publicKey = Buffer.from(await crypto.subtle.exportKey('spki', pair.publicKey)).toString('base64')
  const text = phoneText(crypto.randomUUID(), 'a challenge')
  const given = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, Buffer.from(text))
  const signature = Buffer.from(given).toString('base64')
  expect(Buffer.from(signature, 'base64')).toHaveLength(64)
  expect(isPhoneKey(publicKey)).toBe(true)
  expect(phoneSigned(publicKey, text, signature)).toBe(true)

  expect(phoneSigned(publicKey, `${text} `, signature)).toBe(false)
  expect(phoneSigned(makePhone().publicKey, text, signature)).toBe(false)
  const bytes = Buffer.from(signature, 'base64')
  for (const wrong of [
    '',
    'no base64 at all',
    randomBytes(64).toString('base64'),
    Buffer.alloc(64).toString('base64'),
    bytes.subarray(0, 63).toString('base64'),
    Buffer.concat([bytes, bytes]).toString('base64'),
  ]) {
    expect(phoneSigned(publicKey, text, wrong)).toBe(false)
  }
  // The same signature as iOS and Android give it, in DER, is turned into the 64 bytes by the app on the phone.
  const phone = makePhone()
  const der = sign('sha256', Buffer.from(text), phone.privateKey).toString('base64')
  expect(phoneSigned(phone.publicKey, text, der)).toBe(false)
  expect(phoneSigned(phone.publicKey, text, phone.sign(text))).toBe(true)
})

test('only a whole P-256 key in its one writing is the key of a phone', () => {
  const { publicKey } = makePhone()
  const der = Buffer.from(publicKey, 'base64')
  const offTheCurve = Buffer.from(der)
  offTheCurve[90] = (offTheCurve[90] ?? 0) ^ 1
  const spki = { type: 'spki', format: 'der' } as const
  const others = [
    makeKey().publicKey,
    generateKeyPairSync('ec', { namedCurve: 'secp256k1' }).publicKey.export(spki).toString('base64'),
    generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export(spki).toString('base64'),
    offTheCurve.toString('base64'),
    // The point at infinity and the middle of nowhere.
    Buffer.concat([der.subarray(0, 27), Buffer.alloc(64)]).toString('base64'),
    // The same key, written in another way: then one phone could come in as two.
    ` ${publicKey}`,
    `${publicKey}\n`,
    publicKey.replace(/=*$/, ''),
    Buffer.concat([der, Buffer.from([0])]).toString('base64'),
    der.toString('base64url'),
    der.toString('hex'),
    '',
  ]
  expect(isPhoneKey(publicKey)).toBe(true)
  for (const other of others.filter((one) => one !== publicKey)) expect(isPhoneKey(other)).toBe(false)
  expect(others.filter((one) => one === publicKey).length).toBeLessThanOrEqual(1)
})

test('a phone and an app never sign in the place of each other', () => {
  const phone = makePhone()
  const app = makeKey()
  const id = phone.id
  // Every text that an app or a terminal signs begins in another way than the one of a phone.
  const texts = [challengeText(id, 'x'), introductionText(id, phone.publicKey), requestText(id, 1, 'settings.set', {})]
  for (const text of texts) {
    expect(text.startsWith('vecdo device 1\n')).toBe(true)
    // And the key of a phone counts for none of them, however it signs.
    expect(signed(phone.publicKey, text, phone.sign(text))).toBe(false)
    expect(signed(phone.publicKey, text, sign('sha256', Buffer.from(text), phone.privateKey).toString('base64'))).toBe(
      false,
    )
  }
  const text = phoneText(id, 'x')
  expect(text.startsWith('vecdo phone 1\n')).toBe(true)
  expect(phoneSigned(app.publicKey, text, signText(app.privateKey, text))).toBe(false)
})

test('the signature of an app that adds a phone says that it is a phone, and grants no app', () => {
  const { id, publicKey } = makePhone()
  const added = { id, kind: 'phone', name: 'Pixel', publicKey, tied: true }
  expect(covers('device.add', added)).toEqual([phoneSubject(id, publicKey)])
  expect(phoneSubject(id, publicKey)).not.toEqual(deviceSubject(id, publicKey))
  // One from before phones were a kind of their own, or that says another kind, grants nothing.
  for (const kind of [undefined, 'app', 'terminal']) expect(covers('device.add', { ...added, kind })).toEqual([])
  expect(covers('device.accept', added)).toEqual([deviceSubject(id, publicKey)])
  expect(canonical(added)).toContain('"kind":"phone"')
})

test('what a phone asks has names that no request of an app has, and takes nothing that it does not know', () => {
  for (const name of Object.keys(phoneMethods)) {
    expect(Object.hasOwn(methods, name)).toBe(false)
    expect(name.startsWith('phone.')).toBe(true)
  }
  const say = phoneMethods['phone.say'].params
  const id = crypto.randomUUID()
  expect(say.safeParse({ id, text: ' Hi ' }).data).toEqual({ id, text: 'Hi' })
  for (const more of [
    { accountId: id },
    { model: 'opus' },
    { attachments: [] },
    { references: [] },
    { effort: 'max' },
  ]) {
    expect(say.safeParse({ id, text: 'Hi', ...more }).success).toBe(false)
  }
})
