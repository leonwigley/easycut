# easycut.ai

A small CapCut-style editor for talking-head clips, running on Cloudflare.

Upload a phone video, and easycut:

- cuts out the pauses automatically (you can cut more sections by hand);
- transcribes it with Whisper (Workers AI) into short captions you can edit;
- shows a live 9:16 preview where you drag the hook box and captions into place and change colours and sizes;
- exports a finished 1080×1920 MP4 with ffmpeg running in a Cloudflare Container.

```
easycut.ai/
  app/        SvelteKit dashboard + API (Cloudflare Worker): R2, D1, Workers AI
  renderer/   Worker + Container running ffmpeg (export and preview copies)
  cli/        The original shell scripts (offline whisper.cpp + ffmpeg)
```

## How it fits together

| Step | Where it runs |
|---|---|
| Upload | Browser → app Worker → R2 (`src/…`) |
| Preview copy (H.264, 720p) | app → renderer → Container → R2. Phones record HEVC, which many browsers can't play. |
| Pause detection | In the browser (Web Audio), same rules as the shell scripts |
| Transcription | Browser sends 16 kHz audio of the kept parts → app → Workers AI `whisper-large-v3-turbo` |
| Editing | In the browser; autosaved to D1 |
| Export | app → renderer → Container (ffmpeg + libass) → R2 (`out/…`) |

The preview and the export use the same font (DejaVu Sans, served from `app/static/fonts`) and the same pixel layout, so what you see is what you get.

## Requirements

- Cloudflare **Workers Paid** plan (Containers need it)
- Node 20+ and Docker (Wrangler builds the container image locally when you deploy)

## Setup (once)

```bash
cd ~/projects/easycut.ai

# 1. Storage and database
cd app
npm install
npx wrangler r2 bucket create easycut-media
npx wrangler d1 create easycut          # copy the database_id into app/wrangler.jsonc
npm run db:migrate

# 2. Renderer (deploy first: the app binds to it)
cd ../renderer
npm install
npx wrangler deploy                      # builds and pushes the ffmpeg container image

# 3. App
cd ../app
npx wrangler secret put APP_PASSWORD     # strongly recommended, see "Security"
npm run deploy
```

Open the URL Wrangler prints, sign in, and upload a video.

## Using it

1. **Upload** a video from the home page. It makes a preview copy, then opens the editor.
2. **Pauses** are cut automatically. The blue bar under the player shows the kept sections; click one to cut it out. Change the silence settings and click *Find pauses* to redo it.
3. **Transcribe** to make captions. Edit any word, time or line in the list, or add and delete captions.
4. **Hook**: type the hook text and how many seconds it should show. Leave it empty for meat and CTA clips.
5. **Style**: drag the hook box and caption on the preview. Change colours, sizes, padding and corner roundness in the panel. *Save as my style* stores it in this browser, and new uploads use it.
6. **Export MP4**, then download it from the editor or the project list.

## Local development

```bash
cd app
npm run db:migrate:local
npm run dev
```

The dashboard, uploads (local R2) and database (local D1) work offline. Transcription calls Workers AI remotely and needs you to be logged in to Wrangler. Exports need the deployed renderer, because a service binding to a container doesn't run locally with `vite dev`.

To test the ffmpeg part on its own:

```bash
cd renderer/container
node test-local.mjs ~/Downloads/some-video.mp4    # needs ffmpeg + fonts-dejavu-core
```

## Security

Without `APP_PASSWORD` the app is open to anyone who finds the URL, and they could upload videos and run exports on your account. Set the secret, or put the app behind Cloudflare Access (Zero Trust → Access → Applications) for proper login.

## Limits

- Uploads go through the Worker, so videos must be under 100 MB (about 2–3 minutes of 1080p phone video).
- Exports run while you wait (roughly as long as the video for short clips). Very long videos would need a queue.
- The editor assumes vertical 9:16 output. Landscape videos are letterboxed.

## Changing defaults

- Default look: `app/src/lib/defaults.js` (`defaultStyle`)
- Words Whisper mishears: `WORD_FIXES` in the same file
- Font: if you change it, update `FONT` and `FONT_LINE` in `defaults.js`, `FONT` and `ASS_FONT_SCALE` in `renderer/container/render.mjs`, the font package in the Dockerfile, and the files in `app/static/fonts`.
