import type { Terminal } from '@earendil-works/pi-tui'
import xterm from '@xterm/headless'

/** A terminal without a window. Keys go in, and what a user would see comes out. */
export class FakeTerminal implements Terminal {
  readonly #screen: xterm.Terminal
  #onInput = (_: string) => {}
  #onResize = () => {}
  title = ''
  readonly kittyProtocolActive = false

  constructor(columns = 90, rows = 30) {
    this.#screen = new xterm.Terminal({ cols: columns, rows, scrollback: 5_000, allowProposedApi: true })
  }

  get columns(): number {
    return this.#screen.cols
  }

  get rows(): number {
    return this.#screen.rows
  }

  start(onInput: (data: string) => void, onResize: () => void): void {
    this.#onInput = onInput
    this.#onResize = onResize
  }

  stop(): void {
    this.#onInput = () => {}
  }

  async drainInput(): Promise<void> {}

  write(data: string): void {
    this.#screen.write(data)
  }

  moveBy(lines: number): void {
    if (lines !== 0) this.write(lines > 0 ? `\x1b[${lines}B` : `\x1b[${-lines}A`)
  }

  hideCursor(): void {}
  showCursor(): void {}
  clearLine(): void {
    this.write('\x1b[K')
  }

  clearFromCursor(): void {
    this.write('\x1b[J')
  }

  clearScreen(): void {
    this.write('\x1b[2J\x1b[H')
  }

  setTitle(title: string): void {
    this.title = title
  }

  setProgress(): void {}
  setProgramStatus(): void {}

  /** Types text, or presses a key like "\r". */
  type(data: string): void {
    this.#onInput(data)
  }

  resize(columns: number, rows: number): void {
    this.#screen.resize(columns, rows)
    this.#onResize()
  }

  /** The text on the screen now. `all` adds what has scrolled away. */
  async text(all = false): Promise<string> {
    await new Promise<void>((resolve) => this.#screen.write('', resolve))
    const buffer = this.#screen.buffer.active
    const from = all ? 0 : buffer.baseY
    const rows = Array.from({ length: buffer.length - from }, (_, n) =>
      buffer.getLine(from + n)?.translateToString(true),
    )
    return rows.join('\n').trimEnd()
  }
}
