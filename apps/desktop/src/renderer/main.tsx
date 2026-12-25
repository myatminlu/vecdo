import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
// Burmese looks the same on every system, also where it has no font of its own for it, as the owner chose on 2026-12-10.
import '@fontsource/noto-sans-myanmar/400.css'
import '@fontsource/noto-sans-myanmar/500.css'
import '@fontsource/noto-sans-myanmar/600.css'
import '@fontsource/geist-mono/400.css'
import './tokens.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { startAppearance } from './appearance/prefs.ts'
import { bridge } from './engine.ts'
import { keepFadesRight } from './fade.ts'
import { IdeaWindow } from './ideas/IdeaWindow.tsx'
import { startIdeaKey } from './ideas/key-choice.ts'
import { followPointer } from './parts/pointer.ts'
import { startKeepKeyboard } from './settings/keyboard.ts'
import { startSpelling } from './settings/spelling.ts'

// Which system the window is on, for what differs there, like the buttons of the window (tokens.css).
document.documentElement.dataset.platform = bridge?.platform ?? 'darwin'
// The chosen look first, so that the window never shows another one before it.
startAppearance()
// The box over the other apps of the computer is this page too, with nothing but the box in it (IdeaWindow).
const box = new URLSearchParams(location.search).get('view') === 'idea'
if (!box) {
  // Whether Vecdo keeps the keyboard while the user types, and the key of that box, which the app does not keep itself.
  startKeepKeyboard()
  startIdeaKey()
  // And whether words that are not right are underlined, which counts for that box too.
  startSpelling()
  // Where the pointer rests before something comes under it that one press lets happen (parts/useMeant.ts).
  followPointer()
}
// A list that fits again after it was scrolled loses the fade of its top (fade.ts).
keepFadesRight()
const root = document.getElementById('root')
if (root) {
  createRoot(root).render(<StrictMode>{box ? <IdeaWindow /> : <App />}</StrictMode>)
}
