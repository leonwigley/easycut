// Talks to whisper.worker.js. One worker is kept alive so the model stays loaded between runs.

let worker = null;

// Set when half precision garbled the output on this device's graphics card (see whisper.worker.js).
const F16_OFF_KEY = 'easycut-whisper-f16-off';
const allowF16 = () => { try { return !localStorage.getItem(F16_OFF_KEY); } catch { return true; } };

function getWorker() {
  worker ??= new Worker(new URL('./whisper.worker.js', import.meta.url), { type: 'module' });
  return worker;
}

let preloading = '';

/** Starts downloading/loading a model in the background (e.g. when the captions panel opens). */
export function preloadModel(model) {
  const conn = navigator.connection;
  if (preloading === model || conn?.saveData || /2g/.test(conn?.effectiveType || '')) return;
  preloading = model;
  const w = getWorker();
  w.onmessage ??= () => {};
  w.postMessage({ model, preload: true, allowF16: allowF16() });
}

/**
 * Transcribes 16 kHz mono audio. Resolves to { segments: [{ start, end, text, words }] },
 * the shape chunkCaptions() expects.
 */
export function transcribe(audio, model, onStatus) {
  const w = getWorker();
  return new Promise((resolve, reject) => {
    w.onmessage = ({ data }) => {
      if (data.type === 'download') {
        const mb = (n) => (n / 1e6).toFixed(0);
        onStatus?.(`Downloading the speech model (first time only): ${mb(data.loaded)} / ${mb(data.total)} MB`);
      } else if (data.type === 'ready') onStatus?.(`Speech model ready (using the ${data.device})…`);
      else if (data.type === 'status') onStatus?.(data.text);
      else if (data.type === 'f16-broken') {
        console.warn(`easycut: half-precision speech model turned off on this device (${data.reason})`);
        try { localStorage.setItem(F16_OFF_KEY, data.reason.slice(0, 200)); } catch {}
      }
      else if (data.type === 'done') resolve(toSegments(data.result, audio.length / 16000));
      else if (data.type === 'error') reject(new Error(data.message));
    };
    w.onerror = (e) => { reject(new Error(e.message || 'Speech worker crashed')); worker?.terminate(); worker = null; };
    w.postMessage({ audio, model, allowF16: allowF16() }, [audio.buffer]);
  });
}

/** transformers.js output ({ text, chunks: [{ text, timestamp: [start, end] }] }) -> Whisper segments. */
export function toSegments(result, duration) {
  const words = (result?.chunks || [])
    .map((c, i, all) => {
      const start = c.timestamp?.[0] ?? 0;
      const end = c.timestamp?.[1] ?? all[i + 1]?.timestamp?.[0] ?? Math.min(duration, start + 0.4);
      return { word: String(c.text).trim(), start, end: Math.max(start, end) };
    })
    .filter((w) => w.word);
  if (!words.length) return { text: result?.text || '', segments: [] };
  return {
    text: result.text,
    segments: [{ start: words[0].start, end: words[words.length - 1].end, text: result.text, words }],
  };
}
