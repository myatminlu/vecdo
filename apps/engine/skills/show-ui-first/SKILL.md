---
name: show-ui-first
description: Show a UI before building it. Draw what people will see as a live page, in the product's own style, with numbered options and the one you recommend, show it with show_artifact of vecdo, and ask which one to build. Use it before you build or change anything on a screen — a page, a dialog, a component, a layout, a menu, a state, an animation — when the user asks to see something first or for options, and whenever you would ask how something should look or work. Skip it when the user said to just build it, or for a change as small as one colour or one word.
---

# Show the UI first

People decide about a screen by seeing it, not by reading about it. Before you write the code, draw the screen as a page that looks like the product and can be tried, with the choices side by side, and let the user choose. Then build what they chose.

## 1. Read the screen as it is

- Find the component or page and read it: its markup, its styles and the tokens they use (CSS variables, a theme, a Tailwind config), its fonts, sizes and spacing.
- Collect real content: the texts, names, numbers and languages the screen shows. Burmese or other long words show where a layout breaks.
- Note the states that matter: empty, loading, working, error, many items, a narrow window.

## 2. Draw it as one page

Start from `template.html` in this folder and keep its structure: a title, numbered options with one recommended, a line that says what the shown option does, and the screen itself.

- **One file.** CSS and JavaScript inline, pictures as `data:` URLs. Vecdo shows the page in a closed frame: it loads nothing from the web, so no fonts, scripts or pictures from elsewhere. Use the product's own font names with `system-ui` after them.
- **The product's own look.** Copy its colours, radii, spacing and type from the code, so the page looks like the real screen. For a change, draw the real surroundings too, not the part alone.
- **Options.** Two to four real alternatives, numbered and named, like `1 Card`, `2 Split`. Mark the one you recommend. For a change of something that exists, add `0 Now`, so that the user can compare.
- **Live.** Let the user try what the choice depends on: switches for the states (like "Working / Done" or "Wide / Narrow"), hover, click and scroll. Show long and short content.
- **Plain words.** Say what each option does and what it costs in one line, in the user's language.
- **Its shape.** Vecdo shows the page in the chat at 16:9. For another shape, put `<meta name="embed-aspect" content="4:3">` in its head, with `2:1`, `16:9`, `4:3` or `1:1`: `1:1` for a tall screen, `2:1` for a short one. The user can open it beside the chat or over the whole window.

## 3. Show it and ask

- Show it with the tool `show_artifact` of `vecdo`, with a title like "Login page — 3 designs" and a name. Showing the same name again replaces the page: use that for a new version after feedback.
- Then ask with your question tool which one to build, with the same numbers and names, the recommended one first with "(Recommended)". The user may answer in their own words, or ask for changes.
- Build only after the user has chosen, and build what they chose. When they ask for changes, change the page and show it again first.

## Do not

- Do not build first and show afterwards.
- Do not describe a screen in words only, when a page can show it.
- Do not invent another style than the product's, unless the user asked for a new look.
