import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

// The packages of this repository are TypeScript, so they are bundled instead of loaded when the app runs.
const ours = ['@vecdo/client', '@vecdo/engine', '@vecdo/protocol']

// Only a build for the test of updates (scripts/update-test.mjs) has these: its own data folder and feed, which it keeps
// also when macOS starts it again after the update. Every other build has none.
const testBuild = {
  __VECDO_TEST_HOME__: JSON.stringify(process.env.VECDO_TEST_HOME ?? ''),
  __VECDO_TEST_FEED__: JSON.stringify(process.env.VECDO_TEST_FEED ?? ''),
}

export default defineConfig({
  main: { define: testBuild, build: { externalizeDeps: { exclude: ours } } },
  preload: {
    build: {
      externalizeDeps: { exclude: ours },
      // A sandboxed preload script has to be CommonJS.
      rolldownOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: { plugins: [react()] },
})
