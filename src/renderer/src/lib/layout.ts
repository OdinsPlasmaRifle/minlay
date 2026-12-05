// Pure layout maths for the strip: where every page sits, given what is known
// about page sizes so far. Kept free of React and the DOM.

export interface PageRef {
  /** Index into the book's sources. */
  file: number
  /** 0-based page within that source. */
  page: number
}

export interface Size {
  w: number
  h: number
}

export interface Layout {
  tops: number[]
  /** Width of the box a page is shown in. */
  widths: number[]
  heights: number[]
  /**
   * Width the page image is drawn at. More than the box for a panned page,
   * which shows one window-width of itself at a time.
   */
  imageWidths: number[]
  /** Full scrollable size of the strip. */
  width: number
  height: number
}

/** Vertical space between pages when they are not shown seamlessly, in CSS pixels. */
export const PAGE_GAP = 8

/** Used for pages nothing is known about yet; roughly a manga page. */
export const DEFAULT_PAGE_SIZE: Size = { w: 1200, h: 1700 }

export function pageKey(ref: PageRef): string {
  return `${ref.file}:${ref.page}`
}

/**
 * At 100% a page is drawn at its native width, shrunk to the viewport if it
 * is wider and never enlarged. Zoom multiplies that width.
 *
 * A page wider than it is tall can end up as a thin band when shrunk that
 * way (a panorama, or a spread in a narrow window). Such a page is instead
 * drawn as tall as the viewport, still never enlarged, and overflows its box
 * sideways: it is panned across rather than shrunk. A wide page that fills
 * the viewport's height when fitted to its width is left alone.
 */
export function computeLayout(
  pages: PageRef[],
  sizeOf: (ref: PageRef) => Size,
  viewportWidth: number,
  viewportHeight: number,
  zoom: number,
  /** Vertical space between pages; 0 joins them into one unbroken strip. */
  gap: number
): Layout {
  const tops: number[] = []
  const widths: number[] = []
  const heights: number[] = []
  const imageWidths: number[] = []
  let y = 0
  let widest = viewportWidth

  for (const ref of pages) {
    const size = sizeOf(ref)
    let width = Math.max(1, Math.round(Math.min(size.w, viewportWidth) * zoom))
    let height = Math.max(1, Math.round((width * size.h) / size.w))
    let imageWidth = width
    if (size.w > size.h && height < viewportHeight * zoom) {
      const tall = Math.max(1, Math.round(Math.min(size.h, viewportHeight) * zoom))
      if (tall > height) {
        height = tall
        imageWidth = Math.max(1, Math.round((height * size.w) / size.h))
        // The box stays what it was: as wide as the page could be without overflowing.
      }
    }
    tops.push(y)
    widths.push(width)
    heights.push(height)
    imageWidths.push(imageWidth)
    y += height + gap
    if (width > widest) widest = width
  }

  return { tops, widths, heights, imageWidths, width: widest, height: Math.max(0, y - gap) }
}

/** Index of the page at vertical offset `y`; a point in a gap belongs to the page above it. */
export function pageAt(layout: Layout, y: number): number {
  const { tops } = layout
  if (tops.length === 0) return -1
  let low = 0
  let high = tops.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (tops[mid] <= y) low = mid
    else high = mid - 1
  }
  return low
}
