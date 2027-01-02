import type { Project } from '@vecdo/protocol'
import { useState } from 'react'
import { Logo } from '../appearance/Brand.tsx'
import iconAgents from '../assets/icon-agents.svg'
import iconAppearance from '../assets/icon-appearance.svg'
import iconArrowLeft from '../assets/icon-arrow-left.svg'
import iconBell from '../assets/icon-bell.svg'
import iconBot from '../assets/icon-bot.svg'
import iconChart from '../assets/icon-chart.svg'
import iconChat from '../assets/icon-chat.svg'
import iconDecider from '../assets/icon-decider.svg'
import iconKey from '../assets/icon-key-18.svg'
import iconKeyboard from '../assets/icon-keyboard.svg'
import iconMic from '../assets/icon-mic.svg'
import iconModels from '../assets/icon-models.svg'
import iconPanelLeft from '../assets/icon-panel-left.svg'
import iconSearch from '../assets/icon-search-14.svg'
import iconSettings from '../assets/icon-settings.svg'
import iconShield from '../assets/icon-shield-16.svg'
import iconSkills from '../assets/icon-skills.svg'
import iconStorage from '../assets/icon-storage.svg'
import iconYou from '../assets/icon-you.svg'
import { Icon, projectIcon } from '../parts/parts.tsx'
import shell from '../shell/Sidebar.module.css'
import type { SettingsPage } from './plan.ts'
import styles from './SettingsSidebar.module.css'

const LATER = 'Comes later'

interface Item {
  key: string
  name: string
  icon: string
  /** `null`: the page comes later. */
  page: SettingsPage | null
}

const GROUPS: { title: string; items: Item[] }[] = [
  {
    title: 'Vecdo',
    items: [
      { key: 'general', name: 'General', icon: iconSettings, page: 'general' },
      { key: 'appearance', name: 'Appearance', icon: iconAppearance, page: 'appearance' },
      { key: 'keys', name: 'Keyboard shortcuts', icon: iconKeyboard, page: 'shortcuts' },
      { key: 'notifications', name: 'Notifications', icon: iconBell, page: 'notifications' },
      { key: 'voice', name: 'Voice and spelling', icon: iconMic, page: 'voice' },
      { key: 'storage', name: 'Storage', icon: iconStorage, page: 'storage' },
      { key: 'usage', name: 'Usage', icon: iconChart, page: 'usage' },
    ],
  },
  {
    title: 'Accounts and tools',
    items: [
      { key: 'agents', name: 'Accounts', icon: iconAgents, page: 'agents' },
      { key: 'instructions', name: 'Instructions', icon: iconChat, page: 'instructions' },
      { key: 'about', name: 'About you', icon: iconYou, page: 'about' },
      { key: 'models', name: 'Default models', icon: iconModels, page: 'models' },
      { key: 'bot', name: 'Vecdo Bot', icon: iconBot, page: 'bot' },
      { key: 'decider', name: 'Decider', icon: iconDecider, page: 'decider' },
      { key: 'skills', name: 'MCP and skills', icon: iconSkills, page: 'skills' },
      { key: 'when', name: 'When to ask', icon: iconShield, page: 'when' },
      { key: 'devices', name: 'Devices', icon: iconKey, page: 'devices' },
    ],
  },
]

/** Sidebar / Settings: back to the tasks, a search, and the pages of Settings. */
export function SettingsSidebar({
  page,
  projects,
  macOS,
  onPage,
  onBack,
}: {
  page: SettingsPage
  projects: Project[]
  macOS: boolean
  onPage: (page: SettingsPage) => void
  onBack: () => void
}) {
  const [words, setWords] = useState('')
  const wanted = words.trim().toLowerCase()
  const fits = (name: string) => !wanted || name.toLowerCase().includes(wanted)
  const groups = [
    ...GROUPS,
    {
      title: 'Projects',
      items: projects.map((project) => ({
        key: project.id,
        name: project.name,
        icon: projectIcon(project),
        page: `project:${project.id}` as const,
      })),
    },
  ]
    .map((group) => ({ ...group, items: group.items.filter((item) => fits(item.name)) }))
    .filter((group) => group.items.length > 0)

  return (
    <nav className={styles.sidebar} aria-label="Settings">
      <div className={shell.windowBar}>
        {macOS && <span className={shell.windowButtons} />}
        <span className={shell.space} />
        <Icon src={iconPanelLeft} />
      </div>
      <div className={shell.brand}>
        <Logo className={shell.logo} />
      </div>

      <div className={styles.backAndSearch}>
        <button type="button" className={styles.back} onClick={onBack}>
          <Icon src={iconArrowLeft} />
          <span className={styles.backText}>Back to tasks</span>
        </button>
        <label className={styles.search}>
          <Icon src={iconSearch} size={14} />
          <input
            className={styles.searchInput}
            placeholder="Search settings"
            value={words}
            onChange={(event) => setWords(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setWords('')}
          />
        </label>
      </div>

      <div className={styles.scroll}>
        {groups.length === 0 && <p className={styles.nothing}>Nothing is called like that</p>}
        {groups.map((group) => (
          <section key={group.title} className={styles.group} aria-label={group.title}>
            <p className={styles.heading}>{group.title}</p>
            {group.items.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`${shell.menuRow} ${item.page === page ? shell.selected : ''}`}
                aria-current={item.page === page ? 'page' : undefined}
                title={item.page ? undefined : LATER}
                onClick={() => item.page && onPage(item.page)}
              >
                <Icon src={item.icon} />
                <span className={shell.menuName}>{item.name}</span>
              </button>
            ))}
          </section>
        ))}
      </div>
    </nav>
  )
}
