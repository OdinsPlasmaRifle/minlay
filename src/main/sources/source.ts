import { open, stat } from 'fs/promises'
import type { Readable } from 'stream'

// A source is one thing that contains pages: a zip archive or a folder. Both
// kinds list their pages cheaply and hand back one page at a time as a stream,
// so nothing is ever extracted up front.

export interface PageData {
  stream: Readable
  mimeType: string
  /** Uncompressed size in bytes, when known. */
  size?: number
}

export interface Source {
  readonly path: string
  /** Number of pages. Only valid after `index()` resolves. */
  readonly pageCount: number
  /** Lists the pages. Must be called once before anything else. */
  index(): Promise<void>
  openPage(page: number): Promise<PageData>
  close(): void
}

const MIME_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp'
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase()
}

export function mimeTypeFor(name: string): string {
  return MIME_TYPES[extensionOf(name)] ?? 'application/octet-stream'
}

/**
 * Whether an entry is a page. `relativePath` uses forward slashes. Hidden
 * files and the `__MACOSX` resource-fork folder are never pages.
 */
export function isPagePath(relativePath: string): boolean {
  const segments = relativePath.split('/')
  if (segments.some((segment) => segment.startsWith('.') || segment === '__MACOSX')) return false
  return extensionOf(segments[segments.length - 1]) in MIME_TYPES
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * Natural order over full paths, compared folder by folder so that
 * `Ch 2/010.jpg` comes before `Ch 10/001.jpg`. This is what makes an archive
 * with one folder per chapter read straight through.
 */
export function comparePagePaths(a: string, b: string): number {
  const as = a.split('/')
  const bs = b.split('/')
  const shared = Math.min(as.length, bs.length)
  for (let i = 0; i < shared; i++) {
    // A file sorts before a folder at the same level.
    const aIsFile = i === as.length - 1
    const bIsFile = i === bs.length - 1
    if (aIsFile !== bIsFile) return aIsFile ? -1 : 1
    const order = collator.compare(as[i], bs[i])
    if (order !== 0) return order
  }
  return as.length - bs.length
}

export type SourceKind = 'zip' | 'directory'

/**
 * Decides what a path is from the disk, not from its extension: plenty of
 * `.cbr` files are really zips, and plenty of `.cbz` files are not.
 */
export async function detectSourceKind(path: string): Promise<SourceKind | null> {
  try {
    const info = await stat(path)
    if (info.isDirectory()) return 'directory'
    if (!info.isFile()) return null

    const handle = await open(path, 'r')
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(4), 0, 4, 0)
      if (bytesRead < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) return null
      // PK\x03\x04 is a normal archive, PK\x05\x06 an empty one.
      const isZip =
        (buffer[2] === 0x03 && buffer[3] === 0x04) || (buffer[2] === 0x05 && buffer[3] === 0x06)
      return isZip ? 'zip' : null
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}
