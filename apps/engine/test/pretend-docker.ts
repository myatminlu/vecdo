import type { ServiceContainer } from '../src/project-containers.ts'
import type { DockerHands, DockerNow } from '../src/project-services.ts'

// A Docker that is made up, with a clock of its own, for the tests of what Vecdo opens and starts by itself. Nothing here
// reaches the Docker of the computer that the tests run on. What Vecdo does to it stands in `done`, in its order.

export const container = (name: string, more: Partial<ServiceContainer> = {}): ServiceContainer => ({
  ...{ id: name, name, status: 'exited', health: null, exitCode: 0, startedAt: 0, finishedAt: 1 },
  ...{ ports: [], task: null },
  ...{ project: null, folder: '/dev/shop/infra', compose: { project: 'shop', service: name }, once: false, needs: [] },
  ...{ rights: null, sees: [], serves: [], image: 'x', built: false, known: false },
  ...more,
})

export class PretendDocker implements DockerHands {
  /** `open`: its app runs. `other`: another Docker is set, which does not answer. */
  app: 'closed' | 'open' | 'none' | 'other' = 'closed'
  title = 'Docker Desktop'
  /** How long Docker takes until it is ready in its app: never when it waits for the user. */
  readyAfterMs = 10_000
  /** How long containers take until they answer after their start, by their names, and how long until they are healthy. */
  readonly answersAfterMs: Record<string, number> = {}
  readonly healthyAfterMs: Record<string, number> = {}
  /** Ports of containers behind which nobody ever listens, like for a part of a service that is not turned on. */
  readonly unused = new Set<number>()
  /** Containers that Docker starts by itself with its app. */
  byItself: string[] = []
  /** Containers that end at once with a code. */
  readonly breaks: Record<string, number> = {}
  containersNow: ServiceContainer[]
  /** Ports on which a program outside Docker answers, and those to which somebody is connected. */
  readonly outside = new Set<number>()
  readonly connected = new Set<number>()
  short: 'free' | 'memory' | 'battery' = 'free'
  /** The port on which Docker answers to everyone too. */
  openOn: number | null = null
  startedUp = 0
  /** Why the app does not open. */
  refuses: string | null = null
  readonly done: string[] = []
  now = Date.UTC(2026, 11, 29, 16, 56)
  /** What happens at a time while somebody waits. */
  readonly later: { at: number; does: () => void }[] = []
  #openedAt = 0
  #program = 0
  #programs = 100

  constructor(containers: ServiceContainer[] = []) {
    this.containersNow = containers
  }

  readonly wait = async (ms: number): Promise<void> => {
    const until = this.now + ms
    for (const each of [...this.later].filter(({ at }) => at <= until).sort((a, b) => a.at - b.at)) {
      this.later.splice(this.later.indexOf(each), 1)
      this.now = Math.max(this.now, each.at)
      each.does()
    }
    // What happens meanwhile can be that the computer sleeps for hours, so that it is later than that by now.
    this.now = Math.max(this.now, until)
    // As long as a real wait, for whoever waits beside this one.
    await new Promise((done) => setImmediate(done))
  }

  /** Something that somebody does so long from now. */
  after(ms: number, does: () => void): void {
    this.later.push({ at: this.now + ms, does })
  }

  /** The app opens, by the user or by Vecdo. */
  opens(): void {
    this.app = 'open'
    this.#openedAt = this.now
    this.#program = ++this.#programs
    for (const one of this.containersNow) if (this.byItself.includes(one.name)) this.#runs(one)
  }

  /** The app is closed, by the user or by Vecdo, and every container ends with it. */
  closes(): void {
    this.app = 'closed'
    this.#program = 0
    for (const one of this.containersNow) if (one.status === 'running') one.status = 'exited'
  }

  of(name: string): ServiceContainer {
    const one = this.containersNow.find((each) => each.name === name)
    if (!one) throw new Error(`No container ${name}`)
    return one
  }

  #runs(one: ServiceContainer): void {
    one.startedAt = this.now
    const code = this.breaks[one.name]
    if (code === undefined) one.status = 'running'
    else one.exitCode = code
    if (one.health !== null) one.health = 'starting'
  }

  get #isReady(): boolean {
    return this.app === 'open' && this.now - this.#openedAt >= this.readyAfterMs
  }

  #answers(one: ServiceContainer): boolean {
    return one.status === 'running' && this.now - one.startedAt >= (this.answersAfterMs[one.name] ?? 1_000)
  }

  async look(): Promise<DockerNow> {
    if (this.app === 'none' || this.app === 'other') return { is: this.app }
    if (this.#isReady) return { is: 'ready' }
    return { is: this.app === 'open' ? 'starting' : 'closed', app: this.title }
  }

  async program(): Promise<number | null> {
    return this.#program
  }

  async open(): Promise<void> {
    this.done.push('open')
    if (this.refuses) throw new Error(this.refuses)
    this.opens()
  }

  async close(): Promise<void> {
    this.done.push('close')
    this.closes()
  }

  async containers(): Promise<ServiceContainer[] | null> {
    if (!this.#isReady) return null
    for (const one of this.containersNow) {
      const healthy = this.#answers(one) && this.now - one.startedAt >= (this.healthyAfterMs[one.name] ?? 0)
      if (one.health === 'starting' && healthy) one.health = 'healthy'
    }
    return structuredClone(this.containersNow)
  }

  async start(id: string): Promise<void> {
    this.done.push(`start ${id}`)
    const one = this.of(id)
    const taken = one.ports.find(
      (port) =>
        this.outside.has(port) ||
        this.containersNow.some((other) => other.status === 'running' && other.ports.includes(port)),
    )
    if (taken !== undefined) throw new Error(`Bind for 0.0.0.0:${taken} failed: port is already allocated`)
    this.#runs(one)
  }

  async answers(port: number): Promise<boolean> {
    if (this.outside.has(port)) return true
    if (this.unused.has(port)) return false
    return this.#isReady && this.containersNow.some((one) => one.ports.includes(port) && this.#answers(one))
  }

  async openPort(): Promise<number | null> {
    return this.openOn
  }

  async used(ports: number[]): Promise<boolean | null> {
    return ports.some((port) => this.connected.has(port))
  }

  async room(): Promise<'free' | 'memory' | 'battery'> {
    return this.short
  }

  upSince(): number {
    return this.startedUp
  }
}
