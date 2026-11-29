import { app, ipcMain } from 'electron'
import type { AppInfo } from '../shared/api'

// IPC wiring only. Handlers delegate to the domain modules; no logic lives here.
export function registerIpcHandlers(): void {
  ipcMain.handle('get-app-info', (): AppInfo => ({ version: app.getVersion() }))
}
