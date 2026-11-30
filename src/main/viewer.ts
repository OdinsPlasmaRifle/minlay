import { dialog, type BrowserWindow } from 'electron'
import type { AppState, Bookmark, Command, SourceUpdate } from '../shared/api'
import { Book } from './book'
import type { LaunchArgs } from './cli'
import { getBookmarks, getProgress, setProgress } from './db'
import { addRecent, getSettings } from './settings'
import { fileStatus, listBookmarks, prepareFiles, setBookmark } from './store'

// The one open book and everything the window does with it: opening, progress,
// bookmarks and the context menu. Electron wiring lives in index.ts and ipc.ts.

const PROGRESS_DELAY_MS = 1000

let window: BrowserWindow | null = null
let book: Book | null = null
let error: string | null = null
let start = { file: 0, page: 0 }
/** The open book's bookmarks, wherever they are stored (see store.ts). */
let bookmarks: Bookmark[] = []

/** Latest position reported by the renderer, and whether it is saved yet. */
let position: { file: number; page: number } | null = null
let progressTimer: ReturnType<typeof setTimeout> | null = null
/** Unlike `position`, kept after it has been saved. */
let reading: { bookId: number; file: number; page: number } | null = null

/** Incremented per open, so a slow open that was overtaken can tell. */
let openGeneration = 0
/** Opens in progress. Above zero, the renderer shows that something is loading. */
let opening = 0
/** The key the open book was launched with, for the recent list. */
let recentKey: string | undefined

export function setWindow(win: BrowserWindow | null): void {
  window = win
}

export function getWindow(): BrowserWindow | null {
  return window
}

// The application menu lists things owned here (bookmarks, recent books).
// index.ts supplies the rebuild so this module does not depend on the menu.
let onMenuChanged: () => void = () => {}

export function setMenuChangedCallback(callback: () => void): void {
  onMenuChanged = callback
}

export function currentBook(): Book | null {
  return book
}

function send(channel: string, payload: unknown): void {
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload)
}

export function sendCommand(command: Command): void {
  send('command', command)
}

export function getAppState(): AppState {
  return {
    book: book && {
      id: book.id,
      sources: book.sources,
      start,
      bookmarks
    },
    opening: opening > 0,
    error,
    settings: getSettings()
  }
}

function sendState(): void {
  send('state-changed', getAppState())
  if (window && !window.isDestroyed()) {
    const name = book?.sources[start.file]?.name
    window.setTitle(name ? `${name} — Minlay` : 'Minlay')
  }
}

/** Pushes preferences the renderer acts on (the page gap) after one changes. */
export function sendSettingsChanged(): void {
  send('state-changed', getAppState())
}

function sendBookmarks(): void {
  if (book) send('bookmarks-changed', bookmarks)
  onMenuChanged()
}

/** Reloads the open book's bookmarks from wherever they live. */
export async function refreshBookmarks(): Promise<void> {
  const target = book
  if (!target) return
  const latest = await listBookmarks(target.paths)
  if (book !== target) return
  bookmarks = latest
  sendBookmarks()
}

/** Tells the renderer that tags, or what may be seen of them, changed. */
export function sendTagsChanged(): void {
  send('tags-changed', null)
}

/**
 * Finds out which of the book's files mindex manages, then loads bookmarks
 * from the right place. Runs after the first page is on screen, and again
 * when integration is switched or mindex reveals or conceals hidden content.
 */
export async function integrateBook(recordRecent = false): Promise<void> {
  const target = book
  if (!target) return
  await prepareFiles(target.paths)
  if (book !== target) return
  // A hidden comic must not show up in Open Recent.
  if (recordRecent && !target.paths.some((path) => fileStatus(path).hidden)) {
    addRecent({ paths: target.paths, key: recentKey })
  }
  await refreshBookmarks()
  sendTagsChanged()
}

/** The open book's bookmarks in reading order, with their source index. */
export function orderedBookmarks(): Array<Bookmark & { index: number }> {
  const target = book
  if (!target) return []
  return bookmarks
    .map((bookmark) => ({ ...bookmark, index: target.indexOfPath(bookmark.file) }))
    .sort((a, b) => a.index - b.index || (a.page ?? -1) - (b.page ?? -1))
}

// --- Opening -----------------------------------------------------------------

function clampIndex(value: number, length: number): number {
  return Math.min(Math.max(0, value), Math.max(0, length - 1))
}

/**
 * Where to begin. An explicit --file/--page wins, then the saved position
 * when resume is on and its file is still in the book, then the first page.
 */
function startPosition(target: Book, args: LaunchArgs): { file: number; page: number } {
  if (args.file !== undefined || args.page !== undefined) {
    return { file: clampIndex(args.file ?? 0, target.sources.length), page: args.page ?? 0 }
  }
  if (getSettings().resumeLastPage) {
    const saved = getProgress(target.key)
    const file = saved ? target.indexOfPath(saved.file) : -1
    if (saved && file !== -1) return { file, page: saved.page }
  }
  return { file: 0, page: 0 }
}

export async function openBook(args: LaunchArgs): Promise<void> {
  const generation = ++openGeneration
  // Said before any waiting, so the window never shows the empty "open a
  // file" screen while a large archive is still being read.
  opening++
  sendState()
  const next = await Book.create(args)

  let nextStart = { file: 0, page: 0 }
  if (next) {
    nextStart = startPosition(next, args)
    // Only the starting source is indexed before the first page is shown.
    const info = await next.indexSource(nextStart.file)
    nextStart.page = clampIndex(nextStart.page, info.pageCount ?? 0)
  }

  opening--
  if (generation !== openGeneration) {
    next?.close()
    return
  }

  flushProgress()
  book?.close()
  book = next
  recentKey = args.key
  // Shown at once from what minlay holds itself; mindex's are added below.
  bookmarks = next ? getBookmarks(next.paths) : []
  start = nextStart
  position = null
  error = next
    ? null
    : args.paths.length === 1
      ? `Could not open ${args.paths[0]}`
      : 'None of the given files could be opened.'
  sendState()
  onMenuChanged()

  if (!next) return
  // Not awaited: talking to mindex (and perhaps starting it) must never hold
  // up the first page.
  void integrateBook(true)
  void next.indexRemaining(nextStart.file, (index, source) => {
    if (book !== next) return
    const update: SourceUpdate = { bookId: next.id, index, source }
    send('source-updated', update)
  })
}

export async function openFilesDialog(): Promise<void> {
  if (!window) return
  const picked = await dialog.showOpenDialog(window, {
    title: 'Open',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Comic Archives', extensions: ['cbz', 'zip'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  })
  if (picked.canceled || picked.filePaths.length === 0) return
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  await openBook({ paths: [...picked.filePaths].sort(collator.compare) })
}

export async function openFolderDialog(): Promise<void> {
  if (!window) return
  const picked = await dialog.showOpenDialog(window, {
    title: 'Open Folder',
    properties: ['openDirectory']
  })
  if (picked.canceled || picked.filePaths.length === 0) return
  await openBook({ paths: picked.filePaths })
}

// --- Progress ----------------------------------------------------------------

export function reportPosition(bookId: number, file: number, page: number): void {
  if (!book || book.id !== bookId || !book.sources[file]) return
  position = { file, page }
  reading = { bookId, file, page }
  // The toolbar's Bookmark tick follows the page being read.
  if (getSettings().toolbarVisible) onMenuChanged()
  if (!progressTimer) progressTimer = setTimeout(flushProgress, PROGRESS_DELAY_MS)
}

/** The page being read, for menus that act on it. Null with no book open. */
export function currentPosition(): { bookId: number; file: number; page: number } | null {
  return book && reading && reading.bookId === book.id ? reading : null
}

/** Writes the latest position now. Called on a timer, and before it can be lost. */
export function flushProgress(): void {
  if (progressTimer) {
    clearTimeout(progressTimer)
    progressTimer = null
  }
  if (!book || !position) return
  setProgress(book.key, book.sources[position.file].path, position.page)
  position = null
}

// --- Bookmarks ---------------------------------------------------------------

function has(path: string, page: number | null): boolean {
  return bookmarks.some((bookmark) => bookmark.file === path && bookmark.page === page)
}

export function isBookmarked(path: string, page: number): boolean {
  // A whole-file bookmark shows on the first page of its file.
  return has(path, page) || (page === 0 && has(path, null))
}

/**
 * Ticking always adds a page bookmark. Unticking removes whatever is on the
 * page, which on a first page can be a page bookmark, a whole-file bookmark
 * (a chapter bookmarked in mindex), or both.
 */
export function toggleBookmark(bookId: number, file: number, page: number): void {
  if (!book || book.id !== bookId) return
  const path = book.sources[file]?.path
  if (!path) return

  const changes: Array<{ page: number | null; on: boolean }> = []
  if (isBookmarked(path, page)) {
    if (has(path, page)) changes.push({ page, on: false })
    if (page === 0 && has(path, null)) changes.push({ page: null, on: false })
  } else {
    changes.push({ page, on: true })
  }

  // Shown straight away; the store is then asked, and its answer replaces this.
  for (const change of changes) {
    bookmarks = change.on
      ? [...bookmarks, { file: path, page: change.page }]
      : bookmarks.filter((bookmark) => !(bookmark.file === path && bookmark.page === change.page))
  }
  sendBookmarks()

  void (async () => {
    for (const change of changes) await setBookmark(path, change.page, change.on)
    await refreshBookmarks()
  })()
}
