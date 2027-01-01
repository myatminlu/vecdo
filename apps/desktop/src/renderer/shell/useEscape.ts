import { useEffect, useRef } from 'react'
import { composing } from '../composer/MessageEditor.tsx'
import { escapeLeavesWhole } from '../panel/tools.ts'

// What Esc closes in the window. Of several things that are open it closes only the one on top, and it never stops an
// agent: that is ⌘. alone.

const OVER = '[role="menu"], [role="dialog"], [role="alertdialog"], [data-dim]'

const isHidden = (element: Element): boolean => {
  const selfVis = getComputedStyle(element).visibility
  if (selfVis === 'hidden' || selfVis === 'collapse') return true
  for (let cur: Element | null = element; cur; cur = cur.parentElement) {
    if (
      cur.hasAttribute('hidden') ||
      cur.getAttribute('aria-hidden') === 'true' ||
      cur.hasAttribute('inert') ||
      getComputedStyle(cur).display === 'none'
    ) {
      return true
    }
  }
  return false
}

const isField = (target: Element | null): boolean => {
  for (let cur = target; cur; cur = cur.parentElement) {
    if (cur.tagName === 'INPUT' || cur.tagName === 'TEXTAREA' || cur.tagName === 'SELECT') return true
    if (cur.hasAttribute('contenteditable')) {
      const ce = (cur.getAttribute('contenteditable') ?? '').toLowerCase()
      if (ce === 'false') return false
      if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true
    }
    if (cur instanceof HTMLElement && cur.isContentEditable) return true
  }
  return false
}

const hasOver = () => [...document.querySelectorAll(OVER)].some((element) => !isHidden(element))

/**
 * Esc does `closes`, unless the terminal, a field, a menu or a dialog has the key. `null`: nothing is open that it closes.
 * From a message box, where the keys are most of the time, it does `fromBox`: it closes the chat in the panel, and what is
 * written in either box stays there.
 *
 * Whether a menu or a dialog was open is seen before anything handles the key, so that the Esc that closes a dialog closes
 * only it.
 */
export function useEscape(closes: (() => void) | null, fromBox: (() => void) | null = null): void {
  const latest = useRef({ closes, fromBox })
  latest.current = { closes, fromBox }
  const listens = closes !== null || fromBox !== null
  useEffect(() => {
    if (!listens) return
    let overAtPress = false
    const onPress = (event: KeyboardEvent) => {
      if (event.key === 'Escape') overAtPress = hasOver()
    }
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const target = event.target instanceof Element ? event.target : null
      const over = overAtPress || hasOver()
      overAtPress = false
      // It only ends the word that is being written.
      if (composing(event)) return
      const inBox = target?.closest('[data-composer]') != null && latest.current.fromBox !== null
      const at = {
        terminal: target?.closest('.xterm') != null,
        field: isField(target),
        over,
        taken: event.defaultPrevented,
      }
      const does = inBox ? latest.current.fromBox : latest.current.closes
      if (!does || !escapeLeavesWhole(inBox ? { ...at, field: false } : at)) return
      event.preventDefault()
      does()
    }
    window.addEventListener('keydown', onPress, true)
    window.addEventListener('keydown', onEscape)
    return () => {
      window.removeEventListener('keydown', onPress, true)
      window.removeEventListener('keydown', onEscape)
    }
  }, [listens])
}
