import type { MinlayApi } from '../../../shared/api'

declare global {
  interface Window {
    minlay: MinlayApi
  }
}

// The renderer's only route to the main process.
export const api: MinlayApi = window.minlay
