import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The renderer may load its own files and pages of the open book, nothing
// else. Added at build time only: the dev server needs inline scripts and a
// websocket for hot reload, which this policy forbids.
function contentSecurityPolicy(): Plugin {
  const policy = "default-src 'self'; img-src 'self' minlay-page:; style-src 'self' 'unsafe-inline'"
  return {
    name: 'minlay-csp',
    apply: 'build',
    transformIndexHtml: (html) =>
      html.replace(
        '<head>',
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`
      )
  }
}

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
    plugins: [react(), tailwindcss(), contentSecurityPolicy()]
  }
})
