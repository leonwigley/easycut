import { WORD_FIXES } from './defaults.js';

export function fixWords(text) {
  return WORD_FIXES.reduce((t, [re, rep]) => t.replace(re, rep), text);
}

/**
 * Turn a Workers AI Whisper result into short captions (about 2-4 words, <= maxChars).
 * Uses word timings when present, otherwise spreads each segment's time across its words.
 */
export function chunkCaptions(result, maxChars = 22) {
  const words = [];
  for (const seg of result?.segments || []) {
    if (Array.isArray(seg.words) && seg.words.length) {
      for (const w of seg.words) words.push({ text: String(w.word).trim(), start: w.start, end: w.end });
    } else {
      const parts = String(seg.text || '').trim().split(/\s+/).filter(Boolean);
      const len = parts.reduce((n, p) => n + p.length, 0) || 1;
      let t = seg.start;
      for (const p of parts) {
        const d = ((seg.end - seg.start) * p.length) / len;
        words.push({ text: p, start: t, end: t + d });
        t += d;
      }
    }
  }
  if (!words.length && result?.text) {
    return [{ start: 0, end: 3, text: fixWords(result.text.trim()) }];
  }

  const out = [];
  let cur = null;
  for (const w of words) {
    if (!w.text) continue;
    const candidate = cur ? `${cur.text} ${w.text}` : w.text;
    const sentenceEnd = cur && /[.!?]$/.test(cur.text);
    if (cur && (candidate.length > maxChars || sentenceEnd)) {
      out.push(cur);
      cur = null;
    }
    cur = cur ? { ...cur, text: `${cur.text} ${w.text}`, end: w.end } : { start: w.start, end: w.end, text: w.text };
  }
  if (cur) out.push(cur);

  // No flicker: each caption runs until the next one starts (if the gap is short)
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i + 1].start - out[i].end < 0.6) out[i].end = out[i + 1].start;
  }
  return out.map((c) => ({ start: r2(c.start), end: r2(c.end), text: fixWords(c.text) }));
}

const r2 = (v) => Math.round(v * 100) / 100;
