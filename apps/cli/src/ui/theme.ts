import {
  type Color,
  type EditorTheme,
  getTerminalColorMode,
  type MarkdownTheme,
  parseColor,
  type SelectListTheme,
  styleText,
  type TextStyle,
} from '@earendil-works/pi-tui'

const mode = getTerminalColorMode()

const style = (options: TextStyle) => (text: string) => (process.env.NO_COLOR ? text : styleText(text, options, mode))
export const colored = (fg: string, options: TextStyle = {}) => style({ fg: parseColor(fg), ...options })

// The colours of the app: quiet greys, blue for what runs, amber for what waits for the user.
const BLUE: Color = parseColor('#7C9BFF')

export const bold = style({ bold: true })
export const quiet = colored('#85878F')
export const line = colored('#4A4C53')
export const blue = style({ fg: BLUE })
export const amber = colored('#F0A33F')
export const red = colored('#F0716B')
export const green = colored('#7BC88F')
export const strongAmber = colored('#F0A33F', { bold: true })
export const strongBlue = style({ fg: BLUE, bold: true })
/** With its own text colour, so that it can be read in light terminals too. */
export const spoken = style({ fg: parseColor('#ECECEE'), bg: parseColor('#2A2B30') })

export const listTheme: SelectListTheme = {
  selectedPrefix: strongBlue,
  selectedText: strongBlue,
  description: quiet,
  scrollInfo: quiet,
  noMatch: quiet,
}

export const editorTheme: EditorTheme = { borderColor: line, selectList: listTheme }

export const markdownTheme: MarkdownTheme = {
  heading: bold,
  link: blue,
  linkUrl: quiet,
  code: blue,
  codeBlock: (text) => text,
  codeBlockBorder: line,
  quote: quiet,
  quoteBorder: line,
  hr: line,
  listBullet: quiet,
  bold,
  italic: style({ italic: true }),
  strikethrough: style({ strikethrough: true }),
  underline: style({ underline: true }),
}

export const LOGO = [' ▗▄     ▄▖', '  ▜▙   ▟▛ ', '   ▜▙ ▟▛  ', '    ▜█▛   '].map((row, n) =>
  colored(['#A9BDFF', '#92ABFF', '#7C9BFF', '#6684F0'][n] ?? '#7C9BFF')(row),
)
