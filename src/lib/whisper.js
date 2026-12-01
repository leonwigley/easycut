// Talks to whisper.worker.js. One worker is kept alive so the model stays loaded between runs.

let worker = null;

function getWorker() {
  worker ??= new Worker(new URL('./whisper.worker.js', import.meta.url), { type: 'module' });
  return worker;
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
      else if (data.type === 'done') resolve(toSegments(data.result, audio.length / 16000));
      else if (data.type === 'error') reject(new Error(data.message));
    };
    w.onerror = (e) => { reject(new Error(e.message || 'Speech worker crashed')); worker?.terminate(); worker = null; };
    w.postMessage({ audio, model }, [audio.buffer]);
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
