import { app, BrowserWindow, Menu } from 'electron'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { parseArgs, type LaunchArgs } from './cli'
import { closeDb, initDb } from './db'
import { disconnectMindex, setMindexListeners } from './mindex'
import { registerIpcHandlers } from './ipc'
import { handlePageRequests, registerPageScheme } from './protocol'
import { buildAppMenu, trackFullScreen } from './menu'
import {
  currentBook,
  flushProgress,
  integrateBook,
  openBook,
  setMenuChangedCallback,
  refreshBookmarks,
  sendTagsChanged,
  setWindow
} from './viewer'

// Pinned so the userData directory is `minlay` in dev and when packaged
// (productName would otherwise make it `Minlay`). Must come before the
// single-instance lock, which is keyed on that directory.
app.setName('minlay')

registerPageScheme()

// argv is [electron, app, ...args] in development and [minlay, ...args] once packaged.
const launchArgs = parseArgs(process.argv.slice(app.isPackaged ? 1 : 2), process.cwd())

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1100,
    height: 900,
    minWidth: 400,
    minHeight: 300,
    title: 'Minlay',
    backgroundColor: '#111111',
    // Reading mode. F11 leaves it for a maximised window.
    fullscreen: true,
    icon: join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  mainWindow = window
  setWindow(window)

  trackFullScreen(window)
  buildAppMenu()

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // Zoom is the viewer's own; Chromium's pinch zoom must not fight it. Set
  // per load, because it needs a live frame.
  window.webContents.on('did-finish-load', () => {
    window.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {})
  })
  // The title names the open file; the page's own <title> must not replace it.
  window.on('page-title-updated', (event) => event.preventDefault())
  // The window only ever shows the app itself.
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  // Returning from another app is when its changes are worth picking up.
  window.on('focus', () => {
    void refreshBookmarks()
    sendTagsChanged()
  })
  window.on('close', flushProgress)
  window.on('closed', () => {
    mainWindow = null
    setWindow(null)
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    window.loadURL(devUrl)
  } else {
    window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/**
 * Writes down how to start minlay, where mindex looks for it. That is what
 * lets mindex offer minlay as a reader without the user browsing for it,
 * however minlay was installed.
 */
function recordLaunchCommand(): void {
  // An AppImage is mounted somewhere new each run; its own path is the stable one.
  const exec = process.env.APPIMAGE
    ? [process.env.APPIMAGE]
    : app.isPackaged
      ? [process.execPath]
      : [process.execPath, app.getAppPath()]
  try {
    const dir = join(app.getPath('appData'), 'min-shared')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'minlay.json'), JSON.stringify({ exec }, null, 2))
  } catch (err) {
    console.error('could not record the launch command', err)
  }
}

// One window, one instance: a second launch hands its arguments to the first.
// They travel as additionalData because Chromium rewrites the raw argv.
if (!app.requestSingleInstanceLock(launchArgs as unknown as Record<string, unknown>)) {
  app.quit()
} else {
  app.on('second-instance', (_event, _argv, _cwd, additionalData) => {
    const args = additionalData as LaunchArgs | undefined
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
    // A bare launch just brings the window forward and keeps the open book.
    if (args && Array.isArray(args.paths) && args.paths.length > 0) void openBook(args)
  })

  app.whenReady().then(() => {
    initDb()
    recordLaunchCommand()
    setMindexListeners({
      notification: (method) => {
        if (method === 'bookmarks.changed') void refreshBookmarks()
        else if (method === 'tags.changed') sendTagsChanged()
        // What mindex will show has changed, so which files are locked has too.
        else if (method === 'visibility.changed') void integrateBook()
      },
      // Bookmarks fall back to minlay's own until mindex is reachable again.
      disconnected: () => void refreshBookmarks()
    })
    handlePageRequests(currentBook)
    registerIpcHandlers()
    // No application-wide menu: the toolbar is put on the window only when
    // the preference asks for it (see menu.ts).
    Menu.setApplicationMenu(null)
    setMenuChangedCallback(buildAppMenu)
    createWindow()
    if (launchArgs.paths.length > 0) void openBook(launchArgs)
  })

  app.on('window-all-closed', () => {
    app.quit()
  })

  app.on('will-quit', () => {
    flushProgress()
    currentBook()?.close()
    disconnectMindex()
    closeDb()
  })
}
