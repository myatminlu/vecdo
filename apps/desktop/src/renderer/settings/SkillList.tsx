import type { Skill } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import iconChat from '../assets/icon-chat.svg'
import iconChevronDown from '../assets/icon-chevron-down-14.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconFolder from '../assets/icon-folder-14.svg'
import iconNext from '../assets/icon-next.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconSearch from '../assets/icon-search-14.svg'
import iconSquarePen from '../assets/icon-square-pen.svg'
import { bridge } from '../engine.ts'
import { Menu } from '../parts/Menu.tsx'
import { Button, Icon, Toggle } from '../parts/parts.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { REVEAL_LABEL } from '../task/places.tsx'
import { AddSkill, type AddWay } from './AddSkill.tsx'
import { findSkill, skillFits, skillGroups, skillSource } from './plan.ts'
import styles from './SkillList.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** How many of the user's skills show before "Show all". Some people have many. */
const FEW = 8

/** What an agent is asked when the user wants one to write a skill, as the owner chose on 2026-12-10 (8A). */
export const ASK_AN_AGENT =
  'Use the skill skill-creator to write a new skill that … Write it in a folder of this workspace, then add it with add_skill of vecdo.'

/**
 * The skills of Skills and MCP, as the owner chose on 2026-12-10 (5A–8A): in groups, each with where it came from and
 * a switch, all of them, and a search. "Add skill" adds from GitHub or git, a folder, a .skill or .zip file, writes one,
 * or asks an agent to write one. A skill opens to its SKILL.md, its files, an update and removing it.
 */
export function SkillList({
  state,
  data,
  projectSkills,
  onAskAgent,
  openName = null,
}: {
  state: EngineState
  data: EngineData
  projectSkills: { project: string; skill: Skill }[]
  /** Starts a new conversation with these words, which ask an agent to write a skill. */
  onAskAgent: (text: string) => void
  /** A skill to open and show, like one that an agent used, by its name. */
  openName?: string | null
}) {
  const { client } = state
  const [words, setWords] = useState('')
  const [all, setAll] = useState(false)
  const [opened, setOpened] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [adding, setAdding] = useState<AddWay | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const anchor = useRef<HTMLButtonElement>(null)
  const off = data.settings?.skillsOff ?? []

  const skills = [...(data.skills ?? []).map((skill) => ({ project: null as string | null, skill })), ...projectSkills]
  // Once for each skill that is asked for, when the list has it: opened, with all of the user's shown, and in view.
  const shownFor = useRef<string | null>(null)
  const wanted = openName ? findSkill(skills, openName) : null
  useEffect(() => {
    if (!wanted || shownFor.current === wanted.path) return
    shownFor.current = wanted.path
    setWords('')
    setAll(true)
    setOpened(wanted.path)
    requestAnimationFrame(() =>
      document.querySelector(`[data-skill="${CSS.escape(wanted.path)}"]`)?.scrollIntoView({ block: 'center' }),
    )
  }, [wanted])
  const groups = skillGroups(skills.filter(({ skill }) => skillFits(skill, words)))
  const count = skills.length
  const turn = (name: string, on: boolean) => {
    const others = off.filter((other) => other !== name)
    client
      .request('settings.set', { skillsOff: on ? others : [...others, name] })
      .catch((error: unknown) => setProblem(messageOf(error)))
  }
  const way = (key: AddWay, name: string, icon: string) => ({
    key,
    name,
    icon,
    onPick: () => {
      setMenu(false)
      setAdding(key)
    },
  })

  return (
    <>
      <div className={styles.heading}>
        <span className={styles.headingTitle}>Skills</span>
        <span className={styles.headingNote}>{count}</span>
        <label className={styles.search}>
          <Icon src={iconSearch} size={14} />
          <input
            className={styles.searchInput}
            placeholder="Search skills"
            value={words}
            onChange={(event) => setWords(event.target.value)}
          />
        </label>
        <Button ref={anchor} look="secondary" onClick={() => setMenu(!menu)}>
          <span className={styles.withIcon}>
            <Icon src={iconPlus} size={14} />
            Add skill
          </span>
        </Button>
        {menu && (
          <Menu
            anchor={anchor}
            align="right"
            width={280}
            onClose={() => setMenu(false)}
            sections={[
              {
                key: 'add',
                searched: false,
                rows: [
                  way('git', 'From GitHub or git…', iconRepository),
                  way('folder', 'From a folder…', iconFolder),
                  way('file', 'From a .skill or .zip file…', iconFile),
                ],
              },
              {
                key: 'write',
                searched: false,
                rows: [
                  way('write', 'Write a new skill…', iconSquarePen),
                  {
                    key: 'agent',
                    name: 'Ask an agent to write one…',
                    icon: iconChat,
                    onPick: () => {
                      setMenu(false)
                      onAskAgent(ASK_AN_AGENT)
                    },
                  },
                ],
              },
            ]}
          />
        )}
      </div>
      <section className={styles.list} aria-label="Skills">
        {data.skills === null && <p className={styles.empty}>Looking for skills…</p>}
        {data.skills !== null && groups.length === 0 && (
          <p className={styles.empty}>
            {words.trim()
              ? `No skill has "${words.trim()}".`
              : 'No skills yet. Add one, or put a folder with a SKILL.md in ~/.agents/skills.'}
          </p>
        )}
        {groups.map((group) => {
          const many = group.key === 'user' && !all && !words.trim() && group.skills.length > FEW
          return (
            <div key={group.key} className={styles.group}>
              <div className={styles.groupHead}>
                <span>{group.title}</span>
                {group.note && (
                  <span className={/^[~./]/.test(group.note) ? styles.groupPath : styles.groupNote}>{group.note}</span>
                )}
              </div>
              {(many ? group.skills.slice(0, FEW) : group.skills).map((skill) => (
                <SkillRow
                  key={skill.path}
                  state={state}
                  skill={skill}
                  on={!off.includes(skill.name)}
                  open={opened === skill.path}
                  onToggle={() => setOpened(opened === skill.path ? null : skill.path)}
                  onTurn={(on) => turn(skill.name, on)}
                  onProblem={setProblem}
                />
              ))}
              {many && (
                <button type="button" className={styles.more} onClick={() => setAll(true)}>
                  Show all {group.skills.length} of yours
                </button>
              )}
            </div>
          )
        })}
      </section>
      {problem && <p className={styles.problem}>{problem}</p>}
      {adding && (
        <AddSkill
          state={state}
          projects={data.projects}
          way={adding}
          onAskAgent={() => {
            setAdding(null)
            onAskAgent(ASK_AN_AGENT)
          }}
          onClose={() => setAdding(null)}
        />
      )}
    </>
  )
}

/** One skill: its name, where it came from and what it is for, and its switch. Opened, its SKILL.md and what can be done. */
function SkillRow({
  state,
  skill,
  on,
  open,
  onToggle,
  onTurn,
  onProblem,
}: {
  state: EngineState
  skill: Skill
  on: boolean
  open: boolean
  onToggle: () => void
  onTurn: (on: boolean) => void
  onProblem: (problem: string | null) => void
}) {
  const source = skillSource(skill)
  return (
    <div className={open ? styles.skillOpen : styles.skill} data-skill={skill.path}>
      <div className={styles.skillHead}>
        <button type="button" className={styles.skillText} aria-expanded={open} onClick={onToggle}>
          <span className={styles.skillName}>{skill.name}</span>
          <span className={styles.skillDetail}>{[source, skill.description].filter(Boolean).join(' · ')}</span>
        </button>
        <Toggle on={on} label={`Give agents ${skill.name}`} onChange={onTurn} />
        <button type="button" className={styles.opener} aria-label={open ? 'Close' : 'Open'} onClick={onToggle}>
          <Icon src={open ? iconChevronDown : iconNext} size={14} />
        </button>
      </div>
      {open && <SkillDetails state={state} skill={skill} onProblem={onProblem} />}
    </div>
  )
}

/** Where an opened skill came from, its version, its files and its SKILL.md, and what can be done with it. */
function SkillDetails({
  state,
  skill,
  onProblem,
}: {
  state: EngineState
  skill: Skill
  onProblem: (problem: string | null) => void
}) {
  const { client } = state
  const [read, setRead] = useState<{ text: string; files: string[] } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [sure, setSure] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    client.request('skill.read', { path: skill.path }).then(
      (found) => !gone && setRead(found),
      () => !gone && setRead({ text: '', files: [] }),
    )
    return () => {
      gone = true
    }
  }, [client, skill.path])
  const act = async (name: string, work: () => Promise<unknown>) => {
    setBusy(name)
    onProblem(null)
    try {
      await work()
    } catch (error) {
      onProblem(messageOf(error))
    } finally {
      setBusy(null)
    }
  }
  const origin = skill.origin
  const own = skill.scope === 'user' || skill.scope === 'project'
  const body = read?.text.replace(/^---[\s\S]*?\n---\n?/, '').trim() ?? ''
  return (
    <div className={styles.details}>
      <div className={styles.fact}>
        <span className={styles.factName}>From</span>
        <span className={styles.factValue}>
          {origin?.kind === 'git'
            ? [origin.from, origin.path, origin.by === 'npx' ? 'added with npx skills' : 'added in Vecdo']
                .filter(Boolean)
                .join(' · ')
            : (skillSource(skill) ?? skill.path)}
        </span>
      </div>
      {origin?.kind === 'git' && (
        <div className={styles.fact}>
          <span className={styles.factName}>Version</span>
          <span className={styles.factValue}>{said ?? origin.commit?.slice(0, 7) ?? 'Unknown'}</span>
          <Button
            look="secondary"
            disabled={busy !== null}
            onClick={() =>
              void act('update', async () => {
                const { updated } = await client.request('skill.update', { path: skill.path })
                setSaid(updated ? 'Updated to the newest version' : 'Up to date')
                if (updated) await state.refreshSkills()
              })
            }
          >
            {busy === 'update' ? 'Looking…' : 'Update'}
          </Button>
        </div>
      )}
      <div className={styles.fact}>
        <span className={styles.factName}>Files</span>
        <span className={styles.factCode}>{read ? read.files.join(' · ') || 'SKILL.md' : '…'}</span>
      </div>
      {body && <pre className={styles.preview}>{body.slice(0, 3_000)}</pre>}
      <div className={styles.buttons}>
        {bridge && (
          <Button look="secondary" onClick={() => void bridge?.reveal(skill.path)}>
            {REVEAL_LABEL}
          </Button>
        )}
        <span className={styles.space} />
        {own && (
          <button
            type="button"
            className={styles.remove}
            disabled={busy !== null}
            onClick={() => {
              if (!sure) return setSure(true)
              void act('remove', async () => {
                await client.request('skill.remove', { path: skill.path })
                await state.refreshSkills()
              })
            }}
          >
            {sure ? 'Remove: are you sure?' : 'Remove skill'}
          </button>
        )}
      </div>
    </div>
  )
}
