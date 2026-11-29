import { useCallback, useEffect, useRef, useState } from 'react'
import type { TagInfo, TagLevel, TagPanelData } from '../../../shared/api'
import { api } from '../lib/api'

interface TagPanelProps {
  bookId: number
  /** Index of the file being read; the panel follows it as the reader scrolls. */
  file: number
  onClose(): void
}

const LEVEL_NAMES: Record<TagLevel['level'], string> = {
  comic: 'Comic',
  volume: 'Volume',
  chapter: 'Chapter',
  file: 'File'
}

/**
 * Tags for the file being read. For a file in one of mindex's libraries these
 * are mindex's own tags on its comic, volume and chapter; otherwise they are
 * tags minlay keeps for the file itself.
 */
export default function TagPanel({ bookId, file, onClose }: TagPanelProps): React.JSX.Element {
  const [data, setData] = useState<TagPanelData | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api.getTags(bookId, file).then(setData)
  }, [bookId, file])

  useEffect(() => {
    load()
    return api.onTagsChanged(load)
  }, [load])

  const run = async (action: Promise<string | null>): Promise<void> => {
    setError(await action)
  }

  return (
    <aside
      aria-label="Tags"
      className="fixed inset-y-0 right-0 z-10 flex w-80 flex-col border-l border-[var(--border)] bg-[var(--card)] text-sm text-[var(--card-foreground)] shadow-2xl"
      // The strip's own menu would be confusing over a panel.
      onContextMenu={(e) => e.stopPropagation()}
    >
      <header className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
        <h2 className="text-base font-semibold">Tags</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close tags"
          className="rounded px-1.5 text-lg leading-none text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
        >
          ×
        </button>
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {data?.locked && (
          <div className="rounded-md border border-[var(--border)] bg-[var(--secondary)] p-3 text-xs">
            <p>
              {data.levels.length === 0
                ? 'This comic is in a hidden library.'
                : 'Some tags here are hidden.'}
            </p>
            {data.canUnlock && (
              <button
                type="button"
                onClick={() => api.requestUnlock()}
                className="mt-2 rounded-md bg-[var(--primary)] px-2.5 py-1 font-medium text-[var(--primary-foreground)] hover:opacity-90"
              >
                Unlock in Mindex
              </button>
            )}
          </div>
        )}

        {data?.levels.map((level) => (
          <TagSection
            key={level.level}
            level={level}
            onSearch={(query) => api.searchTags(bookId, file, query)}
            onAdd={(name) => run(api.addTag(bookId, file, level.level, name))}
            onRemove={(tagId) => run(api.removeTag(bookId, file, level.level, tagId))}
          />
        ))}

        {error && <p className="text-xs text-red-500">{error}</p>}
      </div>

      {data && (
        <footer className="border-t border-[var(--border)] px-4 py-2 text-xs text-[var(--muted-foreground)]">
          {data.source === 'mindex' ? 'Saved in Mindex.' : 'Saved in Minlay only.'}
        </footer>
      )}
    </aside>
  )
}

interface TagSectionProps {
  level: TagLevel
  onSearch(query: string): Promise<TagInfo[]>
  onAdd(name: string): Promise<void>
  onRemove(tagId: number): Promise<void>
}

function TagSection({ level, onSearch, onAdd, onRemove }: TagSectionProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<TagInfo[]>([])
  const latest = useRef(0)

  // Existing tags that match what is typed and are not already on this item.
  useEffect(() => {
    const text = query.trim()
    if (!text) {
      setSuggestions([])
      return
    }
    const request = ++latest.current
    const timer = setTimeout(() => {
      onSearch(text).then((found) => {
        if (request !== latest.current) return
        const attached = new Set(level.tags.map((tag) => tag.id))
        setSuggestions(found.filter((tag) => !attached.has(tag.id)))
      })
    }, 150)
    return () => clearTimeout(timer)
    // onSearch is a new function each render; the query and tags are what matter.
  }, [query, level.tags])

  const add = (name: string): void => {
    if (!name.trim()) return
    setQuery('')
    void onAdd(name)
  }

  return (
    <section>
      <h3 className="mb-2 flex items-baseline gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
          {LEVEL_NAMES[level.level]}
        </span>
        <span className="min-w-0 truncate text-xs" title={level.label}>
          {level.label}
        </span>
      </h3>

      <div className="mb-2 flex flex-wrap gap-1.5">
        {level.tags.length === 0 && <span className="text-xs text-[var(--muted-foreground)]">No tags</span>}
        {level.tags.map((tag) => (
          <span
            key={tag.id}
            className={`inline-flex items-center rounded-full border py-0.5 pl-2.5 pr-1 text-xs ${tag.hidden ? 'border-dashed border-[var(--muted-foreground)] text-[var(--muted-foreground)]' : 'border-[var(--border)] bg-[var(--secondary)]'}`}
            title={tag.hidden ? 'Hidden tag' : undefined}
          >
            {tag.name}
            <button
              type="button"
              onClick={() => void onRemove(tag.id)}
              aria-label={`Remove ${tag.name}`}
              className="ml-1 rounded-full px-1 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              ×
            </button>
          </span>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          add(query)
        }}
      >
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Add a tag…"
          aria-label={`Add a tag to the ${LEVEL_NAMES[level.level].toLowerCase()}`}
          className="w-full rounded-md border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs outline-none placeholder:text-[var(--muted-foreground)] focus:border-[var(--ring)]"
        />
      </form>
      {suggestions.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {suggestions.map((tag) => (
            <button
              key={tag.id}
              type="button"
              onClick={() => add(tag.name)}
              className="rounded-full border border-dashed border-[var(--border)] px-2.5 py-0.5 text-xs text-[var(--muted-foreground)] hover:border-[var(--ring)] hover:text-[var(--foreground)]"
            >
              + {tag.name}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
