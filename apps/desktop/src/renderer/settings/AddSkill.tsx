import type { FoundSkill, Project } from '@vecdo/protocol'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { bridge } from '../engine.ts'
import { Button, CheckBox } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import styles from './AddSkill.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The ways to add a skill, as the owner chose on 2026-12-10. */
export type AddWay = 'git' | 'folder' | 'file' | 'write'

const TITLES: Record<AddWay, string> = {
  git: 'Add skills from GitHub or git',
  folder: 'Add skills from a folder',
  file: 'Add a skill from a file',
  write: 'Write a new skill',
}

/**
 * Adds skills: from a repository, a folder or a .skill or .zip file, which Vecdo looks at first, so that the user sees
 * them and their SKILL.md before they are added; or a new one written here. For every project by default, as the owner
 * chose (5A), or for one project.
 */
export function AddSkill({
  state,
  projects,
  way,
  onAskAgent,
  onClose,
}: {
  state: EngineState
  projects: Project[]
  way: AddWay
  onAskAgent: () => void
  onClose: () => void
}) {
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [projectId, setProjectId] = useState('')
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [busy, onClose])

  const forWhom = (
    <label className={styles.for}>
      <span className={styles.label}>For</span>
      <select className={styles.select} value={projectId} onChange={(event) => setProjectId(event.target.value)}>
        <option value="">All projects</option>
        {projects
          .filter((project) => project.git)
          .map((project) => (
            <option key={project.id} value={project.id}>
              Only {project.name}
            </option>
          ))}
      </select>
      <span className={styles.note}>
        {projectId
          ? 'It goes into .agents/skills of the repository, to commit with the project.'
          : 'It goes into ~/.agents/skills, where every agent reads it, and npx skills too.'}
      </span>
    </label>
  )
  return createPortal(
    <div className={styles.dim} data-dim>
      <div
        className={way === 'git' ? styles.dialogWide : styles.dialog}
        role="dialog"
        aria-modal
        aria-label={TITLES[way]}
      >
        <h2 className={styles.title}>{TITLES[way]}</h2>
        {way === 'write' ? (
          <Write
            state={state}
            projectId={projectId || undefined}
            forWhom={forWhom}
            busy={busy}
            setBusy={setBusy}
            onProblem={setProblem}
            onAskAgent={onAskAgent}
            onClose={onClose}
          />
        ) : (
          <Look
            state={state}
            way={way}
            projectId={projectId || undefined}
            forWhom={forWhom}
            busy={busy}
            setBusy={setBusy}
            onProblem={setProblem}
            onClose={onClose}
          />
        )}
        {problem && <p className={styles.problem}>{problem}</p>}
      </div>
    </div>,
    document.body,
  )
}

/** A repository, folder or file: what is in it, ticked to be added, with the SKILL.md of the one that is chosen. */
function Look({
  state,
  way,
  projectId,
  forWhom,
  busy,
  setBusy,
  onProblem,
  onClose,
}: {
  state: EngineState
  way: Exclude<AddWay, 'write'>
  projectId: string | undefined
  forWhom: ReactNode
  busy: boolean
  setBusy: (busy: boolean) => void
  onProblem: (problem: string | null) => void
  onClose: () => void
}) {
  const { client } = state
  const [address, setAddress] = useState('')
  const [found, setFound] = useState<{ id: string; from: string; commit: string | null; skills: FoundSkill[] } | null>(
    null,
  )
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [shown, setShown] = useState<string | null>(null)
  const [copy, setCopy] = useState(false)
  const asked = useRef(false)

  const look = async (source: { git: string } | { folder: string } | { file: string }) => {
    setBusy(true)
    onProblem(null)
    try {
      const looked = await client.request('skill.look', { id: crypto.randomUUID(), source, projectId })
      setFound(looked)
      const free = looked.skills.filter(({ taken }) => !taken)
      // One is ticked by itself; of many, the user chooses.
      setTicked(new Set(free.length === 1 ? free.map(({ name }) => name) : []))
      setShown(looked.skills[0]?.name ?? null)
    } catch (error) {
      onProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  const pick = async () => {
    const path = way === 'folder' ? await bridge?.pickFolder() : await bridge?.pickFile(['skill', 'zip'])
    if (path) void look(way === 'folder' ? { folder: path } : { file: path })
  }
  // A folder or a file is chosen at once, when the dialog opens.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when it opens
  useEffect(() => {
    if (way === 'git' || asked.current) return
    asked.current = true
    void pick()
  }, [])

  const add = async () => {
    if (!found) return
    setBusy(true)
    onProblem(null)
    try {
      await client.request('skill.add', { id: found.id, names: [...ticked], projectId, copy })
      await state.refreshSkills()
      onClose()
    } catch (error) {
      onProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  const preview = found?.skills.find(({ name }) => name === shown)
  return (
    <>
      {way === 'git' ? (
        <form
          className={styles.row}
          onSubmit={(event) => {
            event.preventDefault()
            if (address.trim()) void look({ git: address.trim() })
          }}
        >
          <input
            className={styles.input}
            placeholder="owner/repo, or the address of a repository"
            value={address}
            // biome-ignore lint/a11y/noAutofocus: the dialog opens to be filled in
            autoFocus
            onChange={(event) => setAddress(event.target.value)}
          />
          <Button type="submit" look="secondary" disabled={busy || !address.trim()}>
            {busy && !found ? 'Looking…' : 'Look'}
          </Button>
        </form>
      ) : (
        !found && (
          <div className={styles.drop}>
            <span>{way === 'folder' ? 'A folder with a SKILL.md, or folders of them' : 'A .skill or .zip file'}</span>
            <Button look="secondary" disabled={busy} onClick={() => void pick()}>
              {busy ? 'Looking…' : way === 'folder' ? 'Choose a folder…' : 'Choose a file…'}
            </Button>
          </div>
        )
      )}
      {found && (
        <>
          <p className={styles.note}>
            {found.skills.length === 1 ? '1 skill' : `${found.skills.length} skills`} in {found.from}
            {found.commit ? ` · ${found.commit.slice(0, 7)}` : ''}
          </p>
          <div className={way === 'git' ? styles.columns : undefined}>
            <div className={styles.list}>
              {found.skills.map((skill) => (
                <label
                  key={skill.name}
                  className={shown === skill.name ? styles.foundShown : styles.found}
                  htmlFor={`skill-${skill.name}`}
                  onMouseEnter={() => setShown(skill.name)}
                >
                  <CheckBox
                    id={`skill-${skill.name}`}
                    checked={ticked.has(skill.name)}
                    disabled={skill.taken}
                    label={`Add ${skill.name}`}
                    onChange={(on) =>
                      setTicked((now) => {
                        const next = new Set(now)
                        if (on) next.add(skill.name)
                        else next.delete(skill.name)
                        return next
                      })
                    }
                  />
                  <span className={styles.foundText}>
                    <span className={styles.foundName}>{skill.name}</span>
                    <span className={styles.foundDetail}>
                      {skill.taken ? 'There is a skill of this name already' : skill.description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            {way === 'git' && preview && <pre className={styles.preview}>{preview.preview}</pre>}
          </div>
          {way === 'folder' && (
            <label className={styles.keep} htmlFor="skill-keep">
              <CheckBox
                id="skill-keep"
                checked={!copy}
                label="Keep them in this folder"
                onChange={(on) => setCopy(!on)}
              />
              <span className={styles.foundText}>
                <span className={styles.foundName}>Keep them in this folder</span>
                <span className={styles.foundDetail}>
                  Vecdo links to it, so what you change there counts at once. Moving the folder breaks the link.
                </span>
              </span>
            </label>
          )}
          {forWhom}
          {way === 'git' && (
            <p className={styles.warn}>
              A skill tells agents what to do and can bring scripts. Agents run those like any command, in the data
              guard and with your permission when it matters. Add only skills you trust.
            </p>
          )}
        </>
      )}
      <div className={styles.buttons}>
        <span className={styles.space} />
        <Button look="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={busy || ticked.size === 0} onClick={() => void add()}>
          {ticked.size === 1 ? 'Add 1 skill' : `Add ${ticked.size} skills`}
        </Button>
      </div>
    </>
  )
}

/** A new skill: its name, when agents use it, and what they do then. Or an agent writes it. */
function Write({
  state,
  projectId,
  forWhom,
  busy,
  setBusy,
  onProblem,
  onAskAgent,
  onClose,
}: {
  state: EngineState
  projectId: string | undefined
  forWhom: ReactNode
  busy: boolean
  setBusy: (busy: boolean) => void
  onProblem: (problem: string | null) => void
  onAskAgent: () => void
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [body, setBody] = useState('')
  const save = async () => {
    setBusy(true)
    onProblem(null)
    try {
      await state.client.request('skill.write', { name: name.trim(), description: description.trim(), body, projectId })
      await state.refreshSkills()
      onClose()
    } catch (error) {
      onProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <label className={styles.field}>
        <span className={styles.label}>Name</span>
        <input
          className={styles.input}
          placeholder="release-notes"
          value={name}
          // biome-ignore lint/a11y/noAutofocus: the dialog opens to be filled in
          autoFocus
          onChange={(event) => setName(event.target.value.toLowerCase().replace(/\s+/g, '-'))}
        />
      </label>
      <label className={styles.field}>
        <span className={styles.label}>When agents use it</span>
        <input
          className={styles.inputText}
          placeholder="Write the release notes of a version, when asked for release notes or a changelog."
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <label className={styles.field}>
        <span className={styles.label}>What to do</span>
        <textarea
          className={styles.area}
          placeholder={'## Steps\n1. …'}
          rows={9}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
      </label>
      {forWhom}
      <div className={styles.buttons}>
        <Button look="ghost" disabled={busy} onClick={onAskAgent}>
          Ask an agent to write it instead
        </Button>
        <span className={styles.space} />
        <Button look="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={busy || !name.trim() || !description.trim()} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save skill'}
        </Button>
      </div>
    </>
  )
}
