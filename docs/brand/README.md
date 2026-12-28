# The Vecdo brand

Vecdo is "Vector + let them do": you give the direction, the agents carry it on. The mark, Pixel V, is a grid of 3 × 3 blocks, five of them lit as a V. In the app, a light runs along the V while an agent works (`apps/desktop/src/renderer/parts/PixelV.tsx`), so the logo and that sign are the same thing.

Start with [`guidelines/vecdo-brand-guidelines.pdf`](guidelines/vecdo-brand-guidelines.pdf), 20 pages on how to use all of it. The `.html` next to it is the same book, with the fonts of `fonts/`.

## Folders

| Folder | What is in it |
|---|---|
| `guidelines/` | the brand book, PDF and HTML |
| `logo/svg/` | every layout and version of the logo; use these wherever you can |
| `logo/png/` | the same on a transparent background, in three widths (the number in the name) |
| `app-icon/macos/` | `vecdo-icon.svg` on Apple's 1024 grid, `vecdo.icns` and a 1024 PNG |
| `app-icon/square/` | a full square for stores, iOS and Android; the system rounds it |
| `app-icon/windows/` | `vecdo.ico` for Windows: the icon of macOS in ten sizes from 16 to 256, which Windows shows as it is |
| `app-icon/web/` | `favicon.svg`, `favicon.ico`, `apple-touch-icon.png`, 192, 512 and maskable icons, `site.webmanifest`, and `head.html` with the tags for a page |
| `colour/` | the colours as CSS variables, design tokens (JSON) and Adobe swatches (`.ase`) |
| `fonts/` | Michroma, Inter and Geist Mono, each with its licence |
| `social/` | a picture for shared links (1200 × 630), GitHub (1280 × 640), an X header (1500 × 500) and an avatar, SVG and PNG |
| `pattern/` | the grid as a seamless tile and as 1920 × 1080 backgrounds, dark and light |
| `motion/` | the running light and the waiting mark as animated SVG, and the running light as a GIF |

The PNG, ICNS, ICO and GIF files are drawn from the SVG files. When an SVG changes, they have to be drawn again.

## The logo

| Layout | For |
|---|---|
| `vecdo-logo-horizontal-*` | the main logo: the mark and the word |
| `vecdo-logo-stacked-*` | the mark over the word, for narrow, centred spaces |
| `vecdo-mark-*` | the mark alone, for square or tiny spaces |
| `vecdo-wordmark-*` | the word alone, where the mark is already near |

| Version | For |
|---|---|
| `on-dark` | full colour on dark backgrounds, the default |
| `on-light` | full colour on light backgrounds |
| `black`, `white` | one colour without tints, for print, stamps and engraving: the four dim blocks are outlines |
| `on-ember` | on an Ember background |

Keep one block of the mark free around the logo. The smallest sizes are 16 px for the mark, 20 px tall for the horizontal logo and 44 px tall for the stacked one.

## The mark

- Blocks of 23 with a step of 30, corners of 4.5, so the grid is 83 wide.
- The V is the left column's top two, the middle of the bottom row, and the right column's top two, in that order for the running light.
- The four other blocks stay, dimmed: they make it a grid and not just a letter. In one colour they are outlines 2 wide, drawn inside the block, so nothing needs a tint.

## Colours: Ember

| | On dark | On light |
|---|---|---|
| V, top | `#FFB25E` | `#F28C3C` |
| V, middle | `#FF6A2B` | `#D9481A` |
| V, bottom | `#E2391A` | `#B5300F` |
| other blocks | `#FF6A2B` at 13 % | `#0C0C0E` at 7 % |

The gradient runs from the top of the grid to its bottom, the same for all five blocks. `#FF6A2B` is the colour of the brand when there is room for only one. The word is `#EDEDF0` on dark, the main text of the app, and `#0C0C0E` on light. The app icon has a body from `#26211F` to `#0B0A09`. The neutrals and status colours are those of the app, in `apps/desktop/src/renderer/tokens.css`.

## Type

- **Michroma**: the word of the logo, headlines and short labels.
- **Inter**: all text and the interface, as in the app.
- **Geist Mono**: code, commands, numbers and small labels, as in the app.

All three are under the SIL Open Font License 1.1. In the logo, "vecdo" is in lower case in Michroma, 1 % of the size apart, turned into outlines, so no font is needed to show it. The mark is 1.12 times as tall as the word, centred on it, with 0.34 of the mark between them.

## Tagline

**Let Them Do**

It never stands alone. This sentence comes under it:

> You give the direction. Claude Code, Codex and Antigravity do the work, without permission prompts, inside a sandbox on your Mac.

Where a picture has little room, like those in `social/`, this line does: "Coding agents, in a sandbox on your Mac". The words in these pictures are outlines of the fonts in `fonts/`, and the title of each SVG says them, so that a search finds them.
