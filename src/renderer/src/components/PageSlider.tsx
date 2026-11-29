import { useEffect, useRef } from 'react'

interface PageSliderProps {
  /** Number of pages in the whole book. */
  count: number
  /** Position in the whole book, 0-based. */
  index: number
  /** Where that is, in words. */
  label: string
  onChange(index: number): void
  onClose(): void
}

/** A bar across the bottom for sliding to any position in the book. */
export default function PageSlider({
  count,
  index,
  label,
  onChange,
  onClose
}: PageSliderProps): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus()
  }, [])

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-10 flex items-center gap-4 border-t border-[var(--border)] bg-[var(--card)] px-5 py-3 text-sm text-[var(--card-foreground)]"
    >
      <input
        ref={input}
        type="range"
        aria-label="Position in book"
        min={0}
        max={Math.max(0, count - 1)}
        value={index}
        onChange={(e) => onChange(Number(e.target.value))}
        className="min-w-0 flex-1 accent-[var(--primary)] outline-none"
      />
      <span className="max-w-[40vw] shrink-0 truncate tabular-nums" title={label}>
        {label}
      </span>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close slider"
        className="shrink-0 rounded px-1.5 text-lg leading-none text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
      >
        ×
      </button>
    </div>
  )
}
