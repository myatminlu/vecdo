import type { NoteKind, NotePrefs } from '../notify/plan.ts'
import { setNotePrefs, useNotePrefs } from '../notify/prefs.ts'
import { Toggle } from '../parts/parts.tsx'
import { onMac } from '../where.ts'
import page from './page.module.css'
import { SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'

const KINDS: { kind: NoteKind; name: string; detail: string }[] = [
  { kind: 'needs', name: 'A task needs me', detail: 'A question, a permission or money. With a sound.' },
  { kind: 'done', name: 'A task is done', detail: 'With the first line of what the agent said.' },
  {
    kind: 'failed',
    name: 'A task stops with a problem',
    detail: 'Like when every account has reached its limit, or an automation could not start and was turned off.',
  },
  {
    kind: 'decided',
    name: 'Vecdo answers for me',
    detail: 'When a question waited longer than you allowed in When to ask, or when something is set aside for you.',
  },
  {
    kind: 'budget',
    name: 'A key nears its monthly budget',
    detail: 'Once at 80%, and once when it is used up and its tasks have stopped. With a sound.',
  },
  {
    kind: 'switched',
    name: 'A task goes on with another account',
    detail: 'At a limit, when that is turned on in General.',
  },
  {
    kind: 'bot',
    name: 'Vecdo Bot sums up the day, or stops itself',
    detail: 'Once a day while everything is handed to it, instead of each thing by itself. A stop comes with a sound.',
  },
]

const HOW: { key: Exclude<keyof NotePrefs, 'kinds'>; name: string; detail: string }[] = [
  {
    key: 'answers',
    name: 'Answer in the notification',
    detail:
      'Questions, and permissions to push, merge, deploy or publish. Deleting, passwords and money only in Vecdo.',
  },
  { key: 'sound', name: 'Sound', detail: 'For what needs you, and for money.' },
  {
    key: 'badge',
    ...(onMac
      ? { name: 'Number on the Dock icon', detail: 'How many decisions wait for you.' }
      : { name: 'Mark on the icon of the app', detail: 'While decisions wait for you.' }),
  },
]

/** Notifications: what Vecdo tells while it is in the background. The choices stay on this computer. */
export function NotificationsPage() {
  const prefs = useNotePrefs()
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Notifications</h1>
        <p className={page.intro}>
          Vecdo tells you only while it is in the background, and follows{' '}
          {onMac ? 'Focus on your Mac' : 'Do not disturb of this computer'}. Closing its window keeps it running;{' '}
          {onMac ? '⌘Q' : 'Ctrl+Q'} ends it.
        </p>
        <SettingsHeading title="Tell me when" />
        <SettingsList>
          {KINDS.map(({ kind, name, detail }) => (
            <SettingsRow
              key={kind}
              name={name}
              detail={detail}
              control={
                <Toggle
                  on={prefs.kinds[kind]}
                  label={name}
                  onChange={(on) => setNotePrefs({ ...prefs, kinds: { ...prefs.kinds, [kind]: on } })}
                />
              }
            />
          ))}
        </SettingsList>
        <SettingsHeading title="How" />
        <SettingsList>
          {HOW.map(({ key, name, detail }) => (
            <SettingsRow
              key={key}
              name={name}
              detail={detail}
              control={<Toggle on={prefs[key]} label={name} onChange={(on) => setNotePrefs({ ...prefs, [key]: on })} />}
            />
          ))}
        </SettingsList>
      </div>
    </div>
  )
}
