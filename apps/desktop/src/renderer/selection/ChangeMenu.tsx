import {
  type Account,
  EFFORT_NAMES,
  FAMILY_NAMES,
  type Family,
  isPaused,
  isUsedUp,
  type Settings,
  stateOf,
} from '@vecdo/protocol'
import { type RefObject, useMemo } from 'react'
import { resetOf, usedUpWords } from '../accounts/plan.ts'
import { accountGroups, leftLabel, type ModelChoice, modelChoices, modelsOfAccount } from '../composer/choice.ts'
import { picksNow } from '../composer/drafts.ts'
import { MODEL_LOGOS } from '../composer/ModelMenu.tsx'
import { Menu, type MenuRow, type MenuSection } from '../parts/Menu.tsx'
import { AccountTile, logoColour, PauseMark, WarnMark } from '../parts/parts.tsx'
import { isWorking } from '../shell/pause-plan.ts'
import type { Task } from '../shell/plan.ts'
import styles from './ChangeMenu.module.css'
import type { Choosing } from './useMany.tsx'
import {
  type Change,
  common,
  effortsThere,
  isSo,
  modelsThere,
  type Worker,
  withAccount,
  withModel,
  workersOf,
} from './working.ts'

// The menus of the bar: another account, another model or another effort for all chosen tasks at once. Each row says for
// how many of them it is where these are not all, and offers no task what it cannot have: where an account does not run
// the model of some, its row asks with which one they go on there. Only what the user picks here changes, so a model
// never brings another account with it. An API key costs money and says so.

/** A list with more rows than this has a search. */
const SEARCHED = 8

/** For how many of them something is, where these are not all. */
const ofAll = (changes: readonly Change[], { length: all }: readonly Worker[]) =>
  changes.length < all ? `${changes.length} of ${all}` : undefined

/**
 * When they have it: those at work after their step, and nothing begins by it that rests. `goesOn`: it lets those go on
 * that wait for the limit of their account, as another account does and another effort does not.
 */
function whenSaid(workers: readonly Worker[], goesOn: boolean): string {
  const { length: all } = workers
  const { length: working } = workers.filter(({ task }) => isWorking(task.chat))
  const { length: limited } = goesOn ? workers.filter(({ task }) => stateOf(task.chat).waitsFor === 'limit') : []
  const rest = all - working - limited
  const of = (count: number, one: string, more: string) =>
    count === 0 ? [] : count > 1 ? [`${count === all ? 'They' : count} ${more}`] : [`${all === 1 ? 'It' : 1} ${one}`]
  return [
    ...of(working, 'works now and changes after the step that runs.', 'work now and change after the step that runs.'),
    ...of(limited, 'waits for a limit and goes on right away.', 'wait for a limit and go on right away.'),
    ...of(rest, 'has it from its next message on.', 'have it from their next message on.'),
  ].join(' ')
}

export function ChangeMenu({
  what,
  anchor,
  tasks,
  accounts,
  settings,
  onChange,
  onClose,
}: {
  what: Choosing
  anchor: RefObject<HTMLElement | null>
  /** Those that have worked already: the others get it with their first message. */
  tasks: readonly Task[]
  accounts: Account[]
  settings: Settings | null
  /** `to`: what they get, in the words that say so afterwards. */
  onChange: (changes: readonly Change[], to: string) => void
  onClose: (by?: 'keys') => void
}) {
  const models = useMemo(() => modelChoices(accounts, settings?.modelOrder ?? []), [accounts, settings?.modelOrder])
  const workers = useMemo(() => {
    const pickOf = picksNow()
    return workersOf(tasks, (chatId) => pickOf(`chat:${chatId}`))
  }, [tasks])

  const sections =
    what === 'account'
      ? accountSections({ workers, accounts, models, onChange })
      : what === 'model'
        ? modelSections({ workers, accounts, models, onChange })
        : effortSections({ workers, accounts, models, onChange })
  const rows = sections.reduce((sum, section) => sum + section.rows.length, 0)
  const about = [what === 'effort' ? 'More effort gives better answers, but uses up the plan faster.' : '']
  return (
    <Menu
      anchor={anchor}
      width={what === 'account' ? 340 : 300}
      sections={rows > 0 ? sections : [{ key: 'none', rows: [], searched: false, note: NONE[what] }]}
      search={rows > SEARCHED ? `Search ${what}s` : undefined}
      status={
        <p className={styles.about}>{[...about, whenSaid(workers, what !== 'effort')].filter(Boolean).join(' ')}</p>
      }
      onClose={onClose}
    />
  )
}

/** Why there is nothing to choose. */
const NONE: Record<Choosing, string> = {
  account: 'There is no account yet. Add one in Accounts.',
  model: 'The accounts of these tasks cannot be used now. Choose another account for them first.',
  effort: 'The models of these tasks have no effort to choose.',
}

interface Of {
  workers: readonly Worker[]
  accounts: Account[]
  models: ModelChoice[]
  onChange: (changes: readonly Change[], to: string) => void
}

function accountSections({ workers, accounts, models, onChange }: Of): MenuSection[] {
  /** The one that all of them have, for what is left of an account for it. */
  const model = common(workers, (now) => now.model)
  const row = (account: Account): MenuRow => {
    const { ready, without } = withAccount(workers, account, models)
    const there = modelsOfAccount(account, models)
    const { text, low, old } = leftLabel(account, model)
    const left = old?.left ?? text
    const at = account.kind === 'login' ? (old?.age ?? resetOf(account, model)) : null
    const resets = at === '—' ? null : at
    const all = without.length === 0
    return {
      key: account.id,
      lead: <AccountTile account={account} />,
      name: account.label,
      detail: resets ? `${left} · ${resets}` : left,
      ...(resets && !old ? { title: `${left} is left until it resets ${resets}` } : {}),
      ...(account.kind === 'key'
        ? {
            note:
              account.budget === null
                ? 'Costs money. Without a budget it asks before it is spent.'
                : 'Costs money, as far as its budget for the month.',
          }
        : {}),
      end: (
        <>
          {isPaused(account) && <PauseMark />}
          {isUsedUp(account) && <WarnMark words={usedUpWords()} />}
          {low && resets && <WarnMark words={`Only ${left} is left until it resets ${resets}`} />}
        </>
      ),
      disabled: there.length === 0,
      selected: all && isSo(ready),
      ...(all
        ? { onPick: () => onChange(ready, account.label) }
        : there.length > 0
          ? { opens: { sections: elsewhere(account, ready, without, there), width: 300 } }
          : {}),
    }
  }
  /** Where the account does not run the model of some of them: with which one these go on there, or without them. */
  const elsewhere = (
    account: Account,
    ready: Change[],
    without: readonly Worker[],
    there: ModelChoice[],
  ): MenuSection[] => {
    const only: MenuSection = {
      key: 'only',
      searched: false,
      rows: [
        {
          key: 'only',
          name: ready.length === 1 ? 'Only the one whose model it has' : `Only the ${ready.length} whose model it has`,
          onPick: () => onChange(ready, account.label),
        },
      ],
    }
    const its =
      workers.length === 1
        ? 'its model. It goes'
        : without.length === 1
          ? 'the model of one of them. That one goes'
          : ready.length > 0
            ? `the model of ${without.length} of them. These go`
            : 'their models. They go'
    const heading = `This account does not have ${its} on with:`
    return [
      ...(ready.length > 0 ? [only] : []),
      ...byAge(there, heading, (choice) => ({
        onPick: () =>
          onChange(
            [...ready, ...withModel(without, choice, accounts, models, account)],
            ready.length > 0 ? account.label : `${account.label} · ${choice.model.name}`,
          ),
      })),
    ]
  }
  return accountGroups(accounts).map(({ family, accounts: group }) => ({
    key: family,
    heading: family === 'keys' ? 'API keys' : FAMILY_NAMES[family],
    searched: true,
    rows: group.map(row),
  }))
}

/** Models as rows, those that their CLI counts among the older ones after the others. */
function byAge(
  choices: readonly ModelChoice[],
  heading: string | undefined,
  rowOf: (choice: ModelChoice) => Partial<MenuRow>,
): MenuSection[] {
  const rows = (some: readonly ModelChoice[]) =>
    some.map((choice): MenuRow => ({ key: choice.key, name: choice.model.name, ...rowOf(choice) }))
  const [older, usual] = [choices.filter(({ model }) => model.older), choices.filter(({ model }) => !model.older)]
  return [
    ...(usual.length > 0
      ? [{ key: 'models', rows: rows(usual), searched: true, ...(heading ? { heading } : {}) }]
      : []),
    ...(older.length > 0 ? [{ key: 'older', heading: 'Older models', rows: rows(older), searched: true }] : []),
  ]
}

function modelSections({ workers, accounts, models, onChange }: Of): MenuSection[] {
  const there = modelsThere(workers, accounts, models)
  const changesOf = new Map(there.map(({ choice, changes }) => [choice.key, changes]))
  const families = [...new Set(there.map(({ choice }) => choice.family))]
  const rowOf = (family: Family) => (choice: ModelChoice) => {
    const changes = changesOf.get(choice.key) ?? []
    const some = ofAll(changes, workers)
    return {
      ...(MODEL_LOGOS[family] ? { icon: MODEL_LOGOS[family], iconColour: logoColour(family) } : {}),
      ...(some ? { detail: some, title: `For the ${changes.length} of them whose account has it` } : {}),
      selected: !some && isSo(changes),
      onPick: () => onChange(changes, choice.model.name),
    }
  }
  return families.flatMap((family) => {
    const own = there.flatMap(({ choice }) => (choice.family === family ? [choice] : []))
    // Whose models they are is only said where these are of several agents.
    const heading = families.length > 1 ? FAMILY_NAMES[family] : undefined
    return byAge(own, heading, rowOf(family)).map((section) => ({ ...section, key: `${family} ${section.key}` }))
  })
}

function effortSections({ workers, accounts, models, onChange }: Of): MenuSection[] {
  const rows = effortsThere(workers, accounts, models).map(({ effort, changes }) => {
    const some = ofAll(changes, workers)
    const many = effort === 'ultracode'
    return {
      ...{ key: effort, name: EFFORT_NAMES[effort], many },
      ...(some ? { detail: some } : {}),
      ...(some ? { title: `For the ${changes.length} of them whose model has it` } : {}),
      ...(many ? { note: 'Many agents work on the parts of each task. It uses up the plan much faster.' } : {}),
      selected: !some && isSo(changes),
      onPick: () => onChange(changes, `the effort ${EFFORT_NAMES[effort]}`),
    }
  })
  const [usual, most] = [rows.filter(({ many }) => !many), rows.filter(({ many }) => many)]
  return [
    ...(usual.length > 0 ? [{ key: 'efforts', rows: usual, searched: false }] : []),
    ...(most.length > 0 ? [{ key: 'most', rows: most, searched: false }] : []),
  ]
}
