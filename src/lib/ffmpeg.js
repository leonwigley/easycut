// ffmpeg compiled to WebAssembly, running in a web worker in this browser.
// The ffmpeg program itself (~31 MB) is downloaded once from a public CDN and cached by the
// browser; the user's video never leaves the device.
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';
import { buildAss, exportArgs, proxyArgs, audioArgs, validateSpec } from './render.js';

const CORE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm';

let instance = null;
let loading = null;

async function getFFmpeg(onStatus) {
  if (instance) return instance;
  loading ??= (async () => {
    onStatus?.('Loading the video engine (first time only, ~31 MB)…');
    const ff = new FFmpeg();
    await ff.load({
      coreURL: await toBlobURL(`${CORE}/ffmpeg-core.js`, 'text/javascript'),
      wasmURL: await toBlobURL(`${CORE}/ffmpeg-core.wasm`, 'application/wasm'),
    });
    // libass needs the font files inside ffmpeg's own file system.
    await ff.createDir('/fonts');
    for (const f of ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf']) {
      const bytes = new Uint8Array(await (await fetch(`/fonts/${f}`)).arrayBuffer());
      await ff.writeFile(`/fonts/${f}`, bytes);
    }
    await ff.createDir('/work');
    instance = ff;
    return ff;
  })();
  try {
    return await loading;
  } finally {
    loading = null;
  }
}

/** Frees the engine's memory (it is reloaded from the browser cache next time). */
export function unloadFFmpeg() {
  try { instance?.terminate(); } catch {}
  instance = null;
}

/**
 * Runs one ffmpeg job with the input blobs mounted read-only at /input/<name> (no copy into memory).
 * onTime(seconds) reports how far into the output ffmpeg has got.
 */
async function run(inputs, args, { onStatus, onTime, extraFiles = {}, allowFail = false } = {}) {
  const ff = await getFFmpeg(onStatus);
  const log = [];
  const onLog = ({ message }) => {
    log.push(message);
    if (log.length > 200) log.shift();
    const m = /time=\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(message);
    if (m && onTime) onTime(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
  };
  ff.on('log', onLog);
  await ff.createDir('/input').catch(() => {});
  await ff.mount('WORKERFS', { blobs: Object.entries(inputs).map(([name, data]) => ({ name, data })) }, '/input');
  try {
    for (const [path, data] of Object.entries(extraFiles)) await ff.writeFile(path, data);
    const code = await ff.exec(args);
    if (allowFail) return { code, log };
    if (code !== 0) {
      const err = log.filter((l) => !/^\s*(frame|size)=|font provider/.test(l)).slice(-8).join('\n');
      throw new Error(`ffmpeg failed (${code}): ${err}`);
    }
    return { data: await ff.readFile('/work/out'), log };
  } catch (e) {
    // ffmpeg.wasm aborts its runtime on errors, so start fresh next time.
    unloadFFmpeg();
    throw e;
  } finally {
    ff.off('log', onLog);
    if (instance === ff) {
      await ff.unmount('/input').catch(() => {});
      await ff.deleteFile('/work/out').catch(() => {});
      for (const path of Object.keys(extraFiles)) await ff.deleteFile(path).catch(() => {});
    }
  }
}

/**
 * Finished 1080x1920 MP4 from the timeline.
 * files: { [mediaId]: Blob } for every clip and sound in the spec.
 */
export async function exportVideo(files, spec, opts) {
  validateSpec(spec);
  const ass = new TextEncoder().encode(buildAss(spec));
  const args = exportArgs(spec, (id) => `/input/${id}`, '/work/subs.ass', '/work/out', '/fonts');
  const { data } = await run(files, args, { ...opts, extraFiles: { '/work/subs.ass': ass } });
  return new Blob([data], { type: 'video/mp4' });
}

/** Small H.264 copy for previewing, for videos this browser can't play (e.g. HEVC). */
export async function makePreview(source, opts) {
  const { data } = await run({ source }, proxyArgs('/input/source', '/work/out'), opts);
  return new Blob([data], { type: 'video/mp4' });
}

/** The soundtrack as 16-bit mono WAV, for when the browser can't decode the file's audio itself. */
export async function extractAudio(source, opts) {
  const { data } = await run({ source }, audioArgs('/input/source', '/work/out'), opts);
  return data.buffer;
}

/** Duration, picture size and whether there's sound, read from ffmpeg's description of the file. */
export async function probe(source, opts) {
  // Decoding a moment to a null output makes ffmpeg print the description and exit cleanly.
  const { log } = await run({ source }, ['-hide_banner', '-i', '/input/source', '-t', '0.05', '-f', 'null', '-'], { ...opts, allowFail: true });
  const text = log.join('\n');
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  const v = /Stream #.*Video:.*?(\d{2,5})x(\d{2,5})/.exec(text);
  return {
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    width: v ? Number(v[1]) : 0,
    height: v ? Number(v[2]) : 0,
    hasVideo: !!v,
    hasAudio: /Stream #.*Audio:/.test(text),
  };
}
