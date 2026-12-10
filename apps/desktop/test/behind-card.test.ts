// @vitest-environment jsdom
import type { FileChange } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import styles from '../src/renderer/panel/ChangesTool.module.css'
import { type ChangeGroup, ChangesTool } from '../src/renderer/panel/ChangesTool.tsx'
import { GAP, MARGIN } from '../src/renderer/parts/placing.ts'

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
  const holder = document.createElement('aside')
  document.body.append(holder)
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

test('what came to main opens left of its line, level with it, and a file under the line is clicked at once', async () => {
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
  expect(box).toMatchObject({ top: line.top, left: panelOf().left - GAP - CARD.width })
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
  await wait(150)
  expect(card()).toBeNull()
  await close()
})

test('the pointer goes over the gap from the line onto the card beside it, and the card stays', async () => {
  line = { top: 120, bottom: 160, left: 1092, right: 1424 }
  fileRow = { top: 166, bottom: 206, left: 1092, right: 1424 }
  const { banner, card, move, wait, close } = await changes(english, 0)
  await move(null, banner)
  await wait(300)
  await move(banner, null)
  await wait(100)
  await move(null, card())
  await wait(1000)
  expect(card()).not.toBeNull()
  await move(card(), null)
  await wait(150)
  expect(card()).toBeNull()
  await close()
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
  expect(fits.boxOf(fits.card() as HTMLElement)).toMatchObject({ top: line.top, left: MARGIN })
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
