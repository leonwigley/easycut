// Default look. Sizes and positions are in output pixels (video is 1080x1920).
export const OUT_W = 1080;
export const OUT_H = 1920;
// Must match ASS_FONT_SCALE in src/lib/render.js (DejaVu Sans line height / em).
export const FONT_LINE = 1.164;
export const FONT = '"DejaVu Sans"';

export const defaultStyle = () => ({
  caption: { fontSize: 40, color: '#FFE600', bg: '#000000', bgOpacity: 0.55, bold: false, x: 540, y: 1520, pad: 10 },
  hook: { fontSize: 64, color: '#000000', bg: '#FFFFFF', radius: 22, padX: 70, padY: 30, x: 540, y: 150, lineHeight: 1.25, maxWidth: 860 },
});

export const defaultPauses = () => ({ thresholdDb: -35, minSilence: 0.5, pad: 0.15, merge: 0.35, minSpeech: 0.3 });

export const defaultData = () => ({
  media: [],           // [{ id, name, kind: 'video' | 'audio', duration, hasAudio, hasPreview, width, height }]
  clips: [],           // video track: [{ id, mediaId, in, out, volume }] (see timeline.js)
  sounds: [],          // sound track: [{ id, mediaId, start, in, out, volume }]
  captions: [],        // [{ start, end, text }] in timeline seconds
  captionsFor: null,   // clipsSignature() the captions were made for, to warn when cuts change
  hook: { text: '', end: 3 },
  style: defaultStyle(),
  pauses: defaultPauses(),
  autoCut: true,       // cut pauses when a video is added
  burnCaptions: true,  // draw captions into the exported video (off: upload a .srt instead)
  audio: { denoise: true, loudnorm: true },
  whisperModel: WHISPER_MODELS[0].id,
});

// Words Whisper tends to mishear.
export const WORD_FIXES = [
  [/\btreaties\b/gi, 'tradies'],
  [/\btrady\b/gi, 'tradie'],
  [/\btradie profile\b/gi, 'tradieprofile'],
  [/\bcheck a trade\b/gi, 'Checkatrade'],
];

// Speech-to-text models (run in the browser; downloaded once, then cached).
// The _timestamped versions give a time for every word, so captions line up.
export const WHISPER_MODELS = [
  // Download sizes: CPU / graphics card (half precision). Full precision on older GPUs is about twice the GPU figure.
  { id: 'onnx-community/whisper-base_timestamped', label: 'Standard (77–110 MB download)' },
  { id: 'onnx-community/whisper-tiny_timestamped', label: 'Fast, less accurate (41–63 MB)' },
  { id: 'onnx-community/whisper-small_timestamped', label: 'Most accurate, slow (250–320 MB)' },
];
