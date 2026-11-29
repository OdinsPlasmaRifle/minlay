import yauzl from 'yauzl'
import { comparePagePaths, isPagePath, mimeTypeFor, type PageData, type Source } from './source'

// Reads a zip without extracting it: the central directory (the index at the
// end of the file) gives every entry's position, and a page is only
// decompressed when it is asked for.

function openArchive(path: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    // autoClose off: the handle is reused for every page read, not just the
    // directory listing. lazyEntries: entries are pulled, never pushed.
    yauzl.open(path, { lazyEntries: true, autoClose: false }, (err, zip) => {
      if (err) reject(err)
      else resolve(zip)
    })
  })
}

function readEntries(zip: yauzl.ZipFile): Promise<yauzl.Entry[]> {
  return new Promise((resolve, reject) => {
    const entries: yauzl.Entry[] = []
    zip.on('entry', (entry: yauzl.Entry) => {
      entries.push(entry)
      zip.readEntry()
    })
    zip.once('end', () => resolve(entries))
    zip.once('error', reject)
    zip.readEntry()
  })
}

// A long chapter list must not hold a file descriptor per archive. Archives in
// use stay open; the least recently used are closed and reopened on demand,
// which costs almost nothing because their entries are already known.
const MAX_OPEN_ARCHIVES = 3
const openSources: ZipSource[] = []

function touch(source: ZipSource): void {
  const at = openSources.indexOf(source)
  if (at !== -1) openSources.splice(at, 1)
  openSources.unshift(source)
  while (openSources.length > MAX_OPEN_ARCHIVES) openSources.pop()!.release()
}

export class ZipSource implements Source {
  private entries: yauzl.Entry[] = []
  private zip: Promise<yauzl.ZipFile> | null = null
  private closed = false

  constructor(readonly path: string) {}

  get pageCount(): number {
    return this.entries.length
  }

  private handle(): Promise<yauzl.ZipFile> {
    if (this.closed) return Promise.reject(new Error('Source is closed'))
    if (!this.zip) {
      this.zip = openArchive(this.path)
      // A failed open must not be cached, or the source would stay broken.
      this.zip.catch(() => {
        this.zip = null
      })
    }
    touch(this)
    return this.zip
  }

  /** Closes the file handle but keeps the index, so the source can reopen. */
  release(): void {
    const zip = this.zip
    this.zip = null
    // yauzl defers the real close until in-flight page streams have finished.
    zip?.then((z) => z.close()).catch(() => {})
  }

  async index(): Promise<void> {
    const zip = await this.handle()
    const entries = await readEntries(zip)
    this.entries = entries
      .filter((entry) => !entry.fileName.endsWith('/') && isPagePath(entry.fileName))
      .sort((a, b) => comparePagePaths(a.fileName, b.fileName))
  }

  async openPage(page: number): Promise<PageData> {
    const entry = this.entries[page]
    if (!entry) throw new Error(`No page ${page} in ${this.path}`)
    const zip = await this.handle()
    const stream = await new Promise<NodeJS.ReadableStream>((resolve, reject) => {
      zip.openReadStream(entry, (err, readStream) => {
        if (err) reject(err)
        else resolve(readStream)
      })
    })
    return {
      stream: stream as PageData['stream'],
      mimeType: mimeTypeFor(entry.fileName),
      size: entry.uncompressedSize
    }
  }

  close(): void {
    this.closed = true
    const at = openSources.indexOf(this)
    if (at !== -1) openSources.splice(at, 1)
    this.release()
  }
}
