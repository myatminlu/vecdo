import { basename } from 'node:path'
import { dataDir } from '@vecdo/engine/data-dir'
import { appKeyFile } from '@vecdo/engine/device-key'
import { openEngine } from '@vecdo/engine/launch'
import { RequestError, type VoiceKeyState } from '@vecdo/protocol'
import { app, BrowserWindow, ipcMain, powerMonitor, session, shell, systemPreferences } from 'electron'
import type { Lent, MicrophoneAccess, VoiceKey } from '../shared/voice.ts'
import { keeper, ownSigner } from './device.ts'
import { hintOf, readVoiceKey, writeVoiceKey } from './voice-key.ts'

// The voice of the user, as the owner decided on 2026-12-23: this process keeps the key of Google AI Studio, sealed for
// this app, and lends it to the engine, which alone talks to Google. The window gives a key once and never gets it back.
// Here is also who may use the microphone: the page of Vecdo itself, and nothing that it shows, like a page of an agent.

/** Beside the key of this app's device, and named after it. */
const file = () => appKeyFile(dataDir, `${basename(app.getPath('userData'))} voice`)

/** `undefined`: not looked at yet. */
let kept: string | null | undefined
let sealed = false

function key(): string | null {
  if (kept === undefined) {
    kept = readVoiceKey(file(), keeper)
    sealed = kept !== null
  }
  return kept
}

/** Tells the engine, as a request of this app. It starts the engine when it does not run. */
async function tellEngine(node: string, value: string | null, check: boolean): Promise<VoiceKeyState> {
  const client = await openEngine({ node, device: ownSigner() })
  try {
    return await client.request('voice.key', { key: value, check })
  } finally {
    client.close()
  }
}

/** Whether the engine refuses this app itself, like one that waits to be accepted as the user's (Settings › Devices). */
const isStranger = (error: unknown): error is RequestError =>
  error instanceof RequestError && error.code === 'unauthorized'

/** What macOS says of the microphone, after it asked the user the first time. Elsewhere the system asks by itself. */
async function microphone(): Promise<MicrophoneAccess> {
  if (process.platform === 'win32') {
    return systemPreferences.getMediaAccessStatus('microphone') === 'denied' ? 'denied' : 'granted'
  }
  if (process.platform !== 'darwin') return 'granted'
  const status = systemPreferences.getMediaAccessStatus('microphone')
  if (status === 'granted') return 'granted'
  if (status !== 'not-determined') return 'denied'
  return (await systemPreferences.askForMediaAccess('microphone')) ? 'granted' : 'denied'
}

const SETTINGS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  win32: 'ms-settings:privacy-microphone',
}

/**
 * `node`: the Node.js that runs the engine. `pretended`: for a picture of the window, in which Chromium hears a file
 * instead of a microphone, so that nobody is asked.
 */
export function serveVoice(node: string, pretended: boolean): void {
  ipcMain.handle('vecdo:voice-key', (): VoiceKey => {
    const own = key()
    return { hint: own && hintOf(own), sealed }
  })
  ipcMain.handle('vecdo:voice-set-key', async (_, value: unknown): Promise<VoiceKeyState> => {
    if (value === null) {
      kept = null
      sealed = writeVoiceKey(file(), null, keeper)
      // An engine that cannot be told forgets it by itself after some minutes.
      return tellEngine(node, null, false).catch((): VoiceKeyState => ({ state: 'none', why: null }))
    }
    if (typeof value !== 'string' || value.length > 1_000) throw new Error('This is not a key.')
    const given = value.trim()
    const said = await tellEngine(node, given, true).catch((error: unknown): VoiceKeyState => {
      if (isStranger(error)) return { state: 'refused', why: error.message }
      throw error
    })
    if (said.state === 'refused') return said
    kept = given
    sealed = writeVoiceKey(file(), given, keeper)
    return said
  })
  ipcMain.handle('vecdo:voice-lend-key', async (): Promise<Lent> => {
    const own = key()
    if (own === null) return 'none'
    try {
      await tellEngine(node, own, false)
      return 'lent'
    } catch (error) {
      if (isStranger(error)) return 'stranger'
      throw error
    }
  })
  ipcMain.handle('vecdo:voice-microphone', () => (pretended ? 'granted' : microphone()))
  ipcMain.on('vecdo:voice-microphone-settings', () => {
    const settings = SETTINGS[process.platform]
    if (settings) void shell.openExternal(settings)
  })
}

/**
 * What the window of Vecdo may use. Without this, Electron allows everything, also to the pages that it shows in frames,
 * like one that an agent made: with the microphone allowed for the app, such a page could listen. So only the page of
 * Vecdo itself hears, and never sees: it has no use for a camera. The rest stays as it was. And only while the user is
 * at the computer: a room that they left is not theirs to be heard.
 */
export function guardMicrophone(): void {
  const isOwn = (contents: Electron.WebContents | null) =>
    BrowserWindow.getAllWindows().some((window) => window.webContents === contents)
  session.defaultSession.setPermissionRequestHandler((contents, permission, answer, details) => {
    if (permission !== 'media') return answer(true)
    const wanted = 'mediaTypes' in details ? (details.mediaTypes ?? []) : []
    answer(isOwn(contents) && details.isMainFrame && wanted.length > 0 && wanted.every((type) => type === 'audio'))
  })
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) => {
    if (permission !== 'media') return true
    return isOwn(contents) && details.isMainFrame && details.mediaType !== 'video'
  })
  const away = () => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('vecdo:voice-away')
  }
  powerMonitor.on('lock-screen', away)
  powerMonitor.on('suspend', away)
  // Another user of this Mac took over.
  powerMonitor.on('user-did-resign-active', away)
}
