import { z } from 'zod'

/**
 * Docker for the work of tasks, as the owner asked on 2026-12-29: "if Docker is closed, open what is needed from now on
 * and go on". `opens`: when a check or a task needs Docker and it is closed, Vecdo opens the app that brings it, one of a
 * fixed list, and starts what the project uses in it: its containers that are there and stopped, but none that runs its
 * own code. On at first. It installs, updates, makes, stops and removes nothing. `closes`: what Vecdo opened itself it
 * closes again once no work needs it any more and nothing else runs in it. Off at first, because closing it ends what
 * somebody may be using.
 */
export const DockerSettings = z.object({ opens: z.boolean(), closes: z.boolean() })
export type DockerSettings = z.infer<typeof DockerSettings>

export const DOCKER_DEFAULTS: DockerSettings = { opens: true, closes: false }

/**
 * How it is with Docker and the services in it that some work waits for, in the notes of a chat (`service` of `notice`),
 * so that a client shows it by an icon and a colour, as the owner likes it, and not in one more sentence. `waits`: it is
 * not opened yet, for memory or power, or it waits for the user; `runs`: Vecdo opens it or starts something in it;
 * `ready`: it is there; `lacks`: it cannot be had. `line`: a few words, which leave to the icon what that says already.
 */
export const ServiceNote = z.object({ state: z.enum(['waits', 'runs', 'ready', 'lacks']), line: z.string() })
export type ServiceNote = z.infer<typeof ServiceNote>
export type ServiceState = ServiceNote['state']

/** Whether the work still waits, so that the next note of it says how that went on, and may be shown in its place. */
export const isUnderWay = (service: ServiceNote | undefined): boolean =>
  service?.state === 'waits' || service?.state === 'runs'

/**
 * What a check that lacked a service of its project says of that (`needs` of `check.finished`), the same everywhere, and
 * true as well where Vecdo only guesses what it lacks.
 */
export const lackWords = (needs: string): string => `It needs ${needs}. Without that it says nothing of the code.`
