// Timeline maths. Pure functions (tested in Node).
//
// A project has one video track and one sound track:
//   clips:  [{ id, mediaId, start, in, out, volume }]    placed at `start`; gaps play as black + silence
//   sounds: [{ id, mediaId, start, in, out, volume }]    placed at `start`, mixed under the video's sound
// `in`/`out` are seconds in the media file; `start` and caption times are timeline seconds.
// Clips never overlap and are kept sorted by start.

export const MIN_LEN = 0.1;
const EPS = 0.005;
export const uid = () => Math.random().toString(36).slice(2, 10);
const r3 = (v) => Math.round(v * 1000) / 1000;

export const clipLen = (c) => Math.max(0, c.out - c.in);
export const clipEnd = (c) => c.start + clipLen(c);

/** Sorted copy with a start on every clip (older projects had back-to-back clips without one). */
export function normalizeClips(clips) {
  let t = 0;
  const withStarts = (clips || []).map((c) => {
    const start = Number.isFinite(c.start) ? c.start : t;
    t = start + clipLen(c);
    return { ...c, start: r3(start) };
  });
  return withStarts.sort((a, b) => a.start - b.start);
}

/** Video length: the end of the last clip. */
export const totalDuration = (clips) => (clips || []).reduce((n, c) => Math.max(n, clipEnd(c)), 0);

/** Clips with their end and order: [{ ...clip, end, index }]. */
export function placeClips(clips) {
  return normalizeClips(clips).map((c, index) => ({ ...c, end: clipEnd(c), index }));
}

/** The clip playing at timeline time t, or null in a gap. At the very end, the last clip. */
export function clipAt(clips, t) {
  const placed = placeClips(clips);
  if (!placed.length) return null;
  let hit = placed.find((c) => t >= c.start - EPS && t < c.end);
  if (!hit && t >= placed[placed.length - 1].end - EPS) hit = placed[placed.length - 1];
  return hit ? { ...hit, offset: Math.max(0, Math.min(clipLen(hit), t - hit.start)) } : null;
}

/** Split the clip under timeline time t into two. Returns new clips (unchanged if t is at an edge or in a gap). */
export function splitAt(clips, t) {
  const c = clipAt(clips, t);
  if (!c || c.offset < MIN_LEN || clipLen(c) - c.offset < MIN_LEN) return clips;
  const cut = r3(c.in + c.offset);
  const left = { ...strip(c), out: cut };
  const right = { ...strip(c), id: uid(), in: cut, start: r3(c.start + c.offset) };
  return normalizeClips(clips.flatMap((k) => (k.id === c.id ? [left, right] : [k])));
}

const strip = ({ end, index, offset, ...rest }) => rest;

/**
 * The parts of a clip that have speech, placed back to back from the clip's start.
 * speech: [[start, end], ...] in media seconds (from detectSpeech on the whole file).
 */
export function cutPauses(clip, speech) {
  const parts = [];
  let at = clip.start ?? 0;
  for (const [s, e] of speech) {
    const a = Math.max(s, clip.in), b = Math.min(e, clip.out);
    if (b - a < MIN_LEN) continue;
    parts.push({ ...clip, id: parts.length ? uid() : clip.id, in: r3(a), out: r3(b), start: r3(at) });
    at += b - a;
  }
  return parts.length ? parts : [clip];
}

/** Replace a clip with new parts; clips after it move by the change in length (no new gap, no overlap). */
export function rippleReplace(clips, id, parts) {
  const old = clips.find((c) => c.id === id);
  if (!old) return clips;
  const delta = parts.reduce((n, p) => n + clipLen(p), 0) - clipLen(old);
  const oldEnd = clipEnd(old);
  return normalizeClips(
    clips.flatMap((c) => (c.id === id ? parts : c.start >= oldEnd - EPS ? [{ ...c, start: r3(Math.max(0, c.start + delta)) }] : [c]))
  );
}

/**
 * Put a clip at a new start. If it lands inside another clip it goes before or after that clip
 * (whichever half it's in), and clips after it are pushed along so nothing overlaps.
 */
export function placeClip(clips, id, start) {
  const moving = clips.find((c) => c.id === id);
  if (!moving) return clips;
  const others = normalizeClips(clips.filter((c) => c.id !== id));
  let s = Math.max(0, start);
  for (const x of others) {
    if (s > x.start + EPS && s < clipEnd(x) - EPS) s = s - x.start > clipLen(x) / 2 ? clipEnd(x) : x.start;
  }
  const placed = { ...moving, start: r3(s) };
  let cursor = clipEnd(placed);
  const out = [placed];
  for (const x of others) {
    if (x.start < s - EPS) { out.push(x); continue; }
    const nx = x.start < cursor - EPS ? { ...x, start: r3(cursor) } : x;
    cursor = Math.max(cursor, clipEnd(nx));
    out.push(nx);
  }
  return normalizeClips(out);
}

/** Swap a clip with its neighbour, keeping the pair where they were (and the gap between them). */
export function moveClip(clips, index, dir) {
  const sorted = normalizeClips(clips);
  const j = index + dir;
  if (j < 0 || j >= sorted.length) return sorted;
  const [a, b] = dir < 0 ? [sorted[j], sorted[index]] : [sorted[index], sorted[j]];
  const gap = b.start - clipEnd(a);
  const nb = { ...b, start: a.start };
  const na = { ...a, start: r3(a.start + clipLen(b) + gap) };
  return normalizeClips(sorted.map((c) => (c.id === a.id ? na : c.id === b.id ? nb : c)));
}

/** Pack all clips back to back from 0. */
export function closeGaps(clips) {
  let t = 0;
  return normalizeClips(clips).map((c) => {
    const n = { ...c, start: r3(t) };
    t += clipLen(c);
    return n;
  });
}

export const hasGaps = (clips) => {
  const s = normalizeClips(clips);
  return s.some((c, i) => c.start - (i ? clipEnd(s[i - 1]) : 0) > EPS);
};

/** How far a clip's edges can go without overlapping its neighbours. */
export function neighbours(clips, id) {
  const s = normalizeClips(clips);
  const i = s.findIndex((c) => c.id === id);
  return { prevEnd: i > 0 ? clipEnd(s[i - 1]) : 0, nextStart: i >= 0 && i < s.length - 1 ? s[i + 1].start : Infinity };
}

/** Changes that should make the captions out of date. */
export const clipsSignature = (clips) => JSON.stringify(normalizeClips(clips).map((c) => [c.mediaId, c.start, c.in, c.out]));

/**
 * The export in order, as pieces: { gap: seconds } or a "run" { mediaId, hasAudio, clips } of clips
 * from one file that follow each other on the timeline and in the file (read in one ffmpeg pass).
 */
export function exportRuns(clips) {
  const pieces = [];
  let t = 0;
  for (const c of normalizeClips(clips)) {
    const gap = c.start - t;
    if (gap > EPS) pieces.push({ gap: r3(gap) });
    const run = pieces[pieces.length - 1];
    const prev = run?.clips?.[run.clips.length - 1];
    if (prev && gap <= EPS && run.mediaId === c.mediaId && c.in >= prev.out - 1e-6) run.clips.push(c);
    else pieces.push({ mediaId: c.mediaId, hasAudio: c.hasAudio !== false, clips: [c] });
    t = Math.max(t, clipEnd(c));
  }
  return pieces;
}

// ---- Snapping

/** Times things snap to: 0, the playhead, and the edges of every clip, sound, caption and the hook. */
export function snapPoints(d, playhead, exclude = null) {
  const pts = [0];
  if (playhead != null) pts.push(playhead);
  for (const c of d.clips || []) if (c.id !== exclude) pts.push(c.start, clipEnd(c));
  for (const s of d.sounds || []) if (s.id !== exclude) pts.push(s.start, s.start + clipLen(s));
  (d.captions || []).forEach((c, i) => { if (exclude !== `cap${i}`) pts.push(c.start, c.end); });
  return pts;
}

/** Nearest point within tol, or null. */
export function snapTo(t, points, tol) {
  let best = null, dist = tol;
  for (const p of points) {
    const dd = Math.abs(p - t);
    if (dd <= dist) { best = p; dist = dd; }
  }
  return best;
}

/** For moving something of length len that would start at `start`: the snapped start, and where it snapped. */
export function snapSpan(start, len, points, tol) {
  const a = snapTo(start, points, tol);
  const b = snapTo(start + len, points, tol);
  if (a == null && b == null) return { start, guide: null };
  if (b == null || (a != null && Math.abs(a - start) <= Math.abs(b - start - len))) return { start: a, guide: a };
  return { start: b - len, guide: b };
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
