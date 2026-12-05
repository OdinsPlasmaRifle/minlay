# Minlay — notes for agents

A fast comic viewer for `.cbz`/`.zip` archives and image folders. Electron,
React, SQLite. Companion to `../mindex`, but standalone: minlay must never
depend on mindex being installed. `CLAUDE.md` is a symlink to this file; edit
this one.

Keep this file to decisions and facts that are not obvious from the code. When
a decision here changes, update it in the same change.

## Status

The v1 viewer is built: fast open, continuous strip, zoom, bookmarks, tags,
resume, multi-file books and integration with mindex. `tmp/SPEC.md` (git-ignored) is the
original design; where it and the code differ, the code and this file win.

## Commands

Requires Node 22.12+ (`.nvmrc`).

```sh
npm ci --include=dev   # no compiler needed; install scripts are off (.npmrc)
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
  `minlay-page://book/<bookId>/<fileIndex>/<page>`, streamed straight from the
  archive. No base64 over IPC. The book id stops a late request for a
  previous book being answered from the current one.
- At most three archives are held open (`sources/zip.ts`); others are closed
  and reopened on demand, reusing the entries already read.
- Only the starting source is indexed before the first page shows. The rest
  are indexed in the background, nearest first in both directions, so the
  indexed sources always form one unbroken run around the reader.
- Image decoding is left to Chromium. No image-processing dependency.

### The strip (`renderer/src/components/Strip.tsx`)

- Pages are absolutely positioned from a computed layout (`lib/layout.ts`);
  only those near the viewport are mounted.
- A page's size is unknown until its image loads, so unloaded pages use an
  estimate (the first page that loaded).
- **One anchor keeps the reader's place.** The strip records "this fraction
  of this page sits at this height in the viewport" and restores the scroll
  position from it whenever the layout changes. Estimates being corrected,
  zooming, window resizes and earlier chapters arriving above all go through
  that one mechanism. Do not add a second way of adjusting scroll.
- Keyboard shortcuts are handled in the renderer, where the scroll position
  lives. The menus show the same shortcuts with `registerAccelerator: false`
  so they are not handled twice. A new shortcut needs both: the key handler
  in `Strip.tsx` (or `App.tsx` if it must work with no book open) and the
  menu item in `main/menu.ts`.
- **There is one menu** (`menuTemplate` in `main/menu.ts`): File, View, Read,
  Preferences. It is shown as the right-click menu, and as a toolbar
  along the top when the "Toolbar Visible" preference is on (off by default).
  Add an action there once and it appears in both.
- The toolbar is set on the window (`window.setMenu`), not as the application
  menu, and is removed outright when off. It is rebuilt through a callback
  `viewer.ts` calls whenever something it shows changes.
- Switching in and out of full screen makes the window system drop or restore
  the menu bar after the event fires, so `trackFullScreen` re-applies the
  toolbar again after short delays. Removing that brings back a toolbar that
  appears on one F11 and vanishes on the next.
- **Full screen is the default.** Leaving it (F11) maximises the window.
- **Pages are seamless by default**: no gap, one unbroken strip. The
  "Seamless Pages" preference turns the gutter (`PAGE_GAP`) back on. The gap
  is an input to `computeLayout`, so nothing else needs to know about it.
- **A wide page is panned, not shrunk.** `computeLayout` gives a page that is
  wider than tall, and would be shorter than the viewport when fitted to its
  width, the viewport's height instead (never above native size). Its box
  keeps the fitted width and clips the image; `layout.imageWidths` is the
  drawn width. The pan is a transform on the image (`pan` state in
  `Strip.tsx`), not the scroller's `scrollLeft`, so other pages stay centred.
  Pages before the reader's place count as fully panned, later ones as not.
  Panning runs left to right; there is no right-to-left setting yet.
- **Wheel scrolling is done by minlay, not the browser.** Every wheel event
  is `preventDefault`ed and goes through `steer` in `Strip.tsx`, which also
  handles the keys and middle-button drag when page jump is on, so every
  input behaves alike. Two reasons, both learned the hard way:
  - Chromium only honours `preventDefault` on the first wheel event of a
    spin. Steering some events and leaving others to the browser let pages
    scroll past their stop, unpredictably. Do not go back to deciding per
    event.
  - The browser's smooth scroll (native or `scrollTo`) restarts its easing
    on every wheel notch, which judders. `glideTo` runs a critically damped
    spring frame by frame instead; a new notch only moves its target.
  `steer` pans a wide page resting in the viewport, stops on a wide page
  when scrolling past it, and does page jump. While a glide runs, the next
  step builds on its target, since `scrollTop` has not got there yet.
- **Keeping the reader's place** (the restore effect in `Strip.tsx`) has two
  traps, both hit before:
  - Never build on `scrollTop` after a layout change. When pages above
    shrink (the size guess changing as the first image loads, say) the
    browser has already clamped it. Work the position out from the anchor.
    Getting this wrong made a resumed book open on the wrong page.
  - Mid-glide the anchor lags the real position, so snapping to it cuts the
    glide short whenever a page finishes loading. There the glide's own
    position is shifted by how far the anchored point moved.
- **Page Jump** (preference, off by default): each page has a rest range
  (`restRange`: top to bottom for a tall page, one centred position for a
  page that fits or is panned). Scrolling is clamped to the range; at its
  edge, the page turns on the `JUMP_AFTER`-th step in a row pushing against
  it. It counts steps and uses no timer: a timed pause felt stubborn, and
  scrolling on without letting go must still turn the page. The wheel,
  Space, the up and down arrows and a middle-button drag all go through it.
  With page jump on, those keys and the drag are handled by minlay rather
  than the browser (the browser's own middle-button scrolling, Windows
  only, moves the page with no event to steer). With it off they are native.
- Recently opened books (paths in order, plus the key) are kept in
  `settings.json`, capped at ten.
- **Page numbers shown to the reader are book-wide when several files are
  open** (a volume read as chapters shows "37 / 212"), and within the file
  otherwise. The indicator, "Go to page" and the slider all follow that one
  rule; the chapter-local position is in the indicator's hover text.
  Bookmarks are still stored per file and page.

### Look

- Minlay uses mindex's palette: the same CSS variables (`--card`,
  `--primary`, `--border` and so on) in `renderer/src/assets/main.css`,
  following the system colour scheme. Dialogs, panels, the slider and the
  empty screen are styled with those variables, like mindex's own. Do not
  hard-code greys or accent colours in UI chrome.
- The reading surface behind the pages, and the small page indicator on top
  of it, stay dark whatever the scheme.

### Model

- A **source** is a `.cbz`/`.zip` file or a directory, detected by what it is
  on disk, not by extension. No RAR/CBR in v1.
- **Pages** are image entries ordered by natural sort of their full path
  inside the source, so an archive with a folder per chapter reads in order.
- A **book** is the ordered list of sources given at launch.
- A **position** is `(absolute source path, 0-based page)`. The path, not the
  list index, so positions survive the list changing.
- **Bookmarks belong to the source file, not the book.** Any number per file.
  A bookmark with a null page is a "whole-file" bookmark: it is a chapter
  bookmarked in mindex. Minlay never creates one, shows it on the file's
  first page, and keeps it distinct from page 0.
- **Tags** in mindex attach to a comic, volume or chapter; the tag panel shows
  all three for the file being read. A file mindex does not manage has one
  level, the file itself, kept locally.
- The **book key** (`--key`, or derived) is used only for resume.

### Talking to mindex

Mindex owns library data (bookmarks, tags, what is hidden). Minlay is a
client of mindex's local API and never opens mindex's database. There is one
server, mindex; minlay exposes nothing but its command line.

1. **Command line** (mindex to minlay): `minlay [--key k] [--file n] [--page n]
   <path>...`. Single-instance; a second launch hands its parsed arguments to
   the running window via `additionalData`.
2. **Local API** (minlay to mindex): JSON-RPC 2.0, one message per line, over
   a Unix socket (`<appData>/min-shared/mindex.sock`; a named pipe on
   Windows). `<appData>/min-shared/mindex.json`, written by mindex, says where
   the socket is and how to start mindex. `main/mindex.ts` is the client. The
   methods are documented where they are implemented, in
   `../mindex/src/main/remote.ts`.

Rules that must hold:

- **`main/store.ts` decides where bookmarks and tags live**, and everything
  else goes through it. A file in a mindex library, with integration on and
  mindex reachable, is kept in mindex and minlay holds no copy, so there is
  nothing to sync. Any other file is kept in `minlay.db`.
- **Integration is a preference** ("Integrate with Mindex", on by default,
  only offered when `mindex.json` exists). When on and mindex is not running,
  minlay starts it with `--background`. When off, minlay never contacts or
  starts mindex.
- **Mindex must never hold up reading.** A book opens from local data first;
  `integrateBook` runs afterwards and fills in what mindex has.
- If mindex cannot be reached, library files fall back to the local database.
  What collects there is handed over the next time the file is opened with
  mindex available (`handOver` in `store.ts`). The same path moves anything
  made before integration was turned on.
- **Hidden content.** Mindex leaves hidden libraries and hidden tags out of
  its replies unless hidden content is revealed there, and says `locked` when
  it has. Minlay then offers "Unlock in Mindex", which makes mindex show its
  own PIN prompt. The PIN is never typed into or sent by minlay. A book
  containing a file from a hidden library is not added to Open Recent.
- Paths are absolute and compared as exact strings.

### Security

`sandbox`, `contextIsolation` on; `nodeIntegration` off. Because the preload
is sandboxed it cannot `require` from `node_modules`, so
`electron.vite.config.ts` bundles its dependencies (`externalizeDeps: false`)
and it should import only `electron` and types. The CSP allows
images from `minlay-page:` only. It is injected at build time by a small
plugin in `electron.vite.config.ts`, because the dev server's hot reload needs
inline scripts the policy forbids.

### Storage locations

- `app.setName('minlay')` pins `userData` to `~/.config/minlay` /
  `%APPDATA%\minlay` in dev and packaged builds alike.
- `minlay.db` (private database) and `settings.json` live there.
- `<appData>/min-shared/` is the folder the two apps find each other
  through. Mindex puts its socket and `mindex.json` there. Minlay writes
  `minlay.json` there on every start (`recordLaunchCommand` in `index.ts`):
  the command that starts it, which is how mindex offers minlay as a reader
  without the user browsing for it. Each app only writes its own file.

## Toolchain notes

- **Install scripts are off** (`ignore-scripts=true` in `.npmrc`).
  better-sqlite3 13 ships N-API binaries in its package that work in Node and
  Electron alike, but `npm ci` ignores its `gypfile: false` and tries to
  compile it, which fails on a machine with no C++ toolchain. Nothing else
  here needs an install script. Do not add `electron-rebuild` back, and keep
  `npmRebuild: false` in `electron-builder.yml` for the same reason.
- Electron downloads its binary on first run, not on install. The `dev` and
  `start` scripts run `install-electron` first, which does nothing once the
  binary is there. Without it electron-vite fails with "Electron uninstall".
- Kept deliberately identical to mindex (Electron, electron-vite, Vite, React,
  Tailwind 4, TypeScript 7, better-sqlite3). Upgrade the two together.
- TypeScript 7 has no `baseUrl`; path aliases are written relative (`./src/...`).
- electron-vite externalises main-process dependencies by default; the old
  `externalizeDepsPlugin` is deprecated.
- `@types/node` tracks the Node version bundled in Electron (24), not the Node
  used to run the build tools.

## Testing by hand

There is no automated suite. To exercise the app without touching real data,
run it with `XDG_CONFIG_HOME` pointing at a temporary directory: that moves
`userData` and the folder where mindex is looked for. Keep that path short:
a Unix socket path is limited to about 100 characters.
