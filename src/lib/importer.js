// Adding videos and sounds to a project: store the file, read its length and size,
// make a preview copy if this browser can't play it, and decode its sound (kept in memory)
// for pause detection and transcription.
import { decodeToMono, detectSpeech } from './audio.js';
import { putFile, getFile } from './store.js';
import { makePreview, extractAudio, probe } from './ffmpeg.js';
import { uid, cutPauses } from './timeline.js';

const audioCache = new Map(); // `${projectId}:${mediaId}` -> { samples, sampleRate } | null (no sound)

export const isAudioFile = (file) => file.type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|oga|flac|opus)$/i.test(file.name);
export const isVideoFile = (file) => file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|3gp)$/i.test(file.name);

/** Reads duration (and picture size) with a media element. Null if this browser can't. */
function readWithElement(blob, kind) {
  return new Promise((resolve) => {
    const el = document.createElement(kind === 'video' ? 'video' : 'audio');
    el.muted = true;
    el.preload = 'auto';
    const url = URL.createObjectURL(blob);
    const done = (info) => { clearTimeout(timer); el.removeAttribute('src'); el.load(); URL.revokeObjectURL(url); resolve(info); };
    const timer = setTimeout(() => done(null), 10000);
    el.onerror = () => done(null);
    if (kind === 'video') {
      // loadeddata = the first picture was decoded, so the browser can really show it.
      el.onloadeddata = () => done(el.videoWidth > 0 && isFinite(el.duration) ? { duration: el.duration, width: el.videoWidth, height: el.videoHeight } : null);
    } else {
      el.onloadedmetadata = () => done(isFinite(el.duration) ? { duration: el.duration } : null);
    }
    el.src = url;
  });
}

/** The blob the editor should play for a media item. */
export async function playableBlob(projectId, media) {
  if (media.hasPreview) {
    const p = await getFile(projectId, 'p', media.id);
    if (p) return p;
  }
  return getFile(projectId, 'm', media.id);
}

/** Decoded mono sound of a media item (cached), or null if it has none. */
export async function mediaAudio(projectId, media, onStatus) {
  const key = `${projectId}:${media.id}`;
  if (audioCache.has(key)) return audioCache.get(key);
  let audio = null;
  if (media.hasAudio !== false) {
    onStatus?.(`Reading the sound of ${media.name}…`);
    const playable = await playableBlob(projectId, media);
    try {
      audio = await decodeToMono(await playable.arrayBuffer());
    } catch {
      try {
        const source = await getFile(projectId, 'm', media.id);
        audio = await decodeToMono(await extractAudio(source, { onStatus }));
      } catch {
        audio = null;
      }
    }
  }
  audioCache.set(key, audio);
  return audio;
}

/** Decodes a file's sound, or null if the browser can't (or it has none). */
async function tryDecode(blob) {
  try { return await decodeToMono(await blob.arrayBuffer()); } catch { return null; }
}

/**
 * Stores a file in the project and works out what it is.
 * Returns the media item to add to project.data.media.
 */
export async function importMedia(projectId, file, onStatus) {
  const kind = isAudioFile(file) && !isVideoFile(file) ? 'audio' : 'video';
  const media = { id: uid(), name: file.name.replace(/\.[^.]+$/, '') || 'Untitled', kind, duration: 0, hasAudio: true, hasPreview: false, width: 0, height: 0 };
  const key = `${projectId}:${media.id}`;
  onStatus?.(`Reading ${file.name}…`);

  // Store the file itself (no in-memory copy), and read the picture and decode the sound at the same time.
  const [, info0, audio0] = await Promise.all([putFile(projectId, 'm', media.id, file), readWithElement(file, kind), tryDecode(file)]);
  let info = info0;
  let audio = audio0;

  if (!info && kind === 'video') {
    // Probably HEVC (iPhone) or another format this browser can't show: make a preview copy.
    const facts = await probe(file, { onStatus });
    if (!facts.hasVideo) throw new Error(`${file.name} has no picture this app can read.`);
    onStatus?.(`Making a preview copy of ${file.name} (this browser can’t play it)…`);
    const preview = await makePreview(file, {
      onStatus,
      onTime: (t) => onStatus?.(`Making a preview copy… ${facts.duration ? Math.min(99, Math.round((t / facts.duration) * 100)) : ''}%`),
    });
    await putFile(projectId, 'p', media.id, preview);
    media.hasPreview = true;
    info = (await readWithElement(preview, 'video')) || facts;
    if (!facts.hasAudio) audio = null;
    else if (!audio) audio = await tryDecode(preview);
    media.hasAudio = facts.hasAudio;
  }
  if (!audio && media.hasAudio) {
    // Some formats need ffmpeg to get the sound out.
    try { audio = await decodeToMono(await extractAudio(file, { onStatus })); } catch { audio = null; }
  }
  if (!info) {
    if (!audio) throw new Error(`Couldn't read ${file.name}.`);
    info = { duration: audio.samples.length / audio.sampleRate };
  }
  Object.assign(media, info);
  media.duration = Math.round(media.duration * 1000) / 1000;
  media.hasAudio = !!audio;
  audioCache.set(key, audio);
  return media;
}

/** Timeline clips for a newly added video, starting at `at`: the whole thing, or just the parts with speech. */
export async function clipsForMedia(projectId, media, { autoCut, pauses }, at, onStatus) {
  const whole = { id: uid(), mediaId: media.id, start: at, in: 0, out: media.duration, volume: 1 };
  if (!autoCut || !media.hasAudio) return [whole];
  const audio = await mediaAudio(projectId, media, onStatus);
  if (!audio) return [whole];
  onStatus?.('Finding pauses…');
  return cutPauses(whole, detectSpeech(audio.samples, audio.sampleRate, pauses));
}

/** Detects speech in a media item (for "cut pauses" on existing clips). */
export async function speechIn(projectId, media, pauses, onStatus) {
  const audio = await mediaAudio(projectId, media, onStatus);
  return audio ? detectSpeech(audio.samples, audio.sampleRate, pauses) : null;
}
