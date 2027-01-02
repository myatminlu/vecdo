import { bridge } from '../engine.ts'
import { keysOf, SHORTCUTS } from '../shell/shortcuts.ts'
import { IdeaKeyRow } from './IdeaKeyRow.tsx'
import page from './page.module.css'
import { FixedValue, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'

/** Keyboard shortcuts: the one that works in every app, which the user can change, and every key of the app. */
export function ShortcutsPage() {
  const mac = (bridge?.platform ?? 'darwin') === 'darwin'
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Keyboard shortcuts</h1>
        <p className={page.intro}>
          They work with the keyboard of any language, like Burmese, by the place of the key.
        </p>
        <SettingsHeading title="In every app" />
        <SettingsList label="In every app">
          <IdeaKeyRow />
        </SettingsList>
        <SettingsHeading title="In Vecdo" />
        <SettingsList label="In Vecdo">
          {SHORTCUTS.map(({ name, keys }) => (
            <SettingsRow key={name} name={name} control={<FixedValue>{keysOf(keys, mac)}</FixedValue>} />
          ))}
        </SettingsList>
      </div>
    </div>
  )
}
