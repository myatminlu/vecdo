import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/noto-sans-myanmar/400.css'
import '@fontsource/noto-sans-myanmar/500.css'
import '@fontsource/noto-sans-myanmar/600.css'
import '@fontsource/geist-mono/400.css'
import '../../desktop/src/renderer/tokens.css'
import './phone.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'

// Dark or light like the system, which a phone does too.
const light = matchMedia('(prefers-color-scheme: light)')
const show = () => {
  document.documentElement.dataset.theme = light.matches ? 'light' : 'dark'
}
light.addEventListener('change', show)
show()

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
