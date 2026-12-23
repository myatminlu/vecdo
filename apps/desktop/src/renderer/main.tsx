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
import { startKeepKeyboard } from './settings/keyboard.ts'
import { startSpelling } from './settings/spelling.ts'

// Which system the window is on, for what differs there, like the buttons of the window (tokens.css).
document.documentElement.dataset.platform = bridge?.platform ?? 'darwin'
// The chosen look first, so that the window never shows another one before it.
startAppearance()
// Whether Vecdo keeps the keyboard while the user types, which the app does not keep itself.
startKeepKeyboard()
// And whether words that are not right are underlined.
startSpelling()
// A list that fits again after it was scrolled loses the fade of its top (fade.ts).
keepFadesRight()
const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
