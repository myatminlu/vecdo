import { posix } from 'node:path'
import { split } from './line-forms.ts'
import { isRunner } from './line-names.ts'

// What the words of a command say of what it runs in another place than here, for line-brought.ts: in a container, a
// virtual machine, a phone or under another root folder. Other files lie there, so a name that stands there means none of
// here, but where the same command puts one there.

/** Programs that start the command among their words in such a place. */
export const ELSEWHERE = split(`docker podman nerdctl container kubectl oc chroot nsenter lxc incus multipass limactl
  colima orb adb vagrant heroku fly flyctl railway`)

/** A file or a folder of here that a command puts there. */
export interface Mount {
  here: string
  there: string
}

/** What runs there. */
export interface Inside {
  /** Its words, from the program that runs a file or code by its name: none where no such one stands there. */
  words: readonly string[]
  /** Or the whole line that runs there, in one word. */
  line: string | null
  /** The folder where it starts, where that is said. */
  folder: string | null
  mounts: readonly Mount[]
}

export function insideOf(args: readonly string[]): Inside {
  const at = args.findIndex(isRunner)
  const line = at < 0 ? args.find((word) => word.includes(' ') && isRunner(word.split(' ')[0] ?? '')) : undefined
  return {
    ...{ words: at < 0 ? [] : args.slice(at), line: line ?? null },
    ...{ folder: settingIn(args, FOLDER), mounts: args.flatMap(mountIn) },
  }
}

/** Options that say in which folder it starts. */
const FOLDER = split('-w --workdir')

function settingIn(args: readonly string[], options: ReadonlySet<string>): string | null {
  for (const [at, word] of args.entries()) {
    if (options.has(word)) return args[at + 1] ?? null
    const [name = '', ...value] = word.split('=')
    if (options.has(name) && value.length > 0) return value.join('=')
  }
  return null
}

/** What a word puts there, like ./go.sh:/go.sh, --volume=./deep:/w:ro and type=bind,source=.,target=/w. */
function mountIn(word: string): Mount[] {
  const at = word.startsWith('--') ? word.indexOf('=') + 1 : word.startsWith('-v') ? '-v'.length : 0
  const value = word.slice(at)
  const parts = new Map(value.split(',').map((part) => part.split('=', 2) as [string, string | undefined]))
  const named = (names: readonly string[]) => names.map((name) => parts.get(name)).find((part) => part !== undefined)
  const source = named(['source', 'src'])
  const target = named(['target', 'dst', 'destination'])
  if (source !== undefined && target !== undefined) return [{ here: source, there: target }]
  const [here = '', there = ''] = value.split(':')
  return here !== '' && there.startsWith('/') ? [{ here, there }] : []
}

/** Which file of here a name there means, `null` for one that lies only there. */
export function hereOf(name: string, { mounts, folder }: Pick<Inside, 'mounts' | 'folder'>): string | null {
  if (!name.startsWith('/') && folder === null) return null
  const path = posix.resolve('/', folder ?? '/', name)
  // The nearest one counts, where one stands in another.
  const [mount] = mounts
    .filter(({ there }) => path === there || path.startsWith(there.endsWith('/') ? there : `${there}/`))
    .toSorted((a, b) => b.there.length - a.there.length)
  return mount ? posix.join(mount.here, path.slice(mount.there.length)) : null
}
