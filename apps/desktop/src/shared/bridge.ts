import type { BrowserCommand, BrowserReply } from '@vecdo/protocol'
import type { ThemeChoice } from './appearance.ts'
import type { Bounds, BrowserAction, BrowserState, PressedKey } from './browser.ts'
import type { ImportedSite, ImportProfile, ImportResult, ImportSite } from './cookies.ts'
import type { DeviceBridge } from './device.ts'
import type { IdeaKey } from './idea-key.ts'

/**
 * The sign-ins of the user's own browsers, brought into the browser of Vecdo site by site. On a Mac for now; elsewhere
 * `available` is false.
 */
export interface ImportBridge {
  available: boolean
  /** The profiles of Chrome, Brave, Edge, Arc, Vivaldi and Chromium on this computer. */
  profiles(): Promise<ImportProfile[]>
  /** The sites of a profile, with how many cookies each has. No value is read yet. */
  sites(profile: string): Promise<ImportSite[]>
  /** Brings in the cookies of `sites`, after macOS has asked the user for the key of the browser. */
  run(profile: string, sites: string[]): Promise<ImportResult>
  /** The sites that came in so far. */
  imported(): Promise<ImportedSite[]>
  /** Takes the cookies of a site out of the browser of Vecdo. */
  remove(site: string): Promise<void>
}

import type { Note, NoteResponse } from './notes.ts'
import type { RestartWhen, UpdateStatus } from './updates.ts'
import type { VoiceBridge } from './voice.ts'

/**
 * The browser of the panel: a page for each task, which the app shows over the window where the window says. `tab` names
 * the page, like the id of its task.
 */
export interface BrowserBridge {
  /** Loads an address, a whole one with http or https, into the page of `tab`, which is made first. */
  go(tab: string, url: string): void
  act(tab: string, action: BrowserAction): void
  /** Gives the keys to the page of `tab` while it is shown, for what the user opened there. No page takes them itself. */
  focus(tab: string): void
  /** Shows the page of `tab` at `bounds`, in the pixels of the window's page, and hides the others. `null` hides all. */
  place(tab: string | null, bounds: Bounds | null): void
  /** What the page of `tab` shows now, `null` when it has none yet. */
  state(tab: string): Promise<BrowserState | null>
  /** A picture of the page of `tab`, the bytes of a JPEG, to stand in for it while a menu covers it. */
  still(tab: string): Promise<Uint8Array<ArrayBuffer> | null>
  /** Opens what the page of `tab` shows in the browser of the user. */
  openOutside(tab: string): void
  close(tab: string): void
  /** Closes every page but those of `tabs`, like those of tasks that are gone. */
  keep(tabs: string[]): void
  /** In which pages agents work now, or wait for an answer: none of them rests meanwhile. */
  atWork(tabs: string[]): void
  /** Forgets the cookies, sign-ins and caches of every site in the browser. */
  clear(): Promise<void>
  /** Does what an agent asked in the page of `tab`, which is made first when it opens an address. */
  run(tab: string, command: BrowserCommand): Promise<BrowserReply>
  imports: ImportBridge
  /** What a page shows, whenever it changes. Gives what stops listening. */
  onState(listener: (tab: string, state: BrowserState) => void): () => void
  /** A page opened another one in a tab of its own, like the window of a sign-in, `front` to look at now. */
  onOpened(listener: (opener: string, tab: string, front: boolean) => void): () => void
  /** A page closed itself, like the window of a sign-in that is done. */
  onClosed(listener: (tab: string) => void): () => void
  /** A key of the app, like ⌘K, that was pressed while a page had the keys. */
  onKey(listener: (press: PressedKey) => void): () => void
  /** Returns focus to the main window when an Escape key pressed inside a browser page or artifact closed a Vecdo panel. */
  focusWindow(): void
  /** Reports an unused plain Escape from an embedded `vecdo-page://` artifact iframe after token verification. */
  pageEscape(token: string): void
}

/** What the window may ask the app for. Everything else goes to the engine, through packages/client. */
export interface Bridge {
  /**
   * Where the engine listens, started first when it does not run. An engine of another version, like one that still runs
   * after an update, is started again with this one, unless it runs turns: then `otherVersion` says how many, and only
   * `restart` starts it again. `notStarted`: why it did not start, in words for the user, and where its log is.
   */
  engine(
    restart?: boolean,
  ): Promise<
    { url: string; token: string } | { otherVersion: number | null } | { notStarted: { why: string; log: string } }
  >
  /** The device of this app, whose key proves that an answer comes from the user. */
  device: DeviceBridge
  /** A folder the user picks, `null` when they cancel. */
  pickFolder(): Promise<string | null>
  /** A file the user picks, of one of these extensions like "zip", `null` when they cancel. */
  pickFile(extensions: string[]): Promise<string | null>
  /** Where a new empty folder should be made, named by the user. Nothing is made yet. `null` when they cancel. */
  newFolder(): Promise<string | null>
  /** A program the user picks, like another Claude Code, `null` when they cancel. The engine checks that it runs. */
  pickProgram(title: string): Promise<string | null>
  /** Opens a page of the web in the browser. */
  open(url: string): Promise<void>
  /**
   * Opens a file of a message, given as base64, in the app of the system for it, like a spreadsheet in Excel, from a copy
   * in a folder of its own. Only documents, pictures and media, never something that runs. Says why it did not open, or
   * `null`.
   */
  openFile(name: string, data: string): Promise<string | null>
  /**
   * The name of the app that opens a file of this name on this computer, like Pages for report.docx, for its "Open in"
   * button. `null` for a kind that `openFile` refuses, because it could run something, and for one that no app opens.
   * `''` where the system does not name the app, off macOS: the button says only "Open" then.
   */
  opener(name: string): Promise<string | null>
  /**
   * Shows a file or a folder of a task in Finder, or in the file manager of Windows and Linux, selected. Only shows it,
   * never opens it. One that is gone, like a file the task deleted, shows the nearest folder that is there.
   */
  reveal(path: string): Promise<void>
  /**
   * Puts a secret of a task on the clipboard, which is cleared after a minute if it still holds exactly that secret, as
   * the owner decided on 2026-12-10.
   */
  copySecret(value: string): Promise<void>
  /** The words on the clipboard, for ⌥⌘V, which keeps them as a secret of the task. */
  clipboardText(): Promise<string>
  /**
   * Saves a copy of a file of a message, given as base64, where the user chooses. `false` when they cancel. `onlyMe`:
   * only the user may read it, like the diagnostics.
   */
  saveFile(name: string, data: string, options?: { onlyMe?: boolean }): Promise<boolean>
  /**
   * The address of a page that an agent showed, for a frame of its own, with the policy of a page, so that its scripts
   * run and it still reaches nothing outside of it.
   */
  page(html: string): Promise<string>
  /** The address of a PDF or a recording of a chat, given as base64, for the viewer of Chromium in a frame. */
  file(mediaType: string, data: string): Promise<string>
  /** Where a file or folder that the user dropped is on this computer. */
  pathOf(file: File): string
  /** Shows a notification of the system, unless the window is in front. */
  notify(note: Note): void
  /** Takes a notification away, like when what it asked was answered in the window. */
  unnotify(id: string): void
  /** The number on the icon of the app in the Dock. 0 takes it away. */
  badge(count: number): void
  /** What the user does with a notification. Gives what stops listening. */
  onNote(listener: (response: NoteResponse) => void): () => void
  /**
   * Whether the window is in front, now and whenever that changes, also while a page of the browser in it has the keys.
   * Gives what stops listening.
   */
  onFront(listener: (front: boolean) => void): () => void
  /**
   * Whether the Mac stays awake also with its lid closed, and with `on` that it should. Changing it asks for the password
   * of an administrator. `null`: this computer cannot.
   */
  lidAwake(on?: boolean): Promise<boolean | null>
  /**
   * Whether Vecdo starts with Windows, in the notification area and without its window, and with `on` that it should.
   * `null` where the app does not do that itself: elsewhere the engine does (`service.get`).
   */
  startAtLogin(on?: boolean): Promise<boolean | null>
  /** The theme the user chose, for what macOS draws itself: the menus, the dialogs and the window behind the page. */
  theme(choice: ThemeChoice): void
  /**
   * Whether Vecdo comes in front again when an app that one of its agents started, like an emulator, takes the keyboard
   * while the user types. Only macOS does this; elsewhere it says nothing.
   */
  keepKeyboard(on: boolean): void
  /** The box that keeps an idea from any app of the computer, see shared/idea-key.ts. */
  idea: {
    /** Registers the key that opens it, `null` for none. `false`: another app has it, so nothing opens the box. */
    key(key: IdeaKey): Promise<boolean>
    /** Takes the box away, and the user is back in the app they were in. Only for the window of the box. */
    hide(): void
    /** The box came, for its cursor. Gives what stops listening. */
    onOpen(listener: () => void): () => void
    /** The key was pressed again in the box, which closes it. */
    onClose(listener: () => void): () => void
  }
  browser: BrowserBridge
  /** The microphone, the key of Google AI Studio and the checker of words. */
  voice: VoiceBridge
  /** The updates of Vecdo itself. */
  updates: {
    /** Where they are. */
    status(): Promise<UpdateStatus | null>
    /** Hears every change. Gives what stops listening. */
    onStatus(listener: (status: UpdateStatus) => void): () => void
    /** Looks for a new version now, and downloads it when there is one. */
    check(): void
    /** Whether Vecdo looks for new versions by itself. */
    auto(on: boolean): void
    /**
     * Restarts into the new version that is ready, or moves the app to Applications, where it can update itself. Gives how
     * many tasks run when it does not, yet: with `ask` it then does not, with `idle` it waits until they are done.
     */
    restart(when: RestartWhen): Promise<number>
    /** Closes the note that says that Vecdo was updated, or that it was not. */
    closeNote(): void
  }
  platform: string
  /** The home folder of the user, for paths like ~/Code/shop. */
  home: string | null
}
