// Run: node tests/logic.test.mjs
import assert from 'node:assert/strict';
import { detectSpeech, sourceToOutput, outputToSource, nextKeptTime, outputDuration, cutAndResample, wavBytes } from '../src/lib/audio.js';
import { chunkCaptions } from '../src/lib/captions.js';

// Synthetic audio: 1 s tone, 1 s silence, 1 s tone (48 kHz)
const sr = 48000;
const x = new Float32Array(sr * 3);
for (let i = 0; i < x.length; i++) if (i < sr || i >= 2 * sr) x[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / sr);
const segs = detectSpeech(x, sr, {});
assert.equal(segs.length, 2, 'two speech sections');
assert.ok(Math.abs(segs[0][1] - 1.15) < 0.05 && Math.abs(segs[1][0] - 1.85) < 0.05, 'padded edges');

// Timeline maths
const S = [[1, 3], [5, 6]];
assert.equal(outputDuration(S), 3);
assert.equal(sourceToOutput(2, S), 1);
assert.equal(sourceToOutput(4, S), null);
assert.equal(sourceToOutput(5.5, S), 2.5);
assert.equal(outputToSource(2.5, S), 5.5);
assert.equal(nextKeptTime(4, S), 5);
assert.equal(nextKeptTime(7, S), null);

// Resample + WAV
const r = cutAndResample(x, sr, segs, 16000);
assert.ok(Math.abs(r.length / 16000 - outputDuration(segs)) < 0.01);
assert.equal(String.fromCharCode(...wavBytes(r, 16000).slice(0, 4)), 'RIFF');

// Captions from word timings, with word fixes and no overlaps
const words = 'Lead sites sell the same job to five different treaties.'.split(' ').map((w, i) => ({ word: w, start: i * 0.3, end: i * 0.3 + 0.3 }));
const caps = chunkCaptions({ segments: [{ start: 0, end: 3, text: '', words }] });
assert.ok(caps.every((c) => c.text.length <= 22));
assert.ok(caps.some((c) => c.text.includes('tradies.')));
assert.ok(caps.every((c, i) => i === 0 || c.start >= caps[i - 1].end - 1e-9));

// Captions without word timings
const c2 = chunkCaptions({ segments: [{ start: 0, end: 2, text: ' Why are geese white?' }] });
assert.equal(c2[0].text, 'Why are geese white?');

console.log('All tests passed');

// Timeline
const T = await import('../src/lib/timeline.js');
const ids = (cs) => cs.map((c) => c.id);
const spans = (cs) => cs.map((c) => [c.id, c.start, T.clipEnd(c)]);
const clips = T.normalizeClips([{ id: 'a', mediaId: 'm1', in: 0, out: 4 }, { id: 'b', mediaId: 'm2', in: 1, out: 3 }]);
assert.deepEqual(spans(clips), [['a', 0, 4], ['b', 4, 6]], 'old projects get back-to-back starts');
assert.equal(T.totalDuration(clips), 6);
assert.equal(T.clipAt(clips, 5).id, 'b');
assert.equal(T.clipAt(clips, 99).id, 'b', 'end of timeline is the last clip');
const split = T.splitAt(clips, 1.5);
assert.deepEqual(split.map((c) => [c.mediaId, c.start, c.in, c.out]), [['m1', 0, 0, 1.5], ['m1', 1.5, 1.5, 4], ['m2', 4, 1, 3]]);
assert.equal(T.splitAt(clips, 0.02), clips, 'no split at an edge');

// Gaps: drag b to 8 -> a 4s gap that plays as nothing
const gapped = T.placeClip(clips, 'b', 8);
assert.deepEqual(spans(gapped), [['a', 0, 4], ['b', 8, 10]]);
assert.equal(T.clipAt(gapped, 6), null, 'gap');
assert.equal(T.totalDuration(gapped), 10);
assert.ok(T.hasGaps(gapped) && !T.hasGaps(clips));
assert.deepEqual(spans(T.closeGaps(gapped)), [['a', 0, 4], ['b', 4, 6]]);
// Dropping onto a clip: first half -> before it (and it moves along), second half -> after it
assert.deepEqual(spans(T.placeClip(clips, 'b', 1)), [['b', 0, 2], ['a', 2, 6]]);
assert.deepEqual(spans(T.placeClip(clips, 'b', 3)), [['a', 0, 4], ['b', 4, 6]]);
// Moving into a gap that is too small pushes later clips along
const three = T.normalizeClips([{ id: 'a', in: 0, out: 2, start: 0 }, { id: 'b', in: 0, out: 2, start: 3 }, { id: 'c', in: 0, out: 3, start: 10 }]);
assert.deepEqual(spans(T.placeClip(three, 'c', 2)), [['a', 0, 2], ['c', 2, 5], ['b', 5, 7]]);
assert.deepEqual(ids(T.moveClip(three, 1, -1)), ['b', 'a', 'c']);
assert.deepEqual(spans(T.moveClip(three, 1, -1)), [['b', 0, 2], ['a', 3, 5], ['c', 10, 13]], 'swap keeps the gap');
assert.deepEqual(T.neighbours(three, 'b'), { prevEnd: 2, nextStart: 10 });

// Cutting pauses keeps later clips touching
const cp = T.cutPauses({ id: 'x', mediaId: 'm', start: 0, in: 1, out: 9 }, [[0, 2], [3, 4], [8.5, 12]]);
assert.deepEqual(cp.map((c) => [c.start, c.in, c.out]), [[0, 1, 2], [1, 3, 4], [2, 8.5, 9]]);
const rr = T.rippleReplace([{ id: 'x', in: 1, out: 9, start: 0 }, { id: 'y', in: 0, out: 1, start: 8 }], 'x', cp);
assert.deepEqual(rr.map((c) => [c.id, c.start]), [['x', 0], [cp[1].id, 1], [cp[2].id, 2], ['y', 2.5]]);

// Export pieces: runs of one file, with gaps between
const runs = T.exportRuns([{ mediaId: 'm', in: 0, out: 1, start: 0 }, { mediaId: 'm', in: 2, out: 3, start: 1 }, { mediaId: 'm', in: 3, out: 4, start: 3 }, { mediaId: 'n', in: 0, out: 1, start: 4, hasAudio: false }]);
assert.deepEqual(runs.map((r) => (r.gap ? `gap ${r.gap}` : `${r.mediaId}x${r.clips.length}`)), ['mx2', 'gap 1', 'mx1', 'nx1']);

// Snapping
const pts = T.snapPoints({ clips: three, sounds: [], captions: [{ start: 6, end: 7 }] }, 8.5, 'b');
assert.deepEqual(pts, [0, 8.5, 0, 2, 10, 13, 6, 7]);
assert.equal(T.snapTo(2.08, pts, 0.1), 2);
assert.equal(T.snapTo(2.3, pts, 0.1), null);
assert.deepEqual(T.snapSpan(8.05, 2, pts, 0.1), { start: 8, guide: 10 }, 'end snaps to the next clip');
assert.deepEqual(T.snapSpan(4.5, 1, pts, 0.1), { start: 4.5, guide: null });

// Export command + subtitle file (the same code runs in the browser's ffmpeg)
const { buildAss, exportArgs, assColor } = await import('../src/lib/render.js');
const { defaultStyle } = await import('../src/lib/defaults.js');
const spec = {
  duration: 3.75,
  clips: [{ mediaId: 'v1', start: 0, in: 0.5, out: 2, volume: 1 }, { mediaId: 'v1', start: 1.5, in: 3, out: 4.25, volume: 0.5 }, { mediaId: 'v2', start: 2.75, in: 0, out: 1, hasAudio: false }],
  sounds: [{ mediaId: 's1', start: 1, in: 0, out: 10, volume: 0.3 }],
  captions: [{ start: 0, end: 1, text: 'Hello {there}' }], style: defaultStyle(),
  hook: { lines: ['Hook'], boxW: 300, boxH: 120, end: 2 }, audio: { denoise: false },
};
const ass = buildAss(spec);
assert.ok(ass.includes('PlayResX: 1080') && ass.includes('Hello there') && ass.includes('HookBox'));
assert.equal(assColor('#FF0000', 1), '&H000000FF');
const args = exportArgs(spec, (id) => `/input/${id}`, '/work/subs.ass', '/work/out', '/fonts');
const fc = args[args.indexOf('-filter_complex') + 1];
assert.deepEqual(args.filter((a, i) => args[i - 1] === '-i'), ['/input/v1', '/input/v2', '/input/s1']);
assert.ok(fc.includes("between(t\\,0.500\\,2.000)+between(t\\,3.000\\,4.250)"), 'one pass for both v1 clips');
assert.ok(fc.includes('concat=n=2') && fc.includes('anullsrc') && fc.includes('adelay=delays=1000'));
const gapArgs = exportArgs({ ...spec, clips: [{ ...spec.clips[0] }, { ...spec.clips[2], start: 3 }] }, (id) => `/input/${id}`, '/a', '/o');
const gfc = gapArgs[gapArgs.indexOf('-filter_complex') + 1];
assert.ok(gfc.includes('color=c=black:s=1080x1920:r=30:d=1.500') && gfc.includes('concat=n=3'), 'gap becomes black + silence');
assert.ok(fc.includes('*0.5') && !fc.includes('afftdn') && fc.includes('loudnorm') && fc.includes('amix=inputs=2'));
assert.ok(fc.includes('ass=/work/subs.ass:fontsdir=/fonts'));
assert.equal(args.at(-3), '-f');

console.log('Timeline and export tests passed');

// Caption files
const { toSrt, toVtt } = await import('../src/lib/subtitles.js');
const subs = [{ start: 61.5, end: 63.25, text: ' Second ' }, { start: 0, end: 1.2, text: 'First' }, { start: 2, end: 2, text: 'empty' }];
assert.equal(toSrt(subs), '1\r\n00:00:00,000 --> 00:00:01,200\r\nFirst\r\n\r\n2\r\n00:01:01,500 --> 00:01:03,250\r\nSecond\r\n');
assert.ok(toVtt(subs).startsWith('WEBVTT\n\n00:00:00.000 --> 00:00:01.200\nFirst\n'));
console.log('Subtitle tests passed');

// Garbled speech-model output detection
const { looksBroken } = await import('../src/lib/whisper-check.js');
const ch = (ws) => ({ text: ws.join(' '), chunks: ws.map((w) => ({ text: ' ' + w })) });
assert.equal(looksBroken(ch('And so my fellow Americans ask not what your country can do'.split(' ')), 5), false);
assert.equal(looksBroken(ch(['the', 'the', 'the', 'The', 'the.', 'the']), 5), true, 'one word on repeat');
assert.equal(looksBroken(ch(Array.from({ length: 30 }, (_, i) => ['you', 'know'][i % 2])), 10), true, 'two words cycling');
assert.equal(looksBroken({ text: '', chunks: [] }, 20), true, 'nothing from 20s of speech');
assert.equal(looksBroken({ text: '', chunks: [] }, 2), false, 'a short silent clip can be empty');
console.log('Speech check tests passed');
