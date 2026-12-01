// Caption files for platforms that show their own captions (YouTube, LinkedIn, Facebook, X…).
// Times are timeline seconds, the same as the exported video.

const pad = (n, w = 2) => String(n).padStart(w, '0');

function stamp(t, sep) {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`;
}

const usable = (captions) =>
  (captions || [])
    .filter((c) => String(c.text || '').trim() && c.end > c.start)
    .sort((a, b) => a.start - b.start);

/** SubRip (.srt). */
export function toSrt(captions) {
  return usable(captions)
    .map((c, i) => `${i + 1}\r\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\r\n${c.text.trim()}\r\n`)
    .join('\r\n');
}

/** WebVTT (.vtt). */
export function toVtt(captions) {
  return 'WEBVTT\n\n' + usable(captions).map((c) => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.text.trim()}\n`).join('\n');
}

/** Saves text as a file on the device. */
export function downloadText(text, filename, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
