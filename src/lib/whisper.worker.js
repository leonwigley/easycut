// Speech-to-text in a web worker, using Whisper via transformers.js.
// Uses the graphics card (WebGPU) when the browser offers it, otherwise the CPU (WebAssembly).
// The model files are downloaded once from Hugging Face and cached; the audio stays here.
import { pipeline, env } from '@huggingface/transformers';

env.allowLocalModels = false;

let asr = null;
let loaded = '';

async function hasWebGPU() {
  try { return !!(await navigator.gpu?.requestAdapter()); } catch { return false; }
}

async function load(model) {
  if (asr && loaded === model) return asr;
  await asr?.dispose?.();
  asr = null;
  const gpu = await hasWebGPU();
  const files = new Map(); // file -> { loaded, total }
  const progress_callback = (e) => {
    if (e.status !== 'progress' || !e.total) return;
    files.set(e.file, { loaded: e.loaded, total: e.total });
    let got = 0, total = 0;
    for (const f of files.values()) { got += f.loaded; total += f.total; }
    self.postMessage({ type: 'download', loaded: got, total });
  };
  asr = await pipeline('automatic-speech-recognition', model, {
    device: gpu ? 'webgpu' : 'wasm',
    dtype: gpu ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
    progress_callback,
  });
  loaded = model;
  self.postMessage({ type: 'ready', device: gpu ? 'graphics card' : 'CPU' });
  return asr;
}

self.onmessage = async ({ data }) => {
  try {
    const run = await load(data.model);
    self.postMessage({ type: 'status', text: 'Transcribing…' });
    const out = await run(data.audio, {
      language: 'english',
      task: 'transcribe',
      return_timestamps: 'word',
      chunk_length_s: 30,
      stride_length_s: 5,
    });
    self.postMessage({ type: 'done', result: out });
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e?.message || e) });
  }
};
