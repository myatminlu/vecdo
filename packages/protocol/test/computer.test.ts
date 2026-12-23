import { expect, test } from 'vitest'
import {
  ageText,
  type ComputerNow,
  computerSays,
  computerTones,
  diskText,
  memoryText,
  percentOf,
  programsText,
  simulatorText,
} from '../src/index.ts'

// How the computer is, in the words and colours that the board, its tab and Vecdo Bot share.

const GB = 1024 ** 3
interface Changes {
  system?: ComputerNow['system']
  cpu?: Partial<ComputerNow['cpu']>
  memory?: Partial<ComputerNow['memory']>
  free?: number
  heat?: 'normal' | 'warm' | 'high' | 'critical' | null
}
const computer = ({ system = 'macos', cpu, memory, free = 400e9, heat = 'normal' }: Changes = {}): ComputerNow => ({
  at: 1,
  system,
  cpu: { cores: 18, busy: 20, load: 4, ...cpu },
  memory: { total: 48 * GB, used: 20 * GB, swapped: 0, short: false, ...memory },
  disk: { total: 1000e9, free },
  heat: heat && { level: heat, celsius: null },
})

test('a computer with room says so, and has no colour', () => {
  expect(computerSays(computer())).toEqual({
    level: 'free',
    title: 'Room for more.',
    text: 'Processors, memory and disk have enough left.',
  })
  expect(computerTones(computer())).toEqual({ cpu: null, memory: null, disk: null, heat: null })
  // Neither when the system says little of itself, like Windows of the heat and the load.
  const quiet = computer({ system: 'windows', cpu: { load: null }, memory: { swapped: null }, heat: null })
  expect(computerSays({ ...quiet, disk: null }).level).toBe('free')
})

test('it says that there is enough only of what the system said', () => {
  const unknown = { used: null, swapped: null, short: null }
  const textOf = (now: ComputerNow) => computerSays(now).text
  expect(textOf({ ...computer(), disk: null })).toBe('Processors and memory have enough left.')
  expect(textOf(computer({ memory: unknown }))).toBe('Processors and disk have enough left.')
  expect(textOf({ ...computer({ memory: unknown }), disk: null })).toBe('Processors have enough left.')
  expect(computerTones(computer({ memory: unknown })).memory).toBeNull()
})

test('it says what is short, the worst first, and why the processors are slow', () => {
  const busy = computer({ cpu: { busy: 99.6, load: 75 }, memory: { swapped: 13.6 * GB }, free: 35e9, heat: 'high' })
  expect(computerSays(busy)).toEqual({
    level: 'over',
    title: 'Very busy.',
    text: 'The processors are 100% busy, and macOS slows them down because the Mac is hot. 13.6 GB of the memory had to go to the disk.',
  })
  expect(computerTones(busy)).toEqual({ cpu: 'warn', memory: 'warn', disk: 'warn', heat: 'warn' })
  expect(computerSays(computer({ system: 'linux', cpu: { busy: 97, load: 75 }, heat: 'critical' })).text).toBe(
    'The processors are 97% busy, and they run slower because they are hot.',
  )
})

test('busy is not over: all processors work, and nobody waits for one', () => {
  expect(computerSays(computer({ cpu: { busy: 95, load: 19 } }))).toMatchObject({ level: 'busy', title: 'Busy.' })
  expect(computerSays(computer({ cpu: { busy: 95, load: 40 } }))).toMatchObject({ level: 'over', title: 'Very busy.' })
  // Windows does not say how many wait.
  expect(computerSays(computer({ system: 'windows', cpu: { busy: 95, load: null } })).level).toBe('over')
  expect(computerSays(computer({ cpu: { busy: 79, load: 40 } })).level).toBe('free')
})

test('heat, memory and the disk are told by themselves', () => {
  expect(computerSays(computer({ heat: 'high' }))).toEqual({
    ...{ level: 'over', title: 'Hot.' },
    text: 'macOS slows the processors down because the Mac is hot.',
  })
  expect(computerSays(computer({ heat: 'warm' })).level).toBe('free')
  expect(computerSays(computer({ memory: { short: true, swapped: 2 * GB } }))).toEqual({
    ...{ level: 'over', title: 'Little memory left.' },
    text: 'Memory is short: 2 GB had to go to the disk.',
  })
  // What was put on the disk long ago says little, so a bit of it is no reason to warn.
  expect(computerTones(computer({ memory: { swapped: 7 * GB } })).memory).toBeNull()
  expect(computerSays(computer({ memory: { swapped: 9 * GB } }))).toMatchObject({ level: 'busy' })
  expect(computerSays(computer({ free: 45e9 }))).toEqual({
    ...{ level: 'busy', title: 'The disk is almost full.' },
    text: '45 GB of the disk are free.',
  })
  expect(computerTones(computer({ free: 9e9 })).disk).toBe('bad')
  // A disk on which nothing fits any more is told beside the rest, one that is only nearly full is not.
  const busy = { cpu: { busy: 100, load: 75 } }
  expect(computerSays(computer({ ...busy, free: 9e9 })).text).toBe(
    'The processors are 100% busy. 9.0 GB of the disk are free.',
  )
  expect(computerSays(computer({ ...busy, free: 45e9 })).text).toBe('The processors are 100% busy.')
})

test('sizes are written as the computer itself writes them', () => {
  expect([42 * GB, 48 * GB, 1.9 * GB, 2 * GB, 640 * 1024 ** 2, 0].map(memoryText)).toEqual([
    ...['42 GB', '48 GB', '1.9 GB', '2 GB', '640 MB', '0 MB'],
  ])
  expect([35e9, 994.7e9, 1.2e12, 2e12, 4.25e9, 300e6].map(diskText)).toEqual([
    ...['35 GB', '995 GB', '1.2 TB', '2 TB', '4.3 GB', '300 MB'],
  ])
  expect([percentOf(42, 48), percentOf(1, 0), percentOf(60, 48), percentOf(-1, 48)]).toEqual([87.5, 0, 100, 0])
})

test('ages, programs and simulators in a few words', () => {
  const minute = 60_000
  expect([0, 1, 59, 119, 121, 47 * 60, 6 * 24 * 60 + 5].map((minutes) => ageText(minutes * minute))).toEqual([
    ...['less than a minute', '1 minute', '59 minutes', '119 minutes', '2 hours', '47 hours', '6 days'],
  ])
  const programs = [
    { name: 'node', count: 7 },
    { name: 'sandbox-exec', count: 1 },
    { name: 'git', count: 2 },
    { name: 'sh', count: 1 },
  ]
  expect(programsText({ programs, count: 14 })).toBe('node ×7, sandbox-exec, git ×2, 4 more')
  expect(programsText({ programs, count: 11 }, 6)).toBe('node ×7, sandbox-exec, git ×2, sh')
  expect(programsText({ programs: [], count: 3 })).toBe('3 more')
  expect(['iPhone', 'Android'].map(simulatorText)).toEqual(['iPhone simulator', 'Android emulator'])
})
