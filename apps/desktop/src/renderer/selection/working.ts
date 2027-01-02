import { type Account, type Chat, Effort, type Model, type WorksWith } from '@vecdo/protocol'
import { type ModelChoice, modelsOfAccount, type Picked } from '../composer/choice.ts'
import type { Task } from '../shell/plan.ts'

// Another account, model or effort for many tasks at once. Each keeps what is not asked for: with another account its
// model, with another model its account, and its effort wherever that is there. No task ever gets a model that its account
// does not have: what cannot have it stays, and the menus say for how many something is before it is picked. No React
// here, so that tests can check it. The engine looks at each once more (`chat.switchMany`).

/** A task with what it works with. */
export interface Worker {
  task: Task
  /** What it goes on with as the engine has it, by which that sees whether it was given something else meanwhile. */
  from: WorksWith
  /** The same as its message box shows it: also what the user picked there and did not send yet. */
  now: WorksWith
}

export interface Change extends Worker {
  to: WorksWith
}

const worksWith = ({ accountId, model, effort }: WorksWith): WorksWith => ({ accountId, model, effort: effort ?? null })

const isSame = (a: WorksWith, b: WorksWith): boolean =>
  a.accountId === b.accountId && a.model === b.model && a.effort === b.effort

/** With what a task goes on, `null` for one that has not worked yet. */
const goesOnWith = ({ next, lastTurn }: Chat): WorksWith | null => next ?? lastTurn

/** `pickOf`: what the user picked in the message box of a chat. */
export function workersOf(tasks: readonly Task[], pickOf: (chatId: string) => Picked | null): Worker[] {
  return tasks.flatMap((task) => {
    const from = goesOnWith(task.chat)
    return from ? [{ task, from: worksWith(from), now: pickOf(task.chat.id) ?? worksWith(from) }] : []
  })
}

/** The effort that a task has with a model: its own where the model has that, else the usual one of the model. */
const effortWith = ({ efforts, defaultEffort }: Model, own: Effort | null): Effort | null =>
  own !== null && efforts.includes(own) ? own : defaultEffort

/** The model of an account by its id. `models`: all that can be chosen now (`modelChoices`). */
const modelOf = (account: Account | undefined, id: string, models: ModelChoice[]): Model | undefined =>
  account && modelsOfAccount(account, models).find(({ model }) => model.id === id)?.model

const accountOf = ({ now }: Worker, accounts: readonly Account[]) => accounts.find(({ id }) => id === now.accountId)

/** With this account: those whose model it has, and the others, which need another model there. */
export function withAccount(
  workers: readonly Worker[],
  account: Account,
  models: ModelChoice[],
): { ready: Change[]; without: Worker[] } {
  const ready: Change[] = []
  const without: Worker[] = []
  for (const worker of workers) {
    const { model: id, effort: own } = worker.now
    const model = modelOf(account, id, models)
    if (!model) without.push(worker)
    // Without an effort of its own it has none there either: the model did not change.
    else {
      const effort = own === null ? null : effortWith(model, own)
      ready.push({ ...worker, to: { accountId: account.id, model: id, effort } })
    }
  }
  return { ready, without }
}

/** With this model, each on the account that it has, or all of them on `account`. Without those that cannot have it. */
export function withModel(
  workers: readonly Worker[],
  { model, family }: ModelChoice,
  accounts: readonly Account[],
  models: ModelChoice[],
  account?: Account,
): Change[] {
  return workers.flatMap((worker) => {
    const on = account ?? accountOf(worker, accounts)
    if (!on || on.family !== family || !modelOf(on, model.id, models)) return []
    return [{ ...worker, to: { accountId: on.id, model: model.id, effort: effortWith(model, worker.now.effort) } }]
  })
}

/** With this effort, each with the model that it has. Without those whose model does not have it. */
export function withEffort(
  workers: readonly Worker[],
  effort: Effort,
  accounts: readonly Account[],
  models: ModelChoice[],
): Change[] {
  return workers.flatMap((worker) => {
    const model = modelOf(accountOf(worker, accounts), worker.now.model, models)
    return model?.efforts.includes(effort) ? [{ ...worker, to: { ...worker.now, effort } }] : []
  })
}

/** Whether all of them have it already, so that the menu ticks it. */
export const isSo = (changes: readonly Change[]): boolean =>
  changes.length > 0 && changes.every(({ now, to }) => isSame(now, to))

/** Those of them that get something else than they have now. */
export const realChanges = (changes: readonly Change[]): Change[] =>
  changes.filter(({ now, from, to }) => !isSame(now, to) || !isSame(from, to))

/** What all of them have, `null` where they differ: like the one model, for what is left of an account for it. */
export function common<T>(workers: readonly Worker[], of: (now: WorksWith) => T): T | null {
  const [first, ...others] = workers.map(({ now }) => of(now))
  return first !== undefined && others.every((one) => one === first) ? first : null
}

/** The models that at least one of them can have on its own account, with how many can. */
export function modelsThere(
  workers: readonly Worker[],
  accounts: readonly Account[],
  models: ModelChoice[],
): { choice: ModelChoice; changes: Change[] }[] {
  return models.flatMap((choice) => {
    const changes = withModel(workers, choice, accounts, models)
    return changes.length > 0 ? [{ choice, changes }] : []
  })
}

/** The efforts that the model of at least one of them has, from the least to the most, with how many can have each. */
export function effortsThere(
  workers: readonly Worker[],
  accounts: readonly Account[],
  models: ModelChoice[],
): { effort: Effort; changes: Change[] }[] {
  return Effort.options.flatMap((effort) => {
    const changes = withEffort(workers, effort, accounts, models)
    return changes.length > 0 ? [{ effort, changes }] : []
  })
}
