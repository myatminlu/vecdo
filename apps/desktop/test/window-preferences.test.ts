import { expect, test } from 'vitest'
import { windowPreferences } from '../src/main/window-preferences.ts'

test('the page of the window is closed off from the computer, and no page in a frame of it takes the keys by itself', () => {
  expect(windowPreferences('/app/preload.cjs')).toMatchObject({
    ...{ preload: '/app/preload.cjs', sandbox: true, contextIsolation: true, nodeIntegration: false },
    // What it does is tried in Electron itself, by scripts/browser-test.mjs.
    enableBlinkFeatures: 'BlockingFocusWithoutUserActivation',
  })
})
