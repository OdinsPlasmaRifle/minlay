import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  // Dependencies (better-sqlite3, yauzl) stay external and load from node_modules.
  main: {},
  // The preload runs in a sandboxed renderer, which cannot require from
  // node_modules, so anything it imports must be bundled in.
  preload: {
    build: { externalizeDeps: false }
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve('src/renderer/src')
      }
    },
    plugins: [react(), tailwindcss()]
  }
})
