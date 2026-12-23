import { app, type BrowserWindow, ipcMain, Menu, systemPreferences } from 'electron'
import { englishOf, writingMenu } from './writing-menu.ts'

// English words that are not right, in the boxes where the user writes: underlined by the checker of the system, without
// any AI, and changed only by the user, who clicks one with the right button and chooses, as the owner decided on
// 2026-12-23. Words of other languages, like Burmese ones, stay as they are.

/**
 * Says that the words are English. macOS would guess the language of each text, and so finds nothing in a short line or in
 * English between Burmese words, as tried on 2026-12-23. This counts for Vecdo alone and only while it runs. What the user
 * chose in the settings of macOS goes before it.
 */
function checkEnglish(): void {
  systemPreferences.registerDefaults({
    NSSpellCheckerAutomaticallyIdentifiesLanguages: false,
    NSPreferredSpellServerLanguage: englishOf(app.getPreferredSystemLanguages()),
  })
}

/** Checks the words that the user writes in a window, and gives its boxes the menu of the right button. */
export function offerSpelling(window: BrowserWindow): void {
  const { webContents } = window
  if (process.platform !== 'darwin') webContents.session.setSpellCheckerLanguages(['en-US'])
  webContents.on('context-menu', (_, clicked) => {
    const items = writingMenu(clicked, {
      replace: (word) => webContents.replaceMisspelling(word),
      learn: (word) => void webContents.session.addWordToSpellCheckerDictionary(word),
    })
    if (items.length > 0) Menu.buildFromTemplate(items).popup({ window })
  })
}

/**
 * Whether words are underlined. The window keeps the choice and sends it each time it starts, so nothing is stored here.
 * To call before the first window is made: with it the checker of macOS begins, and takes no other language after that.
 */
export function serveSpelling(): void {
  if (process.platform === 'darwin') checkEnglish()
  ipcMain.on('vecdo:spelling', (event, on: unknown) => {
    if (typeof on === 'boolean') event.sender.session.setSpellCheckerEnabled(on)
  })
}
