import {
  type AutocompleteItem,
  type AutocompleteSuggestions,
  CombinedAutocompleteProvider,
  type Component,
  CURSOR_MARKER,
  Editor,
  type Focusable,
  fuzzyFilter,
  isKeyRelease,
  matchesKey,
  renderFakeCursor,
  type SelectItem,
  SelectList,
  type SlashCommand,
  type TUI,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from '@earendil-works/pi-tui'
import { cardRows } from '../print.ts'
import { editorTheme, LOGO, line, listTheme, quiet, spoken, strongBlue } from './theme.ts'

/** One or more lines that are made anew for the current width, and never wrap. */
export class Lines implements Component {
  readonly #make: (width: number) => string[]

  constructor(make: (width: number) => string[]) {
    this.#make = make
  }

  render(width: number): string[] {
    return this.#make(width).map((text) => truncateToWidth(text, width))
  }

  invalidate(): void {}
}

/** Text at both ends of a line. The right one is left out when there is too little space. */
export function ends(left: string, right: string, width: number): string {
  const space = width - visibleWidth(left) - visibleWidth(right)
  return space < 2 ? left : left + ' '.repeat(space) + right
}

/** What the user said, on its own background. */
export const spokenText = (text: string) =>
  new Lines((width) =>
    wrapTextWithAnsi(text, Math.max(1, width - 4)).map((row, n) =>
      spoken(`${n === 0 ? ' ❯ ' : '   '}${row}${' '.repeat(Math.max(0, width - 3 - visibleWidth(row)))}`),
    ),
  )

/** A card of Vecdo Bot in words. */
export const cardText = (text: string) =>
  new Lines((width) => cardRows(text, width - 4).map((row) => quiet(`  ${row}`)))

/** The logo with a few lines next to it. */
export const header = (lines: () => string[]) =>
  new Lines((width) => {
    const text = lines()
    if (width < 50) return ['', ...text.map((row) => ` ${row}`), '']
    return ['', ...LOGO.map((logo, n) => `${logo}   ${text[n] ?? ''}`), '']
  })

/** A command that other words find as well, like "quit" for "/exit". */
export interface Command extends SlashCommand {
  aliases?: string[]
}

/**
 * Suggestions for commands, files and names. Every command is in the list once, and its other words find it too, so
 * that "/quit" shows "/exit". A command typed with another word still completes its argument.
 */
export class Suggestions extends CombinedAutocompleteProvider {
  readonly #commands: Command[]

  constructor(commands: Command[], folder: string) {
    super(
      commands.map((command) => ({ ...command, description: withOtherWords(command) })),
      folder,
    )
    this.#commands = commands
  }

  override async getSuggestions(
    lines: string[],
    cursorLine: number,
    cursorCol: number,
    options: { signal: AbortSignal; force?: boolean },
  ): Promise<AutocompleteSuggestions | null> {
    const typed = (lines[cursorLine] ?? '').slice(0, cursorCol)
    const [, before = '', word, rest] = /^(\s*\/)([\w-]*)( .*)?$/s.exec(typed) ?? []
    const command = word === undefined ? undefined : this.#commands.find((c) => c.aliases?.includes(word))
    if (command && rest !== undefined && !options.force) {
      // The argument of "/resume …" is that of "/tasks …".
      const line = `${before}${command.name}${(lines[cursorLine] ?? '').slice(before.length + (word?.length ?? 0))}`
      const changed = lines.map((text, n) => (n === cursorLine ? line : text))
      const column = cursorCol + command.name.length - (word?.length ?? 0)
      return super.getSuggestions(changed, cursorLine, column, options)
    }
    const found = await super.getSuggestions(lines, cursorLine, cursorCol, options)
    if (word === undefined || rest !== undefined || options.force) return found
    const shown = new Set(found?.items.map(({ value }) => value) ?? [])
    const byOtherWord = fuzzyFilter(
      this.#commands.filter(({ name, aliases = [] }) => aliases.length > 0 && !shown.has(name)),
      word,
      ({ aliases = [] }) => aliases.join(' '),
    )
    if (byOtherWord.length === 0) return found
    const more = byOtherWord.map(
      (c): AutocompleteItem => ({
        ...{ value: c.name, label: c.name },
        description: [c.argumentHint, withOtherWords(c)].filter(Boolean).join(' — '),
      }),
    )
    return { items: [...(found?.items ?? []), ...more], prefix: found?.prefix ?? typed.trimStart() }
  }
}

/** What a command does, and the other words that find it. */
const withOtherWords = ({ description = '', aliases = [] }: Command) =>
  aliases.length > 0 ? `${description} (also ${aliases.join(', ')})`.trim() : description

/** The box for messages, with a sign in front and a hint while it is empty. */
export class Prompt extends Editor {
  readonly #hint: () => string

  constructor(tui: TUI, hint: () => string) {
    super(tui, editorTheme, { paddingX: 2, autocompleteMaxVisible: 8 })
    this.#hint = hint
  }

  /** Enter on a suggestion for an argument runs the command at once, as on a suggestion for its name. */
  override handleInput(data: string): void {
    const isArgument = this.isShowingAutocomplete() && /^\/[\w-]+ /.test(this.getText())
    super.handleInput(data)
    if (isArgument && matchesKey(data, 'enter') && !this.isShowingAutocomplete()) super.handleInput(data)
  }

  override render(width: number): string[] {
    const rows = super.render(width)
    if (this.getText() === '') {
      const [first = ' ', ...rest] = truncateToWidth(this.#hint(), width - 4)
      const cursor = (this.focused ? CURSOR_MARKER : '') + renderFakeCursor(first)
      return [rows[0] ?? '', `${strongBlue('❯')} ${cursor}${quiet(rest.join(''))}`, ...rows.slice(2)]
    }
    return rows.map((row, n) => (n === 1 && row.startsWith('  ') ? `${strongBlue('❯')} ${row.slice(2)}` : row))
  }
}

/** A list to choose from. Typing filters it. */
export class Picker implements Component, Focusable {
  focused = false
  readonly #title: string
  readonly #items: SelectItem[]
  readonly #onDone: (value: string | null) => void
  #filter = ''
  #list: SelectList

  constructor(title: string, items: SelectItem[], onDone: (value: string | null) => void, selected?: string) {
    this.#title = title
    this.#items = items
    this.#onDone = onDone
    this.#list = this.#makeList()
    const index = items.findIndex((item) => item.value === selected)
    if (index > 0) this.#list.setSelectedIndex(index)
  }

  #makeList(): SelectList {
    const items = this.#filter
      ? fuzzyFilter(this.#items, this.#filter, ({ label, description }) => `${label} ${description ?? ''}`)
      : this.#items
    const list = new SelectList(items, 10, listTheme, { minPrimaryColumnWidth: 18, maxPrimaryColumnWidth: 34 })
    list.onSelect = ({ value }) => this.#onDone(value)
    list.onCancel = () => this.#onDone(null)
    return list
  }

  handleInput(data: string): void {
    if (isKeyRelease(data)) return
    const typed = /^[\P{C}]+$/u.test(data) ? data : ''
    if (matchesKey(data, 'backspace')) this.#filter = this.#filter.slice(0, -1)
    else if (typed) this.#filter += typed
    else {
      this.#list.handleInput(data)
      return
    }
    this.#list = this.#makeList()
  }

  render(width: number): string[] {
    const hint = this.#filter ? `${quiet('filter:')} ${this.#filter}` : quiet('type to filter · enter to choose · esc')
    return [
      line('─'.repeat(width)),
      ends(` ${strongBlue(this.#title)}`, `${hint} `, width),
      ...this.#list.render(width),
      line('─'.repeat(width)),
    ]
  }

  invalidate(): void {
    this.#list.invalidate()
  }
}
