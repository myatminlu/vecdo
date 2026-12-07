import type { EngineState } from '../state/engine-state.ts'
import { NoteEditor } from './NoteEditor.tsx'
import page from './page.module.css'
import { SettingsHeading } from './rows.tsx'

/**
 * Settings / Instructions: what every agent follows, in every project and with every account, like "Always reply in
 * Burmese". The rules of one project are on its own page.
 */
export function InstructionsPage({ state }: { state: EngineState }) {
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Instructions</h1>
        <p className={page.intro}>
          What every agent follows, in every project and with every account. They are kept on this computer, not in a
          repository. The rules of one project are on its page.
        </p>
        <SettingsHeading title="How agents talk to you" />
        <NoteEditor
          client={state.client}
          name="style.md"
          label="How agents talk to you"
          placeholder="For example: Always reply in Burmese, and keep it short."
        />
        <SettingsHeading title="Rules for all projects" />
        <NoteEditor
          client={state.client}
          name="rules.md"
          label="Rules for all projects"
          placeholder="For example: Write a test for every change, and run it before you end."
        />
      </div>
    </div>
  )
}
