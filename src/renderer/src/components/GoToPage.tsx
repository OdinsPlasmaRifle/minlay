import { useEffect, useRef, useState } from 'react'

interface GoToPageProps {
  sourceName: string
  pageCount: number
  /** 0-based page being read. */
  current: number
  onGo(page: number): void
  onClose(): void
}

/** Small dialog for jumping to a page number within the file being read. */
export default function GoToPage({
  sourceName,
  pageCount,
  current,
  onGo,
  onClose
}: GoToPageProps): React.JSX.Element {
  const [value, setValue] = useState(String(current + 1))
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  const page = /^\d+$/.test(value.trim()) ? parseInt(value, 10) : NaN
  const valid = page >= 1 && page <= pageCount

  return (
    <div
      className="fixed inset-0 z-20 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <form
        role="dialog"
        aria-label="Go to page"
        className="w-80 rounded-xl border border-[var(--border)] bg-[var(--card)] p-6 text-[var(--card-foreground)] shadow-2xl"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) onGo(page - 1)
        }}
      >
        <label htmlFor="goto-page" className="mb-1 block text-base font-semibold">
          Go to page
        </label>
        <p className="mb-5 truncate text-sm text-[var(--muted-foreground)]" title={sourceName}>
          {sourceName}
        </p>
        <div className="flex items-center gap-2">
          <input
            id="goto-page"
            ref={input}
            inputMode="numeric"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="w-full rounded-md border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ring)]"
          />
          <span className="shrink-0 text-sm tabular-nums text-[var(--muted-foreground)]">of {pageCount}</span>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--secondary)] transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!valid}
            className="rounded-md bg-[var(--primary)] px-3 py-1.5 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            Go
          </button>
        </div>
      </form>
    </div>
  )
}
