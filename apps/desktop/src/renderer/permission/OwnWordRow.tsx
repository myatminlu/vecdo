import { FULL_PERMISSION, type Project, type Settings } from '@vecdo/protocol'
import { useContext, useRef, useState } from 'react'
import { Menu } from '../parts/Menu.tsx'
import { Choice, SettingsRow } from '../settings/rows.tsx'
import { PermissionHere, TurnOn } from './FullPermission.tsx'
import { detailOf, type OwnWord, ownWordOf, saysOf, wordsFor } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Full permission in one project, on its page and in Settings › When to ask: as in Settings, on or off. Turning it on
 * tells the risk first, unless it is on already because the settings say so.
 */
export function OwnWordRow({
  settings,
  project,
  name = FULL_PERMISSION,
}: {
  settings: Settings
  project: Project
  /** The name of the project, where rows of several stand under each other. */
  name?: string
}) {
  const here = useContext(PermissionHere)
  const button = useRef<HTMLButtonElement>(null)
  const [choosing, setChoosing] = useState(false)
  /** The choice that turns it on, which waits until the user has read the risk. */
  const [turning, setTurning] = useState<OwnWord | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const now = ownWordOf(project)
  const words = wordsFor(settings, project)
  const isOn = (word: OwnWord) => saysOf(word) ?? settings.fullPermission === true
  const change = async (word: OwnWord) => {
    setProblem(null)
    await here?.change(project.id, saysOf(word))
  }
  /** The keys go on at the button, also after the question that a choice asks first. */
  const closeMenu = () => {
    button.current?.focus()
    setChoosing(false)
  }
  const pick = (word: OwnWord) => {
    if (word === now) return
    if (isOn(word) && !isOn(now)) setTurning(word)
    else change(word).catch((error: unknown) => setProblem(messageOf(error)))
  }
  return (
    <>
      <SettingsRow
        name={name}
        wrap
        detail={problem ?? detailOf(settings, project)}
        control={
          <Choice
            ref={button}
            name={name}
            label={words.find(({ word }) => word === now)?.label ?? ''}
            open={choosing}
            onClick={() => setChoosing(!choosing)}
          />
        }
      />
      {choosing && (
        <Menu
          anchor={button}
          align="right"
          width={260}
          sections={[
            {
              key: 'words',
              searched: false,
              rows: words.map(({ word, label }) => ({
                key: word,
                name: label,
                selected: word === now,
                onPick: () => pick(word),
              })),
            },
          ]}
          onClose={closeMenu}
        />
      )}
      {turning && (
        <TurnOn
          title={`Let agents of ${project.name} work without asking you?`}
          settings={settings}
          projects={[]}
          only={project}
          cancel="Cancel"
          onConfirm={() => change(turning)}
          onClose={() => setTurning(null)}
        />
      )}
    </>
  )
}
