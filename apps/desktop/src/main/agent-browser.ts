import type { BrowserCommand, BrowserReply } from '@vecdo/protocol'
import type { WebContents } from 'electron'
import { opensInBrowser } from '../shared/browser.ts'
import { type Browsers, devtools } from './browser.ts'
import {
  AGENT_WORLD,
  aboutScript,
  fieldScript,
  filledScript,
  lookScript,
  pointScript,
  scrollScript,
  showsScript,
} from './page-scripts.ts'
import { type Read, readByScript, readWorld, type Send } from './read-script.ts'

// What an agent does in the page of its task, which the user sees in the panel. It acts through the DevTools protocol of
// the page, like a user would with the mouse and the keys, so that it works also while the page is hidden and the window
// does not have the focus. A hidden page that the panel never showed gets the size of a laptop's screen first.

/** How long a page may take to load before the agent gets what it shows so far. */
const LOAD_MS = 30_000
/** The widest screenshot an agent gets. */
const PICTURE_WIDTH = 1_280
/**
 * How long the picture of a screenshot may take, within the 30 seconds that the engine waits for it; the size of the page
 * before it, at most two commands of the DevTools protocol of 3 seconds, comes on top.
 */
const PICTURE_MS = 20_000

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Keys by their name, with the code of Windows that Chromium wants and the text they type. */
const KEYS: Record<string, { code: number; text?: string }> = {
  Enter: { code: 13, text: '\r' },
  Tab: { code: 9 },
  Escape: { code: 27 },
  Backspace: { code: 8 },
  Delete: { code: 46 },
  ArrowUp: { code: 38 },
  ArrowDown: { code: 40 },
  ArrowLeft: { code: 37 },
  ArrowRight: { code: 39 },
  Home: { code: 36 },
  End: { code: 35 },
  PageUp: { code: 33 },
  PageDown: { code: 34 },
  Space: { code: 32, text: ' ' },
}

/** Alt, Control, Meta and Shift, as the DevTools protocol counts them. */
const MODIFIERS: Record<string, number> = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Command: 4, Cmd: 4, Shift: 8 }

/** Until the page has loaded, or a while has passed. */
async function loaded(contents: WebContents, most = LOAD_MS): Promise<void> {
  if (!contents.isLoading()) return
  await new Promise<void>((resolve) => {
    const timer = setTimeout(done, most)
    function done() {
      clearTimeout(timer)
      contents.off('did-stop-loading', done)
      resolve()
    }
    contents.on('did-stop-loading', done)
  })
}

/** After a click or a key: what it started, like a new page or a request, has a moment to happen. */
async function settled(contents: WebContents): Promise<void> {
  await wait(350)
  await loaded(contents, 10_000)
}

const inWorld = (contents: WebContents, code: string) =>
  contents.executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code }], true)

/** What the page shows. To look is no press, for which Chromium would take a script with `true`, as above. */
const lookAt = async (contents: WebContents): Promise<string> => {
  const look = contents.executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code: lookScript() }])
  return String((await look.catch(() => '')) ?? '')
}

/** A picture of the page of a task, PNG, at most as wide as a screen, also while it is hidden. */
async function picture(browsers: Browsers, tab: string): Promise<{ mediaType: string; data: string } | null> {
  let image = await browsers.picture(tab, Date.now() + PICTURE_MS)
  if (!image) return null
  if (image.getSize().width > PICTURE_WIDTH) image = image.resize({ width: PICTURE_WIDTH })
  return { mediaType: 'image/png', data: image.toPNG().toString('base64') }
}

/** Where `pointScript` found an element, or why it cannot be clicked. */
interface Point {
  missing?: boolean
  changed?: boolean
  invisible?: boolean
  taken?: string
  x?: number
  y?: number
  name?: string
  covered?: string | null
}

const failure = (error: string): BrowserReply => ({ ok: false, error })

const GONE = 'There is no such element on the page now. Look at the page again with browser_look.'
const CHANGED =
  'Nothing was clicked: this element changed in that moment. Look at the page again with browser_look, and then click it.'
const takenBy = (other: string) =>
  `Nothing was clicked: "${other}" would get the click there, and not this element. Click that one, or close what is in the way first.`
const AGAIN =
  'Nothing was done in the page now. Nobody had used it for a long time, so it loaded again since you used it last: what was open in it, or changed by a script, is not any more, and its elements have other names.'
const CLOSED = 'The user closed the browser of this task. Open the page again with browser_open when you need it.'

/** What may press something in the page, and so open another one. */
const PRESSES: ReadonlySet<BrowserCommand['action']> = new Set(['click', 'type', 'press', 'run'])
/** What needs no page that is there: what the engine asks first, an address to open, and what the console said. */
const WITHOUT_PAGE: ReadonlySet<BrowserCommand['action']> = new Set(['where', 'open', 'logs'])
/** How long a command waits for a page that rested, which is less than the engine gives the shortest of them. */
const BACK_MS = 8_000

/**
 * Brings back a page that rested since its agent used it last (page-rest.ts), and says so in the place of an answer, once
 * it is there. Nothing else is done in it by that command: whether the agent may do it the engine judged by the page that
 * was there before, and this one may have come back as another one, like the sign-in of its site elsewhere. `null` when it
 * did not rest.
 */
async function backAgain(browsers: Browsers, tab: string): Promise<string | null> {
  browsers.wake(tab)
  const contents = browsers.existing(tab)
  if (!contents || !browsers.cameBack(tab)) return null
  const until = Date.now() + BACK_MS
  while (browsers.cameBack(tab) === 'loads' && Date.now() < until) await wait(50)
  await loaded(contents, Math.max(until - Date.now(), 0))
  if (browsers.existing(tab) !== contents) return CLOSED
  if (browsers.cameBack(tab) === 'loads') return `${AGAIN} It still loads. Try it again in a moment.`
  browsers.heard(tab)
  return `${AGAIN} ${browsers.problem(tab) ?? 'Look at it with browser_look first.'}`
}

/** Does what an agent asked in the page of `tab`, and answers with the page after it. */
export async function runForAgent(browsers: Browsers, tab: string, command: BrowserCommand): Promise<BrowserReply> {
  const again = WITHOUT_PAGE.has(command.action) ? null : await backAgain(browsers, tab)
  if (again !== null) return failure(again)
  const work = () => does(browsers, tab, command)
  return PRESSES.has(command.action) ? browsers.pressedByAgent(tab, work) : work()
}

async function does(browsers: Browsers, tab: string, command: BrowserCommand): Promise<BrowserReply> {
  const reply = async (said: string, contents: WebContents, look = true): Promise<BrowserReply> => {
    const page = look ? await lookAt(contents) : ''
    const text = [said, page].filter(Boolean).join('\n\n')
    return { ok: true, url: contents.getURL(), title: contents.getTitle(), text, picture: null }
  }
  if (command.action === 'where') {
    const contents = browsers.existing(tab)
    return { ok: true, url: contents?.getURL() ?? '', title: contents?.getTitle() ?? '', text: '', picture: null }
  }
  if (command.action === 'open') {
    if (!opensInBrowser(command.url)) return failure('Only pages of the web open: an address with http or https.')
    const contents = browsers.page(tab)
    await browsers.open(tab, command.url)
    // The user closed the browser of the task meanwhile, like its tab.
    if (browsers.existing(tab) !== contents) return failure(CLOSED)
    await wait(100)
    await loaded(contents)
    if (browsers.existing(tab) !== contents) return failure(CLOSED)
    const problem = browsers.problem(tab)
    if (problem) return failure(problem)
    await browsers.drive(tab)
    return reply('', contents)
  }
  const contents = browsers.existing(tab)
  if (!contents || contents.getURL() === '' || contents.getURL() === 'about:blank') {
    return failure('No page is open in the browser of this task. Open one with browser_open.')
  }
  await browsers.drive(tab)
  switch (command.action) {
    case 'look':
      return reply('', contents)
    case 'screenshot': {
      const shot = await picture(browsers, tab)
      // A page that stopped gives no picture however often it is asked.
      if (!shot) {
        return failure(
          browsers.problem(tab) ?? 'The browser could not take a picture of the page. Try again in a moment.',
        )
      }
      return { ok: true, url: contents.getURL(), title: contents.getTitle(), text: '', picture: shot }
    }
    case 'about': {
      const { about } = (await inWorld(contents, aboutScript(command.ref))) as { about?: string }
      return about === undefined ? failure(GONE) : reply(about, contents, false)
    }
    case 'click': {
      const find = async () => (await inWorld(contents, pointScript(command.ref, command.about))) as Point
      let point = await find()
      const tools = await devtools(contents)
      if (tools && command.about !== undefined && point.x !== undefined && point.y !== undefined) {
        // What the mouse brings up there by itself, like a card over the button, comes before the click.
        await tools.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
        await wait(50)
        point = await find()
      }
      if (point.missing) return failure(GONE)
      if (point.changed) return failure(CHANGED)
      if (point.taken !== undefined) return failure(takenBy(point.taken))
      if (point.invisible || point.x === undefined || point.y === undefined) {
        return failure(
          `${point.name ? `"${point.name}"` : 'This element'} cannot be seen on the page, so it cannot be clicked.`,
        )
      }
      const { x, y } = point
      if (tools) {
        await tools.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
        for (const type of ['mousePressed', 'mouseReleased']) {
          await tools.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
        }
      } else {
        contents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
        contents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
      }
      await settled(contents)
      const covered = point.covered ? ` It was under "${point.covered}", which got the click.` : ''
      return reply(`Clicked "${point.name ?? command.ref}".${covered}`, contents)
    }
    case 'type': {
      const field = (await inWorld(contents, fieldScript(command.ref, command.text))) as {
        missing?: boolean
        secret?: boolean
        problem?: string
        chosen?: boolean
        ready?: boolean
      }
      if (field.missing) return failure(GONE)
      if (field.secret) {
        return failure(
          'This field is for a password, a code or a card. Agents never type those: ask the user to type it themselves in the browser in the panel of Vecdo, then go on.',
        )
      }
      if (field.problem) return failure(field.problem)
      // Before the keys, because Enter may bring the next page, which has nothing of it.
      browsers.wrote(tab)
      if (field.ready) {
        const tools = await devtools(contents)
        if (command.text === '') await press(contents, tools, 'Backspace')
        else if (tools) await tools.sendCommand('Input.insertText', { text: command.text })
        else contents.insertText(command.text)
      }
      if (command.submit) await press(contents, await devtools(contents), 'Enter')
      await settled(contents)
      return reply(field.chosen ? `Chose "${command.text}".` : 'Typed it.', contents)
    }
    case 'press': {
      browsers.wrote(tab)
      const done = await press(contents, await devtools(contents), command.key)
      if (!done)
        return failure(`There is no key ${command.key}. Use a name like Enter, Escape, Tab, ArrowDown or a letter.`)
      await settled(contents)
      return reply(`Pressed ${command.key}.`, contents)
    }
    case 'scroll': {
      const done = (await inWorld(contents, scrollScript(command.ref, command.down))) as { missing?: boolean }
      if (done.missing) return failure(GONE)
      await wait(150)
      return reply('', contents)
    }
    case 'history': {
      if (command.to === 'back') {
        if (!contents.navigationHistory.canGoBack()) return failure('There is no page before this one.')
        contents.navigationHistory.goBack()
      } else if (command.to === 'forward') {
        if (!contents.navigationHistory.canGoForward()) return failure('There is no page after this one.')
        contents.navigationHistory.goForward()
      } else {
        contents.reload()
      }
      await wait(150)
      await loaded(contents)
      return reply('', contents)
    }
    case 'logs': {
      const lines = browsers.logs(tab)
      const said = lines.length === 0 ? 'The console said nothing, and no request failed.' : lines.join('\n')
      return reply(said, contents, false)
    }
    case 'run': {
      const filled = (after: boolean) => inWorld(contents, filledScript(after)).catch(() => {})
      await filled(false)
      try {
        const result: unknown = await contents.executeJavaScript(command.script, true)
        const json = result === undefined ? 'undefined' : JSON.stringify(result, null, 2)
        const text = (json ?? String(result)).slice(0, 20_000)
        return reply(text, contents, false)
      } catch (error) {
        return failure(`The script failed: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        // Nobody waits for it: a script that went to another page took this one with it.
        void filled(true)
      }
    }
    case 'read': {
      const read = await readFor(contents, command.script)
      return read.ok ? reply(read.text.slice(0, 20_000), contents, false) : failure(read.text)
    }
    case 'wait': {
      const until = Date.now() + command.seconds * 1000
      if (command.text === null) {
        await wait(command.seconds * 1000)
        return reply('', contents)
      }
      while (Date.now() < until) {
        if (await inWorld(contents, showsScript(command.text)).catch(() => false)) {
          return reply(`The page shows "${command.text}".`, contents)
        }
        await wait(250)
      }
      return failure(`The page did not show "${command.text}" within ${command.seconds} seconds.`)
    }
  }
}

/** A script that only reads, on a site that the user did not allow themselves. */
async function readFor(contents: WebContents, script: string): Promise<Read> {
  const tools = await devtools(contents)
  if (!tools) return { ok: false, text: 'No script can read the page now. Read it with browser_look.' }
  const send: Send = (method, params) => tools.sendCommand(method, params)
  try {
    return await readByScript(send, script, await readWorld(send))
  } catch (error) {
    return { ok: false, text: `The script failed: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** Presses a key, like Enter or Shift+Tab, on what has the focus in the page. `false` for a key without a name. */
async function press(contents: WebContents, tools: WebContents['debugger'] | null, written: string): Promise<boolean> {
  const parts = written.split('+')
  const name = parts.pop() ?? ''
  let modifiers = 0
  for (const part of parts) {
    const bit = MODIFIERS[part]
    if (bit === undefined) return false
    modifiers |= bit
  }
  const named = KEYS[name] ?? (name === ' ' ? KEYS.Space : undefined)
  const letter = !named && [...name].length === 1 ? name : null
  if (!named && !letter) return false
  const key = named ? (name === ' ' ? ' ' : name) : (letter as string)
  const code = named ? named.code : (letter as string).toUpperCase().charCodeAt(0)
  const text = modifiers & ~8 ? undefined : named ? named.text : (letter as string)
  if (!tools) {
    const keyCode = named ? (name === 'Space' ? 'Space' : name) : (letter as string)
    contents.sendInputEvent({ type: 'keyDown', keyCode })
    if (text) contents.sendInputEvent({ type: 'char', keyCode: text })
    contents.sendInputEvent({ type: 'keyUp', keyCode })
    return true
  }
  const base = { key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers }
  await tools.sendCommand('Input.dispatchKeyEvent', { ...base, type: text ? 'keyDown' : 'rawKeyDown', text })
  await tools.sendCommand('Input.dispatchKeyEvent', { ...base, type: 'keyUp' })
  return true
}
