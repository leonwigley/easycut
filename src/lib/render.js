// Builds the ffmpeg commands and the ASS subtitle file. ffmpeg runs in the browser (see ffmpeg.js).
// The spec comes from the editor; every size and position is in output pixels (1080x1920).

export const OUT_W = 1080;
export const OUT_H = 1920;
// libass sizes fonts by line height (ascent+descent), CSS sizes by em.
// For DejaVu Sans: (ascent 1901 + descent 483) / 2048 units = 1.164.
export const ASS_FONT_SCALE = 1.164;
export const FONT = 'DejaVu Sans';

/** '#RRGGBB' + opacity (0..1) -> ASS '&HAABBGGRR' */
export function assColor(hex = '#ffffff', opacity = 1) {
  const h = hex.replace('#', '').padEnd(6, '0').slice(0, 6);
  const [r, g, b] = [h.slice(0, 2), h.slice(2, 4), h.slice(4, 6)];
  const a = Math.round(255 * (1 - Math.max(0, Math.min(1, opacity))))
    .toString(16).padStart(2, '0');
  return `&H${a}${b}${g}${r}`.toUpperCase();
}

export function assTime(t) {
  t = Math.max(0, t);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const cs = Math.floor((t * 100) % 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function assText(s) {
  return String(s).replace(/\\/g, '/').replace(/[{}]/g, '').replace(/\r?\n/g, '\\N');
}

const n = (v) => Math.round(v * 10) / 10;

/** Rounded rectangle as an ASS vector drawing, origin at its top-left. */
export function roundedRectPath(w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  const k = 0.5523 * r;
  return [
    `m ${n(r)} 0`,
    `l ${n(w - r)} 0`, `b ${n(w - r + k)} 0 ${n(w)} ${n(r - k)} ${n(w)} ${n(r)}`,
    `l ${n(w)} ${n(h - r)}`, `b ${n(w)} ${n(h - r + k)} ${n(w - r + k)} ${n(h)} ${n(w - r)} ${n(h)}`,
    `l ${n(r)} ${n(h)}`, `b ${n(r - k)} ${n(h)} 0 ${n(h - r + k)} 0 ${n(h - r)}`,
    `l 0 ${n(r)}`, `b 0 ${n(r - k)} ${n(r - k)} 0 ${n(r)} 0`,
  ].join(' ');
}

import { exportRuns } from './timeline.js';

const f3 = (v) => Number(v).toFixed(3);

export function buildAss(spec) {
  const cap = spec.style.caption;
  const hk = spec.style.hook;
  const total = spec.duration;
  const lines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${OUT_W}`,
    `PlayResY: ${OUT_H}`,
    'ScaledBorderAndShadow: yes',
    'WrapStyle: 2',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // Captions: BorderStyle 3 = opaque box; OutlineColour is the box colour, Outline is its padding.
    `Style: Cap,${FONT},${n(cap.fontSize * ASS_FONT_SCALE)},${assColor(cap.color)},&H000000FF,${assColor(cap.bg, cap.bgOpacity)},&H00000000,${cap.bold ? -1 : 0},0,0,0,100,100,0,0,3,${cap.pad},0,5,0,0,0,1`,
    `Style: HookText,${FONT},${n(hk.fontSize * ASS_FONT_SCALE)},${assColor(hk.color)},&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,8,0,0,0,1`,
    `Style: HookBox,${FONT},20,${assColor(hk.bg)},&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  for (const c of spec.captions || []) {
    if (!c.text?.trim() || c.end <= c.start) continue;
    lines.push(`Dialogue: 2,${assTime(c.start)},${assTime(c.end)},Cap,,0,0,0,,{\\an5\\pos(${n(cap.x)},${n(cap.y)})}${assText(c.text.trim())}`);
  }

  const hook = spec.hook;
  if (hook && hook.lines?.length) {
    const end = assTime(hook.end > 0 ? Math.min(hook.end, total) : total);
    const left = hk.x - hook.boxW / 2;
    lines.push(`Dialogue: 0,${assTime(0)},${end},HookBox,,0,0,0,,{\\an7\\pos(${n(left)},${n(hk.y)})\\bord0\\shad0\\p1}${roundedRectPath(hook.boxW, hook.boxH, hk.radius)}{\\p0}`);
    const lh = hk.fontSize * hk.lineHeight;
    hook.lines.forEach((text, i) => {
      lines.push(`Dialogue: 1,${assTime(0)},${end},HookText,,0,0,0,,{\\an8\\pos(${n(hk.x)},${n(hk.y + hk.padY + i * lh)})}${assText(text)}`);
    });
  }
  return lines.join('\n') + '\n';
}

// 'info' so ffmpeg prints its time= progress lines.
const BASE_ARGS = ['-hide_banner', '-loglevel', 'info', '-nostdin', '-y'];

/**
 * ffmpeg command for the finished video.
 * spec.clips:  [{ mediaId, in, out, volume, hasAudio }] in timeline order
 * spec.sounds: [{ mediaId, start, in, out, volume }]
 * pathOf(mediaId) gives each file's path inside ffmpeg's file system.
 */
export function exportArgs(spec, pathOf, assPath, outPath, fontsDir) {
  const inputs = [];
  const graph = [];
  const addInput = (mediaId) => { inputs.push('-i', pathOf(mediaId)); return inputs.length / 2 - 1; };
  const STEREO = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo';

  // Video track, in order: gaps (black + silence) and runs of clips (each run read in one pass).
  const pieces = exportRuns(spec.clips);
  pieces.forEach((piece, r) => {
    if (piece.gap) {
      graph.push(`color=c=black:s=${OUT_W}x${OUT_H}:r=30:d=${f3(piece.gap)},setsar=1[v${r}]`);
      graph.push(`anullsrc=r=48000:cl=stereo,atrim=0:${f3(piece.gap)}[a${r}]`);
      return;
    }
    const run = piece;
    const i = addInput(run.mediaId);
    const between = (c) => `between(t\\,${f3(c.in)}\\,${f3(c.out)})`;
    const keep = run.clips.map(between).join('+');
    graph.push(
      `[${i}:v]fps=30,select='${keep}',setpts=N/FRAME_RATE/TB,` +
      `scale=${OUT_W}:${OUT_H}:force_original_aspect_ratio=decrease,pad=${OUT_W}:${OUT_H}:(ow-iw)/2:(oh-ih)/2,setsar=1[v${r}]`
    );
    const len = run.clips.reduce((n, c) => n + (c.out - c.in), 0);
    if (run.hasAudio) {
      const vols = run.clips.map((c) => c.volume ?? 1);
      const volume = vols.every((v) => v === 1) ? ''
        : `,volume=eval=frame:volume='${run.clips.map((c, k) => `${between(c)}*${vols[k]}`).join('+')}'`;
      graph.push(`[${i}:a]${STEREO}${volume},aselect='${keep}',asetpts=N/SR/TB[a${r}]`);
    } else {
      graph.push(`anullsrc=r=48000:cl=stereo,atrim=0:${f3(len)}[a${r}]`);
    }
  });
  const pairs = pieces.map((_, r) => `[v${r}][a${r}]`).join('');
  graph.push(pieces.length > 1 ? `${pairs}concat=n=${pieces.length}:v=1:a=1[vc][ac]` : '[v0]null[vc];[a0]anull[ac]');

  // Captions and hook, then the clean-up of the voice track.
  graph.push(`[vc]${fontsDir ? `ass=${assPath}:fontsdir=${fontsDir}` : `ass=${assPath}`},format=yuv420p[vout]`);
  graph.push(
    '[ac]' + [
      'highpass=f=80',
      ...(spec.audio?.denoise === false ? [] : ['afftdn=nf=-30']),
      ...(spec.audio?.loudnorm === false ? [] : ['loudnorm=I=-16:TP=-1.5:LRA=11']),
      'aresample=48000',
      STEREO,
    ].join(',') + '[voice]'
  );

  // Sound track: each sound trimmed, turned up/down and delayed to its place, then mixed in.
  const sounds = (spec.sounds || []).filter((s) => s.out - s.in > 0.05 && s.start < spec.duration);
  sounds.forEach((s, k) => {
    const i = addInput(s.mediaId);
    const ms = Math.round(s.start * 1000);
    graph.push(
      `[${i}:a]atrim=start=${f3(s.in)}:end=${f3(s.out)},asetpts=PTS-STARTPTS,${STEREO},` +
      `volume=${s.volume ?? 1},adelay=delays=${ms}:all=1[s${k}]`
    );
  });
  if (sounds.length) {
    graph.push(
      `[voice]${sounds.map((_, k) => `[s${k}]`).join('')}amix=inputs=${sounds.length + 1}:duration=first:normalize=0:dropout_transition=0,` +
      `alimiter=limit=0.97,${STEREO}[aout]`
    );
  } else {
    graph.push('[voice]anull[aout]');
  }

  return [
    ...BASE_ARGS,
    ...inputs,
    '-filter_complex', graph.join(';'),
    '-map', '[vout]', '-map', '[aout]',
    '-t', f3(spec.duration),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-c:a', 'aac', '-b:a', '160k',
    '-movflags', '+faststart',
    '-f', 'mp4', outPath,
  ];
}

/** Small H.264 copy for previewing in any browser (phones often record HEVC). Same timeline as the original. */
export function proxyArgs(inPath, outPath) {
  return [
    ...BASE_ARGS,
    // Preview only: skipping the decoder's deblocking filter and a smaller, quicker scale save ~20%.
    '-skip_loop_filter', 'all',
    '-i', inPath,
    '-vf', "scale='min(540,iw)':-2:flags=fast_bilinear,format=yuv420p",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-g', '15',
    '-c:a', 'aac', '-b:a', '128k',
    '-movflags', '+faststart',
    '-f', 'mp4', outPath,
  ];
}

/** Mono 16 kHz WAV of the soundtrack (for pause detection and speech when the browser can't decode the file). */
export function audioArgs(inPath, outPath) {
  return [...BASE_ARGS, '-i', inPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 'wav', outPath];
}

/** Basic checks so a bad spec fails with a clear message instead of an ffmpeg error. */
export function validateSpec(spec) {
  if (!spec || !Array.isArray(spec.clips) || !spec.clips.length) throw new Error('Add a video clip to the timeline first.');
  for (const c of spec.clips) if (!(c.out > c.in)) throw new Error('A clip has no length.');
  if (!spec.style?.caption || !spec.style?.hook) throw new Error('spec.style.caption and spec.style.hook are required');
  return spec;
}
