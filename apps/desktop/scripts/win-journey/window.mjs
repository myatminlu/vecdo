// The window of Vecdo as a user sees and uses it, over the debugging port that the journey starts it with: real clicks
// and keys at the place where a thing shows, so that what is disabled or covered does not answer, as for the user.
import { writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

/** How long a button has to stand in its place before a click, as for a user who first has to see it. */
const STANDS_MS = 700
/** How long Vecdo may stay under another window although the user brings it forward, and how often they do. */
const COVERED_MS = 60_000
const FORWARD_MS = 4_000

/**
 * The window whose debugging port is `port`, or `null` when there is none within `seconds`. `forward` brings it before all
 * others, as a user does with the taskbar.
 */
export async function windowOf(port, seconds, forward) {
  let target
  for (const end = Date.now() + seconds * 1_000; !target && Date.now() < end; await sleep(200)) {
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5_000) }).then(
      (response) => response.json(),
      () => [],
    )
    target = targets.find(({ type, url }) => type === 'page' && url.includes('index.html'))
  }
  if (!target) return null
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = () => reject(new Error('The window of Vecdo does not answer'))
  })
  const answers = new Map()
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    answers.get(message.id)?.(message)
    answers.delete(message.id)
  }
  let last = 0
  const send = (method, params = {}) => {
    const id = ++last
    const answer = new Promise((resolve) => answers.set(id, resolve))
    if (socket.readyState !== WebSocket.OPEN) throw new Error('The window of Vecdo is gone')
    socket.send(JSON.stringify({ id, method, params }))
    return Promise.race([answer.then(({ result }) => result), sleep(15_000)])
  }
  /** What `fn` gives in the window. */
  const run = async (fn, ...args) => {
    const expression = `(${fn})(...${JSON.stringify(args)})`
    const said = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (said?.exceptionDetails)
      throw new Error(said.exceptionDetails.exception?.description ?? 'An error in the window')
    return said?.result?.value
  }
  const mouse = (type, { x, y }) =>
    send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
  return {
    run,
    // biome-ignore lint/performance/useDomNodeTextContent: only the words that show
    text: () => run(() => document.body?.innerText ?? ''),
    buttons: () => run(buttonsShown),
    find: (what) => run(findShown, what),
    /**
     * Clicks what `what` names, as soon as it can be clicked and stands still, and says why not when it cannot within
     * `seconds`. Looking for it scrolls to it, and Vecdo takes no click on a button that has only just come there.
     */
    async click(what, seconds = 10) {
      let found = null
      let end = Date.now() + seconds * 1_000
      const most = end + COVERED_MS
      let brought = 0
      for (; ; await sleep(found ? STANDS_MS : 250)) {
        // Under the browser that a sign-in opened, a user first brings Vecdo forward. It takes no click meanwhile, because
        // nobody sees what they would click there. The runner with an ARM processor needs many seconds until the window
        // knows that it shows again, so only the time from then on counts, also that for which the button has to stand:
        // Vecdo takes no press on what the window has only just drawn.
        const hidden = !(await run(isDrawn))
        if (hidden) {
          if (Date.now() - brought > FORWARD_MS) {
            forward()
            brought = Date.now()
          }
          end = Math.min(most, Date.now() + seconds * 1_000)
        }
        const before = found
        found = hidden ? null : await run(findShown, what)
        const stands = before && found && Math.hypot(found.x - before.x, found.y - before.y) < 2
        if (stands && !found.disabled && !found.covered) break
        if (Date.now() > end) {
          const why = hidden
            ? 'is under another window'
            : !found
              ? 'is not there'
              : found.disabled
                ? 'is disabled'
                : found.covered
                  ? `is covered by ${found.covered}`
                  : 'does not stand still'
          const name = what.text ?? what.like ?? what.selector
          throw new Error(`"${name}"${what.near ? ` of ${what.near}` : ''} ${why}`)
        }
      }
      await mouse('mouseMoved', found)
      await mouse('mousePressed', found)
      await mouse('mouseReleased', found)
    },
    type: (text) => send('Input.insertText', { text }),
    async key(key, code) {
      const words = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...words, ...(key === 'Enter' ? { text: '\r' } : {}) })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...words })
    },
    async picture(file) {
      const picture = await send('Page.captureScreenshot', { format: 'png' })
      if (picture?.data) writeFileSync(file, Buffer.from(picture.data, 'base64'))
    },
    close: () => socket.close(),
  }
}

// What runs in the window.

/** Whether the window draws what is there now. One under another window draws nothing. */
function isDrawn() {
  if (document.hidden) return false
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve(true))
    setTimeout(resolve, 2_000, false)
  })
}

function buttonsShown() {
  return [...document.querySelectorAll('button, a[href]')]
    .filter((button) => button.getClientRects().length > 0)
    .map((button) => ({
      text: button.textContent.trim() || (button.getAttribute('aria-label') ?? ''),
      disabled: button.disabled === true,
    }))
}

/**
 * Where the first thing is that shows, by its words or its label: `text` whole, or `like` as a pattern. `near`: only in
 * the same part as these words, as long as nothing of `apart` is in that part, like the names of the other rows.
 */
function findShown({ selector = 'button', text = null, like = null, near = null, apart = [], last = false }) {
  const pattern = like === null ? null : new RegExp(like, 'i')
  const fits = (words) => (text !== null && words === text) || pattern?.test(words) || (text === null && !pattern)
  const all = [...document.querySelectorAll(selector)].filter((element) => {
    if (element.getClientRects().length === 0) return false
    if (!fits(element.textContent.trim()) && !fits(element.getAttribute('aria-label') ?? '')) return false
    if (near === null) return true
    for (let part = element.parentElement; part; part = part.parentElement) {
      const words = part.textContent
      if (apart.some((other) => words.includes(other))) return false
      if (words.includes(near)) return true
    }
    return false
  })
  const element = last ? all.at(-1) : all[0]
  if (!element) return null
  element.scrollIntoView({ block: 'center', behavior: 'instant' })
  const { left, top, width, height } = element.getBoundingClientRect()
  const [x, y] = [left + width / 2, top + height / 2]
  const hit = document.elementFromPoint(x, y)
  const covered =
    hit && (element.contains(hit) || hit.contains(element)) ? null : (hit?.textContent.slice(0, 80) ?? 'nothing')
  return { x, y, disabled: element.disabled === true, covered, words: element.textContent.trim() }
}
