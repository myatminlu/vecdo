import type { Account, Family, Model } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  accountGroups,
  accountsFor,
  activeChoice,
  choiceForAccount,
  effortFor,
  findsModel,
  hasSelectableChoice,
  leftLabel,
  listedModels,
  menuOf,
  modelChoices,
  modelForAccount,
  modelsFor,
  modelsOfAccount,
  moved,
  noAccount,
  pickedOf,
  pickModel,
  reordered,
  resolvePicked,
  shortcutOf,
  shownModels,
  signedOut,
  startChoice,
} from '../src/renderer/composer/choice.ts'
import { landingOf, placeOf, shiftsOf } from '../src/renderer/parts/sorting.ts'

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
  expect(shortcutOf(0, true)).toBe('⌃⌘1')
  expect(shortcutOf(8, true)).toBe('⌃⌘9')
  expect(shortcutOf(9, true)).toBeNull()
  // Ctrl and Win with a number belong to Windows.
  expect(shortcutOf(0, false)).toBeNull()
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
  // Said hours ago: its age stands where the reset does, and takes no room from the name.
  const old = { ...work, info: work.info && { ...work.info, limitsAt: Date.now() - 2 * 3_600_000 } }
  expect(leftLabel(old, 'opus')).toEqual({ text: '12% 2h ago', low: false, old: { left: '12%', age: '2h ago' } })
  expect(leftLabel(key, 'opus')).toEqual({ text: '$31 of $50 left', low: false })
  expect(leftLabel(account('Out', 'claude', [opus], 50, { info: null }), 'opus').low).toBe(true)
  const settings = { lastUsed: { claude: { accountId: personal.id, model: 'opus', effort: null, at: 1 } } }
  const models = modelChoices(accounts, [])
  expect(modelForAccount(personal, models, undefined, settings)?.key).toBe('claude:opus')
  expect(modelForAccount(codex, models, undefined, settings)?.key).toBe('codex:gpt')
})

test('the menu shows the models the user chose, with the one in use, else the first five', () => {
  const models = modelChoices(accounts, [])
  expect(menuOf(models, [], undefined)).toEqual({ main: models, more: [] }) // nothing chosen: the first five
  const many = Array.from({ length: 8 }, (_, n) => model(`m${n}`, `Model ${n}`, { isDefault: n === 6 }))
  const all = modelChoices([account('Big', 'claude', many, 50)], [])
  // The usual model of the agent comes first, and the menu stays short.
  expect(menuOf(all, [], undefined).main.map(({ model }) => model.id)).toEqual(['m6', 'm0', 'm1', 'm2', 'm3'])
  expect(menuOf(all, [], all.at(-1)).main.map(({ model }) => model.id)).toEqual(['m6', 'm0', 'm1', 'm2', 'm3', 'm7'])
  const chosen = menuOf(models, ['codex:gpt', 'claude:opus'], undefined)
  expect(chosen.main.map(({ key }) => key)).toEqual(['codex:gpt', 'claude:opus'])
  expect(chosen.more.map(({ key }) => key)).toEqual(['claude:sonnet'])
  const sonnetChoice = models.find(({ key }) => key === 'claude:sonnet')
  const inUse = menuOf(models, ['codex:gpt', 'gone:model'], sonnetChoice)
  expect(inUse.main.map(({ key }) => key)).toEqual(['codex:gpt', 'claude:sonnet'])
})

/** One whose CLI lists its models also while nobody is signed in, like that of Claude. */
const notSignedIn = (label: string, family: Family, models: Model[], extra: Partial<Account> = {}) =>
  account(label, family, models, 0, {
    info: { signedIn: false, email: null, plan: null, models, limits: [] },
    ...extra,
  })

test('the menu has only models that an account can run now, and keeps the place of the others', () => {
  const begun = notSignedIn('Claude', 'claude', [opus, sonnet])
  // The CLI of Claude lists its models while nobody is signed in: nothing could run them.
  expect(modelChoices([begun, codex], []).map(({ key }) => key)).toEqual(['codex:gpt'])
  expect(modelChoices([begun], [])).toEqual([])
  expect(listedModels([begun, codex], []).map(({ key }) => key)).toEqual(['claude:opus', 'claude:sonnet', 'codex:gpt'])
  // Paused, or with nothing left: the user can still choose it, so its models stay.
  const paused = account('Paused', 'claude', [opus], 0, { pause: { from: 0, until: null } })
  expect(modelChoices([paused, codex], []).map(({ key }) => key)).toEqual(['claude:opus', 'codex:gpt'])
  // A key runs what the CLI says that its agent has, also where only a signed-out account has said so.
  expect(modelChoices([begun, key], []).map(({ key: k }) => k)).toEqual(['claude:opus', 'claude:sonnet'])

  // The default models of an account that is signed out for now come back with it, also after a drag meanwhile.
  const settings = { modelOrder: [], menuModels: ['claude:sonnet', 'codex:gpt', 'claude:opus', 'codex:mini'] }
  const both = account('Codex', 'codex', [gpt, model('mini', 'GPT Mini')], 50)
  expect(shownModels([begun, both], settings).map(({ key }) => key)).toEqual(['codex:gpt', 'codex:mini'])
  const dragged = reordered(settings.menuModels, ['codex:mini', 'codex:gpt'])
  expect(dragged).toEqual(['claude:sonnet', 'codex:mini', 'claude:opus', 'codex:gpt'])
  expect(shownModels([work, both], { ...settings, menuModels: dragged }).map(({ key }) => key)).toEqual(dragged)
  // Nothing was kept yet, or something new is among them.
  expect(reordered([], ['a', 'b'])).toEqual(['a', 'b'])
  expect(reordered(['x', 'a'], ['b', 'a'])).toEqual(['x', 'b', 'a'])
})

test('a menu for what uses only some of the accounts has the same places, and what it cannot use is barred', () => {
  const modelOrder = ['codex:gpt', 'claude:sonnet']
  // Like Vecdo Bot itself: one account, and of it one model with fewer efforts.
  const offered = [
    { ...personal, info: personal.info && { ...personal.info, models: [{ ...opus, efforts: ['high'] }] } },
  ]
  const models = modelsFor(accounts, modelOrder, offered as Account[])
  expect(models.map(({ key, barred }) => [key, barred ?? false])).toEqual([
    ['codex:gpt', true],
    ['claude:sonnet', true],
    ['claude:opus', false],
  ])
  expect(models[2]?.model.efforts).toEqual(['high'])
  for (const menuModels of [[], ['claude:opus', 'codex:gpt']]) {
    const keys = (only?: Account[]) => shownModels(accounts, { modelOrder, menuModels }, only).map(({ key }) => key)
    expect(keys(offered as Account[])).toEqual(keys())
  }
  // It is seen and never picked, also where the account would run it.
  const [barred, , free] = models
  if (!barred || !free) throw new Error('Models expected')
  expect(pickModel(null, accounts, barred, undefined)).toBeNull()
  expect(pickModel(null, offered as Account[], free, undefined)).toMatchObject({ account: { id: personal.id } })
  // Nothing is barred in a chat.
  expect(modelsFor(accounts, modelOrder)).toEqual(modelChoices(accounts, modelOrder))
})

test('no account is not the same as one that is signed out, paused or has nothing left', () => {
  const begun = notSignedIn('Claude', 'claude', [opus])
  const out = notSignedIn('Claude Work', 'claude', [opus], { email: 'first@example.com' })
  const other = account('Terminal', 'claude', [opus], 90, {
    email: 'first@example.com',
    info: { signedIn: true, email: 'second@example.com', plan: 'Max', models: [opus], limits: [] },
  })
  expect(noAccount([])).toBe('none')
  // A sign-in that was begun and cancelled leaves an account that nobody ever signed in to.
  expect(noAccount([begun])).toBe('none')
  expect(noAccount([{ ...work, removedAt: 5 }])).toBe('none')
  expect(noAccount([begun, out])).toBe('out')
  expect(noAccount([other])).toBe('out')
  expect(signedOut([begun, out, other, { ...out, removedAt: 5 }, work])).toEqual([out, other])
  expect(noAccount([out, account('Used up', 'claude', [opus], 0)])).toBeNull()
  const paused = { from: 0, until: null }
  expect(noAccount([account('Paused', 'claude', [opus], 50, { pause: paused })])).toBeNull()
  expect(noAccount([key])).toBeNull()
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
  expect(startChoice([account('No models yet', 'claude', [], 100), codex], settings)).toEqual({
    account: codex,
    model: 'gpt',
    effort: null,
  })
})

test('Model has only the models of the chosen account, those its CLI calls older last', () => {
  const old = model('opus-4', 'Opus 4', { older: true })
  const mixed = account('Claude Old', 'claude', [old, opus, sonnet], 50)
  const choices = modelChoices([mixed, codex], [])
  expect(modelsOfAccount(mixed, choices).map(({ model }) => model.name)).toEqual(['Opus 5.5', 'Sonnet 5.5', 'Opus 4'])
  expect(modelsOfAccount(codex, choices).map(({ model }) => model.name)).toEqual(['GPT-6.2 Sol'])
  // A key that has not said its models yet may run every model of its agent.
  expect(modelsOfAccount(key, modelChoices([work, codex], [])).map(({ key }) => key)).toEqual([
    'claude:opus',
    'claude:sonnet',
  ])
})

test('the composer drops a remembered model or effort that the CLI stopped offering', () => {
  const settings = {
    lastUsed: { claude: { accountId: work.id, model: 'retired', effort: 'high' as const, at: 1 } },
    defaults: {},
  } as Parameters<typeof startChoice>[1]
  expect(startChoice([work, codex], settings)).toEqual({ account: work, model: 'opus', effort: null })
  const withoutModels = account('Claude without models', 'claude', [], 100, { id: work.id })
  expect(startChoice([withoutModels], settings)).toBeNull()
  expect(resolvePicked({ accountId: work.id, model: 'opus', effort: null }, [withoutModels])).toBeNull()
  expect(startChoice([withoutModels, codex], settings)).toEqual({ account: codex, model: 'gpt', effort: null })
  expect(resolvePicked({ accountId: work.id, model: 'retired', effort: null }, accounts)).toBeNull()
  if (!settings) throw new Error('Settings expected')
  settings.lastUsed.claude = { accountId: work.id, model: 'sonnet', effort: 'high', at: 1 }
  expect(startChoice([work, codex], settings)).toEqual({ account: work, model: 'sonnet', effort: 'high' })
  settings.lastUsed.claude = { accountId: work.id, model: 'opus', effort: 'xhigh', at: 1 }
  expect(startChoice([work, codex], settings)).toEqual({ account: work, model: 'opus', effort: null })
})

test('a dragged row lands before the first one whose middle it has not passed, and the others make room', () => {
  const rows = [0, 32, 64, 96].map((start) => ({ start, size: 30 })) // 30 high, 2 apart
  expect(placeOf(rows, 0, 3)).toBe(0)
  expect(placeOf(rows, 0, 20)).toBe(0)
  expect(placeOf(rows, 0, 40)).toBe(1)
  expect(placeOf(rows, 0, 100)).toBe(3)
  expect(placeOf(rows, 3, -40)).toBe(2)
  expect(placeOf(rows, 3, -100)).toBe(0)
  expect(shiftsOf(rows, 0, 2)).toEqual([0, -32, -32, 0])
  expect(shiftsOf(rows, 3, 1)).toEqual([0, 32, 32, 0])
  expect(shiftsOf(rows, 1, 1)).toEqual([0, 0, 0, 0])
  // Let go, it glides to where the last one it passed was.
  expect(landingOf(rows, 0, 2)).toBe(64)
  expect(landingOf(rows, 3, 1)).toBe(-64)
  expect(landingOf(rows, 2, 2)).toBe(0)
})

test('a login that is someone else now, like after a sign-in in the terminal, is never chosen by itself', () => {
  const moved = account('Terminal', 'claude', [opus], 90, { email: 'first@example.com' })
  const now = { ...moved, info: moved.info ? { ...moved.info, email: 'second@example.com' } : null }
  expect(leftLabel(now, 'opus')).toEqual({ text: 'Someone else now', low: true })
  expect(pickModel(null, [now, personal], modelChoices([now, personal], [])[0] ?? never(), undefined)?.account).toBe(
    personal,
  )
})

test('activeChoice keeps explicit picks strict and hasSelectableChoice reports selectable accounts', () => {
  const settings = { lastUsed: {}, defaults: {} } as Parameters<typeof startChoice>[1]
  const fallback = () => startChoice([work, codex], settings)
  const signedOutCodex = account('Codex Out', 'codex', [gpt], 50, {
    id: codex.id,
    info: { signedIn: false, email: null, plan: null, models: [gpt], limits: [] },
  })
  const changedCodex = account('Codex Changed', 'codex', [gpt], 50, {
    id: codex.id,
    email: 'first@example.com',
    info: { signedIn: true, email: 'second@example.com', plan: null, models: [gpt], limits: [] },
  })
  const removedCodex = { ...codex, removedAt: 100 }
  const retiredCodex = account('Codex Empty', 'codex', [], 50, { id: codex.id })
  const picked = { accountId: codex.id, model: 'gpt', effort: null }

  expect(activeChoice(null, [work, codex], fallback)).toEqual({ account: work, model: 'opus', effort: null })
  expect(activeChoice(picked, [work, codex], fallback)).toEqual({ account: codex, model: 'gpt', effort: null })
  expect(activeChoice(picked, [signedOutCodex, work], fallback)).toBeNull()
  expect(activeChoice(picked, [changedCodex, work], fallback)).toBeNull()
  expect(activeChoice(picked, [removedCodex, work], fallback)).toBeNull()
  expect(activeChoice(picked, [retiredCodex, work], fallback)).toBeNull()

  expect(hasSelectableChoice([signedOutCodex, changedCodex, removedCodex, retiredCodex])).toBe(false)
  expect(hasSelectableChoice([signedOutCodex, work])).toBe(true)
  expect(hasSelectableChoice([key, work])).toBe(true)
  expect(hasSelectableChoice([key])).toBe(false)
})

test('offers excludes signed-out and loginChanged accounts with cached models', () => {
  const models = modelChoices(accounts, [])
  const gptChoice = models.find(({ key: k }) => k === 'codex:gpt')
  const opusChoice = models.find(({ key: k }) => k === 'claude:opus')
  if (!gptChoice || !opusChoice) throw new Error('Models expected')
  const signedOutCodex = account('Codex Out', 'codex', [gpt], 50, {
    info: { signedIn: false, email: 'a@example.com', plan: 'Plus', models: [gpt], limits: [] },
  })
  const changedClaude = account('Claude Changed', 'claude', [opus], 50, {
    email: 'first@example.com',
    info: { signedIn: true, email: 'second@example.com', plan: 'Max', models: [opus], limits: [] },
  })
  const settings = { lastUsed: {} }
  const none = () => undefined

  expect(choiceForAccount(signedOutCodex, models, opusChoice, null, settings, none)).toBeNull()
  expect(choiceForAccount(changedClaude, models, opusChoice, null, settings, none)).toBeNull()
  expect(accountsFor([signedOutCodex, codex], gptChoice).logins).toEqual([codex])
  expect(accountsFor([changedClaude, work], opusChoice).logins).toEqual([work])
  expect(modelsOfAccount(signedOutCodex, models)).toEqual([])
  expect(modelsOfAccount(changedClaude, models)).toEqual([])
  expect(
    pickModel({ account: signedOutCodex, model: 'gpt', effort: null }, [signedOutCodex], gptChoice, undefined),
  ).toBeNull()
  expect(
    pickModel({ account: changedClaude, model: 'opus', effort: null }, [changedClaude], opusChoice, undefined),
  ).toBeNull()
})

function never(): never {
  throw new Error('A model was expected')
}
