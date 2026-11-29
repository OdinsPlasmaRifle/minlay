import { createReadStream } from 'fs'
import { readdir, stat } from 'fs/promises'
import { join, relative, sep } from 'path'
import { comparePagePaths, isPagePath, mimeTypeFor, type PageData, type Source } from './source'

/** A folder of images, read recursively, with the same ordering as an archive. */
export class DirectorySource implements Source {
  /** Paths relative to the folder, with forward slashes. */
  private pages: string[] = []

  constructor(readonly path: string) {}

  get pageCount(): number {
    return this.pages.length
  }

  async index(): Promise<void> {
    const entries = await readdir(this.path, { recursive: true, withFileTypes: true })
    this.pages = entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(this.path, join(entry.parentPath, entry.name)).split(sep).join('/'))
      .filter(isPagePath)
      .sort(comparePagePaths)
  }

  async openPage(page: number): Promise<PageData> {
    const relativePath = this.pages[page]
    if (!relativePath) throw new Error(`No page ${page} in ${this.path}`)
    const filePath = join(this.path, ...relativePath.split('/'))
    const info = await stat(filePath)
    return {
      stream: createReadStream(filePath),
      mimeType: mimeTypeFor(relativePath),
      size: info.size
    }
  }

  close(): void {}
}
