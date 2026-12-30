import { createHmac } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { readItself } from './own-files.ts'

// Whether the ssh of the user knows a computer already, by a name of their own in ~/.ssh/config or by the key that ssh
// kept of it in ~/.ssh/known_hosts. Every guard keeps ~/.ssh closed for agents (`AUTORUN` of guard.ts), so only the user
// puts a computer there: a copy of data goes by itself only to one of these (`Concern.adds`), and never to one that a
// page or a file named. Nothing here connects to it.

/** A host of ssh, like root@shop-1 or ssh://root@shop-1:2222, by its name and its port. */
function placeOf(host: string): { name: string; port: string } {
  const [, inBrackets, plain = '', port = '22'] =
    /^(?:ssh:\/\/)?(?:[^@/]*@)?(?:\[([^\]]+)\]|([^/]*?))(?::(\d+))?\/?$/.exec(host) ?? []
  const name = inBrackets ?? plain
  return { name: name.toLowerCase(), port }
}

/** The text of a file of ssh, '' where there is none. */
function text(file: string): string {
  try {
    return readItself(file, { limit: 2_000_000, follow: true })?.toString('utf8') ?? ''
  } catch {
    return ''
  }
}

/** The lines of ~/.ssh/config, with those of the files of ~/.ssh that it includes. */
function settings(file: string, depth = 0): string[] {
  return text(file)
    .split('\n')
    .flatMap((line) => {
      const included = /^\s*include[\s=]+"?([^"]+?)"?\s*$/i.exec(line)?.[1]
      if (included === undefined) return [line]
      const folder = dirname(file)
      const [, path = ''] = /^(?:~\/\.ssh\/|\$HOME\/\.ssh\/)?((?:[\w-][\w.-]*\/)?[\w.*-]+)$/.exec(included) ?? []
      return path === '' || depth > 0 ? [] : filesOf(join(folder, path)).flatMap((each) => settings(each, depth + 1))
    })
}

/** The files that a path with * in its last part names. */
function filesOf(path: string): string[] {
  if (!path.includes('*')) return [path]
  const parts = basename(path).split('*')
  const [start = '', end = ''] = [parts[0], parts.at(-1)]
  try {
    return readdirSync(dirname(path))
      .filter((name) => name.startsWith(start) && name.endsWith(end) && !name.startsWith('.'))
      .map((name) => join(dirname(path), name))
  } catch {
    return []
  }
}

/** Whether the user named a computer so in their settings of ssh: by its whole name, not by one with * in it. */
const isNamed = (name: string, lines: readonly string[]): boolean =>
  lines.some((line) => {
    const [, names = ''] = /^\s*host[\s=]+(.+)$/i.exec(line) ?? []
    // One in quotes is one name, also with a space in it.
    return (names.toLowerCase().match(/"[^"]*"|[^\s"]+/g) ?? []).some((each) => each.replaceAll('"', '') === name)
  })

/** Whether ssh kept the key of a computer, by its name as it is or as a hash of it. */
const isKept = (name: string, port: string, lines: readonly string[]): boolean =>
  lines.some((line) => {
    // Not one that is marked, like @revoked.
    const [names = ''] = line.trim().split(/\s/)
    if (names === '' || /^[#@]/.test(names)) return false
    const place = port === '22' ? name : `[${name}]:${port}`
    const [, salt, hash] = /^\|1\|([^|]+)\|([^|]+)$/.exec(names) ?? []
    if (salt === undefined) return names.toLowerCase().split(',').includes(place)
    return createHmac('sha1', Buffer.from(salt, 'base64')).update(place).digest('base64') === hash
  })

/** Whether the ssh of the user knows this computer. */
export function knowsHost(host: string, home = homedir()): boolean {
  const { name, port } = placeOf(host)
  // A pattern of the settings, like *.example.com, is no computer.
  if (!/^[\w.:%-]+$/.test(name)) return false
  const folder = join(home, '.ssh')
  return (
    isNamed(name, settings(join(folder, 'config'))) || isKept(name, port, text(join(folder, 'known_hosts')).split('\n'))
  )
}
