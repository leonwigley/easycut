// Timeline maths. Pure functions (tested in Node).
//
// A project has one video track and one sound track:
//   clips:  [{ id, mediaId, in, out, volume }]           played one after another
//   sounds: [{ id, mediaId, start, in, out, volume }]    placed at `start` on the timeline
// `in`/`out` are seconds in the media file; `start` and caption times are timeline seconds.

export const MIN_LEN = 0.1;
export const uid = () => Math.random().toString(36).slice(2, 10);
const r3 = (v) => Math.round(v * 1000) / 1000;

export const clipLen = (c) => Math.max(0, c.out - c.in);

/** Total video length (sounds past the end are cut off). */
export const totalDuration = (clips) => (clips || []).reduce((n, c) => n + clipLen(c), 0);

/** Clips with their timeline position: [{ ...clip, start, end, index }]. */
export function placeClips(clips) {
  let t = 0;
  return (clips || []).map((c, index) => {
    const start = t;
    t += clipLen(c);
    return { ...c, start, end: t, index };
  });
}

/** The clip playing at timeline time t (the last clip at the very end), or null if empty. */
export function clipAt(clips, t) {
  const placed = placeClips(clips);
  if (!placed.length) return null;
  const hit = placed.find((c) => t < c.end) ?? placed[placed.length - 1];
  return { ...hit, offset: Math.max(0, Math.min(clipLen(hit), t - hit.start)) };
}

/** Media time for a timeline time. */
export function mediaTimeAt(clips, t) {
  const c = clipAt(clips, t);
  return c ? { clip: c, time: c.in + c.offset } : null;
}

/** Split the clip under timeline time t into two. Returns new clips (unchanged if t is at an edge). */
export function splitAt(clips, t) {
  const c = clipAt(clips, t);
  if (!c || c.offset < MIN_LEN || clipLen(c) - c.offset < MIN_LEN) return clips;
  const cut = r3(c.in + c.offset);
  const left = { ...strip(c), out: cut };
  const right = { ...strip(c), id: uid(), in: cut };
  return [...clips.slice(0, c.index), left, right, ...clips.slice(c.index + 1)];
}

const strip = ({ start, end, index, offset, ...rest }) => rest;

/**
 * Replace one clip with the parts of it that have speech.
 * speech: [[start, end], ...] in media seconds (from detectSpeech on the whole file).
 */
export function cutPauses(clip, speech) {
  const parts = [];
  for (const [s, e] of speech) {
    const a = Math.max(s, clip.in), b = Math.min(e, clip.out);
    if (b - a >= MIN_LEN) parts.push({ ...clip, id: parts.length ? uid() : clip.id, in: r3(a), out: r3(b) });
  }
  return parts.length ? parts : [clip];
}

export function moveClip(clips, index, dir) {
  const j = index + dir;
  if (j < 0 || j >= clips.length) return clips;
  const out = [...clips];
  [out[index], out[j]] = [out[j], out[index]];
  return out;
}

/** Changes that should make the captions out of date. */
export const clipsSignature = (clips) => JSON.stringify((clips || []).map((c) => [c.mediaId, c.in, c.out]));

/**
 * Groups clips into "runs" for the export: consecutive clips from the same file, in forward
 * order, are read in one pass (ffmpeg select), which is much lighter than one input per clip.
 */
export function exportRuns(clips) {
  const runs = [];
  for (const c of clips) {
    const run = runs[runs.length - 1];
    if (run && run.mediaId === c.mediaId && c.in >= run.clips[run.clips.length - 1].out - 1e-6) run.clips.push(c);
    else runs.push({ mediaId: c.mediaId, hasAudio: c.hasAudio !== false, clips: [c] });
  }
  return runs;
}

/** Ruler tick spacing (seconds) for a zoom level, so labels stay readable. */
export function tickStep(pxPerSec) {
  for (const s of [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (s * pxPerSec >= 56) return s;
  return 600;
}

export const fmtTime = (t, tenths = true) => {
  if (t == null || !isFinite(t)) return '–';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${(tenths ? s.toFixed(1) : Math.floor(s).toString()).padStart(tenths ? 4 : 2, '0')}`;
};
