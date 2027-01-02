// The colours of Vecdo itself, and what each of them means. The iPhone draws its own bars, menus, sheets, switches and
// lists in its own greys. Android would make theirs of the wallpaper or of one colour, so it gets these (`material.ts`).

type Colour = `#${string}`

export const DARK = {
  dark: true,
  ground: '#000000',
  card: '#141418',
  control: '#232329',
  text: '#ffffff',
  soft: '#9b9ba5',
  line: '#ffffff17',
  /** What stands out most: what the user wrote or chose, and the button for what a page is for. */
  main: '#ffffff',
  onMain: '#000000',
  /** Which one of its kind is shown now, where `main` would be too loud. */
  chosen: '#3a3a42',
  /** The colour of Vecdo, for the turn of the user: what waits for them, what they just answered, and where they speak. */
  ember: '#ff6a2b',
  onEmber: '#140803',
  bad: '#ff6554',
  good: '#34c777',
  /** A card that waits for the user. */
  tint: '#29150c',
  onTint: '#eca888',
  glow: '#ff7a3c',
  night: '#5c78ff',
} satisfies Record<string, boolean | Colour>
export type Look = { [K in keyof typeof DARK]: K extends 'dark' ? boolean : Colour }

export const LIGHT: Look = {
  dark: false,
  ground: '#ffffff',
  card: '#f3f3f5',
  control: '#e8e8ec',
  text: '#111114',
  soft: '#62626c',
  line: '#0000001a',
  main: '#1a1a1e',
  onMain: '#ffffff',
  chosen: '#d6d6dc',
  ember: '#c8430c',
  onEmber: '#ffffff',
  bad: '#c22d1c',
  good: '#1b7f45',
  tint: '#fff0e8',
  onTint: '#8f3a12',
  glow: '#ffb48c',
  night: '#a9b8ff',
}
