import { MARKED } from './masking.ts'

// Whether somebody who reads a command sees all that it does, before Vecdo says that a "yes" to it is enough
// (left-steps.ts). An agent wrote it, or a page that it read, so it may be made to look harmless: what counts stands far
// below or far to the right, in letters that nobody sees or that look like others, or inside what Vecdo hides itself
// because it looks like a password. Of such a line nobody is asked for a yes: its agent has to write it plainly first.

/** How much of a command one message shows. */
export const MOST_SHOWN = 2_000
const MOST_LINES = 40
export const TOO_LONG = 'It is too long to show you all of it.'
const NOT_SEEN = 'It has letters that nobody sees.'
const ALIKE = 'It has letters that look like others, so it may not be what it seems to be.'
const GAPS = 'It has so many lines or gaps that a part of it may stand out of your sight.'
const HIDES = 'A part of it is hidden, because it looks like a password or a key, so nobody sees what that does.'

/** Letters that nobody sees, that turn the others around, or that look like the gap between two words and are none. */
const UNSEEN = /[\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u2800\u3164\uffa0]|(?! )\p{Zs}|[^\P{Cc}\n\t]/u
const GAP = /\n(?:[^\S\n]*\n){4}|[^\S\n]{40}|\t{6}/

/** Other forms of the letters of a command, like those of mathematics, which look the same and are not. */
const FORMS =
  /[\u0250-\u02af\u1d00-\u1dbf\u2102\u2107\u210a-\u2113\u2115\u2118-\u211d\u2124\u2128\u212a-\u2138\u2145-\u2149\u2160-\u217f\ua720-\ua7ff\uff01-\uff5e\u{1d400}-\u{1d7ff}]/u
/** Signs that look like a dot, a slash or a colon, and at the start of a word like the dash of an option. */
const SIGNS =
  /[\u02d0\u0589\u2024\u2044\u2215\u2236\u29f8\ua789]|(?<!\S)[\u2010-\u2015\u2212]+(?=[\p{L}\u2010-\u2015\u2212-])/u
/** Scripts in which many letters look like Latin ones. */
const OTHERS = String.raw`\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Coptic}\p{Script=Lisu}`
const MIXED = new RegExp(`[A-Za-z][\\p{M}\\p{N}]*[${OTHERS}]|[${OTHERS}][\\p{M}\\p{N}]*[A-Za-z]`, 'u')
/** Those that do. A whole word of them reads as another one. */
const LOOKS = 'асеорхуіјѕһԁԛԝӏАВСЕНІЈКМОРЅТХУԌԚԜοαντρικυωχΑΒΕΖΗΙΚΜΝΟΡΤΥΧօսոցհյքԼՍՕ'
const LOOKS_LATIN = new RegExp(`(?<![\\p{L}\\p{M}])[${LOOKS}]{2,}(?![\\p{L}\\p{M}])`, 'u')
/** The host of an address with any letter that is not one of those of a command: it may look like another one. */
const HOST =
  /(?:[a-z][a-z0-9+.-]*:\/\/|@)[^\s/"']*[^\p{ASCII}\s/"']|(?<![^\s"'=])[^\s/"'=]*[^\p{ASCII}\s/"'=][^\s/"'=]*\.[a-z]{2,}(?=[/:\s"']|$)|(?<![^\s"'=])[^\s/"'=]+\.[^\s/"'=]*[^\p{ASCII}\s/"'=.][^\s/"'=]*\.[a-z]{2,}(?=[/:\s"']|$)/iu

/** Whether a reason says already that a part of a step is not to be seen, like in a script of it. */
export const saysUnseen = (why: string): boolean =>
  [NOT_SEEN, TOO_LONG, GAPS, HIDES, ALIKE].some((reason) => why.includes(reason))

/** Why somebody who reads a command may not see all that it does, for them. `null`: they do. */
export function unseenIn(line: string): string | null {
  if (UNSEEN.test(line)) return NOT_SEEN
  if (line.length > MOST_SHOWN) return TOO_LONG
  if (line.split('\n').length > MOST_LINES || GAP.test(line)) return GAPS
  if (new RegExp(MARKED.source, 'u').test(line)) return HIDES
  const isAlike = [FORMS, SIGNS, MIXED, LOOKS_LATIN, HOST].some((letters) => letters.test(line))
  return isAlike ? ALIKE : null
}
