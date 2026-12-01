// Speech-to-text in a web worker, using Whisper via transformers.js.
// The model files are downloaded once from Hugging Face and cached; the audio stays here.
//
// Which files are used depends on the device (sizes for the standard model):
//   'f16'  graphics card with 16-bit maths (shader-f16): half-precision encoder + q4f16 decoder, ~110 MB
//   'f32'  other graphics cards: full-precision encoder + q4 decoder, ~206 MB
//   'cpu'  no WebGPU: 8-bit encoder + decoder on the CPU (WebAssembly), ~77 MB
// Half precision can garble Whisper's output on some GPUs, so 'f16' results are checked and the
// job is rerun at 'f32' if they look broken (the page then remembers not to use 'f16' here).
import { pipeline, env } from '@huggingface/transformers';
import { looksBroken } from './whisper-check.js';

env.allowLocalModels = false;

const DTYPES = {
  f16: { encoder_model: 'fp16', decoder_model_merged: 'q4f16' },
  f32: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
  cpu: 'q8',
};

let current = { key: '', promise: null }; // one load at a time, shared by preload and transcribe

async function pickMode(allowF16) {
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) return 'cpu';
    return allowF16 && adapter.features.has('shader-f16') ? 'f16' : 'f32';
  } catch {
    return 'cpu';
  }
}

function load(model, mode) {
  const key = `${model}|${mode}`;
  if (current.key === key && current.promise) return current.promise;
  const previous = current.promise;
  const promise = (async () => {
    (await previous?.catch(() => null))?.dispose?.();
    const files = new Map(); // file -> { loaded, total }
    const progress_callback = (e) => {
      if (e.status !== 'progress' || !e.total) return;
      files.set(e.file, { loaded: e.loaded, total: e.total });
      let got = 0, total = 0;
      for (const f of files.values()) { got += f.loaded; total += f.total; }
      self.postMessage({ type: 'download', loaded: got, total });
    };
    const asr = await pipeline('automatic-speech-recognition', model, {
      device: mode === 'cpu' ? 'wasm' : 'webgpu',
      dtype: DTYPES[mode],
      progress_callback,
    });
    self.postMessage({ type: 'ready', device: mode === 'cpu' ? 'CPU' : 'graphics card' });
    return asr;
  })();
  current = { key, promise };
  promise.catch(() => { if (current.promise === promise) current = { key: '', promise: null }; });
  return promise;
}

const OPTIONS = { language: 'english', task: 'transcribe', return_timestamps: 'word', chunk_length_s: 30, stride_length_s: 5 };

self.onmessage = async ({ data }) => {
  try {
    const mode = await pickMode(data.allowF16 !== false);
    const run = await load(data.model, mode);
    if (data.preload) return;
    self.postMessage({ type: 'status', text: 'Transcribing…' });
    let out;
    try {
      out = await run(data.audio, OPTIONS);
      if (mode === 'f16' && looksBroken(out, data.audio.length / 16000)) throw new Error('garbled half-precision output');
    } catch (e) {
      if (mode !== 'f16') throw e;
      // Half precision didn't work on this graphics card: tell the page, and redo it at full precision.
      self.postMessage({ type: 'f16-broken', reason: String(e?.message || e) });
      self.postMessage({ type: 'status', text: 'Transcribing again at full precision…' });
      out = await (await load(data.model, 'f32'))(data.audio, OPTIONS);
    }
    self.postMessage({ type: 'done', result: out });
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e?.message || e) });
  }
};
