// @vitest-environment jsdom
import type { FileChange } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import styles from '../src/renderer/panel/ChangesTool.module.css'
import { type ChangeGroup, ChangesTool } from '../src/renderer/panel/ChangesTool.tsx'
import { GAP, MARGIN, RISE } from '../src/renderer/parts/placing.ts'

// Where the card of "This task is N commits behind main" opens, in the panel as the app draws it. jsdom has no layout,
// so the boxes of the panel, of the line, of the files and of the card are given here, as the window would measure them.

interface Box {
  top: number
  bottom: number
  left: number
  right: number
}

const view = { width: 1440, height: 900 }
/** The card as the window would draw it: its heading and its note, and two lines for each title. */
const CARD = { width: 320, around: 64, title: 44 }

let line: Box
let fileRow: Box
/** Where the part of the window beside the sidebar starts: 0 without a sidebar. */
let sidebar = 0
/** How far the left edge of the panel is before its line and its files: its padding. */
const PADDING = 13
/** The edge of the panel that the pointer drags: 8 wide, 2 of it before the panel. */
const handleOf = (panel: Box): Box => ({ ...panel, left: panel.left - 2, right: panel.left + 6 })
const panelOf = (): Box => ({
  top: 48,
  bottom: view.height - 8,
  left: line.left - PADDING,
  right: line.right + PADDING,
})
const before = new Map<string, PropertyDescriptor | undefined>()

const isCard = (element: Element) => element.getAttribute('role') === 'tooltip'
const natural = (card: Element) => CARD.around + CARD.title * card.querySelectorAll('li').length
/** As tall as it is, or as the room it was given. */
const shown = (card: HTMLElement) => {
  const room = Number.parseFloat(card.style.maxHeight)
  return Number.isNaN(room) ? natural(card) : Math.min(natural(card), room)
}

beforeEach(() => {
  vi.useFakeTimers()
  sidebar = 0
  window.innerWidth = view.width
  window.innerHeight = view.height
  const sizes: Record<string, (element: HTMLElement) => number> = {
    offsetWidth: (element) => (isCard(element) ? CARD.width : 0),
    offsetHeight: (element) => (isCard(element) ? shown(element) : 0),
    clientHeight: (element) => (isCard(element) ? shown(element) : 0),
    scrollHeight: (element) => (isCard(element) ? natural(element) : 0),
  }
  for (const [name, size] of Object.entries(sizes)) {
    before.set(name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name))
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return size(this)
      },
    })
  }
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const box =
      this.tagName === 'ASIDE'
        ? panelOf()
        : this.tagName === 'MAIN'
          ? { top: 48, bottom: view.height, left: sidebar, right: view.width }
          : this.classList.contains(styles.behind as string)
            ? line
            : this.classList.contains(styles.file as string)
              ? fileRow
              : { top: 0, bottom: 0, left: 0, right: 0 }
    return { ...box, x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top } as DOMRect
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  for (const [name, descriptor] of before) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor)
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name]
  }
  before.clear()
  document.body.innerHTML = ''
})

const file = (path: string): FileChange => ({ path, status: 'modified', added: 3, removed: 1 }) as FileChange

/** The Changes of a task that is behind main, with two changed files under the line, in the panel. */
async function changes(titles: string[], more: number) {
  // As in the app: the panel is in the part of the window beside the sidebar, in the slide that gives it its room.
  const main = document.createElement('main')
  const slide = document.createElement('div')
  const holder = document.createElement('aside')
  slide.append(holder)
  main.append(slide)
  document.body.append(main)
  const root = createRoot(holder)
  const onOpen = vi.fn()
  const group: ChangeGroup = {
    repository: null,
    name: 'shop',
    files: [file('src/price.ts'), file('src/cart.ts')],
    problem: null,
    behind: { branch: 'main', commits: titles.length + more, titles, more },
  }
  await act(async () =>
    root.render(
      createElement(ChangesTool, {
        groups: [group],
        checks: [],
        opened: null,
        others: [],
        onOpen,
        onAlso: () => {},
        update: { busy: false, updating: null, onUpdate: () => {} },
      }),
    ),
  )
  const banner = holder.querySelector(`.${styles.behind}`) as HTMLElement
  const first = holder.querySelector(`.${styles.file}`) as HTMLButtonElement
  const card = () => document.querySelector<HTMLElement>('[role="tooltip"]')
  /** The pointer goes from one part to another, as the window says it. */
  const move = (from: Element | null, to: Element | null) =>
    act(async () => {
      from?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: to }))
      to?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: from }))
    })
  const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms))
  /** Where the card is in the window, by what it was given. */
  const boxOf = (element: HTMLElement): Box => {
    const { top, bottom, left } = element.style
    const height = element.offsetHeight
    const at = top ? Number.parseFloat(top) : view.height - Number.parseFloat(bottom) - height
    return { top: at, bottom: at + height, left: Number.parseFloat(left), right: Number.parseFloat(left) + CARD.width }
  }
  return { banner, first, card, move, wait, boxOf, onOpen, close: () => act(async () => root.unmount()) }
}

const overlap = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

const english = ['fix(web): close the ?next= open redirect (#16)', 'Prices in kyat (#15)', 'Dark mode (#14)']
const burmese = [
  'ဈေးနှုန်း စာမျက်နှာကို ကျပ်ငွေနဲ့ ပြတယ် (#24)',
  'ငွေပေးချေမှု အတည်ပြုချက် စာသားကို ပြင်တယ် (#23)',
  'ဝယ်ယူသူ စာရင်းမှာ ရှာဖွေမှု ထည့်တယ် (#22)',
  'ပစ္စည်း ပုံတွေကို အရွယ်အစား ချုံ့တယ် (#21)',
  'အမှောင် အရောင်စနစ်ကို ထည့်တယ် (#20)',
  'စာရင်းဇယားကို Excel အဖြစ် ထုတ်လို့ရတယ် (#19)',
  'အကောင့်ဝင်တဲ့ စာမျက်နှာက အမှားစာသားကို ရှင်းအောင်ရေးတယ် (#18)',
  'ပို့ဆောင်ခ ကို မြို့နယ်အလိုက် တွက်တယ် (#17)',
  'လျှော့ဈေး ကုဒ်တွေကို စစ်ဆေးတယ် (#16)',
  'အော်ဒါ အခြေအနေကို SMS နဲ့ ပို့တယ် (#15)',
]

test('what came to main opens left of its line, a little above it, and a file under the line is clicked at once', async () => {
  // The panel at the right of the window: the line, and its files right under it.
  line = { top: 120, bottom: 160, left: 1092, right: 1424 }
  fileRow = { top: 166, bottom: 206, left: 1092, right: 1424 }
  const { banner, first, card, move, wait, boxOf, onOpen, close } = await changes(english, 0)
  await move(null, banner)
  expect(card()).toBeNull()
  await wait(300)
  const shownCard = card() as HTMLElement
  expect(shownCard.textContent).toContain('Prices in kyat (#15)')
  expect(shownCard.getAttribute('data-popup')).toBe('left')
  const box = boxOf(shownCard)
  expect(box).toMatchObject({ top: line.top - RISE, left: panelOf().left - GAP - CARD.width })
  // Nothing of the panel is under it: it ends before the panel starts, also before the edge that makes it wider.
  expect(box.right).toBe(panelOf().left - GAP)
  expect(overlap(box, fileRow)).toBe(false)
  expect(overlap(box, handleOf(panelOf()))).toBe(false)
  // So the pointer goes from the line down to a file and opens it at once, without waiting for the card to go.
  await move(banner, first)
  await act(async () => first.click())
  expect(onOpen).toHaveBeenCalledExactlyOnceWith({ repository: null, path: 'src/price.ts' })
  expect(card()).not.toBeNull()
  expect(overlap(boxOf(card() as HTMLElement), fileRow)).toBe(false)
  await wait(300)
  expect(card()).toBeNull()
  await close()
})

test('the pointer goes over the gap from the line onto the card beside it, also slowly, and the card stays', async () => {
  line = { top: 120, bottom: 160, left: 1092, right: 1424 }
  fileRow = { top: 166, bottom: 206, left: 1092, right: 1424 }
  const { banner, card, move, wait, boxOf, close } = await changes(english, 0)
  await move(null, banner)
  await wait(300)
  // The way is the padding of the panel and the gap before it: 19, three times as far as to a card under the line.
  expect(line.left - boxOf(card() as HTMLElement).right).toBe(PADDING + GAP)
  // A pointer that stops on its way, or crosses at 70 px in a second, is still on its way after 150 ms.
  await move(banner, null)
  await wait(290)
  expect(card()).not.toBeNull()
  await move(null, card())
  await wait(1000)
  expect(card()).not.toBeNull()
  // Back onto the line the same way, as slowly.
  await move(card(), null)
  await wait(290)
  await move(null, banner)
  await wait(1000)
  expect(card()).not.toBeNull()
  // A pointer that drifts up a little on its way is over the card, which starts above the line.
  expect(boxOf(card() as HTMLElement).top).toBeLessThan(line.top - 3)
  // Away from both, it goes.
  await move(banner, null)
  await wait(299)
  expect(card()).not.toBeNull()
  await wait(1)
  expect(card()).toBeNull()
  await close()
})

test('under its line the card goes as soon as before, since it covers the files there', async () => {
  // A panel as wide as the window: the card is under the line, over the files.
  line = { top: 120, bottom: 160, left: 14, right: 1426 }
  fileRow = { top: 166, bottom: 206, left: 14, right: 1426 }
  const { banner, card, move, wait, close } = await changes(english, 0)
  await move(null, banner)
  await wait(300)
  expect(card()?.getAttribute('data-popup')).toBe('below')
  await move(banner, null)
  await wait(149)
  expect(card()).not.toBeNull()
  await wait(1)
  expect(card()).toBeNull()
  await close()
})

test('beside a chat that is narrower than the card, the card opens under its line and not over the sidebar', async () => {
  // The sidebar is open, and the panel takes most of the rest: 300 of chat between them.
  sidebar = 260
  line = { top: 120, bottom: 160, left: 260 + 300 + PADDING, right: 1424 }
  fileRow = { top: 166, bottom: 206, left: line.left, right: 1424 }
  const narrow = await changes(english, 0)
  await narrow.move(null, narrow.banner)
  await narrow.wait(300)
  expect(narrow.card()?.getAttribute('data-popup')).toBe('below')
  expect(narrow.boxOf(narrow.card() as HTMLElement)).toMatchObject({ top: line.bottom + GAP, left: line.left })
  await narrow.close()
  // A chat as wide as the card and its gap: beside the panel, from where the sidebar ends.
  line = { ...line, left: 260 + CARD.width + GAP + PADDING }
  const fits = await changes(english, 0)
  await fits.move(null, fits.banner)
  await fits.wait(300)
  expect(fits.card()?.getAttribute('data-popup')).toBe('left')
  expect(fits.boxOf(fits.card() as HTMLElement).left).toBe(260)
  await fits.close()
  // One pixel less, and it is under the line.
  line = { ...line, left: line.left - 1 }
  const less = await changes(english, 0)
  await less.move(null, less.banner)
  await less.wait(300)
  expect(less.card()?.getAttribute('data-popup')).toBe('below')
  await less.close()
})

test('the card follows a panel that gets wider, on every step of its way, and a sidebar that opens', async () => {
  // What the window tells when a part of it changes its size: only to those who watch that part.
  const watchers: { parts: Element[]; tell: () => void }[] = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly #entry: { parts: Element[]; tell: () => void }
      constructor(tell: () => void) {
        this.#entry = { parts: [], tell }
        watchers.push(this.#entry)
      }
      observe(part: Element) {
        this.#entry.parts.push(part)
      }
      disconnect() {
        watchers.splice(watchers.indexOf(this.#entry), 1)
      }
    },
  )
  const resized = (part: Element | null) =>
    act(async () => {
      for (const { parts, tell } of [...watchers]) if (part && parts.includes(part)) tell()
    })
  line = { top: 120, bottom: 160, left: 1092, right: 1424 }
  fileRow = { top: 166, bottom: 206, left: 1092, right: 1424 }
  const { banner, card, move, wait, boxOf, close } = await changes(english, 0)
  const panel = banner.closest('aside') as HTMLElement
  const slide = panel.parentElement as HTMLElement
  const main = panel.closest('main') as HTMLElement
  await move(null, banner)
  await wait(300)
  expect(boxOf(card() as HTMLElement).right).toBe(panelOf().left - GAP)
  // It watches the panel, the slide it is in, and the part of the window beside the sidebar; nothing else.
  expect(watchers.flatMap(({ parts }) => parts)).toEqual([panel, slide, main])
  // A page opens beside the Changes, and the panel will be 200 wider. As the window does it: the panel has its new
  // width at once, still where it was, and nothing moves yet.
  const first = boxOf(card() as HTMLElement)
  await resized(panel)
  expect(boxOf(card() as HTMLElement)).toEqual(first)
  // Then the slide around it grows, frame by frame, and the panel and its line glide to the left with it: the card
  // goes with them on every step, and never lies over the panel.
  for (const step of [60, 150, 200]) {
    line = { ...line, left: 1092 - step }
    await resized(slide)
    const moved = boxOf(card() as HTMLElement)
    expect(moved.right).toBe(panelOf().left - GAP)
    expect(overlap(moved, panelOf())).toBe(false)
  }
  // The sidebar opens, and the chat is narrower than the card now: under the line.
  sidebar = 600
  await resized(main)
  expect(card()?.getAttribute('data-popup')).toBe('below')
  await close()
  // Gone with the card: nothing is watched any more.
  expect(watchers).toEqual([])
  vi.unstubAllGlobals()
})

test('beside a panel as wide as the window the card opens under its line, as there is no room beside it', async () => {
  line = { top: 120, bottom: 160, left: 14, right: 1426 }
  fileRow = { top: 166, bottom: 206, left: 14, right: 1426 }
  const full = await changes(english, 0)
  await full.move(null, full.banner)
  await full.wait(300)
  expect(full.card()?.getAttribute('data-popup')).toBe('below')
  expect(full.boxOf(full.card() as HTMLElement)).toMatchObject({ top: line.bottom + GAP, left: MARGIN })
  await full.close()
  // Also when the chat beside the panel is narrower than the card: one pixel too little.
  line = { top: 120, bottom: 160, left: MARGIN + CARD.width + GAP + PADDING - 1, right: 1424 }
  const wide = await changes(english, 0)
  await wide.move(null, wide.banner)
  await wide.wait(300)
  expect(wide.card()?.getAttribute('data-popup')).toBe('below')
  expect(wide.boxOf(wide.card() as HTMLElement)).toMatchObject({ top: line.bottom + GAP, left: line.left })
  await wide.close()
  // With that pixel it is beside the panel, at the margin of the window.
  line = { ...line, left: line.left + 1 }
  const fits = await changes(english, 0)
  await fits.move(null, fits.banner)
  await fits.wait(300)
  expect(fits.card()?.getAttribute('data-popup')).toBe('left')
  expect(fits.boxOf(fits.card() as HTMLElement)).toMatchObject({ top: line.top - RISE, left: MARGIN })
  await fits.close()
})

test('ten Burmese titles are all listed beside the line, also low in the window, where it moves up', async () => {
  // Low in the window: under the line there is room for three titles only.
  line = { top: 660, bottom: 700, left: 1092, right: 1424 }
  fileRow = { top: 706, bottom: 746, left: 1092, right: 1424 }
  const { banner, card, move, wait, boxOf, close } = await changes(burmese, 4)
  await move(null, banner)
  await wait(300)
  const shownCard = card() as HTMLElement
  expect(shownCard.getAttribute('data-popup')).toBe('left')
  expect([...shownCard.querySelectorAll('li')].map((title) => title.textContent)).toEqual(burmese)
  expect(shownCard.textContent).toContain('+4 more')
  // All of it is in the window, and still beside the Changes.
  const box = boxOf(shownCard)
  expect(box.bottom).toBe(view.height - MARGIN)
  expect(box.top).toBeGreaterThanOrEqual(MARGIN)
  expect(box.right).toBe(panelOf().left - GAP)
  expect(overlap(box, fileRow)).toBe(false)
  await close()
})

test('outside a panel the card is beside its line itself', async () => {
  line = { top: 120, bottom: 160, left: 1092, right: 1424 }
  fileRow = { top: 166, bottom: 206, left: 1092, right: 1424 }
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  const behind = { branch: 'main', commits: 3, titles: english, more: 0 }
  const group: ChangeGroup = { repository: null, name: 'shop', files: [], problem: null, behind }
  const update = { busy: false, updating: null, onUpdate: () => {} }
  const props = { groups: [group], checks: [], opened: null, others: [], onOpen: () => {}, onAlso: () => {}, update }
  await act(async () => root.render(createElement(ChangesTool, props)))
  const banner = holder.querySelector(`.${styles.behind}`) as HTMLElement
  await act(async () => banner.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
  await act(async () => vi.advanceTimersByTime(300))
  const card = document.querySelector<HTMLElement>('[role="tooltip"]')
  expect(card?.getAttribute('data-popup')).toBe('left')
  expect(card?.style.left).toBe(`${line.left - GAP - CARD.width}px`)
  await act(async () => root.unmount())
})
