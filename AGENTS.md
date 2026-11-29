# Minlay — notes for agents

A fast comic viewer for `.cbz`/`.zip` archives and image folders. Electron,
React, SQLite. Companion to `../mindex`, but standalone: minlay must never
depend on mindex being installed. `CLAUDE.md` is a symlink to this file; edit
this one.

Keep this file to decisions and facts that are not obvious from the code. When
a decision here changes, update it in the same change.

## Status

Scaffold only: the app builds and opens an empty window. The full v1 design is
in `tmp/SPEC.md` (git-ignored working document). The decisions below are the
durable summary of it; once a part is built, the code and this file are the
source of truth, not the spec.

## Commands

Requires Node 22.12+ (`.nvmrc`).

```sh
npm ci --include=dev   # also rebuilds better-sqlite3 for Electron (postinstall)
npm run dev            # hot-reload dev app
npm run typecheck      # tsc over main/preload and renderer
npm run build          # bundle main, preload, renderer into out/
npm start              # run the built app
npm run package:linux  # AppImage + deb into dist/
npm run package:win    # NSIS installer into dist/
```

There is no test suite yet. Verify with `npm run typecheck`, `npm run build`,
and by running the app.

## Layout

- `src/main` — Node side. `ipc.ts` only wires handlers; logic lives in domain
  modules.
- `src/preload` — the `contextBridge` API. Runs sandboxed.
- `src/shared` — types imported by all three sides. No Node or DOM specifics.
- `src/renderer/src` — React UI. Reaches main only through `lib/api.ts`.

`README.md` lists the modules still to be written and what each is for.

## Architecture decisions

### Fast open is the reason this project exists

- Zip archives are read with `yauzl`: read the central directory, then
  decompress an entry only when its page is needed. Never use a library that
  loads the whole archive (such as `adm-zip`), and never extract to temp files.
- Pages reach the renderer over a privileged custom protocol,
  `minlay-page://book/<fileIndex>/<page>`, streamed straight from the archive.
  No base64 over IPC.
- Only the starting source is indexed before the first page shows. The rest
  are indexed in the background.
- Image decoding is left to Chromium. No image-processing dependency.

### Model

- A **source** is a `.cbz`/`.zip` file or a directory, detected by what it is
  on disk, not by extension. No RAR/CBR in v1.
- **Pages** are image entries ordered by natural sort of their full path
  inside the source, so an archive with a folder per chapter reads in order.
- A **book** is the ordered list of sources given at launch.
- A **position** is `(absolute source path, 0-based page)`. The path, not the
  list index, so positions survive the list changing.
- **Bookmarks belong to the source file, not the book.** Any number per file.
  A bookmark with a null page is a "whole-file" bookmark: minlay never creates
  one, shows it on the file's first page, and keeps it distinct from page 0.
- The **book key** (`--key`, or derived) is used only for resume.

### Talking to other apps

Two contracts, and nothing else:

1. **Command line** (caller to minlay): `minlay [--key k] [--file n] [--page n]
   <path>...`. Single-instance; a second launch hands its parsed arguments to
   the running window via `additionalData`.
2. **Shared event log** (both directions): an append-only SQLite file at
   `<appData>/min-shared/events.db`, owned by neither app. Table
   `event(seq, origin, type, payload, created_at)`. v1 types are
   `bookmark.added` and `bookmark.removed` with `{ file, page }`.

Rules that must hold:

- **Never open another app's database, and never let one open minlay's.**
  `minlay.db` is private.
- An app updates its own database, then publishes. Applying a consumed event
  never publishes a new one.
- Consume at startup and on window focus, in `seq` order, skipping your own
  `origin`. Keep the cursor in your own database.
- Applying an event is idempotent. Unknown event types are skipped.
- The log is opened in WAL mode with a `busy_timeout`, and is not pruned.
- Paths in events are absolute and compared as exact strings.

### Security

`sandbox`, `contextIsolation` on; `nodeIntegration` off. Because the preload
is sandboxed it cannot `require` from `node_modules`, so
`electron.vite.config.ts` bundles its dependencies (`externalizeDeps: false`)
and it should import only `electron` and types. The CSP in
`src/renderer/index.html` allows images from `minlay-page:` only.

### Storage locations

- `app.setName('minlay')` pins `userData` to `~/.config/minlay` /
  `%APPDATA%\minlay` in dev and packaged builds alike.
- `minlay.db` (private database) and `settings.json` live there.
- The shared log lives outside it, in `<appData>/min-shared/`.

## Toolchain notes

- Kept deliberately identical to mindex (Electron, electron-vite, Vite, React,
  Tailwind 4, TypeScript 7, better-sqlite3). Upgrade the two together.
- TypeScript 7 has no `baseUrl`; path aliases are written relative (`./src/...`).
- electron-vite externalises main-process dependencies by default; the old
  `externalizeDepsPlugin` is deprecated.
- `@types/node` tracks the Node version bundled in Electron (24), not the Node
  used to run the build tools.

## Mindex side (not built yet)

Work that belongs in `../mindex`, recorded here because it must match the
contracts above. Details are in section 12 of `tmp/SPEC.md`.

- A reader setting with three kinds: minlay, system default, custom
  executable. Asked on first "read", changeable in settings. Only minlay gets
  chapter lists, page starts and events; the others open a volume's archive if
  it has one, otherwise its first chapter.
- "Read volume" launches minlay with the volume's chapter files in order.
- Mindex stores paths relative to a source root and must resolve them to
  absolute before launching minlay or writing events.
- A chapter's pageless bookmark flag maps to a whole-file bookmark
  (`page: null`). Volume and comic flags stay mindex-only.
- Page bookmarks get their own table in mindex, keyed by absolute file path.
