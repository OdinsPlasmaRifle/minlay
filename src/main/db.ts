import Database from 'better-sqlite3'
import { app } from 'electron'
import { join } from 'path'
import type { Bookmark, TagInfo } from '../shared/api'

// minlay's private database, and no other application opens it. It holds what
// minlay keeps for itself: reading progress for every book, plus bookmarks and
// tags for files that are not managed by mindex (see store.ts).

const SCHEMA_VERSION = 2

const SCHEMA = `
  -- Any number per file. A NULL page is a whole-file bookmark.
  CREATE TABLE bookmark (
    file       TEXT NOT NULL,
    page       INTEGER,
    created_at TEXT NOT NULL
  );
  -- NULLs are distinct in a plain unique index, so index on an expression.
  CREATE UNIQUE INDEX bookmark_file_page ON bookmark (file, COALESCE(page, -1));

  -- Where the reader last was in each book.
  CREATE TABLE progress (
    key        TEXT PRIMARY KEY,
    file       TEXT NOT NULL,
    page       INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  );
`

const TAG_SCHEMA = `
  CREATE TABLE tag (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE
  );
  CREATE TABLE file_tag (
    file   TEXT NOT NULL,
    tag_id INTEGER NOT NULL REFERENCES tag(id) ON DELETE CASCADE,
    PRIMARY KEY (file, tag_id)
  );
`

let db: Database.Database

export function initDb(): void {
  db = new Database(join(app.getPath('userData'), 'minlay.db'))
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  const version = db.pragma('user_version', { simple: true }) as number
  if (version < SCHEMA_VERSION) {
    db.transaction(() => {
      if (version < 1) db.exec(SCHEMA)
      if (version < 2) {
        db.exec(TAG_SCHEMA)
        // Left over from the shared event log this replaced.
        db.exec('DROP TABLE IF EXISTS event_cursor')
      }
      db.pragma(`user_version = ${SCHEMA_VERSION}`)
    })()
  }
}

export function closeDb(): void {
  db?.close()
}

function now(): string {
  return new Date().toISOString()
}

// --- Bookmarks ---------------------------------------------------------------

export function getBookmarks(files: string[]): Bookmark[] {
  if (files.length === 0) return []
  const placeholders = files.map(() => '?').join(',')
  return db
    .prepare(`SELECT file, page FROM bookmark WHERE file IN (${placeholders}) ORDER BY file, page`)
    .all(...files) as Bookmark[]
}

export function hasBookmark(file: string, page: number | null): boolean {
  return (
    db
      .prepare('SELECT 1 FROM bookmark WHERE file = ? AND COALESCE(page, -1) = ?')
      .get(file, page ?? -1) !== undefined
  )
}

/** Returns false when the bookmark was already there. */
export function addBookmark(file: string, page: number | null): boolean {
  return (
    db
      .prepare('INSERT OR IGNORE INTO bookmark (file, page, created_at) VALUES (?, ?, ?)')
      .run(file, page, now()).changes > 0
  )
}

/** Returns false when there was nothing to remove. */
export function removeBookmark(file: string, page: number | null): boolean {
  return (
    db
      .prepare('DELETE FROM bookmark WHERE file = ? AND COALESCE(page, -1) = ?')
      .run(file, page ?? -1).changes > 0
  )
}

// --- Progress ----------------------------------------------------------------

export function getProgress(key: string): { file: string; page: number } | null {
  return (
    (db.prepare('SELECT file, page FROM progress WHERE key = ?').get(key) as
      | { file: string; page: number }
      | undefined) ?? null
  )
}

export function setProgress(key: string, file: string, page: number): void {
  db.prepare(
    `INSERT INTO progress (key, file, page, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET file = excluded.file, page = excluded.page, updated_at = excluded.updated_at`
  ).run(key, file, page, now())
}

// --- Tags ----------------------------------------------------------------------

export function getFileTags(file: string): TagInfo[] {
  return db
    .prepare(
      `SELECT t.id, t.name FROM file_tag ft JOIN tag t ON t.id = ft.tag_id
       WHERE ft.file = ? ORDER BY t.name COLLATE NOCASE`
    )
    .all(file) as TagInfo[]
}

export function searchTags(query: string): TagInfo[] {
  return db
    .prepare('SELECT id, name FROM tag WHERE name LIKE ? ORDER BY name COLLATE NOCASE LIMIT 20')
    .all(`%${query}%`) as TagInfo[]
}

/** Attaches a tag by name, creating it if it does not exist yet. */
export function addFileTag(file: string, name: string): void {
  db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO tag (name) VALUES (?)').run(name)
    const tag = db.prepare('SELECT id FROM tag WHERE name = ? COLLATE NOCASE').get(name) as { id: number }
    db.prepare('INSERT OR IGNORE INTO file_tag (file, tag_id) VALUES (?, ?)').run(file, tag.id)
  })()
}

export function removeFileTag(file: string, tagId: number): void {
  db.transaction(() => {
    db.prepare('DELETE FROM file_tag WHERE file = ? AND tag_id = ?').run(file, tagId)
    // A tag nothing uses any more would only clutter the suggestions.
    db.prepare('DELETE FROM tag WHERE id = ? AND NOT EXISTS (SELECT 1 FROM file_tag WHERE tag_id = ?)').run(tagId, tagId)
  })()
}
