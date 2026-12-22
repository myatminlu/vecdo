import { BACKUP_DAYS, type Backup, type LocalSetup, type LocalThing, type Project } from '@vecdo/protocol'
import { Fragment, type ReactNode, useEffect, useState } from 'react'
import { Confirm } from '../parts/Confirm.tsx'
import { Button } from '../parts/parts.tsx'
import { type EngineState, useEngineData } from '../state/engine-state.ts'
import { canUndo, dayOf } from './kept.ts'
import own from './LocalSetupList.module.css'
import { localLines, localRest } from './local.ts'
import { SettingsHeading, SettingsList } from './rows.tsx'
import styles from './SkillsPage.module.css'
import { UndoBackup } from './UndoBackup.tsx'

/**
 * What a project has on this computer for its work, as the engine saw it, so that every new task uses it again: its
 * databases and containers, who made them and when they were last used, with Remove for what nobody uses, and Undo.
 */
export function LocalSetupList({ state, project }: { state: EngineState; project: Project }) {
  const { client } = state
  const data = useEngineData(state)
  const [setup, setSetup] = useState<LocalSetup | null>(null)
  /** An engine from before it, which knows no local setup. */
  const [unknown, setUnknown] = useState(false)
  const [removing, setRemoving] = useState<LocalThing | null>(null)
  const [undoing, setUndoing] = useState<Backup | null>(null)
  const changes = data.localChanges[project.id] ?? 0

  // As it was last seen at once, and then as it is now, which takes the engine a moment.
  useEffect(() => {
    let gone = false
    const ask = (look: boolean) =>
      client.request('local.list', { projectId: project.id, look }).then((found) => !gone && setSetup(found))
    ask(false).then(
      () => ask(true).catch(() => {}),
      () => !gone && setUnknown(true),
    )
    return () => {
      gone = true
    }
  }, [client, project.id])
  useEffect(() => {
    if (changes === 0) return
    let gone = false
    client.request('local.list', { projectId: project.id }).then(
      (found) => !gone && setSetup(found),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [client, project.id, changes])

  if (unknown) return null
  const now = Date.now()
  const lines = setup ? localLines(setup, now) : []
  const rest = setup && localRest(setup)
  const kept = (thing: LocalThing) => data.backups?.find(({ id }) => id === thing.removed?.backupId)
  return (
    <>
      <SettingsHeading
        title="Local setup"
        note="Kept by Vecdo from what its tasks ran. Every new task is told to reuse these."
      />
      <SettingsList label="Local setup">
        {setup === null && <p className={styles.empty}>Looking…</p>}
        {setup && lines.length === 0 && !rest && (
          <p className={styles.empty}>
            Nothing yet. The databases, containers and servers that the tasks of this project use on this computer show
            here, and the next task uses them again.
          </p>
        )}
        {lines.map(({ thing, what, name, rest: place, aside, detail, mark }) => {
          const backup = kept(thing)
          return (
            <div key={thing.id} className={own.row}>
              <span className={own.text}>
                <span className={thing.status === 'removed' ? own.titleGone : own.title}>
                  <b className={own.what}>{what}</b> {name !== null && <Code>{name}</Code>} {place}{' '}
                  {aside && <span className={own.aside}>{aside}</span>}
                </span>
                <span className={own.detail}>
                  {detail}
                  {backup && canUndo(backup, now) && ` · kept until ${dayOf(backup.expiresAt)}`}
                </span>
              </span>
              <span className={MARKS[mark.look]}>{mark.words}</span>
              {thing.removable && !thing.inUse && (
                <Button look="ghost" onClick={() => setRemoving(thing)}>
                  Remove
                </Button>
              )}
              {backup && canUndo(backup, now) && (
                <Button look="secondary" onClick={() => setUndoing(backup)}>
                  Undo
                </Button>
              )}
            </div>
          )
        })}
        {rest && (
          <div className={own.row}>
            <span className={own.text}>
              <span className={own.title}>
                <Parts>
                  {rest.ports.length > 0 && (
                    <>
                      <b className={own.what}>{rest.ports.length === 1 ? 'Dev server' : 'Dev servers'}</b> port{' '}
                      <Listed>
                        {rest.ports.map(({ port, of }) => (
                          <span key={port}>
                            <Code>{port}</Code> <span className={own.aside}>({of})</span>
                          </span>
                        ))}
                      </Listed>
                    </>
                  )}
                  {rest.env.length > 0 && (
                    <>
                      {rest.env.length === 1 ? 'env file ' : 'env files '}
                      <Listed>
                        {rest.env.map((file) => (
                          <Code key={file}>{file}</Code>
                        ))}
                      </Listed>
                    </>
                  )}
                </Parts>
              </span>
              {rest.accounts.map(({ name, where }) => (
                <span key={`${name} ${where}`} className={own.detail}>
                  test account: {name} — its password is in <Code>{where}</Code>, never written here
                </span>
              ))}
            </span>
          </div>
        )}
      </SettingsList>
      {undoing && <UndoBackup backup={undoing} onClose={() => setUndoing(null)} />}
      {removing && (
        <Confirm
          title={`Remove ${removing.name}?`}
          action="Remove"
          onConfirm={() => client.request('local.remove', { id: removing.id })}
          onClose={() => setRemoving(null)}
        >
          <p>
            {removing.madeBy
              ? `The task “${removing.madeBy.name}” made it.`
              : 'No task of Vecdo made it, as far as Vecdo saw.'}{' '}
            Vecdo first copies it and proves the copy by making a database out of it once. Only then does it go from{' '}
            {removing.where}. Undo brings it back for {BACKUP_DAYS} days.
          </p>
        </Confirm>
      )}
    </>
  )
}

const MARKS = { used: own.used, unused: own.unused, plain: own.plain }

const Code = ({ children }: { children: ReactNode }) => <code className={own.code}>{children}</code>

/** What is there of these, with a dot between them. */
function Parts({ children }: { children: ReactNode[] }) {
  return children
    .filter(Boolean)
    .map((part, n) => [n === 0 ? 'first' : 'next', part] as const)
    .map(([place, part]) => (
      <Fragment key={place}>
        {place === 'next' && ' · '}
        {part}
      </Fragment>
    ))
}

/** One after another with a comma. */
function Listed({ children }: { children: ReactNode[] }) {
  return children.flatMap((part, n) => (n === 0 ? [part] : [', ', part]))
}
