# Minlay

Desktop application for reading comics as one continuous strip. Built with Electron, React, and SQLite.

## Usage

Opens `.cbz`/`.zip` archives and folders of images. Several can be opened together and are read in order:

```
minlay [options] <path>...

  <path>...        One or more .cbz/.zip files or image folders, in reading order.
  --key <string>   Name for a multi-file book, used to resume it later.
  --file <n>       0-based index of the file to start in.
  --page <n>       0-based page to start on within that file.
```

Everything is in the right-click menu. The keyboard shortcuts are:

| Input | Action |
| --- | --- |
| Scroll wheel | Scroll the strip; pages follow on continuously |
| Ctrl + scroll, Ctrl `+` / `-` | Zoom in / out |
| Ctrl `0` | Reset zoom |
| PageDown / Right, PageUp / Left | Next / previous page |
| Home / End | First / last page |
| Ctrl `G` | Go to a page number |
| Ctrl `L` | Show a slider across the whole book |
| Ctrl `B` | Bookmark the current page |
| Ctrl `T` | Show tags for what you are reading |
| Ctrl `O` | Open a file |
| F11 | Switch between full screen and a maximised window |
| Esc | Close the open dialog or panel; with none open, quit |

A page much wider than the window is not shrunk to a thin band: it is shown at the window's height, and scrolling pans across it from left to right before moving on.

With **Page Jump** on (under Preferences), scrolling stops at the end of each page, and scrolling again jumps to the next one. It suits comics made of separate pages; leave it off for one long strip.

When [mindex](../mindex) is installed, bookmarks and tags for comics in its libraries are kept there, and minlay starts it in the background when needed.

## Prerequisites

- [Node.js](https://nodejs.org/) 22.12 or newer (`.nvmrc` pins 22; Node 20 no longer works)

No C++ compiler or Python is needed: the SQLite module ships ready-made
binaries for Linux, Windows and macOS.

## Development

Install dependencies:

```sh
npm ci --include=dev
```

Start the app in development mode with hot reload. The first run downloads the
Electron binary:

```sh
npm run dev
```

Type-check the main, preload and renderer code:

```sh
npm run typecheck
```

Build the app (main, preload, and renderer) without packaging:

```sh
npm run build
```

Launch the built app locally:

```sh
npm start
```

## Production

Install dependencies, including dev — `electron-builder` is a devDependency and packaging fails without it:

```sh
npm ci --include=dev
```

### Windows

```sh
npm run package:win
```

Produces an NSIS installer (`.exe`) in the `dist/` directory. Packaging from Linux for Windows requires [Wine](https://www.winehq.org/).

### Linux

```sh
npm run package:linux
```

Produces an AppImage and `.deb` package in the `dist/` directory.

---

Output formats, icons, and other options are configured in `electron-builder.yml` — see the [electron-builder docs](https://www.electron.build/configuration).

## Project structure

```
src/
  main/              Electron main process (Node)
    ipc.ts           IPC wiring only — delegates to the modules below
    cli.ts           Command-line argument parsing
    viewer.ts        The open book: opening, progress, bookmarks
    book.ts          Ordered sources and background indexing
    sources/         Reading pages from a zip archive or a folder
    protocol.ts      minlay-page:// handler that streams pages to the renderer
    store.ts         Where bookmarks and tags live: mindex or the local database
    mindex.ts        Client for mindex's local API
    menu.ts          Right-click menu, toolbar, full screen
    settings.ts      Preferences and recently opened files
    db.ts            SQLite schema: progress, local bookmarks and tags
    index.ts         App entry, single-instance lock, window creation
  preload/           contextBridge API exposed to the renderer
  shared/            Types and constants used by main, preload and renderer
  renderer/src/
    components/      Strip.tsx (the viewer), Indicator, GoToPage, PageSlider, TagPanel
    lib/             api.ts (typed IPC surface), layout.ts (page positions)
```
