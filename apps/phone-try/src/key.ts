import type { PhoneSigner } from '@vecdo/client'

// The key of the pretended phone. Like in the hardware of a real one the private half cannot be read, also not by this
// page: the browser keeps it and only signs with it.

const CURVE = { name: 'ECDSA', namedCurve: 'P-256' }
const NAME = 'vecdo-phone-try'

/** What the browser keeps, also when the page is loaded again. */
interface Kept {
  id: string
  privateKey: CryptoKey
}

const base64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)))

/** Signs with the raw 64 bytes that the engine takes, which is what a browser gives. A phone gives them as DER. */
export const signerOf = ({ id, privateKey }: Kept): PhoneSigner => ({
  id,
  sign: async (text) =>
    base64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(text))),
})

/** A new key, with the public half as the computer keeps it. */
export async function makeKey(): Promise<Kept & { publicKey: string }> {
  const { privateKey, publicKey } = await crypto.subtle.generateKey(CURVE, false, ['sign', 'verify'])
  return { id: crypto.randomUUID(), privateKey, publicKey: base64(await crypto.subtle.exportKey('spki', publicKey)) }
}

function inStore<T>(work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(NAME, 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore(NAME)
    opening.onerror = () => reject(opening.error)
    opening.onsuccess = () => {
      const request = work(opening.result.transaction(NAME, 'readwrite').objectStore(NAME))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }
  })
}

/** The key of this phone, `null` before it was added for the first time. */
export const keptKey = async (): Promise<Kept | null> =>
  (await inStore<Kept | undefined>((store) => store.get('key'))) ?? null

export const keepKey = ({ id, privateKey }: Kept) => inStore((store) => store.put({ id, privateKey }, 'key'))
