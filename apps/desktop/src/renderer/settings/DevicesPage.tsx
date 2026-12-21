import type { EngineClient } from '@vecdo/client'
import type { Device } from '@vecdo/protocol'
import { useState } from 'react'
import { type DeviceAction, deviceRows, sendAction } from '../devices/plan.ts'
import { Button } from '../parts/parts.tsx'
import { onMac } from '../where.ts'
import styles from './DevicesPage.module.css'
import page from './page.module.css'
import { SettingsList, SettingsRow } from './rows.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Settings › Devices: what proves that an answer comes from the user. This app with its key, `vecdo` in a terminal, and
 * the other apps: those of the user, and those that wait until the user says so. Only an app that is accepted changes
 * anything here, so the buttons of every other one are off.
 */
export function DevicesPage({
  client,
  devices,
  mac = onMac,
  onChanged,
}: {
  client: Pick<EngineClient, 'level' | 'device' | 'request'>
  devices: Device[]
  mac?: boolean
  /** After a button did its work: the list is asked again, for a connection that is not told of its changes. */
  onChanged?: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const may = client.level === 'app'
  const run = (key: string, action: DeviceAction) => {
    setBusy(key)
    setProblem(null)
    sendAction(client, action)
      .then(
        () => onChanged?.(),
        (error: unknown) => setProblem(messageOf(error)),
      )
      .finally(() => setBusy(null))
  }

  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Devices</h1>
        <p className={page.intro}>What proves that an answer comes from you.</p>
        {problem && <p className={page.problem}>{problem}</p>}
        <div className={page.gap} />
        <SettingsList label="Devices">
          {deviceRows(devices, client.device?.id ?? null, { mac }).map((row) => (
            <SettingsRow
              key={row.key}
              name={row.name}
              marks={
                row.chips.length > 0
                  ? row.chips.map(({ text, warn }) => (
                      <span key={text} className={warn ? styles.chipWarn : styles.chip}>
                        {text}
                      </span>
                    ))
                  : undefined
              }
              detail={row.detail}
              wrap
              control={
                <span className={page.rowActions}>
                  {row.actions.map((action) => (
                    <Button
                      key={action.label}
                      look={action.look}
                      disabled={!may || busy !== null}
                      onClick={() => run(`${row.key} ${action.label}`, action)}
                    >
                      {busy === `${row.key} ${action.label}` ? `${action.label}…` : action.label}
                    </Button>
                  ))}
                </span>
              }
            />
          ))}
        </SettingsList>
        <p className={page.note}>A phone is added here later, from this app.</p>
      </div>
    </div>
  )
}
