import '@xterm/xterm/css/xterm.css'
import { FitAddon } from '@xterm/addon-fit'
import { type ITheme, Terminal } from '@xterm/xterm'
import { useEffect, useRef, useState } from 'react'
import { useTheme } from '../appearance/prefs.ts'
import { bridge } from '../engine.ts'
import type { EngineState } from '../state/engine-state.ts'
import styles from './TerminalTool.module.css'
import { clipboardKey } from './terminal-keys.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Geist Mono 12/18, like the design. */
const FONT_PX = 12
const ROW_PX = 18

/**
 * xterm makes a row `lineHeight` times as high as a letter of the font measures, in whole pixels of the screen. This is
 * the `lineHeight` that makes the rows 18 high, like in the design.
 */
function lineHeightOf(font: string): number {
  const context = new OffscreenCanvas(1, 1).getContext('2d')
  if (!context) return 1.2
  context.font = `${FONT_PX}px ${font}`
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = context.measureText('W')
  const ratio = window.devicePixelRatio || 1
  const letter = Math.ceil((ascent + descent) * ratio)
  return Math.max(1, (ROW_PX * ratio) / letter + 0.0001)
}

/** What the terminal says when its shell has ended, in the quiet colour. */
const ENDED = '\r\n\x1b[90mThe shell has ended. Press a key to start a new one.\x1b[0m\r\n'

/** The colours of the design for a terminal, from the tokens. */
function themeOf(color: (token: string) => string): ITheme {
  const background = color('--bg-panel')
  const [red, green, yellow, blue] = ['--status-danger', '--status-done', '--status-waiting', '--status-running'].map(
    color,
  )
  const [magenta, cyan] = [color('--agent-api'), color('--agent-codex')]
  return {
    background,
    foreground: color('--text-soft'),
    cursor: color('--text-soft'),
    cursorAccent: background,
    selectionBackground: color('--selection'),
    black: color('--bg-control'),
    brightBlack: color('--text-quiet'),
    white: color('--text-soft'),
    brightWhite: color('--text-main'),
    ...{ red, green, yellow, blue, magenta, cyan },
    ...{ brightRed: red, brightGreen: green, brightYellow: yellow, brightBlue: blue },
    ...{ brightMagenta: magenta, brightCyan: cyan },
  }
}

/**
 * Tool=Terminal of Panel: a shell of the user in the folder of the task, which the engine runs. It keeps running while
 * another tool or task is shown, and opening it again shows what it has shown lately. Closing its tab ends it.
 */
export function TerminalTool({
  state,
  workspaceId,
  focus,
}: {
  state: EngineState
  workspaceId: string
  /** Takes the keys when it starts: when the user opens it, not when it shows the shell of another task. */
  focus: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  /** The terminal that shows now, `null` while it starts. */
  const shown = useRef<Terminal | null>(null)
  const theme = useTheme()
  const focusOnStart = useRef(focus)
  /** Goes up for a new shell after the last one has ended. */
  const [shell, setShell] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `shell` is what starts a new shell
  useEffect(() => {
    const parent = box.current
    if (!parent) return
    const { client } = state
    const css = getComputedStyle(parent)
    const color = (token: string) => css.getPropertyValue(token).trim()
    const font = color('--font-code')
    const stops: (() => void)[] = []
    let gone = false

    const start = () => {
      const terminal = new Terminal({
        fontFamily: font,
        fontSize: FONT_PX,
        lineHeight: lineHeightOf(font),
        cursorStyle: 'block',
        cursorInactiveStyle: 'block',
        scrollback: 5_000,
        theme: themeOf(color),
      })
      const fit = new FitAddon()
      terminal.loadAddon(fit)
      terminal.attachCustomKeyEventHandler((event) => {
        const what = clipboardKey(event, terminal.hasSelection(), bridge?.platform ?? 'darwin')
        if (!what) return true
        // The browser itself pastes, which the terminal hears, unless the terminal takes the key.
        if (what === 'copy' && event.type === 'keydown') {
          event.preventDefault()
          if (terminal.hasSelection()) void navigator.clipboard.writeText(terminal.getSelection())
          // So that the next Ctrl+C stops the program.
          terminal.clearSelection()
        }
        return false
      })
      terminal.open(parent)
      shown.current = terminal
      stops.push(() => {
        shown.current = null
        terminal.dispose()
      })
      const fits = () => parent.clientWidth > 0 && parent.clientHeight > 0
      if (fits()) fit.fit()

      const id = state.terminalOf(workspaceId)
      let opened = false
      let ended = false
      stops.push(
        state.subscribeTerminal(id, (message) => {
          // What came before the answer of `terminal.open` is in its `output` already.
          if (!opened) return
          if (message.type === 'terminal.output') terminal.write(message.data)
          else if (!ended) {
            ended = true
            terminal.write(ENDED)
          }
        }),
      )
      client.request('terminal.open', { id, workspaceId, cols: terminal.cols, rows: terminal.rows }).then(
        ({ output }) => {
          if (gone) return
          opened = true
          setProblem(null)
          terminal.write(output)
        },
        (error: unknown) => !gone && setProblem(messageOf(error)),
      )
      const typing = terminal.onData((data) => {
        if (ended) {
          // Keys that come before the new shell are not sent to the old one.
          ended = false
          opened = false
          state.terminalOf(workspaceId, true)
          setShell((count) => count + 1)
        } else if (opened) client.request('terminal.write', { id, data }).catch(() => {})
      })
      const resizing = terminal.onResize(({ cols, rows }) => {
        if (opened && !ended) client.request('terminal.resize', { id, cols, rows }).catch(() => {})
      })
      const sizes = new ResizeObserver(() => fits() && fit.fit())
      sizes.observe(parent)
      stops.push(
        () => sizes.disconnect(),
        () => typing.dispose(),
        () => resizing.dispose(),
      )
      if (focusOnStart.current) terminal.focus()
    }

    // The size of a letter is measured once, so the font has to be there first.
    document.fonts
      .load(`${FONT_PX}px ${font}`)
      .catch(() => [])
      .then(() => !gone && start())
    return () => {
      gone = true
      // The one that comes in its place, like with a new connection, has the keys only when this one had them.
      if (shown.current) focusOnStart.current = parent.contains(document.activeElement)
      for (const stop of stops.reverse()) stop()
    }
  }, [state, workspaceId, shell])

  // Another theme: the colours of the tokens again, also for what the terminal shows already.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `theme` is what changed the tokens
  useEffect(() => {
    const parent = box.current
    if (!parent || !shown.current) return
    const css = getComputedStyle(parent)
    shown.current.options.theme = themeOf((token) => css.getPropertyValue(token).trim())
  }, [theme])

  return (
    <div className={styles.tool}>
      {problem && <p className={styles.problem}>{problem}</p>}
      <div ref={box} className={styles.screen} />
    </div>
  )
}
