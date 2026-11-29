import { app, BrowserWindow, ipcMain } from 'electron'
import { clampZoom, type TagLevel } from '../shared/api'
import { showContextMenu, toggleFullScreen } from './menu'
import { updateSettings } from './settings'
import { addTag, getTags, removeTag, requestUnlock, searchTags } from './store'
import {
  currentBook,
  getAppState,
  openFilesDialog,
  openFolderDialog,
  reportPosition,
  sendTagsChanged,
  toggleBookmark
} from './viewer'

// IPC wiring only. Handlers delegate to the domain modules; no logic lives here.
export function registerIpcHandlers(): void {
  ipcMain.handle('get-state', () => getAppState())

  ipcMain.on('report-position', (_event, bookId: number, file: number, page: number) =>
    reportPosition(bookId, file, page)
  )
  ipcMain.on('toggle-bookmark', (_event, bookId: number, file: number, page: number) =>
    toggleBookmark(bookId, file, page)
  )
  ipcMain.on('show-context-menu', (event, bookId: number, file: number, page: number) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window) showContextMenu(window, bookId, file, page)
  })
  ipcMain.on('toggle-full-screen', (event) =>
    toggleFullScreen(BrowserWindow.fromWebContents(event.sender))
  )
  ipcMain.on('set-zoom', (_event, zoom: number) => {
    updateSettings({ zoom: clampZoom(zoom) })
  })
  // Tags are addressed by the file being read; main turns that into a path.
  const pathOf = (bookId: number, file: number): string | null => {
    const book = currentBook()
    return book && book.id === bookId ? (book.sources[file]?.path ?? null) : null
  }
  ipcMain.handle('get-tags', (_event, bookId: number, file: number) => {
    const path = pathOf(bookId, file)
    return path ? getTags(path) : null
  })
  ipcMain.handle('search-tags', (_event, bookId: number, file: number, query: string) => {
    const path = pathOf(bookId, file)
    return path ? searchTags(path, String(query ?? '')) : []
  })
  ipcMain.handle(
    'add-tag',
    async (_event, bookId: number, file: number, level: TagLevel['level'], name: string) => {
      const path = pathOf(bookId, file)
      if (!path) return 'Nothing is open.'
      const error = await addTag(path, level, name)
      sendTagsChanged()
      return error
    }
  )
  ipcMain.handle(
    'remove-tag',
    async (_event, bookId: number, file: number, level: TagLevel['level'], tagId: number) => {
      const path = pathOf(bookId, file)
      if (!path) return 'Nothing is open.'
      const error = await removeTag(path, level, tagId)
      sendTagsChanged()
      return error
    }
  )
  ipcMain.on('request-unlock', () => requestUnlock())

  ipcMain.on('quit', () => app.quit())
  ipcMain.on('open-files', () => void openFilesDialog())
  ipcMain.on('open-folder', () => void openFolderDialog())
}
