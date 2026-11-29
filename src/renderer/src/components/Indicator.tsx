interface IndicatorProps {
  /** 1-based position and total, counted across everything that is open. */
  page: number
  pageCount: number | null
  /** File name of the page being read. */
  name: string
  /** For a book of several files: where the reader is within the current one. */
  within?: { page: number; pageCount: number | null; file: number; fileCount: number }
  bookmarked: boolean
  zoom: number
}

/**
 * Small overlay saying where the reader is. At rest it is just the page
 * count; hovering it adds the file name and the rest.
 *
 * A volume opened as a list of chapters counts pages across the whole volume,
 * so it reads as one book rather than as its first chapter.
 */
export default function Indicator({
  page,
  pageCount,
  name,
  within,
  bookmarked,
  zoom
}: IndicatorProps): React.JSX.Element {
  return (
    <div className="group fixed bottom-3 right-5 flex max-w-[70vw] cursor-default items-center gap-2 rounded-md bg-black/70 px-3 py-1.5 text-lg text-neutral-300">
      {bookmarked && <span className="text-sky-400" aria-label="Bookmarked">●</span>}
      <span className="hidden truncate group-hover:inline">{name}</span>
      {within && (
        <span className="hidden shrink-0 tabular-nums text-neutral-500 group-hover:inline">
          page {within.page} / {within.pageCount ?? '…'} · file {within.file} / {within.fileCount}
        </span>
      )}
      <span className="shrink-0 tabular-nums">
        {page} / {pageCount ?? '…'}
      </span>
      {zoom !== 1 && (
        <span className="hidden shrink-0 tabular-nums text-neutral-500 group-hover:inline">
          {Math.round(zoom * 100)}%
        </span>
      )}
    </div>
  )
}
