import { systemProgram } from './platform.ts'
import { execFileSync } from './processes.ts'

// The registry of Windows, read with its own reg.exe. In a file of its own, so that tests can put another one in place.

/**
 * A text in the registry of Windows, with the variables in it filled in, `null` when there is none. Letters that the code
 * page of the system does not have come out wrong, so what a path names has to be looked at before it is used.
 */
export function registryText(key: string, name: string): string | null {
  try {
    const said = execFileSync(systemProgram('reg.exe'), ['query', key, '/v', name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5_000,
    })
    const value = /\sREG_(?:EXPAND_)?SZ\s+(.*)/.exec(said)?.[1]?.trim()
    return value ? value.replace(/%([^%]+)%/g, (whole, variable: string) => process.env[variable] ?? whole) : null
  } catch {
    return null // no such key or name
  }
}
