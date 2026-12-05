// The contract between main, the preload script and the renderer. All three
// import this file, so it must stay free of Node and DOM specifics.

export interface SourceInfo {
  /** Absolute path of the archive or folder. */
  path: string
  /** File or folder name, for display. */
  name: string
  /** Null until the source has been indexed. */
  pageCount: number | null
  /** Set when the source could not be read; it then contributes no pages. */
  error?: string
}

/** A marked page. `page` is null for a whole-file bookmark made by another app. */
export interface Bookmark {
  file: string
  page: number | null
}

export interface TagInfo {
  id: number
  name: string
  /** A hidden tag in mindex, shown because hidden content is revealed there. */
  hidden?: boolean
}

/** One thing tags can be attached to: in mindex a comic, volume or chapter. */
export interface TagLevel {
  level: 'comic' | 'volume' | 'chapter' | 'file'
  /** What it is called: the comic's name, "Volume 3", the file name. */
  label: string
  tags: TagInfo[]
}

/** Everything the tag panel shows for the file being read. */
export interface TagPanelData {
  /** Where these tags live: in mindex's library, or only in minlay. */
  source: 'mindex' | 'local'
  /** Something is being left out because hidden content is concealed in mindex. */
  locked: boolean
  /** Mindex could reveal more if asked. */
  canUnlock: boolean
  levels: TagLevel[]
}

export interface Settings {
  resumeLastPage: boolean
  /** 1 = 100%. */
  zoom: number
  /** Whether the menu bar is shown. Off by default; the context menu has everything. */
  toolbarVisible: boolean
  /** Keep bookmarks and tags in mindex for files in its libraries, starting it if needed. */
  integrateMindex: boolean
  /** Pages follow each other with no gap. When off, a small gutter separates them. */
  seamless: boolean
  /** Scrolling stops at the end of each page; scrolling on jumps to the next. */
  pageJump: boolean
}

export interface BookState {
  /** Changes every time a book is opened; stale messages carry an old id. */
  id: number
  sources: SourceInfo[]
  /** Where to begin: an index into `sources` and a 0-based page within it. */
  start: { file: number; page: number }
  bookmarks: Bookmark[]
}

export interface AppState {
  book: BookState | null
  /** Something is being opened and is not on screen yet. */
  opening: boolean
  /** Shown instead of a book when nothing given on launch could be opened. */
  error: string | null
  settings: Settings
}

export interface SourceUpdate {
  bookId: number
  index: number
  source: SourceInfo
}

export type Command =
  | { type: 'zoom-in' }
  | { type: 'zoom-out' }
  | { type: 'zoom-reset' }
  | { type: 'next-page' }
  | { type: 'prev-page' }
  | { type: 'first-page' }
  | { type: 'last-page' }
  | { type: 'toggle-bookmark' }
  | { type: 'show-goto' }
  | { type: 'toggle-slider' }
  | { type: 'toggle-tags' }
  | { type: 'goto'; file: string; page: number }

type Unsubscribe = () => void

export interface MinlayApi {
  getState(): Promise<AppState>
  onStateChanged(callback: (state: AppState) => void): Unsubscribe
  onSourceUpdated(callback: (update: SourceUpdate) => void): Unsubscribe
  onBookmarksChanged(callback: (bookmarks: Bookmark[]) => void): Unsubscribe
  onCommand(callback: (command: Command) => void): Unsubscribe
  /** Tags may have changed, or become visible: refetch if showing them. */
  onTagsChanged(callback: () => void): Unsubscribe

  getTags(bookId: number, file: number): Promise<TagPanelData | null>
  searchTags(bookId: number, file: number, query: string): Promise<TagInfo[]>
  /** Resolves to an error message, or null when it worked. */
  addTag(bookId: number, file: number, level: TagLevel['level'], name: string): Promise<string | null>
  removeTag(bookId: number, file: number, level: TagLevel['level'], tagId: number): Promise<string | null>
  /** Asks mindex to prompt for the PIN that reveals hidden content. */
  requestUnlock(): void

  /** Tells main which page is being read, for progress and resume. */
  reportPosition(bookId: number, file: number, page: number): void
  toggleBookmark(bookId: number, file: number, page: number): void
  showContextMenu(bookId: number, file: number, page: number): void
  setZoom(zoom: number): void
  openFiles(): void
  openFolder(): void
  toggleFullScreen(): void
  quit(): void
}

export const ZOOM_MIN = 0.25
export const ZOOM_MAX = 4
export const ZOOM_STEP = 0.1

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom * 100) / 100))
}

/** URL of one page of the open book, served by the main process. */
export function pageUrl(bookId: number, file: number, page: number): string {
  return `minlay-page://book/${bookId}/${file}/${page}`
}
