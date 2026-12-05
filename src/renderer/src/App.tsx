import { useCallback, useEffect, useState } from 'react'
import type { AppState } from '../../shared/api'
import { LoadingIndicator } from './components/Indicator'
import Strip from './components/Strip'
import { api } from './lib/api'

export function App(): React.JSX.Element | null {
  const [state, setState] = useState<AppState | null>(null)
  const [zoom, setZoom] = useState(1)

  useEffect(() => {
    api.getState().then((initial) => {
      setState(initial)
      setZoom(initial.settings.zoom)
    })
    const unsubscribers = [
      api.onStateChanged(setState),
      // Sources finish indexing one at a time after the book is on screen.
      api.onSourceUpdated((update) =>
        setState((prev) => {
          if (!prev?.book || prev.book.id !== update.bookId) return prev
          const sources = prev.book.sources.slice()
          sources[update.index] = update.source
          return { ...prev, book: { ...prev.book, sources } }
        })
      ),
      api.onBookmarksChanged((bookmarks) =>
        setState((prev) => (prev?.book ? { ...prev, book: { ...prev.book, bookmarks } } : prev))
      )
    ]
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
  }, [])

  const changeZoom = useCallback((next: number) => {
    setZoom(next)
    api.setZoom(next)
  }, [])

  // Ctrl+O, F11 and Esc work with or without a book open.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      // Esc quits, unless the strip used it to close something first.
      if (e.key === 'Escape') {
        if (!e.defaultPrevented) api.quit()
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        api.openFiles()
      } else if (e.key === 'F11') {
        e.preventDefault()
        api.toggleFullScreen()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  if (!state) return null

  const { book } = state
  const indexing = book?.sources.some((source) => source.pageCount === null) ?? false
  const hasPages = book?.sources.some((source) => (source.pageCount ?? 0) > 0) ?? false

  if (book && hasPages) {
    // Keyed by book so a new book starts from a clean strip.
    return (
      <Strip
        key={book.id}
        book={book}
        zoom={zoom}
        seamless={state.settings.seamless}
        pageJump={state.settings.pageJump}
        loading={state.opening}
        onZoomChange={changeZoom}
      />
    )
  }

  // Something is on its way: a file still being opened, or a book whose
  // first source is empty but may have pages coming. Stay on the dark reading
  // surface with the loading dots rather than flashing the "open a file" screen.
  if (state.opening || (book && indexing)) return <LoadingIndicator />

  return (
    <main
      className="flex h-full flex-col items-center justify-center gap-4 bg-[var(--background)] text-[var(--muted-foreground)]"
      // Same menu as when reading. No page is being read, so the id matches no
      // book and the items that need one come up disabled.
      onContextMenu={(e) => {
        e.preventDefault()
        api.showContextMenu(-1, 0, 0)
      }}
    >
      {state.error ? (
        <p className="max-w-md text-center text-sm text-red-500">{state.error}</p>
      ) : book ? (
        <p className="text-sm">No pages were found in what you opened.</p>
      ) : (
        <p className="text-sm">Open a comic archive or a folder of images.</p>
      )}
      <div className="flex gap-2">
        <button
          onClick={() => api.openFiles()}
          className="rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90 transition-opacity"
        >
          Open…
        </button>
        <button
          onClick={() => api.openFolder()}
          className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm text-[var(--foreground)] hover:bg-[var(--secondary)] transition-colors"
        >
          Open Folder…
        </button>
      </div>
    </main>
  )
}
