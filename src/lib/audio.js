// Pause detection and audio prep. Pure functions are exported for testing in Node.

/**
 * Decode a video/audio file's soundtrack to mono Float32 samples (browser only).
 * Decodes straight to 16 kHz: plenty for pause detection, exactly what Whisper wants, and
 * a third of the memory and work of 48 kHz.
 */
export async function decodeToMono(arrayBuffer, sampleRate = 16000) {
  const ctx = new OfflineAudioContext(1, 1, sampleRate);
  const buf = await ctx.decodeAudioData(arrayBuffer);
  if (buf.numberOfChannels === 1) return { samples: buf.getChannelData(0), sampleRate: buf.sampleRate };
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) out[i] += d[i] / buf.numberOfChannels;
  }
  return { samples: out, sampleRate: buf.sampleRate };
}

/** One-pole high-pass filter (removes rumble before measuring), like ffmpeg highpass=f=80. */
export function highpass(samples, sampleRate, cutoff = 80) {
  const rc = 1 / (2 * Math.PI * cutoff);
  const dt = 1 / sampleRate;
  const a = rc / (rc + dt);
  const out = new Float32Array(samples.length);
  let prevIn = 0, prevOut = 0;
  for (let i = 0; i < samples.length; i++) {
    prevOut = a * (prevOut + samples[i] - prevIn);
    prevIn = samples[i];
    out[i] = prevOut;
  }
  return out;
}

/**
 * Find the parts with speech, the same way the easycut shell scripts do:
 * silence = audio below thresholdDb for at least minSilence seconds.
 * Returns [[start, end], ...] in seconds, padded and merged.
 */
export function detectSpeech(samples, sampleRate, opts) {
  const { thresholdDb = -35, minSilence = 0.5, pad = 0.15, merge = 0.35, minSpeech = 0.3 } = opts || {};
  const duration = samples.length / sampleRate;
  const x = highpass(samples, sampleRate);
  const thr = Math.pow(10, thresholdDb / 20);
  const hop = Math.max(1, Math.round(sampleRate * 0.01)); // 10 ms frames
  const frames = Math.ceil(x.length / hop);

  // Silence runs
  const silences = [];
  let runStart = -1;
  for (let f = 0; f <= frames; f++) {
    let loud = true;
    if (f < frames) {
      let peak = 0;
      const end = Math.min(x.length, (f + 1) * hop);
      for (let i = f * hop; i < end; i++) { const v = Math.abs(x[i]); if (v > peak) peak = v; }
      loud = peak >= thr;
    }
    if (!loud && runStart < 0) runStart = f;
    if ((loud || f === frames) && runStart >= 0) {
      const s = (runStart * hop) / sampleRate, e = Math.min(duration, (f * hop) / sampleRate);
      if (e - s >= minSilence) silences.push([s, e]);
      runStart = -1;
    }
  }

  // Speech = gaps between silences
  const speech = [];
  let t = 0;
  for (const [s, e] of silences) { if (s > t) speech.push([t, s]); t = Math.max(t, e); }
  if (t < duration) speech.push([t, duration]);

  const out = [];
  for (const [s, e] of speech) {
    if (e - s < minSpeech) continue;
    const ps = Math.max(0, s - pad), pe = Math.min(duration, e + pad);
    if (out.length && ps - out[out.length - 1][1] < merge) out[out.length - 1][1] = pe;
    else out.push([ps, pe]);
  }
  return out.map(([s, e]) => [round3(s), round3(e)]);
}

const round3 = (v) => Math.round(v * 1000) / 1000;

/** Keep only the given segments and resample to targetRate (for Whisper: 16 kHz mono). */
export function cutAndResample(samples, sampleRate, segments, targetRate = 16000) {
  const parts = segments.map(([s, e]) => samples.subarray(Math.floor(s * sampleRate), Math.min(samples.length, Math.ceil(e * sampleRate))));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const joined = new Float32Array(total);
  let o = 0;
  for (const p of parts) { joined.set(p, o); o += p.length; }
  if (sampleRate === targetRate) return joined;
  const ratio = sampleRate / targetRate;
  const out = new Float32Array(Math.floor(joined.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio, i0 = Math.floor(pos), f = pos - i0;
    out[i] = joined[i0] * (1 - f) + (joined[i0 + 1] ?? joined[i0]) * f;
  }
  return out;
}

/** 16-bit PCM WAV bytes. */
export function wavBytes(samples, sampleRate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

// ---- Timeline maths: source time (original video) <-> output time (after cuts)

export function outputDuration(segments) {
  return (segments || []).reduce((n, [s, e]) => n + (e - s), 0);
}

/** Output time for a source time, or null if that moment is cut. */
export function sourceToOutput(t, segments) {
  let acc = 0;
  for (const [s, e] of segments || []) {
    if (t < s) return null;
    if (t <= e) return acc + (t - s);
    acc += e - s;
  }
  return null;
}

export function outputToSource(t, segments) {
  let acc = 0;
  for (const [s, e] of segments || []) {
    if (t <= acc + (e - s)) return s + (t - acc);
    acc += e - s;
  }
  const last = segments?.[segments.length - 1];
  return last ? last[1] : 0;
}

/** Where playback should jump when it lands in a cut: next kept segment start, or null at the end. */
export function nextKeptTime(t, segments) {
  for (const [s, e] of segments || []) {
    if (t < s) return s;
    if (t <= e) return t;
  }
  return null;
}
