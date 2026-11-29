# Minlay

A fast comic viewer. Opens `.cbz`/`.zip` archives and folders of images and
shows them as one continuous vertical strip. Built with Electron, React and
SQLite. Companion to [mindex](../mindex), but works on its own.

> **Status:** early scaffold. The app builds and opens an empty window. The
> viewer itself is not implemented yet; see "Roadmap" below.

## What it is for

- Open an archive and see the first page straight away, without waiting for
  the whole file to decompress.
- Read a list of archives (for example every chapter of a volume) as one
  continuous strip.
- Bookmark any number of pages and resume where you left off.
- Share bookmark changes with other apps through a neutral event log, without
  either app touching the other's database.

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

## Usage (planned)

```
minlay [options] <path>...

  <path>...        One or more .cbz/.zip files or image folders, in reading order.
  --key <string>   Name for a multi-file book, used to resume it later.
  --file <n>       0-based index of the file to start in.
  --page <n>       0-based page to start on within that file.
```

## Project structure

```
src/
  main/              Electron main process (Node)
    index.ts         App entry and window creation
    ipc.ts           IPC wiring only
  preload/           contextBridge API exposed to the renderer (sandboxed)
  shared/            Types shared by main, preload and renderer
    api.ts           The preload API contract
  renderer/
    index.html       Page shell and Content-Security-Policy
    src/
      App.tsx        Root component
      lib/api.ts     Typed handle on the preload API
      assets/        Stylesheet
```

Modules still to be added under `src/main`, as the roadmap reaches them:

| Module | Purpose |
| --- | --- |
| `cli.ts` | Argument parsing |
| `book.ts` | Ordered sources and the page index |
| `sources/zip.ts`, `sources/directory.ts` | Reading pages from an archive or a folder |
| `protocol.ts` | `minlay-page://` handler that streams pages to the renderer |
| `db.ts` | Private database: bookmarks, progress, event cursor |
| `events.ts` | Shared event log: publish and consume |
| `settings.ts` | `settings.json` |

## Roadmap

1. Open one `.cbz` and show its pages in a plain strip (proves fast open).
2. Virtualised strip, zoom, keyboard and wheel controls, context menu.
3. Bookmarks, progress and resume; settings.
4. Multi-file books, image folders, single-instance hand-off.
5. Shared event log.
6. Packaging and the `.cbz` file association.
7. Mindex integration (in the mindex repo).
