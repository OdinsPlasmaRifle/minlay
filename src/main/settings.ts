import { app } from 'electron'
import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { clampZoom, type Settings } from '../shared/api'

// Private to minlay and small enough to be a JSON file.

/** A book that was opened: its sources in order, and its key if it had one. */
export interface RecentEntry {
  paths: string[]
  key?: string
}

const MAX_RECENT = 10

const DEFAULTS: Settings = {
  resumeLastPage: true,
  zoom: 1,
  toolbarVisible: false,
  integrateMindex: true,
  seamless: true,
  pageJump: false
}

let settings: Settings | null = null
let recent: RecentEntry[] = []

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

export function getSettings(): Settings {
  if (settings) return settings
  try {
    const stored = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Partial<Settings>
    recent = parseRecent((stored as { recent?: unknown }).recent)
    settings = {
      resumeLastPage:
        typeof stored.resumeLastPage === 'boolean' ? stored.resumeLastPage : DEFAULTS.resumeLastPage,
      zoom: typeof stored.zoom === 'number' ? clampZoom(stored.zoom) : DEFAULTS.zoom,
      toolbarVisible:
        typeof stored.toolbarVisible === 'boolean' ? stored.toolbarVisible : DEFAULTS.toolbarVisible,
      integrateMindex:
        typeof stored.integrateMindex === 'boolean' ? stored.integrateMindex : DEFAULTS.integrateMindex,
      seamless: typeof stored.seamless === 'boolean' ? stored.seamless : DEFAULTS.seamless,
      pageJump: typeof stored.pageJump === 'boolean' ? stored.pageJump : DEFAULTS.pageJump
    }
  } catch {
    // Missing or unreadable: start from the defaults.
    settings = { ...DEFAULTS }
  }
  return settings
}

function parseRecent(value: unknown): RecentEntry[] {
  if (!Array.isArray(value)) return []
  const entries: RecentEntry[] = []
  for (const item of value as Array<Partial<RecentEntry>>) {
    if (!item || !Array.isArray(item.paths) || item.paths.length === 0) continue
    if (!item.paths.every((path) => typeof path === 'string')) continue
    entries.push({ paths: item.paths, key: typeof item.key === 'string' ? item.key : undefined })
  }
  return entries.slice(0, MAX_RECENT)
}

function save(): void {
  try {
    writeFileSync(settingsPath(), JSON.stringify({ ...getSettings(), recent }, null, 2))
  } catch (err) {
    console.error('settings: could not save', err)
  }
}

export function updateSettings(patch: Partial<Settings>): Settings {
  settings = { ...getSettings(), ...patch }
  save()
  return settings
}

// --- Recently opened ---------------------------------------------------------

export function getRecent(): RecentEntry[] {
  getSettings()
  return recent
}

/** Puts a book at the top of the list, replacing any earlier entry for it. */
export function addRecent(entry: RecentEntry): void {
  getSettings()
  const same = (other: RecentEntry): boolean =>
    other.paths.length === entry.paths.length && other.paths.every((path, i) => path === entry.paths[i])
  recent = [entry, ...recent.filter((other) => !same(other))].slice(0, MAX_RECENT)
  save()
}

export function clearRecent(): void {
  getSettings()
  recent = []
  save()
}
