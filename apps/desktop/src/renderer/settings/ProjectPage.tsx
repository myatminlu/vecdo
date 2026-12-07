import type { Allowed, Project, ProjectChecks } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import { bridge } from '../engine.ts'
import { Button } from '../parts/parts.tsx'
import { BranchMenu } from '../shell/BranchMenu.tsx'
import type { EngineState } from '../state/engine-state.ts'
import { NoteEditor } from './NoteEditor.tsx'
import page from './page.module.css'
import { shortPath } from './plan.ts'
import { Choice, FixedValue, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import styles from './SkillsPage.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** A project: its rules, what agents may always do in it without asking, and the checks that run after their work. */
export function ProjectPage({ state, project }: { state: EngineState; project: Project }) {
  const { client } = state
  const [allowed, setAllowed] = useState<Allowed[] | null>(null)
  const [checks, setChecks] = useState<ProjectChecks | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [switching, setSwitching] = useState(false)
  const branchButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let gone = false
    setAllowed(null)
    setChecks(null)
    client.request('allowed.list', { projectId: project.id }).then(
      (rules) => !gone && setAllowed(rules),
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    client.request('checks.get', { projectId: project.id }).then(
      (found) => !gone && setChecks(found),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [client, project.id])

  const remove = (rule: Allowed) => {
    setProblem(null)
    client.request('allowed.remove', { id: rule.id }).then(
      () => setAllowed((rules) => rules?.filter(({ id }) => id !== rule.id) ?? null),
      (error: unknown) => setProblem(messageOf(error)),
    )
  }

  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>{project.name}</h1>
        <p className={page.intro}>
          {shortPath(project.path, bridge?.home ?? null)}
          {project.git ? '' : ', without git'}
        </p>

        {project.git && (
          <>
            <SettingsHeading title="Folder" />
            <SettingsList label="Folder">
              <SettingsRow
                name="Branch"
                detail="The branch your own folder is on. Tasks work in folders of their own and are not touched."
                control={
                  <Choice
                    ref={branchButton}
                    label={project.branch ?? 'No branch'}
                    open={switching}
                    onClick={() => setSwitching(!switching)}
                  />
                }
              />
            </SettingsList>
            {switching && (
              <BranchMenu
                client={client}
                projectId={project.id}
                target={{ projectId: project.id }}
                anchor={branchButton}
                onClose={() => setSwitching(false)}
              />
            )}
          </>
        )}

        <SettingsHeading title="Rules of this project" note="Besides AGENTS.md, and never committed" />
        <NoteEditor
          key={project.id}
          client={client}
          projectId={project.id}
          name="rules.md"
          label={`Rules of ${project.name}`}
          placeholder="For example: The API is in backend/ and the app in mobile/. Ask before you change the database."
        />

        <SettingsHeading title="Always allowed in this project" note={allowed ? `${allowed.length}` : undefined} />
        <SettingsList label="Always allowed in this project">
          {allowed === null && <p className={styles.empty}>Looking…</p>}
          {allowed?.length === 0 && (
            <p className={styles.empty}>
              Nothing yet. What you answer with "Always allow in this project" shows here, and can be asked again.
            </p>
          )}
          {allowed?.map((rule) => (
            <SettingsRow
              key={rule.id}
              name={rule.title}
              code={rule.detail !== null}
              detail={rule.detail ?? 'This tool, whatever it is given'}
              control={
                <Button look="ghost" onClick={() => remove(rule)}>
                  Ask again
                </Button>
              }
            />
          ))}
        </SettingsList>
        {problem && <p className={page.problem}>{problem}</p>}

        <SettingsHeading title="Checks" note={checks?.automatic ? 'Found in the project' : 'Set by you'} />
        <SettingsList label="Checks">
          {checks === null && <p className={styles.empty}>Looking…</p>}
          {checks?.checks.length === 0 && <p className={styles.empty}>None. Change them with: vecdo checks set</p>}
          {checks?.checks.map((check) => (
            <SettingsRow
              key={check.name}
              name={check.name}
              code
              detail={check.command}
              control={<FixedValue>After every change</FixedValue>}
            />
          ))}
        </SettingsList>
      </div>
    </div>
  )
}
