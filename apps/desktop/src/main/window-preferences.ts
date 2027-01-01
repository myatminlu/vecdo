import type { WebPreferences } from 'electron'

/** How the page of the app runs in its window. `preload`: what gives it the few things of the app that it may use. */
export const windowPreferences = (preload: string): WebPreferences => ({
  preload,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  // The viewer of PDFs of Chromium, for the PDFs of a chat.
  plugins: true,
  // A page of an agent in a frame of the chat or the panel gets the keys once the user presses in it. Without this its
  // script takes them from the message box, in the middle of a word. It holds only a frame with `sandbox` whose page has
  // an address of its own, like those of `PAGE_SCHEME`, as `pnpm --filter @vecdo/desktop browser-test` shows.
  enableBlinkFeatures: 'BlockingFocusWithoutUserActivation',
})
