import { contextBridge, ipcRenderer } from 'electron'
import type { MinlayApi } from '../shared/api'

// Runs sandboxed: only `electron` may be imported here at runtime.

function subscribe<T>(channel: string) {
  return (callback: (payload: T) => void): (() => void) => {
    const handler = (_event: unknown, payload: T): void => callback(payload)
    ipcRenderer.on(channel, handler)
    return () => ipcRenderer.removeListener(channel, handler)
  }
}

const api: MinlayApi = {
  getState: () => ipcRenderer.invoke('get-state'),
  onStateChanged: subscribe('state-changed'),
  onSourceUpdated: subscribe('source-updated'),
  onBookmarksChanged: subscribe('bookmarks-changed'),
  onCommand: subscribe('command'),
  onTagsChanged: subscribe('tags-changed'),

  getTags: (bookId, file) => ipcRenderer.invoke('get-tags', bookId, file),
  searchTags: (bookId, file, query) => ipcRenderer.invoke('search-tags', bookId, file, query),
  addTag: (bookId, file, level, name) => ipcRenderer.invoke('add-tag', bookId, file, level, name),
  removeTag: (bookId, file, level, tagId) => ipcRenderer.invoke('remove-tag', bookId, file, level, tagId),
  requestUnlock: () => ipcRenderer.send('request-unlock'),

  reportPosition: (bookId, file, page) => ipcRenderer.send('report-position', bookId, file, page),
  toggleBookmark: (bookId, file, page) => ipcRenderer.send('toggle-bookmark', bookId, file, page),
  showContextMenu: (bookId, file, page) => ipcRenderer.send('show-context-menu', bookId, file, page),
  setZoom: (zoom) => ipcRenderer.send('set-zoom', zoom),
  openFiles: () => ipcRenderer.send('open-files'),
  openFolder: () => ipcRenderer.send('open-folder'),
  toggleFullScreen: () => ipcRenderer.send('toggle-full-screen'),
  quit: () => ipcRenderer.send('quit')
}

contextBridge.exposeInMainWorld('minlay', api)
