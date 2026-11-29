import { contextBridge, ipcRenderer } from 'electron'
import type { MinlayApi } from '../shared/api'

// Runs sandboxed: only `electron` may be imported here at runtime.
const api: MinlayApi = {
  getAppInfo: () => ipcRenderer.invoke('get-app-info')
}

contextBridge.exposeInMainWorld('minlay', api)
