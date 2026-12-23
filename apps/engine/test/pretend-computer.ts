import type { ComputerEyes, Running } from '../src/computer-look.ts'

// A computer that a test makes up, for what the engine says of it (computer.ts).

export const GB = 1024 ** 3

/** A program that runs. It started long ago. */
export const program = (id: number, parent: number, file: string, more: Partial<Running> = {}): Running => ({
  ...{ id, parent, file, own: true, started: -600_000, used: 0, ended: 0, memory: 0, folder: null },
  ...more,
})

/** Each look sees these programs, as they are at that moment. */
export const running =
  (all: Running[]): ComputerEyes['programs'] =>
  async () => ({ at: Date.now(), all, placed: true })

/** A Mac with nothing on it, but what a test says. */
export function pretendEyes(more: Partial<ComputerEyes> = {}): ComputerEyes {
  let total = 0
  return {
    system: 'macos',
    // A quarter of the time between two looks something works.
    worked: () => {
      total += 400
      return { idle: total * 0.75, total, cores: 8, load: 2 }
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
