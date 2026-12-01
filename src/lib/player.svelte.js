// Plays the timeline in the editor: one <video> element that jumps between clips (and files),
// a clock that keeps running through gaps (shown black), and one <audio> element per sound.
import { clipAt, placeClips, totalDuration, clipLen } from './timeline.js';

export class Player {
  time = $state(0);
  playing = $state(false);
  /** True when the playhead is in a gap between clips (the preview shows black). */
  gap = $state(false);

  /** @type {HTMLVideoElement | null} */
  video = null;
  #getClips;
  #getSounds;
  #urlOf;
  #audios = new Map(); // sound id -> HTMLAudioElement
  #raf = 0;
  #current = null; // id of the clip the video element is showing
  #pendingSeek = null; // media time to apply once the new source has loaded
  #clock = null; // { wall, time } to advance time when the video isn't driving it (gaps, loading)

  /**
   * @param {() => any[]} getClips
   * @param {() => any[]} getSounds
   * @param {(mediaId: string) => string | undefined} urlOf playable blob URL for a media item
   */
  constructor(getClips, getSounds, urlOf) {
    this.#getClips = getClips;
    this.#getSounds = getSounds;
    this.#urlOf = urlOf;
  }

  get duration() { return totalDuration(this.#getClips()); }

  attach(video) {
    this.video = video;
    video.addEventListener('loadedmetadata', () => {
      if (this.#pendingSeek != null) { video.currentTime = this.#pendingSeek; this.#pendingSeek = null; }
      if (this.playing && !this.gap) video.play().catch(() => {});
    });
    this.#show(this.time);
    this.#raf = requestAnimationFrame(this.#tick);
  }

  destroy() {
    cancelAnimationFrame(this.#raf);
    for (const a of this.#audios.values()) { a.pause(); a.removeAttribute('src'); }
    this.#audios.clear();
  }

  /** Point the video element at whatever is under timeline time t (nothing, in a gap). */
  #show(t) {
    const v = this.video;
    const c = clipAt(this.#getClips(), t);
    this.gap = !c && this.#getClips().length > 0;
    if (!v) return;
    if (!c) {
      this.#current = null;
      if (!v.paused) v.pause();
      return;
    }
    const url = this.#urlOf(c.mediaId);
    if (!url) return;
    const mediaTime = c.in + c.offset;
    this.#current = c.id;
    v.volume = Math.max(0, Math.min(1, c.volume ?? 1));
    if (v.dataset.url !== url) {
      v.dataset.url = url;
      this.#pendingSeek = mediaTime;
      v.src = url;
    } else if (v.readyState >= 1) {
      if (Math.abs(v.currentTime - mediaTime) > 0.04) v.currentTime = mediaTime;
    } else {
      this.#pendingSeek = mediaTime;
    }
    if (this.playing && v.paused && v.readyState >= 1) v.play().catch(() => {});
  }

  seek(t) {
    this.time = Math.max(0, Math.min(this.duration, t));
    this.#clock = { wall: performance.now(), time: this.time };
    this.#show(this.time);
    this.#syncSounds(true);
  }

  play() {
    if (!this.#getClips().length) return;
    if (this.time >= this.duration - 0.05) this.time = 0;
    this.playing = true;
    this.#clock = { wall: performance.now(), time: this.time };
    this.#show(this.time);
  }

  pause() {
    this.playing = false;
    this.video?.pause();
    this.#syncSounds();
  }

  toggle() { this.playing ? this.pause() : this.play(); }

  /** Call after the clips change (trim, split, move…) so the picture stays right. */
  refresh() {
    this.time = Math.min(this.time, this.duration);
    this.#show(this.time);
  }

  #tick = () => {
    this.#raf = requestAnimationFrame(this.#tick);
    const v = this.video;
    if (!this.playing || !v) return;
    const placed = placeClips(this.#getClips());
    const c = this.#current && placed.find((p) => p.id === this.#current);
    const now = performance.now();

    if (c && this.#pendingSeek == null && v.readyState >= 2 && !v.seeking && !v.paused) {
      // The video drives the clock.
      this.time = Math.max(c.start, Math.min(c.end, c.start + (v.currentTime - c.in)));
      this.#clock = { wall: now, time: this.time };
      if (v.currentTime >= c.out - 0.02 || v.ended) this.#next(placed, c);
    } else if (!c) {
      // In a gap: run on the wall clock until the next clip (or the end).
      this.time = this.#clock ? this.#clock.time + (now - this.#clock.wall) / 1000 : this.time;
      if (this.time >= this.duration) { this.pause(); this.time = this.duration; }
      else if (clipAt(placed, this.time)) this.#show(this.time);
    } else if (v.paused && v.readyState >= 2 && this.#pendingSeek == null) {
      v.play().catch(() => {});
    }
    this.#syncSounds();
  };

  #next(placed, c) {
    const next = placed[c.index + 1];
    if (!next && c.end >= this.duration - 0.01) { this.pause(); this.time = this.duration; return; }
    this.time = c.end;
    this.#clock = { wall: performance.now(), time: c.end };
    // Next clip continues straight on in the same file: no seek needed (no stutter).
    if (next && next.start <= c.end + 0.01 && next.mediaId === c.mediaId && Math.abs(next.in - c.out) < 0.05) {
      this.#current = next.id;
      this.video.volume = Math.max(0, Math.min(1, next.volume ?? 1));
      return;
    }
    this.#show(c.end + 0.001);
  }

  #syncSounds(force = false) {
    const sounds = this.#getSounds();
    const live = new Set();
    for (const s of sounds) {
      live.add(s.id);
      let a = this.#audios.get(s.id);
      const url = this.#urlOf(s.mediaId);
      if (!url) continue;
      if (!a) { a = new Audio(); a.preload = 'auto'; this.#audios.set(s.id, a); }
      if (a.dataset.url !== url) { a.dataset.url = url; a.src = url; }
      a.volume = Math.max(0, Math.min(1, s.volume ?? 1));
      const local = this.time - s.start;
      const active = this.playing && local >= 0 && local < clipLen(s) && this.time < this.duration;
      if (active) {
        const target = s.in + local;
        if (a.paused || force || Math.abs(a.currentTime - target) > 0.25) a.currentTime = target;
        if (a.paused) a.play().catch(() => {});
      } else if (!a.paused) a.pause();
    }
    for (const [id, a] of this.#audios) if (!live.has(id)) { a.pause(); this.#audios.delete(id); }
  }
}
