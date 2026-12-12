import type { ThemeChoice } from '../../shared/appearance.ts'
import { TEXT_SIZES, type TextSize } from '../appearance/plan.ts'
import { setAppearance, useAppearance, useMacAsksLessMotion } from '../appearance/prefs.ts'
import { Segmented, Toggle } from '../parts/parts.tsx'
import { onMac, thisComputer } from '../where.ts'
import styles from './AppearancePage.module.css'
import page from './page.module.css'
import { SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'

const THEMES: { value: ThemeChoice; name: string; detail?: string }[] = [
  { value: 'system', name: 'System', detail: onMac ? 'Follows your Mac' : 'Follows this computer' },
  { value: 'light', name: 'Light' },
  { value: 'dark', name: 'Dark' },
]

const SIZE_NAMES: Record<TextSize, string> = { small: 'Small', default: 'Default', large: 'Large', larger: 'Larger' }

/**
 * Appearance: the theme, how large the chat is, and less motion, as the owner chose from designs: the themes as pictures
 * of the window, and the size with a sample of a chat. Each choice shows at once and stays on this computer.
 */
export function AppearancePage() {
  const prefs = useAppearance()
  const macAsksLess = useMacAsksLessMotion()
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Appearance</h1>
        <p className={page.intro}>How Vecdo looks on {thisComputer()}. A change shows at once.</p>

        <SettingsHeading title="Theme" />
        <fieldset className={styles.themes}>
          <legend className={styles.hidden}>Theme</legend>
          {THEMES.map(({ value, name, detail }) => (
            <label key={value} className={value === prefs.theme ? styles.themeChosen : styles.theme}>
              <input
                type="radio"
                className={styles.hidden}
                name="theme"
                checked={value === prefs.theme}
                onChange={() => setAppearance({ ...prefs, theme: value })}
              />
              <span className={styles.picture}>
                {value === 'system' ? (
                  <>
                    <Window theme="light" />
                    <span className={styles.darkHalf}>
                      <Window theme="dark" />
                    </span>
                  </>
                ) : (
                  <Window theme={value} />
                )}
              </span>
              <span className={styles.caption}>
                <span className={styles.radio} />
                <span className={styles.name}>{name}</span>
                {detail && <span className={styles.detail}>{detail}</span>}
              </span>
            </label>
          ))}
        </fieldset>

        <SettingsHeading title="Text" />
        <SettingsList>
          <SettingsRow
            name="Text size"
            detail="What agents say, your messages, the composer and the questions of agents."
            wrap
            control={
              <Segmented<TextSize>
                choices={TEXT_SIZES.map((size) => ({ value: size, label: SIZE_NAMES[size] }))}
                value={prefs.text}
                label="Text size"
                onChange={(text) => setAppearance({ ...prefs, text })}
              />
            }
          />
          <div className={styles.sample} aria-hidden>
            <p className={styles.sampleMessage}>Make the error on the login page clearer when the password is wrong.</p>
            <p className={styles.sampleAnswer}>
              Done. <code className={styles.sampleCode}>src/messages.ts</code> now says “The email or the password is
              not right.” After five tries, it asks to wait 15 minutes.
            </p>
          </div>
        </SettingsList>

        <SettingsHeading title="Motion" />
        <SettingsList>
          <SettingsRow
            name="Reduce motion"
            detail={
              macAsksLess
                ? `On, because ${onMac ? 'your Mac' : 'this computer'} asks every app for less motion, in Accessibility › ${onMac ? 'Display' : 'Visual effects'}.`
                : `Menus, dialogs and panels appear without moving, and the working V stands still. Also on when ${onMac ? 'your Mac' : 'this computer'} asks for less motion.`
            }
            wrap
            control={
              <Toggle
                on={prefs.lessMotion || macAsksLess}
                disabled={macAsksLess}
                label="Reduce motion"
                onChange={(lessMotion) => setAppearance({ ...prefs, lessMotion })}
              />
            }
          />
        </SettingsList>
      </div>
    </div>
  )
}

/** A small window of Vecdo in one theme: the sidebar with a selected row, a message, an answer and the composer. */
function Window({ theme }: { theme: 'light' | 'dark' }) {
  return (
    <span className={styles.window} data-theme={theme}>
      <span className={styles.lights}>
        <span />
        <span />
        <span />
      </span>
      <span className={styles.side}>
        <span className={styles.sideBrand}>
          <span className={styles.sideMark} />
          <span className={styles.sideWord} />
        </span>
        <span className={styles.sideSelected} />
        <span className={styles.sideRow} />
        <span className={styles.sideRow} />
        <span className={styles.sideRowShort} />
      </span>
      <span className={styles.panel}>
        <span className={styles.bubble} />
        <span className={styles.line} />
        <span className={styles.lineShort} />
        <span className={styles.line} />
        <span className={styles.composer}>
          <span className={styles.send} />
        </span>
      </span>
    </span>
  )
}
