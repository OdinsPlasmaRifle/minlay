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
  widths: number[]
  heights: number[]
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
 */
export function computeLayout(
  pages: PageRef[],
  sizeOf: (ref: PageRef) => Size,
  viewportWidth: number,
  zoom: number,
  /** Vertical space between pages; 0 joins them into one unbroken strip. */
  gap: number
): Layout {
  const tops: number[] = []
  const widths: number[] = []
  const heights: number[] = []
  let y = 0
  let widest = viewportWidth

  for (const ref of pages) {
    const size = sizeOf(ref)
    const width = Math.max(1, Math.round(Math.min(size.w, viewportWidth) * zoom))
    const height = Math.max(1, Math.round((width * size.h) / size.w))
    tops.push(y)
    widths.push(width)
    heights.push(height)
    y += height + gap
    if (width > widest) widest = width
  }

  return { tops, widths, heights, width: widest, height: Math.max(0, y - gap) }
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
