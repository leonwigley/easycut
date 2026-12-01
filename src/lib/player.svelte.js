// Plays the timeline in the editor: one <video> element that jumps between clips (and files),
// plus one <audio> element per sound, kept in sync with the timeline clock.
import { clipAt, placeClips, totalDuration, clipLen } from './timeline.js';

export class Player {
  time = $state(0);
  playing = $state(false);

  /** @type {HTMLVideoElement | null} */
  video = null;
  #getClips;
  #getSounds;
  #urlOf;
  #audios = new Map(); // sound id -> HTMLAudioElement
  #raf = 0;
  #current = null; // clip id being shown
  #pendingSeek = null; // media time to apply once the new source has loaded
  #clock = null; // for gaps where no clip is loaded yet: { wall, time }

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
      if (this.playing) video.play().catch(() => {});
    });
    this.#show(this.time);
    this.#raf = requestAnimationFrame(this.#tick);
  }

  destroy() {
    cancelAnimationFrame(this.#raf);
    for (const a of this.#audios.values()) { a.pause(); a.removeAttribute('src'); }
    this.#audios.clear();
  }

  /** Point the video element at the clip under timeline time t. */
  #show(t) {
    const v = this.video;
    const c = clipAt(this.#getClips(), t);
    if (!v || !c) { this.#current = null; return; }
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
  }

  seek(t) {
    this.time = Math.max(0, Math.min(this.duration, t));
    this.#clock = this.playing ? { wall: performance.now(), time: this.time } : null;
    this.#show(this.time);
    this.#syncSounds(true);
  }

  play() {
    if (!this.#getClips().length) return;
    if (this.time >= this.duration - 0.05) this.seek(0);
    this.playing = true;
    this.#clock = { wall: performance.now(), time: this.time };
    this.#show(this.time);
    this.video?.play().catch(() => {});
  }

  pause() {
    this.playing = false;
    this.video?.pause();
    this.#syncSounds();
  }

  toggle() { this.playing ? this.pause() : this.play(); }

  /** Call after the clips change (trim, split, delete…) so the picture stays right. */
  refresh() {
    this.time = Math.min(this.time, this.duration);
    this.#show(this.time);
  }

  #tick = () => {
    this.#raf = requestAnimationFrame(this.#tick);
    const v = this.video;
    const clips = this.#getClips();
    if (!this.playing || !v) return;
    const placed = placeClips(clips);
    const c = placed.find((p) => p.id === this.#current);
    const loading = !c || this.#pendingSeek != null || v.readyState < 2 || v.seeking;
    if (!loading && !v.paused) {
      const t = c.start + (v.currentTime - c.in);
      this.time = Math.max(c.start, Math.min(c.end, t));
      this.#clock = { wall: performance.now(), time: this.time };
      if (v.currentTime >= c.out - 0.02 || v.ended) this.#advance(placed, c);
    } else if (this.#clock && !c) {
      this.time = this.#clock.time + (performance.now() - this.#clock.wall) / 1000;
    } else if (!loading && v.paused) {
      v.play().catch(() => {});
    }
    this.#syncSounds();
  };

  #advance(placed, c) {
    const next = placed[c.index + 1];
    if (!next) { this.pause(); this.time = this.duration; return; }
    this.time = next.start;
    const v = this.video;
    // Next clip continues straight on in the same file: no seek needed (no stutter).
    if (next.mediaId === c.mediaId && Math.abs(next.in - c.out) < 0.05) { this.#current = next.id; v.volume = Math.max(0, Math.min(1, next.volume ?? 1)); return; }
    this.#show(next.start);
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
      const active = this.playing && local >= 0 && local < clipLen(s);
      if (active) {
        const target = s.in + local;
        if (a.paused || force || Math.abs(a.currentTime - target) > 0.25) a.currentTime = target;
        if (a.paused) a.play().catch(() => {});
      } else if (!a.paused) a.pause();
    }
    for (const [id, a] of this.#audios) if (!live.has(id)) { a.pause(); this.#audios.delete(id); }
  }
}
