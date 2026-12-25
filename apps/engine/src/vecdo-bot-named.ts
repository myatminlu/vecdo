import type { Account, Project } from '@vecdo/protocol'
import { loginName } from './references.ts'
import type { Store } from './store.ts'
import { BotRefused } from './vecdo-bot.ts'

// What Vecdo Bot means when it names a login or a project, for its tools and the kinds of its cards. Never the first of
// several with one name: the user may have meant another.

/** A name to compare: letters like those of Burmese can be written in more than one way. */
export const alike = (name: string) => name.normalize('NFC').trim().toLowerCase()

/** The login with this id or name. `undefined`: there is none. Throws when several have the name. */
export function loginNamed(store: Pick<Store, 'listAccounts'>, which: string): Account | undefined {
  const same = (text: string) => alike(text) === alike(which)
  const all = store.listAccounts().filter(({ id, removedAt }) => removedAt === null || id === which)
  const named = all.filter((account) => same(account.label) || same(loginName(account)))
  const found = all.filter(({ id }) => id === which)
  const [account, ...more] = found.length > 0 ? found : named
  if (more.length > 0) {
    const each = named.map((one) => `${loginName(one)}, id ${one.id}`).join('; ')
    throw new BotRefused(`Several logins have this name: ${each}. Use the id. When you cannot tell, ask the owner.`)
  }
  return account
}

/** The project with this id or name. Throws when there is none, or when several have the name. */
export function projectNamed(store: Pick<Store, 'listProjects'>, which: string): Project {
  const projects = store.listProjects()
  const byId = projects.filter(({ id }) => id === which)
  const named = projects.filter(({ name }) => alike(name) === alike(which))
  const [found, ...more] = byId.length > 0 ? byId : named
  if (more.length > 0) {
    const all = named.map(({ id, path }) => `${path}, id ${id}`).join('; ')
    throw new BotRefused(`Several projects are called "${which}": ${all}. Use the id.`)
  }
  if (!found) throw new BotRefused(`There is no project "${which}". list_projects shows them.`)
  return found
}
