import { expect, test } from 'vitest'
import { flatOf, oneLineBreak, textOf } from '../src/renderer/composer/chips.ts'
import { partsOfNode, pointAt } from '../src/renderer/composer/editor.ts'

// Where the cursor of the composer goes, as the owner found on 0.1.0: after pasting a long Burmese text with empty lines
// the cursor stopped a few letters before its end. Chromium makes a <div> of each pasted line, and <div><br></div> of an
// empty one. Reading the box and placing the cursor have to count those the same way.

/** Stand-ins for the nodes of the box, with as much of the DOM as reading and placing use. */
class FakeText {
  readonly nodeType = 3
  readonly childNodes: never[] = []
  readonly textContent: string
  constructor(textContent: string) {
    this.textContent = textContent
  }
}
class FakeElement {
  readonly nodeType = 1
  readonly dataset: Record<string, string> = {}
  readonly tagName: string
  readonly childNodes: FakeNode[]
  constructor(tagName: string, childNodes: FakeNode[] = []) {
    this.tagName = tagName
    this.childNodes = childNodes
  }
  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join('')
  }
  closest(selector: string): FakeElement | null {
    return selector === '[data-chip]' && this.dataset.chip !== undefined ? this : null
  }
}
type FakeNode = FakeText | FakeElement
Object.assign(globalThis, { Node: { TEXT_NODE: 3 }, HTMLElement: FakeElement })

const text = (words: string) => new FakeText(words)
const div = (...children: FakeNode[]) => new FakeElement('DIV', children)
const br = () => new FakeElement('BR')
const box = (...children: FakeNode[]) => new FakeElement('DIV', children) as unknown as HTMLElement
const chip = (path: string) => {
  const element = new FakeElement('SPAN', [text(path.split('/').at(-1) ?? path)])
  element.dataset.chip = JSON.stringify({ k: 'folder', path })
  return element
}

/** The box as Chromium makes it when these lines are pasted into it: the first in place, then a <div> for each. */
function pasted(lines: string[]): HTMLElement {
  const [first = '', ...rest] = lines
  return box(text(first), ...rest.map((line) => (line ? div(text(line)) : div(br()))))
}

/** What comes before a point of the box, as a box of its own, to read with `partsOfNode`. */
function before(root: FakeNode, point: NonNullable<ReturnType<typeof pointAt>>): FakeNode[] {
  const out: FakeNode[] = []
  const walk = (node: FakeNode, into: FakeNode[]): boolean => {
    for (const child of node.childNodes as FakeNode[]) {
      if ('before' in point && child === (point.before as unknown)) return true
      if ('node' in point && child === (point.node as unknown)) {
        into.push(text(child.textContent.slice(0, point.offset)))
        return true
      }
      if (child instanceof FakeElement && child.childNodes.length > 0 && child.dataset.chip === undefined) {
        const copy = new FakeElement(child.tagName)
        into.push(copy)
        if (walk(child, copy.childNodes)) return true
        continue
      }
      into.push(child)
    }
    return false
  }
  walk(root, out)
  return out
}

/** Every place of the flat text lands where exactly the text before it is before the cursor. */
function everyPlaceFits(root: HTMLElement) {
  const whole = textOf(partsOfNode(root, true))
  const flat = flatOf(whole)
  for (let place = 0; place <= flat.length; place++) {
    const point = pointAt(root, place)
    expect(point, `place ${place}`).not.toBeNull()
    if (!point) continue
    const read = flatOf(textOf(partsOfNode(box(...before(root as unknown as FakeNode, point)), false)))
    expect(read, `place ${place} of ${JSON.stringify(flat)}`).toBe(flat.slice(0, place))
  }
  return whole
}

test('after an empty line, the cursor is where the words are, not a letter before', () => {
  // "a", an empty line, then "b": the <div> of "b" follows a line break, so it is no new line of its own.
  const root = pasted(['a', '', 'b'])
  expect(textOf(partsOfNode(root, true))).toBe('a\n\nb')
  expect(pointAt(root, 4)).toEqual({ node: (root.childNodes[2] as unknown as FakeElement).childNodes[0], offset: 1 })
  everyPlaceFits(root)
})

test('a long Burmese list with empty lines, like one from a chat app, ends where its last letter is', () => {
  const lines = [
    'ဈေးနှုန်းစာရင်း',
    '',
    'ကော်ဖီ တစ်ခွက် ၃,၅၀၀ ကျပ်',
    'လက်ဖက်ရည် ၂,၀၀၀ ကျပ်',
    '',
    'မုန့်ဟင်းခါး ၂,၅၀၀ ကျပ်',
    'ရှမ်းခေါက်ဆွဲ ၃,၀၀၀ ကျပ်',
    '',
    'စုစုပေါင်း ၁၁,၀၀၀ ကျပ်',
    'ကျေးဇူးပါ 🙏‍👨‍👩‍👧 ‌ ‍\tတ',
  ]
  const root = pasted(lines)
  expect(everyPlaceFits(root)).toBe(lines.join('\n'))
  const last = root.childNodes[root.childNodes.length - 1] as unknown as FakeElement
  expect(pointAt(root, lines.join('\n').length)).toEqual({ node: last.childNodes[0], offset: lines.at(-1)?.length })
})

test('line breaks of text, <br>, blocks and chips together still count the same both ways', () => {
  everyPlaceFits(box(text('see '), chip('/Users/me/Shop'), div(text('then')), div(br()), div(br()), div(text('end'))))
  everyPlaceFits(box(text('one\ntwo\n'), div(text('three')), text('four'), br(), text('five')))
  everyPlaceFits(box(div(text('first')), div(chip('/x')), div(br()), div(text('last'))))
  everyPlaceFits(pasted(['x'.repeat(10_000), '', 'y']))
})

test('the line breaks of Windows and old Macs become the one of the box', () => {
  expect(oneLineBreak('a\r\nb\rc\nd\r\n')).toBe('a\nb\nc\nd\n')
  expect(oneLineBreak('ဈေး\r\n\r\nနှုန်း')).toBe('ဈေး\n\nနှုန်း')
})
