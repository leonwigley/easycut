import { FONT, FONT_LINE } from './defaults.js';

/** Measures text width in output pixels using a canvas (browser only). */
export function makeMeasurer() {
  const ctx = document.createElement('canvas').getContext('2d');
  return (text, fontSize, bold) => {
    ctx.font = `${bold ? 'bold ' : ''}${fontSize}px ${FONT}`;
    return ctx.measureText(text).width;
  };
}

/** Word-wrap the hook text to maxWidth. Manual line breaks in the text are kept. */
export function wrapLines(text, maxWidth, measure, fontSize, bold = true) {
  const lines = [];
  for (const para of String(text).split(/\n/)) {
    let line = '';
    for (const word of para.trim().split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next, fontSize, bold) > maxWidth) { lines.push(line); line = word; }
      else line = next;
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** Lines + white box size for the hook, shared by the preview and the export. */
export function hookLayout(text, hookStyle, measure) {
  const { fontSize, padX, padY, lineHeight, maxWidth } = hookStyle;
  const lines = wrapLines(text, maxWidth, measure, fontSize, true);
  if (!lines.length) return null;
  const widest = Math.max(...lines.map((l) => measure(l, fontSize, true)));
  const boxW = Math.ceil(widest + 2 * padX);
  const boxH = Math.ceil(2 * padY + (lines.length - 1) * fontSize * lineHeight + fontSize * FONT_LINE);
  return { lines, boxW, boxH };
}
