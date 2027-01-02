import { setTimeout as sleep } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { AFew } from '../src/a-few.ts'

test('a few run at once, all in the order in which they came, also when one of them fails', async () => {
  const few = new AFew(3)
  const began: number[] = []
  let [runs, most] = [0, 0]
  const work = (n: number) => async () => {
    began.push(n)
    most = Math.max(most, ++runs)
    await sleep(n % 3)
    runs--
    if (n % 4 === 0) throw new Error(`${n} broke`)
    return n
  }
  const all = Array.from({ length: 20 }, (_, n) => n)
  const ends = await Promise.allSettled(all.map((n) => few.run(work(n))))
  expect(most).toBe(3)
  expect(began).toEqual(all)
  expect(ends.map((end) => (end.status === 'fulfilled' ? end.value : null))).toEqual(
    all.map((n) => (n % 4 === 0 ? null : n)),
  )
  // All places are free again.
  await Promise.all([100, 101, 102].map((n) => few.run(work(n))).map((end) => end.catch(() => {})))
  expect(most).toBe(3)
})
