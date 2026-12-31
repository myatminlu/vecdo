import type { Account, Automation, Model, Project } from '@vecdo/protocol'
import { loginName } from './references.ts'
import type { Store } from './store.ts'
import { BotRefused } from './vecdo-bot.ts'
import { asSeen, inLine, shortId, withoutUnseen } from './vecdo-bot-lines.ts'

// What Vecdo Bot means when it names a login, a model, a project or an automation, for its tools and the kinds of its
// cards, and how a card names a login and a model. Never the first of several with one name: the user may have meant another.

/** A name to compare, as the user reads it: letters like those of Burmese can be written in more than one way. */
export const alike = (name: string) => asSeen(name).normalize('NFC').toLowerCase()

/** A login as the user knows it, told apart from others of the same name. `forBot`: with the id, by which it names one. */
export function loginTold(store: Pick<Store, 'listAccounts'>, account: Account, forBot = false): string {
  const name = withoutUnseen(loginName(account))
  const twins = store
    .listAccounts()
    .filter(({ id, ...one }) => id !== account.id && alike(loginName(one)) === alike(name))
  if (twins.length === 0) return name
  if (forBot) return `${name}, id ${account.id}`
  const email = account.info?.email
  const tells = email && twins.every(({ info }) => info?.email !== email) ? email : shortId(account.id)
  return `${name}, ${withoutUnseen(tells)}`
}

/** A model as the user knows it, told apart from others of the same name. */
export function modelTold({ info }: Account, model: string): string {
  const name = info?.models.find(({ id }) => id === model)?.name ?? model
  const twin = info?.models.some((other) => other.id !== model && alike(other.name) === alike(name))
  return inLine(withoutUnseen(twin ? `${name} (${model})` : name), 80)
}

/** The login with this id or name. `undefined`: there is none. Throws when several have the name. */
export function loginNamed(store: Pick<Store, 'listAccounts'>, which: string): Account | undefined {
  const same = (text: string) => alike(text) === alike(which)
  const all = store.listAccounts().filter(({ id, removedAt }) => removedAt === null || id === which)
  const named = all.filter((account) => same(account.label) || same(loginName(account)))
  const found = all.filter(({ id }) => id === which)
  const [account, ...more] = found.length > 0 ? found : named
  if (more.length > 0) {
    const each = named.map((one) => `${loginName(one)}, id ${one.id}`).join('; ')
    throw new BotRefused(`Several accounts have this name: ${each}. Use the id. When you cannot tell, ask the owner.`)
  }
  return account
}

/** The model of a login with this id or name. Throws when there is none, or when several have the name. */
export function modelNamed(account: Account, which: string): Model {
  const models = account.info?.models ?? []
  const byId = models.filter(({ id }) => alike(id) === alike(which))
  const [model, ...more] = byId.length > 0 ? byId : models.filter(({ name }) => alike(name) === alike(which))
  if (model && more.length === 0) return model
  const all = models.map(({ id, name }) => `${name} (${id})`).join(', ') || 'none that Vecdo knows'
  throw new BotRefused(`“${loginName(account)}” has no one model “${inLine(which, 60)}”. It has: ${all}.`)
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

/** The automation with this name, this id or the start of it. Throws when there is none, or when several have the name. */
export function automationNamed(store: Pick<Store, 'listAutomations'>, which: string): Automation {
  const wanted = alike(which)
  const all = store.listAutomations()
  const byId = /^[0-9a-f-]{8,}$/.test(wanted) ? all.filter(({ id }) => id.startsWith(wanted)) : []
  const found = byId.length > 0 ? byId : all.filter(({ name }) => alike(name) === wanted)
  const [automation, ...more] = found
  if (more.length > 0) {
    const ids = found.map(({ id }) => shortId(id)).join(', ')
    throw new BotRefused(`Several automations are called "${which}": ${ids}. Use the id.`)
  }
  if (!automation) throw new BotRefused(`There is no automation "${which}". list_automations shows them.`)
  return automation
}
