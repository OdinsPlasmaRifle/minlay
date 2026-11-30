import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { clampZoom, pageUrl, ZOOM_STEP, type BookState, type Command } from '../../../shared/api'
import { api } from '../lib/api'
import {
  computeLayout,
  DEFAULT_PAGE_SIZE,
  PAGE_GAP,
  pageAt,
  pageKey,
  type PageRef,
  type Size
} from '../lib/layout'
import GoToPage from './GoToPage'
import Indicator from './Indicator'
import PageSlider from './PageSlider'
import TagPanel from './TagPanel'

interface StripProps {
  book: BookState
  zoom: number
  /** No gap between pages. */
  seamless: boolean
  /** Another book is being opened over this one. */
  loading: boolean
  onZoomChange(zoom: number): void
}

/** Pages kept mounted outside the viewport. The ones ahead are the prefetch. */
const MOUNT_BEHIND = 2
const MOUNT_AHEAD = 3

/** Wheel distance that makes one zoom step; smaller trackpad deltas accumulate. */
const WHEEL_ZOOM_THRESHOLD = 50

/**
 * The reader's place, as "this fraction of this page sits at this height in
 * the viewport". Everything that moves pages around (a page turning out
 * taller than estimated, zooming, earlier chapters arriving above) restores
 * the scroll position from it, so the reader never loses their spot.
 */
interface Anchor extends PageRef {
  frac: number
  viewY: number
}

interface View {
  first: number
  last: number
  current: number
}

/** The continuous strip of pages: layout, virtualisation, scrolling and input. */
export default function Strip({
  book,
  zoom,
  seamless,
  loading,
  onZoomChange
}: StripProps): React.JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const [viewportWidth, setViewportWidth] = useState(0)

  // Natural sizes learned as images load. A ref plus a version counter, so a
  // burst of loads costs one relayout rather than one each.
  const sizes = useRef(new Map<string, Size>())
  const [sizesVersion, bumpSizes] = useReducer((n: number) => n + 1, 0)
  const bumpPending = useRef(false)
  const [estimate, setEstimate] = useState<Size | null>(null)
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())

  const anchor = useRef<Anchor>({ ...book.start, frac: 0, viewY: 0 })
  const horizontal = useRef(0.5)
  const [view, setView] = useState<View>({ first: 0, last: -1, current: -1 })
  const [gotoOpen, setGotoOpen] = useState(false)
  const [sliderOpen, setSliderOpen] = useState(false)
  const [tagsOpen, setTagsOpen] = useState(false)

  // Every page of every source indexed so far, in reading order.
  const pages = useMemo(() => {
    const list: PageRef[] = []
    book.sources.forEach((source, file) => {
      for (let page = 0; page < (source.pageCount ?? 0); page++) list.push({ file, page })
    })
    return list
  }, [book.sources])

  const indexByKey = useMemo(() => {
    const map = new Map<string, number>()
    pages.forEach((ref, i) => map.set(pageKey(ref), i))
    return map
  }, [pages])

  const layout = useMemo(
    () =>
      computeLayout(
        pages,
        (ref) => sizes.current.get(pageKey(ref)) ?? estimate ?? DEFAULT_PAGE_SIZE,
        viewportWidth,
        zoom,
        seamless ? 0 : PAGE_GAP
      ),
    // sizesVersion stands in for the contents of the sizes ref.
    [pages, estimate, viewportWidth, zoom, seamless, sizesVersion]
  )

  const bookmarked = useMemo(() => {
    const fileByPath = new Map(book.sources.map((source, i) => [source.path, i]))
    const keys = new Set<string>()
    for (const bookmark of book.bookmarks) {
      const file = fileByPath.get(bookmark.file)
      // A whole-file bookmark shows on the first page of its file.
      if (file !== undefined) keys.add(pageKey({ file, page: bookmark.page ?? 0 }))
    }
    return keys
  }, [book.sources, book.bookmarks])

  // Records where the reader is and which pages should be mounted.
  const updateView = useCallback(() => {
    const el = scroller.current
    if (!el || pages.length === 0) return
    const { scrollTop, clientHeight, scrollLeft, clientWidth } = el

    const centre = scrollTop + clientHeight / 2
    const current = pageAt(layout, centre)
    anchor.current = {
      ...pages[current],
      frac: Math.min(1, Math.max(0, (centre - layout.tops[current]) / layout.heights[current])),
      viewY: clientHeight / 2
    }
    horizontal.current = layout.width > 0 ? (scrollLeft + clientWidth / 2) / layout.width : 0.5

    const first = Math.max(0, pageAt(layout, scrollTop) - MOUNT_BEHIND)
    const last = Math.min(pages.length - 1, pageAt(layout, scrollTop + clientHeight) + MOUNT_AHEAD)
    setView((prev) =>
      prev.first === first && prev.last === last && prev.current === current
        ? prev
        : { first, last, current }
    )
  }, [layout, pages])

  // Whenever the layout changes, put the anchored point back where it was.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || viewportWidth === 0 || pages.length === 0) return
    const at = anchor.current
    const index = indexByKey.get(pageKey(at)) ?? Math.min(pages.length - 1, Math.max(0, view.current))
    // Only when it would actually move: assigning a scroll position cuts off
    // a smooth wheel scroll in progress, which reads as a stutter.
    const top = layout.tops[index] + at.frac * layout.heights[index] - at.viewY
    const left = horizontal.current * layout.width - el.clientWidth / 2
    if (Math.abs(el.scrollTop - top) >= 1) el.scrollTop = top
    if (Math.abs(el.scrollLeft - left) >= 1) el.scrollLeft = left
    updateView()
    // Runs for layout changes only; view.current is just a fallback read.
  }, [layout, indexByKey])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    setViewportWidth(el.clientWidth)
    const observer = new ResizeObserver(() => setViewportWidth(el.clientWidth))
    observer.observe(el)
    el.focus()
    return () => observer.disconnect()
  }, [])

  const current = view.current >= 0 ? pages[view.current] : undefined

  useEffect(() => {
    if (current) api.reportPosition(book.id, current.file, current.page)
    // Keyed on the position itself, not the object identity.
  }, [book.id, current?.file, current?.page])

  // --- Navigation and zoom ---------------------------------------------------

  const jumpTo = useCallback(
    (index: number) => {
      const el = scroller.current
      if (!el || index < 0 || index >= pages.length) return
      anchor.current = { ...pages[index], frac: 0, viewY: 0 }
      el.scrollTop = layout.tops[index]
      updateView()
    },
    [layout, pages, updateView]
  )

  const turnPage = useCallback(
    (direction: 1 | -1) => {
      const el = scroller.current
      if (!el || pages.length === 0) return
      const top = pageAt(layout, el.scrollTop + 1)
      if (direction === 1) jumpTo(top + 1)
      // Going back first returns to the top of the page being read.
      else jumpTo(el.scrollTop - layout.tops[top] > 4 ? top : top - 1)
    },
    [jumpTo, layout, pages.length]
  )

  const stepZoom = useCallback(
    (steps: number) => onZoomChange(clampZoom(zoom + steps * ZOOM_STEP)),
    [onZoomChange, zoom]
  )

  const toggleBookmark = useCallback(() => {
    if (current) api.toggleBookmark(book.id, current.file, current.page)
  }, [book.id, current])

  // Commands from the application and context menus.
  const runCommand = useRef<(command: Command) => void>(() => {})
  runCommand.current = (command) => {
    switch (command.type) {
      case 'zoom-in':
        return stepZoom(1)
      case 'zoom-out':
        return stepZoom(-1)
      case 'zoom-reset':
        return onZoomChange(1)
      case 'next-page':
        return turnPage(1)
      case 'prev-page':
        return turnPage(-1)
      case 'toggle-bookmark':
        return toggleBookmark()
      case 'show-goto':
        return setGotoOpen(true)
      case 'toggle-slider':
        return setSliderOpen((open) => !open)
      case 'toggle-tags':
        return setTagsOpen((open) => !open)
      case 'goto': {
        const file = book.sources.findIndex((source) => source.path === command.file)
        const index = indexByKey.get(pageKey({ file, page: command.page }))
        if (index !== undefined) jumpTo(index)
      }
    }
  }
  useEffect(() => api.onCommand((command) => runCommand.current(command)), [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const ctrl = e.ctrlKey || e.metaKey
      // The go-to field and the slider use these keys themselves.
      const typing = e.target instanceof HTMLInputElement
      if (ctrl && !e.altKey) {
        if (e.key === '+' || e.key === '=') stepZoom(1)
        else if (e.key === '-' || e.key === '_') stepZoom(-1)
        else if (e.key === '0') onZoomChange(1)
        else if (e.key.toLowerCase() === 'b') toggleBookmark()
        else if (e.key.toLowerCase() === 'g') setGotoOpen(true)
        else if (e.key.toLowerCase() === 'l') setSliderOpen((open) => !open)
        else if (e.key.toLowerCase() === 't') setTagsOpen((open) => !open)
        else return
      } else if (typing) {
        return
      } else if (!e.altKey && !e.shiftKey) {
        if (e.key === 'PageDown' || e.key === 'ArrowRight') turnPage(1)
        else if (e.key === 'PageUp' || e.key === 'ArrowLeft') turnPage(-1)
        else return
      } else {
        return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onZoomChange, stepZoom, toggleBookmark, turnPage])

  // Esc closes whatever is open on top of the pages, one thing at a time.
  // Only with nothing open does it reach App, which quits. Captured, so this
  // always runs before App's listener and can claim the key.
  useEffect(() => {
    const onEscape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      if (gotoOpen) setGotoOpen(false)
      else if (tagsOpen) setTagsOpen(false)
      else if (sliderOpen) setSliderOpen(false)
      else return
      e.preventDefault()
      scroller.current?.focus()
    }
    window.addEventListener('keydown', onEscape, { capture: true })
    return () => window.removeEventListener('keydown', onEscape, { capture: true })
  }, [gotoOpen, tagsOpen, sliderOpen])

  // Ctrl + wheel zooms. Registered by hand because React's wheel listeners are
  // passive and could not stop the scroll.
  const wheelRemainder = useRef(0)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      wheelRemainder.current += e.deltaY
      if (Math.abs(wheelRemainder.current) < WHEEL_ZOOM_THRESHOLD) return
      // One step per notch, however far a single notch reports it moved.
      stepZoom(wheelRemainder.current > 0 ? -1 : 1)
      wheelRemainder.current = 0
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [stepZoom])

  // --- Page loading ----------------------------------------------------------

  const onPageLoad = (ref: PageRef, img: HTMLImageElement): void => {
    if (!img.naturalWidth || !img.naturalHeight) return
    // Pages are mounted a few ahead of the viewport, but the browser only
    // decodes an image when it is about to be painted, which shows as a blank
    // flash as the page scrolls in. Decoding now means it is ready by then.
    img.decode().catch(() => {})
    const size = { w: img.naturalWidth, h: img.naturalHeight }
    sizes.current.set(pageKey(ref), size)
    // The first real page is a far better guess for the rest than the default.
    setEstimate((prev) => prev ?? size)
    if (bumpPending.current) return
    bumpPending.current = true
    requestAnimationFrame(() => {
      bumpPending.current = false
      bumpSizes()
    })
  }

  // Closing an overlay hands the keyboard back to the strip.
  const closeGoto = useCallback(() => {
    setGotoOpen(false)
    scroller.current?.focus()
  }, [])
  const closeSlider = useCallback(() => {
    setSliderOpen(false)
    scroller.current?.focus()
  }, [])

  const closeTags = useCallback(() => {
    setTagsOpen(false)
    scroller.current?.focus()
  }, [])

  const multiFile = book.sources.length > 1
  const allIndexed = book.sources.every((source) => source.pageCount !== null)
  const currentSource = current ? book.sources[current.file] : book.sources[0]

  const mounted: number[] = []
  for (let i = view.first; i <= view.last; i++) mounted.push(i)

  return (
    <>
      <div
        ref={scroller}
        tabIndex={0}
        onScroll={updateView}
        onContextMenu={(e) => {
          e.preventDefault()
          if (current) api.showContextMenu(book.id, current.file, current.page)
        }}
        className="h-full overflow-auto outline-none [scrollbar-width:none]"
      >
        <div className="relative" style={{ width: layout.width, height: layout.height }}>
          {mounted.map((index) => {
            const ref = pages[index]
            const key = pageKey(ref)
            return (
              <div
                key={key}
                data-page={key}
                // No fill of its own: a page that is not ready yet should be
                // indistinguishable from the background, not a lighter box.
                className="absolute"
                style={{
                  top: layout.tops[index],
                  left: (layout.width - layout.widths[index]) / 2,
                  width: layout.widths[index],
                  height: layout.heights[index]
                }}
              >
                {failed.has(key) ? (
                  <div className="flex h-full items-center justify-center text-sm text-neutral-500">
                    This page could not be loaded.
                  </div>
                ) : (
                  <img
                    src={pageUrl(book.id, ref.file, ref.page)}
                    alt=""
                    // If a page does reach the viewport undecoded, finish it
                    // before painting rather than painting it blank first.
                    decoding="sync"
                    draggable={false}
                    className="block h-full w-full select-none"
                    onLoad={(e) => onPageLoad(ref, e.currentTarget)}
                    onError={() => setFailed((prev) => new Set(prev).add(key))}
                  />
                )}
                {bookmarked.has(key) && (
                  <div
                    className="absolute right-3 top-0 h-9 w-6 bg-sky-500 shadow-md"
                    style={{ clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 78%, 0 100%)' }}
                    title="Bookmarked"
                  />
                )}
              </div>
            )
          })}
        </div>
      </div>
      {current && !sliderOpen && (
        <Indicator
          // Several files are one book: count across all of them, once every
          // file has been indexed and the total is known.
          page={multiFile ? (allIndexed ? view.current + 1 : current.page + 1) : current.page + 1}
          pageCount={multiFile ? (allIndexed ? pages.length : null) : currentSource.pageCount}
          name={currentSource.name}
          within={
            multiFile
              ? {
                  page: current.page + 1,
                  pageCount: currentSource.pageCount,
                  file: current.file + 1,
                  fileCount: book.sources.length
                }
              : undefined
          }
          bookmarked={bookmarked.has(pageKey(current))}
          zoom={zoom}
          // Until the first page has arrived there is nothing to look at yet.
          loading={loading || estimate === null}
        />
      )}
      {current && sliderOpen && (
        <PageSlider
          count={pages.length}
          index={view.current}
          label={
            multiFile
              ? `${currentSource.name} · ${view.current + 1} / ${allIndexed ? pages.length : '…'}`
              : `${currentSource.name} · ${current.page + 1} / ${currentSource.pageCount ?? '…'}`
          }
          onChange={jumpTo}
          onClose={closeSlider}
        />
      )}
      {current && tagsOpen && <TagPanel bookId={book.id} file={current.file} onClose={closeTags} />}
      {current && gotoOpen && (
        // Page numbers mean the same here as in the corner: across the whole
        // book when several files are open, within the file otherwise.
        <GoToPage
          sourceName={multiFile ? `${book.sources.length} files` : currentSource.name}
          pageCount={multiFile ? pages.length : (currentSource.pageCount ?? 0)}
          current={multiFile ? view.current : current.page}
          onGo={(page) => {
            const index = multiFile ? page : indexByKey.get(pageKey({ file: current.file, page }))
            if (index !== undefined) jumpTo(index)
            closeGoto()
          }}
          onClose={closeGoto}
        />
      )}
    </>
  )
}
