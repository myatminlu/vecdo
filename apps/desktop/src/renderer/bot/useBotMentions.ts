import type { EngineClient } from '@vecdo/client'
import { BOT_DEFAULTS, type Skill } from '@vecdo/protocol'
import { useEffect, useMemo, useState } from 'react'
import type { Mentions } from '../composer/useMentions.ts'
import { bridge } from '../engine.ts'
import type { EngineData } from '../state/engine-state.ts'
import { botRows, chipOfRef, firstProject } from './mentions.ts'

/** "@" and "/" of a message to Vecdo Bot, from what the window has already, so that the list never lags the keys. */
export function useBotMentions(
  client: EngineClient,
  data: EngineData,
  text: string,
): Mentions & Required<Pick<Mentions, 'now' | 'find'>> {
  const project = firstProject(text)
  /** The skills with those of the repository of the project that the message names. */
  const [own, setOwn] = useState<{ project: string; skills: Skill[] } | null>(null)
  useEffect(() => {
    if (!project) return
    let gone = false
    client.request('skill.list', { projectId: project }).then(
      (skills) => {
        if (!gone && skills) setOwn({ project, skills })
      },
      () => {}, // the others are still offered
    )
    return () => {
      gone = true
    }
  }, [client, project])
  const { accounts, projects, workspaces, chats, bot, settings, skills } = data
  return useMemo(() => {
    const rows = { accounts, projects, workspaces, chats, bot, home: bridge?.home ?? null }
    const rules = settings?.vecdoBot ?? BOT_DEFAULTS
    const all = (own && own.project === project ? own.skills : skills) ?? []
    const now: Required<Mentions>['now'] = (typed) =>
      botRows(rows, rules, { all, off: settings?.skillsOff ?? [], project }, typed)
    return { spaces: true, now, rows: async (typed) => now(typed), find: (ref) => chipOfRef(ref, rows, all) }
  }, [accounts, projects, workspaces, chats, bot, settings, skills, own, project])
}
