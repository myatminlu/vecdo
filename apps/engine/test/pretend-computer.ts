import type { ComputerEyes, Running } from '../src/computer-look.ts'

// A computer that a test makes up, for what the engine says of it (computer.ts).

export const GB = 1024 ** 3

/** A program that runs. It started long ago. */
export const program = (id: number, parent: number, file: string, more: Partial<Running> = {}): Running => ({
  ...{ id, parent, file, own: true, started: -600_000, used: 0, ended: 0, memory: 0, folder: null },
  ...more,
})

/**
 * Each look sees these programs, as they are at that moment, and no two looks have the same one: tests wait only 1 ms
 * between them, in which the clock does not always go on, and without that nobody could tell how busy a program is.
 */
export const running = (all: Running[]): ComputerEyes['programs'] => {
  let at = 0
  return async () => {
    at = Math.max(at + 1, Date.now())
    return { at, all, placed: true }
  }
}

/** A Mac with nothing on it, but what a test says. */
export function pretendEyes(more: Partial<ComputerEyes> = {}): ComputerEyes {
  let total = 0
  return {
    system: 'macos',
    // A quarter of the time between two looks something works, most of it programs themselves.
    worked: () => {
      total += 400
      return { idle: total * 0.75, user: total * 0.2, total, cores: 8, name: 'Apple M5 Pro', load: 2 }
    },
    memory: async () => ({ total: 16 * GB, used: 6 * GB, swapped: 0, short: false }),
    disk: async () => ({ total: 500e9, free: 200e9 }),
    heat: async () => ({ level: 'normal', celsius: null }),
    upMs: () => 3 * 60 * 60_000,
    battery: async () => ({ percent: 80, plugged: true }),
    graphics: async () => 5,
    programs: running([program(1, 0, '/sbin/launchd', { own: false })]),
    ports: async () => new Map(),
    simulators: async () => [],
    containers: async () => [],
    ...more,
  }
}
