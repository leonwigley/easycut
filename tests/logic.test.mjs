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
const clips = [{ id: 'a', mediaId: 'm1', in: 0, out: 4 }, { id: 'b', mediaId: 'm2', in: 1, out: 3 }];
assert.equal(T.totalDuration(clips), 6);
assert.deepEqual(T.placeClips(clips).map((c) => [c.start, c.end]), [[0, 4], [4, 6]]);
assert.equal(T.clipAt(clips, 5).id, 'b');
assert.equal(T.mediaTimeAt(clips, 5).time, 2);
assert.equal(T.clipAt(clips, 99).id, 'b', 'end of timeline is the last clip');
const split = T.splitAt(clips, 1.5);
assert.deepEqual(split.map((c) => [c.mediaId, c.in, c.out]), [['m1', 0, 1.5], ['m1', 1.5, 4], ['m2', 1, 3]]);
assert.equal(T.splitAt(clips, 0.02), clips, 'no split at an edge');
assert.deepEqual(T.cutPauses({ id: 'x', mediaId: 'm', in: 1, out: 9 }, [[0, 2], [3, 4], [8.5, 12]]).map((c) => [c.in, c.out]), [[1, 2], [3, 4], [8.5, 9]]);
assert.deepEqual(T.moveClip(clips, 0, 1).map((c) => c.id), ['b', 'a']);
const runs = T.exportRuns([{ mediaId: 'm', in: 0, out: 1 }, { mediaId: 'm', in: 2, out: 3 }, { mediaId: 'm', in: 0.5, out: 0.8 }, { mediaId: 'n', in: 0, out: 1, hasAudio: false }]);
assert.deepEqual(runs.map((r) => [r.mediaId, r.clips.length, r.hasAudio]), [['m', 2, true], ['m', 1, true], ['n', 1, false]]);

// Export command + subtitle file (the same code runs in the browser's ffmpeg)
const { buildAss, exportArgs, assColor } = await import('../src/lib/render.js');
const { defaultStyle } = await import('../src/lib/defaults.js');
const spec = {
  duration: 3.75,
  clips: [{ mediaId: 'v1', in: 0.5, out: 2, volume: 1 }, { mediaId: 'v1', in: 3, out: 4.25, volume: 0.5 }, { mediaId: 'v2', in: 0, out: 1, hasAudio: false }],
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
assert.ok(fc.includes('*0.5') && !fc.includes('afftdn') && fc.includes('loudnorm') && fc.includes('amix=inputs=2'));
assert.ok(fc.includes('ass=/work/subs.ass:fontsdir=/fonts'));
assert.equal(args.at(-3), '-f');

console.log('Timeline and export tests passed');
