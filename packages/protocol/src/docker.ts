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
 * What a check that lacked a service of its project says of that (`needs` of `check.finished`), the same everywhere, and
 * true as well where Vecdo only guesses what it lacks.
 */
export const lackWords = (needs: string): string => `It needs ${needs}. Without that it says nothing of the code.`
