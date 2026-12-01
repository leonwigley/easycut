# easycut.ai

A small CapCut-style video editor for talking-head clips that runs entirely in the browser.
Videos never leave the device: storage, pause cutting, transcription and export all happen locally.
The site itself is just static files.

- **Timeline**: video clips back to back, a sound/music track, captions and a hook. Split (S), trim
  by dragging a selected clip's edges, reorder, duplicate, delete, undo/redo (Ctrl+Z / Ctrl+Shift+Z).
- **Pauses** are cut automatically when you add a video (or on demand per clip).
- **Captions**: Whisper runs on the device (WebGPU when available, otherwise WebAssembly).
- **Export**: a 1080×1920 MP4 made by ffmpeg compiled to WebAssembly, with the same font and layout
  as the preview.
- Works on phones (bottom tool bar and sheets) and desktop (side panel). Black theme, purple accent,
  built with shadcn-svelte and Tailwind.

## How it fits together

| Piece | Where | File |
|---|---|---|
| Projects and media files | IndexedDB in the browser | `src/lib/store.js` |
| Adding files (probe, preview copy for HEVC, decode audio) | Browser | `src/lib/importer.js` |
| Timeline maths (split, cut pauses, export runs) | Browser | `src/lib/timeline.js` |
| Playback across clips + sounds | Browser | `src/lib/player.svelte.js` |
| Pause detection | Web Audio | `src/lib/audio.js` |
| Transcription | transformers.js Whisper in a web worker | `src/lib/whisper*.js` |
| Export / preview copies | ffmpeg.wasm in a web worker | `src/lib/ffmpeg.js`, `src/lib/render.js` |
| Editor UI | SvelteKit (static, SPA) | `src/routes/edit/[id]/+page.svelte`, `src/lib/components/editor/` |

Downloaded once and cached by the browser (no user data is sent): the ffmpeg engine (~31 MB, from
jsDelivr) and the Whisper model (40–250 MB, from Hugging Face).

**Multi-threading.** The site sends cross-origin isolation headers (`static/_headers`; the dev and
preview servers add the same ones in `vite.config.js`). That lets ffmpeg use the multi-threaded
build (`@ffmpeg/core-mt`): about 3× faster preview copies and 2.7× faster exports on an 8-core
laptop. If it fails to load, errors or stalls, the job is re-run on the single-threaded build and
multi-threading is switched off on that device. Anything the page loads from another site must
allow cross-origin use (jsDelivr and Hugging Face do); keep that in mind before adding new
third-party scripts, images or fonts.

## Develop

Uses [pnpm](https://pnpm.io) (version pinned in `package.json` → `packageManager`). Every dependency is
pinned to an exact version, and `.npmrc` keeps `pnpm add` doing the same.

```bash
pnpm install
pnpm dev
pnpm test       # timeline, captions and export-command tests (Node)
```

Install scripts are allowed only for `esbuild` and `workerd` (`pnpm-workspace.yaml` → `allowBuilds`).
`onnxruntime-node` and `protobufjs` are denied: the app uses the browser build of the speech runtime.

## Deploy (Cloudflare, free plan)

The build is a folder of static files (`build/`), served by a Worker with no server code:

```bash
npx wrangler login
pnpm run deploy    # "pnpm deploy" alone is a different, built-in pnpm command
```

Any static host works (`pnpm build`, then upload `build/`, with all unknown paths served
`index.html`).

## Limits

- Export speed depends on the device: roughly 3–5× the video length on a laptop, slower on phones.
- Everything is held in this browser's storage. Clearing site data deletes projects; the app asks the
  browser to keep its storage persistent.
- Very long or 4K videos may run out of memory in the browser.

## Changing defaults

- Default look: `src/lib/defaults.js` (`defaultStyle`); words Whisper mishears: `WORD_FIXES`.
- Font: update `FONT`/`FONT_LINE` in `defaults.js`, `FONT`/`ASS_FONT_SCALE` in `render.js`, and the
  files in `static/fonts`.
