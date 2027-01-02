/** Where these words stand in an element, whatever it has between them, like lines and links. `null`: they are not there. */
export function rangeOf(element: HTMLElement, words: string): Range | null {
  const wanted = lettersOf(words)
  const letters: string[] = []
  const places: { node: Node; at: number }[] = []
  const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const text = node.nodeValue ?? ''
    for (let at = 0; at < text.length; at++) {
      if (!text[at]?.trim()) continue
      letters.push(text[at] as string)
      places.push({ node, at })
    }
  }
  const from = wanted ? letters.join('').indexOf(wanted) : -1
  const [first, last] = [places[from], places[from + wanted.length - 1]]
  if (from < 0 || !first || !last) return null
  const range = document.createRange()
  range.setStart(first.node, first.at)
  range.setEnd(last.node, last.at + 1)
  return range
}

const lettersOf = (text: string): string => text.replace(/\s+/g, '')
