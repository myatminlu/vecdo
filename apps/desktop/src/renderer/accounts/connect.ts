import type { EngineClient } from '@vecdo/client'
import { type Account, FAMILY_NAMES, type Family } from '@vecdo/protocol'
import { requestSignIn } from './sign-ins.ts'

/**
 * Use the official CLI's login for the first account. Additional logins need their own folders. `signal`: the user cancels
 * it, after which nothing more is asked of the engine, but to end the sign-in that runs.
 */
export async function connectLogin(
  client: EngineClient,
  id: string,
  family: Family,
  label = '',
  mode: 'auto' | 'additional' | 'local' = 'auto',
  signal?: AbortSignal,
): Promise<Account> {
  const accounts = await client.request('account.list', {})
  signal?.throwIfAborted()
  const familyLogins = accounts.filter((a) => a.family === family && a.kind === 'login')
  const byId = accounts.find((a) => a.id === id)
  const sameId = byId && byId.family === family && byId.kind === 'login' ? byId : undefined
  const unfinishedPrimary =
    sameId || mode === 'additional'
      ? undefined
      : family === 'antigravity' || !familyLogins.some((a) => a.info?.signedIn)
        ? familyLogins.find((a) => !a.info?.signedIn && !a.email && (a.home === null || family === 'antigravity'))
        : undefined
  const existing = sameId ?? unfinishedPrimary
  const others = familyLogins.filter((a) => a.id !== existing?.id)
  const separate = mode === 'additional' || (mode === 'auto' && others.length > 0)
  const base = FAMILY_NAMES[family]
  let number = 2
  while (others.some((a) => a.label === `${base} ${number}`)) number++
  const name = label.trim() || (separate ? `${base} ${number}` : base)
  const targetId = existing?.id ?? (byId ? crypto.randomUUID() : id)
  const account =
    existing ??
    (await client.request('account.add', { id: targetId, family, label: name, ...(separate ? {} : { home: null }) }))
  if (account.info?.signedIn) return account
  // An existing CLI sign-in, including a previous browser flow that completed late, needs only a check.
  if (existing || !account.home) {
    const checked = await client.request('account.check', { id: account.id })
    if (checked.info?.signedIn) return checked
  }
  return requestSignIn(client, 'account.login', account.id, signal)
}
