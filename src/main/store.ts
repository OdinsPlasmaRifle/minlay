import { basename } from 'path'
import type { Bookmark, TagInfo, TagLevel, TagPanelData } from '../shared/api'
import * as local from './db'
import { connectMindex, disconnectMindex, isMindexConnected, mindexRequest } from './mindex'
import { getSettings } from './settings'

// Where bookmarks and tags live. The rest of the app asks this module and
// does not care which answer it gets:
//
//   - a file in one of mindex's libraries, with integration on and mindex
//     reachable, is kept in mindex. Minlay holds no copy, so there is nothing
//     to keep in sync.
//   - anything else is kept in minlay's own database.
//
// If mindex cannot be reached, a library file falls back to the local
// database; whatever collects there is moved across the next time the file is
// opened with mindex available.

/** What mindex said about a file. */
export interface FileStatus {
  /** In one of mindex's libraries. */
  known: boolean
  /** In a hidden library that is currently concealed. */
  locked: boolean
  /** In a hidden library, whether or not it is revealed right now. */
  hidden: boolean
}

const UNKNOWN: FileStatus = { known: false, locked: false, hidden: false }

let statuses = new Map<string, FileStatus>()

function integrating(): boolean {
  return getSettings().integrateMindex
}

/** True when this file's bookmarks and tags belong to mindex right now. */
function remote(file: string): boolean {
  return integrating() && isMindexConnected() && (statuses.get(file)?.known ?? false)
}

export function fileStatus(file: string): FileStatus {
  return statuses.get(file) ?? UNKNOWN
}

/**
 * Called when a book opens, and again when what mindex will show changes.
 * Finds out which files mindex manages, and moves anything minlay had been
 * holding for them into mindex.
 */
export async function prepareFiles(files: string[]): Promise<void> {
  const next = new Map<string, FileStatus>()
  if (integrating() && (await connectMindex())) {
    try {
      const reply = await mindexRequest<{ files: Array<FileStatus & { file: string }> }>('resolve', { files })
      for (const item of reply.files) {
        next.set(item.file, { known: item.known, locked: item.locked, hidden: item.hidden })
      }
    } catch (err) {
      console.error('store: resolve failed', err)
    }
  } else if (!integrating()) {
    disconnectMindex()
  }
  statuses = next
  await handOver(files)
}

/** Moves locally held bookmarks and tags for library files into mindex. */
async function handOver(files: string[]): Promise<void> {
  for (const file of files) {
    const status = statuses.get(file)
    if (!remote(file) || status?.locked) continue
    try {
      for (const bookmark of local.getBookmarks([file])) {
        await mindexRequest('bookmarks.add', { file, page: bookmark.page })
        local.removeBookmark(file, bookmark.page)
      }
      for (const tag of local.getFileTags(file)) {
        // A chapter file takes the tag on its chapter; a whole-volume archive
        // has no chapter, so it goes on the volume.
        await mindexRequest('tags.add', { file, level: 'chapter', name: tag.name }).catch(() =>
          mindexRequest('tags.add', { file, level: 'volume', name: tag.name })
        )
        local.removeFileTag(file, tag.id)
      }
    } catch (err) {
      // Left where it is; the next open tries again.
      console.error('store: could not hand over', file, err)
    }
  }
}

// --- Bookmarks ---------------------------------------------------------------

export async function listBookmarks(files: string[]): Promise<Bookmark[]> {
  const remoteFiles = files.filter(remote)
  const result = local.getBookmarks(files.filter((file) => !remote(file)))
  if (remoteFiles.length > 0) {
    try {
      const reply = await mindexRequest<{ bookmarks: Bookmark[] }>('bookmarks.list', { files: remoteFiles })
      result.push(...reply.bookmarks)
    } catch (err) {
      console.error('store: could not list bookmarks', err)
    }
  }
  return result
}

/** Sets or clears one bookmark, in mindex when the file is its, locally otherwise. */
export async function setBookmark(file: string, page: number | null, on: boolean): Promise<void> {
  if (remote(file)) {
    try {
      await mindexRequest(on ? 'bookmarks.add' : 'bookmarks.remove', { file, page })
      return
    } catch (err) {
      console.error('store: mindex bookmark failed, keeping it locally', err)
    }
  }
  if (on) local.addBookmark(file, page)
  else local.removeBookmark(file, page)
}

// --- Tags --------------------------------------------------------------------

export async function getTags(file: string): Promise<TagPanelData> {
  if (remote(file)) {
    try {
      const reply = await mindexRequest<{ locked: boolean; canUnlock: boolean; levels: TagLevel[] }>(
        'tags.get',
        { file }
      )
      return { source: 'mindex', locked: reply.locked, canUnlock: reply.canUnlock, levels: reply.levels }
    } catch (err) {
      console.error('store: could not read tags from mindex', err)
    }
  }
  return {
    source: 'local',
    locked: false,
    canUnlock: false,
    levels: [{ level: 'file', label: basename(file), tags: local.getFileTags(file) }]
  }
}

export async function searchTags(file: string, query: string): Promise<TagInfo[]> {
  if (remote(file)) {
    try {
      return (await mindexRequest<{ tags: TagInfo[] }>('tags.search', { query })).tags
    } catch {
      return []
    }
  }
  return local.searchTags(query)
}

/** Resolves to an error message, or null when it worked. */
export async function addTag(file: string, level: TagLevel['level'], name: string): Promise<string | null> {
  const trimmed = name.trim()
  if (!trimmed) return 'Tag name cannot be empty'
  try {
    if (level === 'file') local.addFileTag(file, trimmed)
    else await mindexRequest('tags.add', { file, level, name: trimmed })
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

export async function removeTag(file: string, level: TagLevel['level'], tagId: number): Promise<string | null> {
  try {
    if (level === 'file') local.removeFileTag(file, tagId)
    else await mindexRequest('tags.remove', { file, level, tagId })
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

/** Asks mindex to bring up its PIN prompt. The result arrives as a notification. */
export function requestUnlock(): void {
  if (!isMindexConnected()) return
  mindexRequest('unlock.request').catch((err) => console.error('store: unlock request failed', err))
}
