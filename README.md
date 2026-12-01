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

## Develop

```bash
npm install
npm run dev
npm test        # timeline, captions and export-command tests (Node)
```

## Deploy (Cloudflare, free plan)

The build is a folder of static files (`build/`), served by a Worker with no server code:

```bash
npx wrangler login
npm run deploy
```

Any static host works (`npm run build`, then upload `build/`, with all unknown paths served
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
