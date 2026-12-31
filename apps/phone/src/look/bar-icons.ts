import type { SymbolViewProps } from 'expo-symbols'

// The icons in the bars of the system and in its menus: SF Symbols here, those of Material in `bar-icons.android.ts`.

type SFSymbol = Extract<SymbolViewProps['name'], string>

export const BAR = {
  add: 'plus',
  bot: 'bubble',
  close: 'xmark',
  columns: 'rectangle.split.3x1',
  day: 'calendar',
  done: 'checkmark',
  file: 'doc',
  filter: 'line.3.horizontal.decrease',
  goOn: 'play.fill',
  idea: 'lightbulb',
  leave: 'rectangle.portrait.and.arrow.right',
  library: 'square.grid.2x2',
  link: 'link',
  list: 'list.bullet',
  lock: 'lock.fill',
  mac: 'laptopcomputer',
  macAway: 'laptopcomputer.slash',
  photo: 'photo.on.rectangle',
  project: 'folder',
  remove: 'trash',
  settings: 'gearshape',
  state: 'smallcircle.filled.circle',
  stop: 'stop.circle',
} as const satisfies Record<string, SFSymbol>
export type BarIcon = keyof typeof BAR
