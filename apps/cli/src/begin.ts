import type { EngineClient } from '@vecdo/client'
import { beginning } from '@vecdo/protocol'
import { describeOnNow } from './print.ts'

/**
 * Full permission for who has Vecdo already, as the owner decided on 2026-12-27: after an update it is on, once. An app
 * turns it on and tells the user. Where there is none, like on a server, the terminal stands in for it, but only with
 * somebody before it who reads that (`isThere`): a script turns nothing on. Gives what to tell them, else `null`.
 */
export async function beginPermission(
  client: Pick<EngineClient, 'request' | 'standsIn'>,
  isThere: boolean,
): Promise<string | null> {
  if (!client.standsIn || !isThere) return null
  const settings = await client.request('settings.get', {})
  if (settings.fullPermission !== null) return null
  // Refused where they said something about it before: then it stays as it is until they say more.
  const now = await client.request('permission.begin', beginning(settings)).catch(() => null)
  if (!now) return null
  const told = describeOnNow(now, await client.request('project.list', {}))
  await client.request('permission.told', {})
  return told
}
