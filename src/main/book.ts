import { createHash } from 'crypto'
import { basename } from 'path'
import type { SourceInfo } from '../shared/api'
import type { LaunchArgs } from './cli'
import { DirectorySource } from './sources/directory'
import { detectSourceKind, type PageData, type Source } from './sources/source'
import { ZipSource } from './sources/zip'

// A book is the ordered list of sources given at launch, read as one strip.

interface Slot {
  source: Source
  info: SourceInfo
}

let nextBookId = 1

export class Book {
  readonly id = nextBookId++
  private closed = false

  private constructor(
    /** Identifies the book for resume. See `bookKey`. */
    readonly key: string,
    private readonly slots: Slot[]
  ) {}

  /**
   * Builds a book from launch paths, dropping any that are not a readable
   * archive or folder. Returns null when nothing usable is left.
   */
  static async create(args: LaunchArgs): Promise<Book | null> {
    const kinds = await Promise.all(args.paths.map(detectSourceKind))
    const slots: Slot[] = []
    args.paths.forEach((path, i) => {
      const kind = kinds[i]
      if (!kind) return
      slots.push({
        source: kind === 'zip' ? new ZipSource(path) : new DirectorySource(path),
        info: { path, name: basename(path), pageCount: null }
      })
    })
    if (slots.length === 0) return null
    return new Book(bookKey(slots.map((slot) => slot.info.path), args.key), slots)
  }

  get sources(): SourceInfo[] {
    return this.slots.map((slot) => slot.info)
  }

  get paths(): string[] {
    return this.slots.map((slot) => slot.info.path)
  }

  indexOfPath(path: string): number {
    return this.slots.findIndex((slot) => slot.info.path === path)
  }

  /** Lists one source's pages. A source that cannot be read ends up with none. */
  async indexSource(index: number): Promise<SourceInfo> {
    const slot = this.slots[index]
    try {
      await slot.source.index()
      slot.info = { ...slot.info, pageCount: slot.source.pageCount }
    } catch (err) {
      console.error('book: could not index', slot.info.path, err)
      slot.info = {
        ...slot.info,
        pageCount: 0,
        error: err instanceof Error ? err.message : String(err)
      }
    }
    return slot.info
  }

  /**
   * Indexes every source except `start`, nearest first in both directions, so
   * the indexed sources always form one unbroken run around the reader.
   */
  async indexRemaining(start: number, onIndexed: (index: number, info: SourceInfo) => void): Promise<void> {
    for (let distance = 1; distance < this.slots.length; distance++) {
      for (const index of [start + distance, start - distance]) {
        if (index < 0 || index >= this.slots.length) continue
        const info = await this.indexSource(index)
        if (this.closed) return
        onIndexed(index, info)
      }
    }
  }

  openPage(file: number, page: number): Promise<PageData> {
    const slot = this.slots[file]
    if (!slot || this.closed) return Promise.reject(new Error('No such page'))
    return slot.source.openPage(page)
  }

  close(): void {
    this.closed = true
    for (const slot of this.slots) slot.source.close()
  }
}

/**
 * One source is keyed by its own path. A list uses the caller's key when
 * given, so resume survives the list changing; otherwise a hash of the list.
 */
function bookKey(paths: string[], requested?: string): string {
  if (paths.length === 1) return paths[0]
  if (requested) return requested
  return 'list:' + createHash('sha1').update(paths.join('\n')).digest('hex')
}
