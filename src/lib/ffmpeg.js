// ffmpeg compiled to WebAssembly, running in a web worker in this browser.
// The ffmpeg program itself (~31 MB) is downloaded once from a public CDN and cached by the
// browser; the user's video never leaves the device.
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';
import { buildAss, exportArgs, proxyArgs, audioArgs, validateSpec } from './render.js';

const VERSION = '0.12.10';
const CDN = 'https://cdn.jsdelivr.net/npm';
// Multi-threaded build: needs a cross-origin isolated page (see static/_headers) for SharedArrayBuffer.
const MT_OFF_KEY = `easycut-ffmpeg-mt-off-${VERSION}`;
const THREADS = Math.max(2, Math.min(4, (globalThis.navigator?.hardwareConcurrency || 4) - 1));
const STALL_MS = 45_000; // no output from ffmpeg for this long = stuck

let instance = null; // { ff, mt }
let loading = null;

function mtAllowed() {
  if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') return false;
  try { return !localStorage.getItem(MT_OFF_KEY); } catch { return true; }
}

/** Remember that the multi-threaded build failed here, so we go straight to the single-threaded one. */
function disableMT(reason) {
  console.warn(`easycut: multi-threaded ffmpeg turned off (${reason}); using single-threaded`);
  try { localStorage.setItem(MT_OFF_KEY, String(reason).slice(0, 200)); } catch {}
}

/** Which ffmpeg build is in use: 'multi-threaded' or 'single-threaded'. */
export const ffmpegMode = () => (mtAllowed() ? 'multi-threaded' : 'single-threaded');

async function loadCore(mt) {
  const base = `${CDN}/@ffmpeg/${mt ? 'core-mt' : 'core'}@${VERSION}/dist/esm`;
  const ff = new FFmpeg();
  await ff.load({
    coreURL: await toBlobURL(`${base}/ffmpeg-core.js`, 'text/javascript'),
    wasmURL: await toBlobURL(`${base}/ffmpeg-core.wasm`, 'application/wasm'),
    ...(mt ? { workerURL: await toBlobURL(`${base}/ffmpeg-core.worker.js`, 'text/javascript') } : {}),
  });
  // libass needs the font files inside ffmpeg's own file system.
  await ff.createDir('/fonts');
  for (const f of ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf']) {
    const bytes = new Uint8Array(await (await fetch(`/fonts/${f}`)).arrayBuffer());
    await ff.writeFile(`/fonts/${f}`, bytes);
  }
  await ff.createDir('/work');
  return ff;
}

async function getFFmpeg(onStatus, forceSingle = false) {
  const wantMT = !forceSingle && mtAllowed();
  if (instance && instance.mt === wantMT) return instance;
  if (instance) unloadFFmpeg();
  loading ??= (async () => {
    onStatus?.('Loading the video engine (first time only, ~31 MB)…');
    if (wantMT) {
      try {
        return (instance = { ff: await loadCore(true), mt: true });
      } catch (e) {
        disableMT(`load failed: ${e?.message || e}`);
      }
    }
    return (instance = { ff: await loadCore(false), mt: false });
  })();
  try {
    return await loading;
  } finally {
    loading = null;
  }
}

/** Loads the engine in the background (from the browser cache after the first time) so export starts at once. */
export function warmFFmpeg() {
  const conn = navigator.connection;
  if (conn?.saveData || /2g/.test(conn?.effectiveType || '')) return;
  getFFmpeg().catch(() => {});
}

/** Frees the engine's memory (it is reloaded from the browser cache next time). */
export function unloadFFmpeg() {
  try { instance?.ff.terminate(); } catch {}
  instance = null;
}

/** Adds thread counts for the multi-threaded build: before each input (decoding) and before the output (encoding). */
function withThreads(args) {
  const out = [];
  args.forEach((a, i) => {
    if (a === '-i' || (a === '-f' && i === args.length - 3)) out.push('-threads', String(THREADS));
    out.push(a);
  });
  return out;
}

/**
 * Runs one ffmpeg job with the input blobs mounted read-only at /input/<name> (no copy into memory).
 * Uses the multi-threaded build when possible; if that fails or stalls, the job is run again
 * single-threaded (and multi-threading is turned off on this device if that works).
 * onTime(seconds) reports how far into the output ffmpeg has got.
 */
async function run(inputs, args, opts = {}) {
  const engine = await getFFmpeg(opts.onStatus);
  if (!engine.mt) return runOn(engine, inputs, args, opts);
  try {
    return await runOn(engine, inputs, withThreads(args), opts);
  } catch (e) {
    opts.onStatus?.('Retrying with the single-threaded engine…');
    const single = await getFFmpeg(opts.onStatus, true);
    const result = await runOn(single, inputs, args, opts); // throws if the job itself is bad
    disableMT(e?.message || e);
    return result;
  }
}

async function runOn(engine, inputs, args, { onTime, extraFiles = {}, allowFail = false } = {}) {
  const { ff } = engine;
  const log = [];
  let lastOutput = performance.now();
  const onLog = ({ message }) => {
    lastOutput = performance.now();
    log.push(message);
    if (log.length > 200) log.shift();
    const m = /time=\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(message);
    if (m && onTime) onTime(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
  };
  ff.on('log', onLog);
  let watchdog;
  try {
    await ff.createDir('/input').catch(() => {});
    await ff.mount('WORKERFS', { blobs: Object.entries(inputs).map(([name, data]) => ({ name, data })) }, '/input');
    for (const [path, data] of Object.entries(extraFiles)) await ff.writeFile(path, data);
    const stalled = new Promise((_, reject) => {
      watchdog = setInterval(() => {
        if (performance.now() - lastOutput > STALL_MS) reject(new Error('ffmpeg stopped responding'));
      }, 2000);
    });
    const code = await Promise.race([ff.exec(args), stalled]);
    if (allowFail) return { code, log };
    if (code !== 0) {
      const err = log.filter((l) => !/^\s*(frame|size)=|font provider/.test(l)).slice(-8).join('\n');
      throw new Error(`ffmpeg failed (${code}): ${err}`);
    }
    return { data: await ff.readFile('/work/out'), log };
  } catch (e) {
    // ffmpeg.wasm aborts its runtime on errors (and a stalled one must be stopped), so start fresh next time.
    if (instance === engine) unloadFFmpeg();
    else try { ff.terminate(); } catch {}
    throw e;
  } finally {
    clearInterval(watchdog);
    ff.off('log', onLog);
    if (instance === engine) {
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
