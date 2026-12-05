import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { basename } from 'path'
import { isMindexAvailable } from './mindex'
import { clearRecent, getRecent, getSettings, updateSettings, type RecentEntry } from './settings'
import {
  currentBook,
  currentPosition,
  getWindow,
  integrateBook,
  isBookmarked,
  openBook,
  openFilesDialog,
  openFolderDialog,
  orderedBookmarks,
  sendCommand,
  sendSettingsChanged,
  toggleBookmark
} from './viewer'

// One menu, shown two ways: as the toolbar (the application menu bar, off by
// default) and as the right-click menu. Both come from `menuTemplate`, so an
// action is always in the same place.
//
// Shortcuts are handled in the renderer, where the scroll position lives. The
// menus only display them (`registerAccelerator: false`), so nothing fires twice.

type Item = MenuItemConstructorOptions

function shown(accelerator: string): Pick<Item, 'accelerator' | 'registerAccelerator'> {
  return { accelerator, registerAccelerator: false }
}

function recentLabel(entry: RecentEntry): string {
  const first = basename(entry.paths[0])
  return entry.paths.length === 1 ? first : `${first} (+${entry.paths.length - 1} more)`
}

function recentSubmenu(): Item {
  const recent = getRecent()
  return {
    label: 'Open Recent',
    enabled: recent.length > 0,
    submenu: [
      ...recent.map(
        (entry): Item => ({
          label: recentLabel(entry),
          click: () => void openBook({ paths: entry.paths, key: entry.key })
        })
      ),
      { type: 'separator' },
      {
        label: 'Clear Recent',
        click: () => {
          clearRecent()
          buildAppMenu()
        }
      }
    ]
  }
}

function bookmarksSubmenu(): Item {
  const book = currentBook()
  const bookmarks = orderedBookmarks()
  return {
    label: 'Bookmarks',
    enabled: bookmarks.length > 0,
    submenu: bookmarks.map((bookmark) => {
      const name = book!.sources[bookmark.index].name
      return {
        label: bookmark.page === null ? name : `${name} — page ${bookmark.page + 1}`,
        click: () => sendCommand({ type: 'goto', file: bookmark.file, page: bookmark.page ?? 0 })
      }
    })
  }
}

/** The page a menu acts on: where the reader is, as last reported. */
interface Target {
  bookId: number
  file: number
  page: number
}

function menuTemplate(target: Target | null): Item[] {
  const book = currentBook()
  const hasBook = book !== null
  const path = target ? book?.sources[target.file]?.path : undefined

  return [
    {
      label: 'File',
      submenu: [
        { label: 'Open File…', ...shown('CmdOrCtrl+O'), click: () => void openFilesDialog() },
        { label: 'Open Folder…', click: () => void openFolderDialog() },
        recentSubmenu(),
        { type: 'separator' },
        { label: 'Quit', ...shown('Esc'), click: () => app.quit() }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Zoom In', ...shown('CmdOrCtrl+Plus'), click: () => sendCommand({ type: 'zoom-in' }) },
        { label: 'Zoom Out', ...shown('CmdOrCtrl+-'), click: () => sendCommand({ type: 'zoom-out' }) },
        { label: 'Actual Size', ...shown('CmdOrCtrl+0'), click: () => sendCommand({ type: 'zoom-reset' }) },
        { type: 'separator' },
        { label: 'Full Screen', ...shown('F11'), click: () => toggleFullScreen(getWindow()) },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' } as Item])
      ]
    },
    {
      label: 'Read',
      submenu: [
        { label: 'Next Page', enabled: hasBook, ...shown('PageDown'), click: () => sendCommand({ type: 'next-page' }) },
        { label: 'Previous Page', enabled: hasBook, ...shown('PageUp'), click: () => sendCommand({ type: 'prev-page' }) },
        { label: 'First Page', enabled: hasBook, ...shown('Home'), click: () => sendCommand({ type: 'first-page' }) },
        { label: 'Last Page', enabled: hasBook, ...shown('End'), click: () => sendCommand({ type: 'last-page' }) },
        { label: 'Go to Page…', enabled: hasBook, ...shown('CmdOrCtrl+G'), click: () => sendCommand({ type: 'show-goto' }) },
        { label: 'Page Slider', enabled: hasBook, ...shown('CmdOrCtrl+L'), click: () => sendCommand({ type: 'toggle-slider' }) },
        { label: 'Tags', enabled: hasBook, ...shown('CmdOrCtrl+T'), click: () => sendCommand({ type: 'toggle-tags' }) },
        { type: 'separator' },
        {
          label: 'Bookmark',
          type: 'checkbox',
          enabled: path !== undefined,
          checked: path !== undefined && isBookmarked(path, target!.page),
          ...shown('CmdOrCtrl+B'),
          click: () => {
            if (target) toggleBookmark(target.bookId, target.file, target.page)
          }
        },
        bookmarksSubmenu()
      ]
    },
    {
      label: 'Preferences',
      submenu: [
        {
          label: 'Resume on Last Page',
          type: 'checkbox',
          checked: getSettings().resumeLastPage,
          click: (item) => {
            updateSettings({ resumeLastPage: item.checked })
            buildAppMenu()
          }
        },
        {
          label: 'Seamless Pages',
          type: 'checkbox',
          checked: getSettings().seamless,
          click: (item) => {
            updateSettings({ seamless: item.checked })
            sendSettingsChanged()
            buildAppMenu()
          }
        },
        {
          // For comics made of separate pages: scrolling stops at the end of
          // a page, and scrolling on jumps to the next one.
          label: 'Page Jump',
          type: 'checkbox',
          checked: getSettings().pageJump,
          click: (item) => {
            updateSettings({ pageJump: item.checked })
            sendSettingsChanged()
            buildAppMenu()
          }
        },
        {
          // Bookmarks and tags for files in mindex's libraries are then kept
          // in mindex, which is started in the background when needed.
          label: 'Integrate with Mindex',
          type: 'checkbox',
          enabled: isMindexAvailable(),
          checked: isMindexAvailable() && getSettings().integrateMindex,
          click: (item) => {
            updateSettings({ integrateMindex: item.checked })
            void integrateBook()
            buildAppMenu()
          }
        },
        {
          label: 'Toolbar Visible',
          type: 'checkbox',
          checked: getSettings().toolbarVisible,
          click: (item) => {
            updateSettings({ toolbarVisible: item.checked })
            buildAppMenu()
          }
        }
      ]
    }
  ]
}

/**
 * Puts the toolbar on the window, or takes it off. Rebuilt whenever something
 * it shows changes: the book, the page being read, bookmarks, recent files,
 * preferences.
 *
 * A hidden toolbar is removed outright rather than just hidden: switching in
 * and out of full screen brings a merely hidden menu bar back.
 */
export function buildAppMenu(): void {
  const window = getWindow()
  if (!window || window.isDestroyed()) return
  if (getSettings().toolbarVisible) {
    window.setMenu(Menu.buildFromTemplate(menuTemplate(currentPosition())))
    window.setMenuBarVisibility(true)
  } else {
    window.removeMenu()
  }
}

export function showContextMenu(window: BrowserWindow, bookId: number, file: number, page: number): void {
  const book = currentBook()
  const target = book && book.id === bookId && book.sources[file] ? { bookId, file, page } : null
  Menu.buildFromTemplate(menuTemplate(target)).popup({ window })
}

// --- Full screen ------------------------------------------------------------

/** Full screen is the reading mode. Leaving it gives a maximised window. */
export function toggleFullScreen(window: BrowserWindow | null | undefined): void {
  if (!window) return
  window.setFullScreen(!window.isFullScreen())
}

/** Call once per window. */
export function trackFullScreen(window: BrowserWindow): void {
  // The window system drops or restores the menu bar on its own while a mode
  // switch settles, after the event has fired. Putting the toolbar back
  // straight away is not enough, so it is applied again once things are still.
  const settle = (): void => {
    buildAppMenu()
    for (const delay of [150, 600]) setTimeout(buildAppMenu, delay)
  }
  window.on('leave-full-screen', () => {
    window.maximize()
    settle()
  })
  window.on('enter-full-screen', settle)
}
