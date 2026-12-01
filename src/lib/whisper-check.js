// Pure checks on Whisper output (shared by the speech worker and the tests).

/** Signs of garbled half-precision output: nothing at all from plenty of audio, or one word on repeat. */
export function looksBroken(result, seconds) {
  const words = (result?.chunks || [])
    .map((c) => String(c.text).trim().toLowerCase().replace(/[^\p{L}\p{N}']/gu, ''))
    .filter(Boolean);
  if (!words.length) return seconds > 5 && !String(result?.text || '').trim();
  let run = 1, longest = 1;
  for (let i = 1; i < words.length; i++) {
    run = words[i] === words[i - 1] ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  if (longest >= 6) return true;
  return words.length >= 20 && new Set(words).size / words.length < 0.15;
}
