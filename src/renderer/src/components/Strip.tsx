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
  /** Scrolling stops at the end of each page; scrolling on jumps to the next. */
  pageJump: boolean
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
 * With page jump on, this many wheel events in a row against the end of a
 * page turn it. The ones before are swallowed, so the end of a page is felt
 * as a small stop, but scrolling on without letting go still gets through.
 */
const JUMP_AFTER = 2

/** How far a middle-button drag has to push against a page end to count as one step, in CSS pixels. */
const DRAG_STEP = 120

/** A middle-button drag does nothing until pulled this far, in CSS pixels. */
const DRAG_DEAD_ZONE = 12

/** Speed of a middle-button drag: pixels a second for each pixel pulled. */
const DRAG_SPEED = 10

/** One press of an arrow key, and the share of the viewport Space moves by. */
const KEY_LINE = 100
const KEY_SPACE = 0.85

/** What is asking to scroll. */
type ScrollInput = 'wheel' | 'key' | 'drag'

/** Lines and pages of wheel movement, for mice that report those, in CSS pixels. */
const WHEEL_LINE = 40

/**
 * Wheel movement smaller than this is a trackpad or a free-spinning wheel
 * sending a stream of small moves, which is followed exactly; a bigger one
 * is a wheel notch, which glides. In CSS pixels.
 */
const WHEEL_GLIDE_FROM = 40

/**
 * How quickly a glide closes on where it is going: higher is snappier. The
 * glide is a critically damped spring, so it settles in roughly 5 / this
 * many seconds without overshooting.
 */
const GLIDE_RATE = 20

/** How far a page too wide for its box has been moved across, in CSS pixels. */
interface Pan {
  index: number
  x: number
}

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
  pageJump,
  loading,
  onZoomChange
}: StripProps): React.JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const [viewportWidth, setViewportWidth] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)

  // Natural sizes learned as images load. A ref plus a version counter, so a
  // burst of loads costs one relayout rather than one each.
  const sizes = useRef(new Map<string, Size>())
  const [sizesVersion, bumpSizes] = useReducer((n: number) => n + 1, 0)
  const bumpPending = useRef(false)
  const [estimate, setEstimate] = useState<Size | null>(null)
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())

  const anchor = useRef<Anchor>({ ...book.start, frac: 0, viewY: 0 })
  // Set when the reader is put somewhere exactly (opening, going to a page).
  // The anchor then stays that exact spot until they scroll away from it.
  // Otherwise it would be re-taken at the screen centre, and the page would
  // drift off its mark as sizes arrive and the window settles.
  const pinned = useRef<Anchor | null>({ ...book.start, frac: 0, viewY: 0 })
  // The glide: a smooth scroll run frame by frame here. See "Steered scrolling".
  const glide = useRef({ frame: 0, target: 0, position: 0, velocity: 0, last: 0 })
  const stopGlide = useCallback(() => {
    cancelAnimationFrame(glide.current.frame)
    glide.current.frame = 0
    glide.current.velocity = 0
  }, [])
  useEffect(() => stopGlide, [stopGlide])
  const horizontal = useRef(0.5)
  const [view, setView] = useState<View>({ first: 0, last: -1, current: -1 })
  const [pan, setPan] = useState<Pan>({ index: -1, x: 0 })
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
        viewportHeight,
        zoom,
        seamless ? 0 : PAGE_GAP
      ),
    // sizesVersion stands in for the contents of the sizes ref.
    [pages, estimate, viewportWidth, viewportHeight, zoom, seamless, sizesVersion]
  )

  /** How far page `index` can be panned; 0 for a page that fits its box. */
  const maxPan = useCallback(
    (index: number) => Math.max(0, (layout.imageWidths[index] ?? 0) - (layout.widths[index] ?? 0)),
    [layout]
  )

  /**
   * Where a page rests in the viewport, as the scroll positions of its start
   * and end. A page taller than the viewport is scrolled from its top to its
   * bottom. One that fits, and any panned page, sits centred: one position.
   */
  const restRange = useCallback(
    (index: number): [number, number] => {
      const el = scroller.current
      if (!el) return [0, 0]
      const limit = Math.max(0, layout.height - el.clientHeight)
      const clamp = (y: number): number => Math.min(limit, Math.max(0, y))
      const top = layout.tops[index]
      const height = layout.heights[index]
      if (height <= el.clientHeight || maxPan(index) > 0) {
        const centred = clamp(top - (el.clientHeight - height) / 2)
        return [centred, centred]
      }
      return [clamp(top), clamp(top + height - el.clientHeight)]
    },
    [layout, maxPan]
  )

  /** Where going to a page puts the viewport. */
  const landing = useCallback(
    (index: number) => (pageJump || maxPan(index) > 0 ? restRange(index)[0] : layout.tops[index]),
    [layout, maxPan, pageJump, restRange]
  )

  // A panned page is read left to right: the pages before the reader's place
  // have been panned to their end, the ones after it not at all.
  const panOf = (index: number): number => {
    const max = maxPan(index)
    if (max === 0) return 0
    if (index === pan.index) return Math.min(pan.x, max)
    return index < view.current ? max : 0
  }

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
    const pin = pinned.current
    const pinIndex = pin ? indexByKey.get(pageKey(pin)) : undefined
    if (pin && pinIndex !== undefined) {
      const limit = Math.max(0, layout.height - clientHeight)
      const spot = layout.tops[pinIndex] + pin.frac * layout.heights[pinIndex] - pin.viewY
      if (Math.abs(scrollTop - Math.min(limit, Math.max(0, spot))) >= 2) pinned.current = null
    }
    anchor.current = pinned.current
      ? pinned.current
      : scrollTop < 1
        ? // At the very top, stay there. Holding the centre would slide the
          // first page down when the window grows, as it does on going full
          // screen just after opening.
          { ...pages[0], frac: 0, viewY: 0 }
        : {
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
  }, [indexByKey, layout, pages])

  // Whenever the layout changes, put the anchored point back where it was.
  const laidOut = useRef<{ layout: typeof layout; indexByKey: typeof indexByKey } | null>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || viewportWidth === 0 || pages.length === 0) return
    const at = anchor.current
    const index = indexByKey.get(pageKey(at)) ?? Math.min(pages.length - 1, Math.max(0, view.current))
    const place = layout.tops[index] + at.frac * layout.heights[index]
    const before = laidOut.current
    const oldIndex = before?.indexByKey.get(pageKey(at))
    laidOut.current = { layout, indexByKey }

    // The scroll position is worked out afresh from the anchor and never
    // from `scrollTop`, which cannot be trusted here: when the pages above
    // shrink, the browser has already clamped it by the time this runs.
    let top = place - at.viewY
    const g = glide.current
    if (g.frame && before && oldIndex !== undefined) {
      // Mid-glide the anchor is a frame or two behind. The glide knows where
      // it has got to, so move that by as far as the anchored point moved.
      // Going back to the anchor would cut the glide short every time a page
      // finished loading.
      const shift = place - (before.layout.tops[oldIndex] + at.frac * before.layout.heights[oldIndex])
      g.position += shift
      g.target += shift
      top = g.position
    } else {
      stopGlide()
    }
    if (Math.abs(el.scrollTop - top) >= 1) el.scrollTop = top
    const left = horizontal.current * layout.width - el.clientWidth / 2
    if (Math.abs(el.scrollLeft - left) >= 1) el.scrollLeft = left
    updateView()
    // Runs for layout changes only; view.current is just a fallback read.
  }, [layout, indexByKey])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const measure = (): void => {
      setViewportWidth(el.clientWidth)
      setViewportHeight(el.clientHeight)
    }
    measure()
    const observer = new ResizeObserver(measure)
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
      const top = landing(index)
      anchor.current = pinned.current = { ...pages[index], frac: 0, viewY: layout.tops[index] - top }
      setPan({ index, x: 0 })
      stopGlide()
      el.scrollTop = top
      updateView()
    },
    [landing, layout, pages, stopGlide, updateView]
  )

  const turnPage = useCallback(
    (direction: 1 | -1) => {
      const el = scroller.current
      if (!el || pages.length === 0) return
      // Forward is the first page that lands further down than here. Going
      // back first returns to the start of the page being read.
      let index = pageAt(layout, el.scrollTop)
      if (direction === 1) {
        while (index < pages.length && landing(index) <= el.scrollTop + 1) index++
      } else {
        index = Math.min(pages.length - 1, index + 1)
        while (index >= 0 && landing(index) >= el.scrollTop - 4) index--
      }
      jumpTo(index)
    },
    [jumpTo, landing, layout, pages.length]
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
      case 'first-page':
        return jumpTo(0)
      case 'last-page':
        return jumpTo(pages.length - 1)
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

  // Assigned further down, once everything it needs exists.
  const steer = useRef<(delta: number, input: ScrollInput) => boolean>(() => false)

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
      } else if (pageJump && !e.altKey && (e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        // With page jump on these stop at page ends like the wheel does.
        // Otherwise the browser scrolls for them, and does it well.
        const view = scroller.current?.clientHeight ?? 0
        if (e.key === ' ') steer.current((e.shiftKey ? -1 : 1) * view * KEY_SPACE, 'key')
        else if (!e.shiftKey) steer.current(e.key === 'ArrowDown' ? KEY_LINE : -KEY_LINE, 'key')
        else return
      } else if (!e.altKey && !e.shiftKey) {
        if (e.key === 'PageDown' || e.key === 'ArrowRight') turnPage(1)
        else if (e.key === 'PageUp' || e.key === 'ArrowLeft') turnPage(-1)
        else if (e.key === 'Home') jumpTo(0)
        else if (e.key === 'End') jumpTo(pages.length - 1)
        else return
      } else {
        return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [jumpTo, onZoomChange, pageJump, pages.length, stepZoom, toggleBookmark, turnPage])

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

  // --- Steered scrolling --------------------------------------------------
  //
  // Scrolling is left to the browser, which does it smoothly, except where it
  // has to be steered: panning across a wide page, and stopping at the end of
  // a page when page jump is on. Every way of scrolling goes through `steer`
  // so they all behave alike: the wheel, the keys, and dragging with the
  // middle button.

  // Steps in a row pushing against the end of a page, and which way.
  const push = useRef({ count: 0, down: true })

  // Smooth scrolling is done here, frame by frame, as a critically damped
  // spring pulled towards a destination. Each new step only moves the
  // destination, so speed builds and fades without a jolt however the wheel
  // is turned. The browser's own smooth scroll restarts its easing on every
  // step, which is felt as a judder on a notched wheel.
  const glideTo = (top: number): void => {
    const el = scroller.current
    if (!el) return
    const g = glide.current
    g.target = top
    if (g.frame) return
    g.position = el.scrollTop
    g.velocity = 0
    g.last = performance.now()
    const tick = (time: number): void => {
      // A long frame is treated as a short one, so nothing lurches after a stall.
      const dt = Math.min(0.05, (time - g.last) / 1000)
      g.last = time
      const offset = g.position - g.target
      const pull = (g.velocity + GLIDE_RATE * offset) * dt
      const decay = Math.exp(-GLIDE_RATE * dt)
      g.position = g.target + (offset + pull) * decay
      g.velocity = (g.velocity - GLIDE_RATE * pull) * decay
      if (Math.abs(g.position - g.target) < 0.5 && Math.abs(g.velocity) < 10) {
        el.scrollTop = g.target
        g.frame = 0
        g.velocity = 0
        return
      }
      el.scrollTop = g.position
      g.frame = requestAnimationFrame(tick)
    }
    g.frame = requestAnimationFrame(tick)
  }

  /**
   * Moves by `delta` pixels of scrolling intent. Returns false when there is
   * nothing to move.
   *
   * Every wheel event is taken from the browser, always. Chromium only
   * honours `preventDefault` on the first wheel event of a spin; if that one
   * is let through, the rest of the spin scrolls natively whatever is done
   * here, straight past any stop. So no wheel scrolling is left to it.
   */
  steer.current = (delta, input) => {
    const el = scroller.current
    if (!el || pages.length === 0 || delta === 0) return false
    const viewHeight = el.clientHeight
    const down = delta > 0
    const limit = Math.max(0, el.scrollHeight - viewHeight)
    // A drag moves a little every frame, and so does a stream of small
    // wheel moves; neither glides.
    const smooth =
      input === 'key' || (input === 'wheel' && Math.abs(delta) >= WHEEL_GLIDE_FROM)
    // A glide has not reached where it is going yet, and the next step
    // builds on the destination, not on wherever it has got to.
    const from = glide.current.frame ? glide.current.target : el.scrollTop

    const moveTo = (top: number, gliding: boolean): void => {
      if (gliding) return glideTo(top)
      stopGlide()
      el.scrollTop = top
      updateView()
    }
    const scrollOn = (): boolean => {
      moveTo(Math.min(limit, Math.max(0, from + delta)), smooth)
      return true
    }

    // Judged by where the scroll is headed, which a glide has not reached yet.
    const current = pageAt(layout, from + viewHeight / 2)
    const pushed = push.current.down === down ? push.current.count : 0
    push.current = { count: 0, down }

    // A wide page in its resting place is panned across before anything else moves.
    const reach = maxPan(current)
    if (reach > 0 && Math.abs(from - restRange(current)[0]) < 2) {
      const x = panOf(current)
      const next = Math.min(reach, Math.max(0, x + delta))
      if (next !== x) {
        setPan({ index: current, x: next })
        return true
      }
    }

    if (!pageJump) {
      // Scrolling past a wide page stops on it, at the side it is entered from.
      for (let i = view.first; i <= view.last; i++) {
        if (maxPan(i) === 0) continue
        const rest = restRange(i)[0]
        const crossing = down
          ? from < rest - 1 && from + delta >= rest
          : from > rest + 1 && from + delta <= rest
        if (!crossing) continue
        setPan({ index: i, x: down ? 0 : maxPan(i) })
        moveTo(rest, smooth)
        return true
      }
      return scrollOn()
    }

    const [start, end] = restRange(current)
    const edge = down ? end : start
    const atEdge = down ? from >= edge - 1 : from <= edge + 1
    if (atEdge) {
      const target = current + (down ? 1 : -1)
      if (target < 0 || target >= pages.length) return true
      // A wheel notch or a key press is one step. A drag has no steps, so
      // the distance it would have gone stands in for them.
      const count = pushed + (input === 'drag' ? Math.abs(delta) / DRAG_STEP : 1)
      if (count < JUMP_AFTER) {
        push.current.count = count
        return true
      }
      // Forward lands on the start of the next page, back on the end of the previous one.
      setPan({ index: target, x: down ? 0 : maxPan(target) })
      moveTo(restRange(target)[down ? 0 : 1], false)
      return true
    }
    if (down ? from + delta > edge : from + delta < edge) {
      moveTo(edge, smooth)
      return true
    }
    return scrollOn()
  }

  // The wheel. Registered by hand because React's wheel listeners are passive
  // and could not stop the scroll. Ctrl + wheel zooms.
  const wheelRemainder = useRef(0)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        wheelRemainder.current += e.deltaY
        if (Math.abs(wheelRemainder.current) < WHEEL_ZOOM_THRESHOLD) return
        // One step per notch, however far a single notch reports it moved.
        stepZoom(wheelRemainder.current > 0 ? -1 : 1)
        wheelRemainder.current = 0
        return
      }
      // Sideways scrolling is the reader's own business.
      if (e.shiftKey || e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      const delta =
        e.deltaMode === 1
          ? e.deltaY * WHEEL_LINE
          : e.deltaMode === 2
            ? e.deltaY * el.clientHeight
            : e.deltaY
      // Already the browser's: see `steer`. Nothing done here would hold.
      if (!e.cancelable) return
      if (steer.current(delta, 'wheel')) e.preventDefault()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [stepZoom])

  // Holding the middle button and pulling scrolls, faster the further the
  // pointer is pulled. Windows has this built in, but its version moves the
  // page without telling anyone, so with page jump on it is done here instead
  // and goes through `steer` like everything else.
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    const el = scroller.current
    if (!el || !pageJump) return
    let frame = 0
    let origin = 0
    let pointer = 0
    let last = 0
    const tick = (time: number): void => {
      const pull = pointer - origin
      const beyond = Math.abs(pull) - DRAG_DEAD_ZONE
      if (beyond > 0) {
        const delta = (Math.sign(pull) * beyond * DRAG_SPEED * (time - last)) / 1000
        steer.current(delta, 'drag')
      }
      last = time
      frame = requestAnimationFrame(tick)
    }
    const stop = (): void => {
      if (!frame) return
      cancelAnimationFrame(frame)
      frame = 0
      setDragging(false)
    }
    const onDown = (e: MouseEvent): void => {
      if (e.button !== 1) return
      // Also keeps the built-in version from starting.
      e.preventDefault()
      stop()
      origin = pointer = e.clientY
      last = performance.now()
      setDragging(true)
      frame = requestAnimationFrame(tick)
    }
    const onMove = (e: MouseEvent): void => {
      pointer = e.clientY
    }
    const onUp = (e: MouseEvent): void => {
      if (e.button === 1) stop()
    }
    el.addEventListener('mousedown', onDown)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('blur', stop)
    return () => {
      stop()
      el.removeEventListener('mousedown', onDown)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', stop)
    }
  }, [pageJump])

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
        style={dragging ? { cursor: 'ns-resize' } : undefined}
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
                // A page drawn wider than its box shows the part panned to.
                className="absolute overflow-hidden"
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
                    className="block h-full max-w-none select-none transition-transform duration-150 ease-out"
                    style={{
                      width: layout.imageWidths[index],
                      transform: `translateX(${-panOf(index)}px)`
                    }}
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
