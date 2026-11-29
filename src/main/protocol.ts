import { protocol } from 'electron'
import { Readable } from 'stream'
import type { Book } from './book'

// Pages reach the renderer as minlay-page://book/<bookId>/<file>/<page>,
// streamed straight out of the archive. Nothing is written to disk and nothing
// is base64-encoded over IPC. The book id keeps a late request for a previous
// book from being answered with a page of the current one.

const SCHEME = 'minlay-page'

/** Must run before the app is ready. */
export function registerPageScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
  ])
}

export function handlePageRequests(currentBook: () => Book | null): void {
  protocol.handle(SCHEME, async (request) => {
    const match = /^\/(\d+)\/(\d+)\/(\d+)$/.exec(new URL(request.url).pathname)
    const book = currentBook()
    if (!match || !book || book.id !== Number(match[1])) {
      return new Response(null, { status: 404 })
    }

    try {
      const page = await book.openPage(Number(match[2]), Number(match[3]))
      const headers: Record<string, string> = {
        'content-type': page.mimeType,
        // A page never changes while its book is open.
        'cache-control': 'max-age=31536000, immutable'
      }
      if (page.size !== undefined) headers['content-length'] = String(page.size)
      return new Response(Readable.toWeb(page.stream) as ReadableStream, { headers })
    } catch (err) {
      console.error('protocol: could not read page', request.url, err)
      return new Response(null, { status: 404 })
    }
  })
}
