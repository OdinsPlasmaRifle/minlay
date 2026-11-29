# Minlay

A fast comic viewer. Opens `.cbz`/`.zip` archives and folders of images and
shows them as one continuous vertical strip. Built with Electron, React and
SQLite. Companion to [mindex](../mindex), but works on its own.

## What it is for

- Open an archive and see the first page straight away, without waiting for
  the whole file to decompress.
- Read a list of archives (for example every chapter of a volume) as one
  continuous strip.
- Bookmark any number of pages and resume where you left off.
- Tag what you are reading.
- Work with [mindex](../mindex) when it is installed: bookmarks and tags for
  comics in its libraries are kept there, and minlay starts it in the
  background when needed. Without mindex, minlay keeps its own.

## Prerequisites

- [Node.js](https://nodejs.org/) 22.12 or newer (`.nvmrc` pins 22)
- Native build tools, to compile `better-sqlite3` for Electron:
  - **Windows:** [Visual Studio Build Tools](https://visualstudio.microsoft.com/downloads/) with the "Desktop development with C++" workload, plus [Python 3](https://www.python.org/downloads/)
  - **Linux:** `build-essential`, `python3`

## Development

Install dependencies. This also runs a `postinstall` step that rebuilds
`better-sqlite3` for Electron:

```sh
npm ci --include=dev
```

Start the app in development mode with hot reload:

```sh
npm run dev
```

Type-check the main, preload and renderer code:

```sh
npm run typecheck
```

Build without packaging, then launch the built app:

```sh
npm run build
npm start
```

## Packaging

```sh
npm run package:linux   # AppImage and .deb in dist/
npm run package:win     # NSIS installer in dist/ (needs Wine when run from Linux)
```

Options live in `electron-builder.yml`, including the `.cbz` file association.
Icons are in `resources/`; `icon.svg` is the source for the PNG and ICO.

## Usage

```
minlay [options] <path>...

  <path>...        One or more .cbz/.zip files or image folders, in reading order.
  --key <string>   Name for a multi-file book, used to resume it later.
  --file <n>       0-based index of the file to start in.
  --page <n>       0-based page to start on within that file.
```

## Controls

| Input | Action |
| --- | --- |
| Scroll wheel | Scroll the strip; pages follow on continuously |
| Ctrl + scroll, Ctrl `+` / `-` | Zoom in / out |
| Ctrl `0` | Reset zoom |
| PageDown / Right, PageUp / Left | Next / previous page |
| Ctrl `G` | Go to a page number in the current file |
| Ctrl `L` | Show a slider across the whole book |
| Ctrl `B` | Bookmark the current page |
| Ctrl `T` | Show tags for what you are reading |
| Ctrl `O` | Open a file |
| F11 | Switch between full screen and a maximised window |
| Esc | Close the open dialog or panel; with none open, quit |
| Right click | The menu: File, View, Read, Preferences |

Minlay opens in full screen; F11 switches to a maximised window and back.
Everything is in the right-click menu. File has Open Recent, which remembers
the last ten things opened. Read has page turning, go to page, the slider and
bookmarks. Preferences has "Resume on Last Page", "Integrate with Mindex"
(on by default when mindex is installed) and "Toolbar Visible", which shows
the same menu as a bar along the top of the window (off by default).

## Where things are stored

| What | Linux | Windows |
| --- | --- | --- |
| Reading progress, settings, and bookmarks and tags for files not in a mindex library | `~/.config/minlay/` | `%APPDATA%\minlay\` |

## Project structure

```
src/
  main/              Electron main process (Node)
    index.ts         App entry, single-instance lock, window
    menu.ts          Application menu, context menu, full screen
    cli.ts           Argument parsing
    viewer.ts        The open book: opening, progress, bookmarks, context menu
    book.ts          Ordered sources and background indexing
    sources/         source.ts (interface, ordering, detection), zip.ts, directory.ts
    protocol.ts      minlay-page:// handler that streams pages to the renderer
    store.ts         Where bookmarks and tags live: mindex or the local database
    mindex.ts        Client for mindex's local API
    db.ts            Private database: progress, local bookmarks and tags
    settings.ts      settings.json
    ipc.ts           IPC wiring only
  preload/           contextBridge API exposed to the renderer (sandboxed)
  shared/
    api.ts           Types and constants shared by main, preload and renderer
  renderer/
    index.html       Page shell
    src/
      App.tsx        Root: state from main, empty and error screens
      components/    Strip.tsx (the viewer), Indicator, GoToPage, PageSlider, TagPanel
      lib/           layout.ts (page positions), api.ts (preload handle)
```

## Not supported yet

RAR/CBR, 7z and PDF; double-page and right-to-left modes; multiple windows.
