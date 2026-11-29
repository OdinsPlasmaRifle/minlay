import type { SourceInfo } from '../../../shared/api'

interface IndicatorProps {
  source: SourceInfo
  page: number
  file: number
  fileCount: number
  bookmarked: boolean
  zoom: number
}

/**
 * Small overlay saying where the reader is. At rest it is just the page
 * count; hovering it adds the file name and the rest.
 */
export default function Indicator({
  source,
  page,
  file,
  fileCount,
  bookmarked,
  zoom
}: IndicatorProps): React.JSX.Element {
  return (
    <div className="group fixed bottom-3 right-5 flex max-w-[70vw] cursor-default items-center gap-2 rounded-md bg-black/70 px-3 py-1.5 text-lg text-neutral-300">
      {bookmarked && <span className="text-sky-400" aria-label="Bookmarked">●</span>}
      <span className="hidden truncate group-hover:inline">{source.name}</span>
      <span className="shrink-0 tabular-nums">
        {page + 1} / {source.pageCount ?? '…'}
      </span>
      {fileCount > 1 && (
        <span className="hidden shrink-0 tabular-nums text-neutral-500 group-hover:inline">
          file {file + 1} / {fileCount}
        </span>
      )}
      {zoom !== 1 && (
        <span className="hidden shrink-0 tabular-nums text-neutral-500 group-hover:inline">
          {Math.round(zoom * 100)}%
        </span>
      )}
    </div>
  )
}
