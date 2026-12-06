import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

// The packages of this repository are TypeScript, so they are bundled instead of loaded when the app runs.
const ours = ['@vecdo/client', '@vecdo/engine', '@vecdo/protocol']

export default defineConfig({
  main: { build: { externalizeDeps: { exclude: ours } } },
  preload: {
    build: {
      externalizeDeps: { exclude: ours },
      // A sandboxed preload script has to be CommonJS.
      rolldownOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: { plugins: [react()] },
})
