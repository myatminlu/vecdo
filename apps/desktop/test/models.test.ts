import type { Account, Family, Model } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  accountGroups,
  accountsFor,
  choiceForAccount,
  effortFor,
  findsModel,
  leftLabel,
  menuOf,
  modelChoices,
  modelForAccount,
  moved,
  pickedOf,
  pickModel,
  resolvePicked,
  shortcutOf,
  startChoice,
} from '../src/renderer/composer/choice.ts'

const model = (id: string, name: string, extra: Partial<Model> = {}): Model => ({
  ...{ id, name, isDefault: false, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
  ...extra,
})
const [opus, sonnet, gpt] = [
  model('opus', 'Opus 5.5', { isDefault: true }),
  model('sonnet', 'Sonnet 5.5'),
  model('gpt', 'GPT-6.2 Sol'),
]

function account(label: string, family: Family, models: Model[], left: number, extra: Partial<Account> = {}): Account {
  return {
    ...{ id: crypto.randomUUID(), family, label, home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
    ...{ createdAt: 0, checkedAt: 0, removedAt: null },
    info: {
      ...{ signedIn: true, email: null, plan: 'Max' },
      models,
      limits: [{ period: 'week', model: null, usedPercent: 100 - left, resetsAt: null, minutes: null }],
    },
    ...extra,
  }
}

const work = account('Claude Work', 'claude', [opus, sonnet], 12)
const personal = account('Claude Personal', 'claude', [opus], 79)
const codex = account('Codex Work', 'codex', [gpt], 65)
const key = account('Main', 'claude', [opus, sonnet], 100, { kind: 'key', budget: 50, spent: 19, info: null })
const accounts = [work, personal, codex, key]

test('the menu has every model once, in the order the user gave them, and the first nine have shortcuts', () => {
  const choices = modelChoices(accounts, ['codex:gpt', 'claude:sonnet'])
  expect(choices.map(({ key }) => key)).toEqual(['codex:gpt', 'claude:sonnet', 'claude:opus'])
  expect(shortcutOf(0)).toBe('⌃⌘1')
  expect(shortcutOf(8)).toBe('⌃⌘9')
  expect(shortcutOf(9)).toBeNull()
  expect(moved(choices, 2, 0)).toEqual(['claude:opus', 'codex:gpt', 'claude:sonnet'])
  expect(moved(choices, 0, 5)).toEqual(['claude:sonnet', 'claude:opus', 'codex:gpt'])
  const [gptChoice, sonnetChoice] = choices
  if (!gptChoice || !sonnetChoice) throw new Error('Models expected')
  expect(findsModel(gptChoice, 'codex', 'Codex')).toBe(true)
  expect(findsModel(sonnetChoice, 'son', 'Claude')).toBe(true)
  expect(findsModel(sonnetChoice, 'gpt', 'Claude')).toBe(false)
})

test('a model goes on with the same account while it can, else with the login of its agent with the most left', () => {
  const [gptChoice, sonnetChoice, opusChoice] = modelChoices(accounts, ['codex:gpt', 'claude:sonnet'])
  if (!gptChoice || !sonnetChoice || !opusChoice) throw new Error('Models expected')
  const current = { account: work, model: 'opus', effort: 'high' as const }
  expect(pickModel(current, accounts, sonnetChoice, 'low')).toEqual({ account: work, model: 'sonnet', effort: 'low' })
  // Another agent: its login with the most left, never an API key.
  expect(pickModel(current, accounts, gptChoice, undefined)).toEqual({ account: codex, model: 'gpt', effort: 'medium' })
  expect(pickModel({ ...current, account: personal }, accounts, sonnetChoice, undefined)).toEqual({
    account: work,
    model: 'sonnet',
    effort: 'medium',
  })
  // Only a key can run it: nothing is chosen, so that the user picks the key.
  expect(pickModel(null, [key], opusChoice, undefined)).toBeNull()
  expect(effortFor(opus, 'xhigh')).toBe('medium')
  expect(effortFor(opus, 'low')).toBe('low')
})

test('the accounts of a model are its logins and keys, with what is left of each', () => {
  const [opusChoice] = modelChoices(accounts, ['claude:opus'])
  if (!opusChoice) throw new Error('A model expected')
  const { logins, keys } = accountsFor(accounts, opusChoice)
  expect(logins.map(({ label }) => label)).toEqual(['Claude Work', 'Claude Personal'])
  expect(keys.map(({ label }) => label)).toEqual(['Main'])
  expect(leftLabel(work, 'opus')).toEqual({ text: '12%', low: false })
  expect(leftLabel(account('Low', 'claude', [opus], 8), 'opus')).toEqual({ text: '8%', low: true })
  expect(leftLabel(key, 'opus')).toEqual({ text: '$31', low: false })
  expect(leftLabel(account('Out', 'claude', [opus], 50, { info: null }), 'opus').low).toBe(true)
  const settings = { lastUsed: { claude: { accountId: personal.id, model: 'opus', effort: null, at: 1 } } }
  const models = modelChoices(accounts, [])
  expect(modelForAccount(personal, models, undefined, settings)?.key).toBe('claude:opus')
  expect(modelForAccount(codex, models, undefined, settings)?.key).toBe('codex:gpt')
})

test('the menu shows the models the user chose, with the one in use, and the others under More models', () => {
  const models = modelChoices(accounts, [])
  expect(menuOf(models, [], undefined)).toEqual({ main: models, more: [] }) // nothing chosen: all
  const chosen = menuOf(models, ['codex:gpt', 'claude:opus'], undefined)
  expect(chosen.main.map(({ key }) => key)).toEqual(['codex:gpt', 'claude:opus'])
  expect(chosen.more.map(({ key }) => key)).toEqual(['claude:sonnet'])
  const sonnetChoice = models.find(({ key }) => key === 'claude:sonnet')
  const inUse = menuOf(models, ['codex:gpt', 'gone:model'], sonnetChoice)
  expect(inUse.main.map(({ key }) => key)).toEqual(['codex:gpt', 'claude:sonnet'])
})

test('the menu of accounts has every account, and one of another agent comes with its own model', () => {
  expect(
    accountGroups(accounts).map(({ family, accounts: group }) => [family, group.map(({ label }) => label)]),
  ).toEqual([
    ['claude', ['Claude Work', 'Claude Personal']],
    ['codex', ['Codex Work']],
    ['keys', ['Main']],
  ])
  const models = modelChoices(accounts, [])
  const opusChoice = models.find(({ key }) => key === 'claude:opus')
  const choice = { account: work, model: 'opus', effort: 'high' as const }
  const settings = { lastUsed: {} }
  const none = () => undefined
  // The same model while the account runs it, with the effort in use.
  expect(choiceForAccount(personal, models, opusChoice, choice, settings, none)).toEqual({
    ...choice,
    account: personal,
  })
  // Another agent: its model, not the one in use.
  expect(choiceForAccount(codex, models, opusChoice, choice, settings, none)).toMatchObject({
    account: codex,
    model: 'gpt',
  })
})

test('a pick is kept by the id of its account, and a new task starts with the rule of the protocol', () => {
  const picked = pickedOf({ account: work, model: 'sonnet', effort: 'low' })
  expect(resolvePicked(picked, accounts)).toEqual({ account: work, model: 'sonnet', effort: 'low' })
  expect(resolvePicked(picked, [personal])).toBeNull()
  const settings = { lastUsed: {}, defaults: {} } as Parameters<typeof startChoice>[1]
  expect(startChoice(accounts, settings)).toEqual({ account: personal, model: 'opus', effort: null })
  expect(startChoice([key], settings)).toBeNull()
  expect(startChoice(accounts, null)).toBeNull()
})
