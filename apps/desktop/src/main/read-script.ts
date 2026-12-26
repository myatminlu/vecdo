// A script of an agent on a site that the user did not allow themselves (`read` of `BrowserCommand`), where only full
// permission lets it in. Vecdo sees there what a button says, but not what a script presses, so a script only reads. V8
// itself sees to that (`throwOnSideEffect`): it stops a script before whatever may do more, like a click, a request or a
// change of the page, by a list of what it knows as harmless. No look at the words of the script could do that.

/** The world of these scripts, where neither the page's own code nor that of Vecdo is: only the elements of the page. */
const WORLD = 'vecdo-read'

const HOW =
  'On a site that is not on this computer, browser_run only reads the page: with one expression, like [...document.querySelectorAll("a")].map((a) => a.href) or (() => { …; return … })(), without async, a request or a change, and without what the scripts of the page keep. What presses or sends something do with browser_click and browser_type, one at a time, so that Vecdo sees what it is.'

/** A command of the DevTools protocol of the page. */
// biome-ignore lint/suspicious/noExplicitAny: what comes back is of the protocol, as in Electron.
export type Send = (method: string, params?: Record<string, unknown>) => Promise<any>

export interface Read {
  ok: boolean
  text: string
}
const failed = (text: string): Read => ({ ok: false, text })

/** Gives `contextId` of the world of these scripts in the page that is open now. */
export async function readWorld(send: Send): Promise<number> {
  const { frameTree } = await send('Page.getFrameTree')
  return (await send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: WORLD })).executionContextId
}

/** Runs the script, one expression, which only reads, and gives its result as JSON. */
export async function readByScript(send: Send, script: string, contextId?: number): Promise<Read> {
  // What an async function gives back is looked at once V8 has stopped looking, and its `then` could press something.
  if (/async/i.test(script)) return failed(`Nothing of this has run. ${HOW}`)
  // An object that comes back is not looked into, because a getter of it would run unseen.
  const only = { throwOnSideEffect: true, returnByValue: false, awaitPromise: false, silent: true, timeout: 5_000 }
  const evaluate = (expression: string) =>
    send('Runtime.evaluate', { expression, ...only, ...(contextId === undefined ? {} : { contextId }) })
  // It is read as one expression first, without running it, so that it cannot end the words that are around it below.
  const { exceptionDetails: parsed } = await evaluate(`throw 0;\n(${script}\n)`)
  if (parsed?.exception?.value !== 0) return stopped(parsed)
  // Its result becomes text, and an error of it too, while V8 looks: nothing of either is left to run later.
  const { result, exceptionDetails } = await evaluate(
    `(() => { try { return '=' + JSON.stringify((${script}\n), null, 2) } catch (error) { return '!' + (error?.message ?? error) } })()`,
  )
  if (exceptionDetails || typeof result?.value !== 'string') return stopped(exceptionDetails)
  const text = result.value.slice(1)
  return result.value.startsWith('=') ? { ok: true, text } : failed(`The script failed: ${text}`)
}

function stopped(details?: { text?: string; exception?: { description?: string } }): Read {
  const [why = ''] = (details?.exception?.description ?? details?.text ?? '').split('\n', 1)
  return failed(
    /side-effect/i.test(why)
      ? `The browser stopped this script, because it may do more than read, and nothing changed. ${HOW}`
      : `The script failed${why ? `: ${why}` : ''}. ${HOW}`,
  )
}
