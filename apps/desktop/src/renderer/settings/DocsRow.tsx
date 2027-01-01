import { DOCS_SETTINGS, DocsSetting } from '@vecdo/protocol'
import { useRef, useState } from 'react'
import { Menu } from '../parts/Menu.tsx'
import { Choice, SettingsRow } from './rows.tsx'

const NAME = 'Documents'

/** On the page of a project: whether its documents are brought up to date with finished work, and who is asked. */
export function DocsRow({ now, onPick }: { now: DocsSetting; onPick: (docs: DocsSetting) => void }) {
  const button = useRef<HTMLButtonElement>(null)
  const [choosing, setChoosing] = useState(false)
  const pick = (docs: DocsSetting) => {
    setChoosing(false)
    if (docs !== now) onPick(docs)
  }
  return (
    <>
      <SettingsRow
        name={NAME}
        wrap
        detail={DOCS_SETTINGS[now].means}
        control={
          <Choice
            ref={button}
            name={NAME}
            label={DOCS_SETTINGS[now].name}
            open={choosing}
            onClick={() => setChoosing(!choosing)}
          />
        }
      />
      {choosing && (
        <Menu
          anchor={button}
          align="right"
          sections={[
            {
              key: 'docs',
              searched: false,
              rows: DocsSetting.options.map((docs) => ({
                key: docs,
                name: DOCS_SETTINGS[docs].name,
                selected: docs === now,
                onPick: () => pick(docs),
              })),
            },
          ]}
          onClose={() => setChoosing(false)}
        />
      )}
    </>
  )
}
