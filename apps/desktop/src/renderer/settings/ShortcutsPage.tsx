import { bridge } from '../engine.ts'
import { keysOf, SHORTCUTS } from '../shell/shortcuts.ts'
import page from './page.module.css'
import { FixedValue, SettingsList, SettingsRow } from './rows.tsx'

/** Keyboard shortcuts: every key of the app. They cannot be changed yet. */
export function ShortcutsPage() {
  const mac = (bridge?.platform ?? 'darwin') === 'darwin'
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Keyboard shortcuts</h1>
        <p className={page.intro}>
          They work with the keyboard of any language, like Burmese, by the place of the key.
        </p>
        <SettingsList label="Keyboard shortcuts">
          {SHORTCUTS.map(({ name, keys }) => (
            <SettingsRow key={name} name={name} control={<FixedValue>{keysOf(keys, mac)}</FixedValue>} />
          ))}
        </SettingsList>
      </div>
    </div>
  )
}
