// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'
import { openPlayer, samplesOf } from '../src/renderer/voice/player.ts'
import { watchSeen } from '../src/renderer/voice/seen.ts'

// The voice that answers, piece after piece, and what the user can see, with a loudspeaker and a screen that are made up.

afterEach(() => void vi.unstubAllGlobals())

const base64 = (samples: number[]) => Buffer.from(Int16Array.from(samples).buffer).toString('base64')

/** A loudspeaker that keeps when each piece was to be played, and how long it is. */
function speaker() {
  const played: { at: number; seconds: number; stopped: boolean; ends: () => void }[] = []
  const context = {
    ...{ currentTime: 10, state: 'running', destination: {} },
    createBuffer: (_: number, length: number, rate: number) => ({ duration: length / rate, copyToChannel: () => {} }),
    createBufferSource: () => {
      const source = {
        ...{ buffer: null as { duration: number } | null, onended: () => {}, connect: () => {} },
        start: (at: number) =>
          void played.push({
            ...{ at, seconds: source.buffer?.duration ?? 0, stopped: false, ends: () => source.onended() },
          }),
        stop: () => {
          const one = played[sources.indexOf(source)]
          if (one) one.stopped = true
        },
      }
      sources.push(source)
      return source
    },
    close: vi.fn(async () => {
      context.state = 'closed'
    }),
  }
  const sources: object[] = []
  const made = vi.fn(function (this: unknown) {
    return context
  })
  vi.stubGlobal('AudioContext', made)
  return { context, played, made }
}

test('whole numbers of 16 bits are the sound that the browser plays', () => {
  expect([...samplesOf(base64([0, 16_384, -32_768]))]).toEqual([0, 0.5, -1])
  expect(samplesOf('')).toHaveLength(0)
  // Half a number at the end is none.
  expect(samplesOf(Buffer.from([0, 64, 1]).toString('base64'))).toHaveLength(1)
})

test('each piece of the voice is played after the one before, and nothing of it once the user speaks', () => {
  const { context, played, made } = speaker()
  const player = openPlayer()
  expect(made).toHaveBeenCalledWith({ sampleRate: 24_000 })
  const second = base64(Array.from({ length: 24_000 }, () => 1))
  player.play(second)
  player.play(second)
  player.play('')
  expect(played.map(({ at, seconds }) => [at, seconds])).toEqual([
    [expect.closeTo(10.08), 1],
    [expect.closeTo(11.08), 1],
  ])
  // The next sentence comes when all is said: not in the past, and with the same moment before it.
  context.currentTime = 20
  player.play(second)
  expect(played.at(-1)?.at).toBeCloseTo(20.08)
  played[0]?.ends()
  player.hush()
  expect(played.map(({ stopped }) => stopped)).toEqual([false, true, true])
  player.play(second)
  expect(played.at(-1)?.at).toBeCloseTo(20.08)
  player.close()
  expect(played.at(-1)?.stopped).toBe(true)
  expect(context.close).toHaveBeenCalledTimes(1)
  player.play(second)
  player.close()
  expect(played).toHaveLength(4)
  expect(context.close).toHaveBeenCalledTimes(1)
})

test('something is seen when all of it is on the screen, with nothing over it, in a window that is not put away', () => {
  let tell = (_: object[]) => {}
  const disconnect = vi.fn()
  const asked = vi.fn()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      disconnect = disconnect
      constructor(given: (entries: object[]) => void, options: object) {
        tell = given
        asked(options)
      }
      observe() {}
    },
  )
  const said: boolean[] = []
  const stop = watchSeen(document.body, (seen) => said.push(seen))
  // Chrome says what lies over it only when it is asked to.
  expect(asked).toHaveBeenCalledWith(expect.objectContaining({ trackVisibility: true, delay: 100 }))
  tell([{ intersectionRatio: 0.9, isVisible: true }])
  tell([{ intersectionRatio: 1, isVisible: false }])
  expect(said).toEqual([])
  // The newest counts, and it says each change once.
  tell([
    { intersectionRatio: 0, isVisible: false },
    { intersectionRatio: 1, isVisible: true },
  ])
  tell([{ intersectionRatio: 0.99, isVisible: true }])
  expect(said).toEqual([true])
  const away = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  tell([{ intersectionRatio: 1, isVisible: true }])
  expect(said).toEqual([true, false])
  away.mockRestore()
  document.dispatchEvent(new Event('visibilitychange'))
  expect(said).toEqual([true, false, true])
  stop()
  expect(disconnect).toHaveBeenCalled()
  expect(said).toEqual([true, false, true, false])
  document.dispatchEvent(new Event('visibilitychange'))
  expect(said).toHaveLength(4)
})
