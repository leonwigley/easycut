<script>
  // Multi-track timeline: hook, captions, video clips and sounds.
  // Tap a block to select it; drag a selected block's edges to trim it, or its middle to move it.
  // Moving a clip can leave a gap (black), and dropping it on another clip slots it in before or
  // after. Edges snap to the breaks between clips, the playhead and other items (a guide line shows).
  import Film from '@lucide/svelte/icons/film';
  import Music from '@lucide/svelte/icons/music';
  import Type from '@lucide/svelte/icons/type';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import {
    placeClips, totalDuration, tickStep, fmtTime, clipLen, clipEnd, MIN_LEN,
    snapPoints, snapTo, snapSpan, placeClip, neighbours,
  } from '$lib/timeline.js';

  let { d, player, mediaById, selection = $bindable(null), pps = $bindable(40), snapping = true, onedit } = $props();

  const SNAP_PX = 10;
  let guide = $state(null); // timeline time of the snap guide line while dragging
  let draggingClip = $state(null); // id of the clip being moved

  const LEFT = 16; // px before time 0
  const ROW = { hook: 24, text: 28, video: 56, audio: 36 };

  let scroller = $state();
  let viewW = $state(0);

  const placed = $derived(placeClips(d.clips));
  const total = $derived(totalDuration(d.clips));
  const soundsEnd = $derived(Math.max(0, ...d.sounds.map((s) => s.start + clipLen(s))));
  const span = $derived(Math.max(total, soundsEnd, 1));
  const contentW = $derived(LEFT + span * pps + Math.max(120, viewW * 0.5));
  const step = $derived(tickStep(pps));
  const ticks = $derived(Array.from({ length: Math.floor(span / step) + 2 }, (_, i) => i * step));
  const x = (t) => LEFT + t * pps;
  const isSel = (type, id) => selection?.type === type && selection?.id === id;
  const hookEnd = $derived(d.hook.end > 0 ? Math.min(d.hook.end, total) : total);

  // Fit the whole timeline on screen the first time there's something on it.
  let fitted = false;
  $effect(() => {
    if (!fitted && viewW && total > 0) {
      fitted = true;
      fit();
    }
  });
  export function fit() {
    pps = Math.max(4, Math.min(240, (viewW - LEFT - 48) / Math.max(1, span)));
  }

  // Keep the playhead in view while playing.
  $effect(() => {
    const px = x(player.time);
    if (!player.playing || !scroller) return;
    const { scrollLeft, clientWidth } = scroller;
    if (px > scrollLeft + clientWidth * 0.85 || px < scrollLeft) scroller.scrollLeft = px - clientWidth * 0.25;
  });

  function timeAt(clientX) {
    const r = scroller.getBoundingClientRect();
    return (clientX - r.left + scroller.scrollLeft - LEFT) / pps;
  }

  function scrub(e) {
    e.preventDefault();
    const pts = snapPoints(d, null);
    const go = (ev) => {
      const t = timeAt(ev.clientX);
      const hit = snapping ? snapTo(t, pts, SNAP_PX / pps) : null;
      guide = hit;
      player.seek(hit ?? t);
    };
    go(e);
    const up = () => { guide = null; window.removeEventListener('pointermove', go); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', go);
    window.addEventListener('pointerup', up);
  }

  /** Generic drag: onMove(secondsMoved) may return the time it snapped to (shown as a guide). */
  function drag(e, onMove, onEnd) {
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    let moved = false;
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientX - sx) < 3) return; // a tap, not a drag
      moved = true;
      guide = onMove((ev.clientX - sx) / pps) ?? null;
      onedit?.('live');
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      guide = null;
      if (moved) { onEnd?.(); onedit?.('done'); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function select(type, id) { selection = { type, id }; }

  const tol = () => SNAP_PX / pps;
  /** Snap a single edge time; returns [time, guide]. */
  function snapEdge(t, pts) {
    const hit = snapping ? snapTo(t, pts, tol()) : null;
    return hit == null ? [t, null] : [hit, hit];
  }
  /** Snap a span being moved; returns [start, guide]. */
  function snapMove(start, len, pts) {
    if (!snapping) return [start, null];
    const r = snapSpan(start, len, pts, tol());
    return [r.start, r.guide];
  }

  // ----- clips
  function moveClip(e, c) {
    if (!isSel('clip', c.id)) return;
    const clip = d.clips.find((k) => k.id === c.id);
    const o = clip.start;
    const len = clipLen(clip);
    const pts = snapPoints(d, player.time, clip.id);
    drag(
      e,
      (dt) => {
        draggingClip = clip.id;
        const [s, g] = snapMove(Math.max(0, o + dt), len, pts);
        clip.start = r3(Math.max(0, s));
        return g;
      },
      () => {
        draggingClip = null;
        d.clips = placeClip($state.snapshot(d.clips), clip.id, clip.start);
      }
    );
  }

  function trimClip(e, c, side) {
    const clip = d.clips.find((k) => k.id === c.id);
    const o = { in: clip.in, out: clip.out, start: clip.start };
    const max = mediaById[clip.mediaId]?.duration ?? o.out;
    const { prevEnd, nextStart } = neighbours($state.snapshot(d.clips), clip.id);
    const pts = snapPoints(d, player.time, clip.id);
    drag(e, (dt) => {
      if (side === 'l') {
        // The left edge moves on the timeline; the picture under the right edge stays put.
        const lo = Math.max(-o.in, prevEnd - o.start);
        const [edge, g] = snapEdge(o.start + Math.max(lo, Math.min(o.out - o.in - MIN_LEN, dt)), pts);
        const k = Math.max(lo, Math.min(o.out - o.in - MIN_LEN, edge - o.start));
        clip.in = r3(o.in + k);
        clip.start = r3(o.start + k);
        return g;
      }
      const hi = Math.min(max - o.out, nextStart - (o.start + o.out - o.in));
      const [edge, g] = snapEdge(o.start + (o.out - o.in) + Math.max(MIN_LEN - (o.out - o.in), Math.min(hi, dt)), pts);
      clip.out = r3(Math.max(o.in + MIN_LEN, Math.min(o.out + hi, o.in + (edge - o.start))));
      return g;
    });
  }

  // ----- sounds
  function moveSound(e, s) {
    if (!isSel('sound', s.id)) return;
    const o = s.start;
    const pts = snapPoints(d, player.time, s.id);
    drag(e, (dt) => {
      const [st, g] = snapMove(Math.max(0, o + dt), clipLen(s), pts);
      s.start = r3(Math.max(0, st));
      return g;
    });
  }
  function trimSound(e, s, side) {
    const o = { in: s.in, out: s.out, start: s.start };
    const max = mediaById[s.mediaId]?.duration ?? o.out;
    const pts = snapPoints(d, player.time, s.id);
    drag(e, (dt) => {
      if (side === 'l') {
        const [edge, g] = snapEdge(o.start + dt, pts);
        const d0 = Math.max(-o.in, -o.start, Math.min(o.out - o.in - MIN_LEN, edge - o.start));
        s.in = r3(o.in + d0); s.start = r3(o.start + d0);
        return g;
      }
      const [edge, g] = snapEdge(o.start + (o.out - o.in) + dt, pts);
      s.out = r3(Math.max(o.in + MIN_LEN, Math.min(max, o.in + (edge - o.start))));
      return g;
    });
  }

  // ----- captions
  function moveCaption(e, c, i) {
    if (!isSel('caption', i)) return;
    const o = { start: c.start, end: c.end };
    const pts = snapPoints(d, player.time, `cap${i}`);
    drag(e, (dt) => {
      const [st, g] = snapMove(Math.max(0, o.start + dt), o.end - o.start, pts);
      const k = Math.max(-o.start, st - o.start);
      c.start = r2(o.start + k); c.end = r2(o.end + k);
      return g;
    });
  }
  function trimCaption(e, c, i, side) {
    const o = { start: c.start, end: c.end };
    const pts = snapPoints(d, player.time, `cap${i}`);
    drag(e, (dt) => {
      const [edge, g] = snapEdge((side === 'l' ? o.start : o.end) + dt, pts);
      if (side === 'l') c.start = r2(Math.max(0, Math.min(o.end - MIN_LEN, edge)));
      else c.end = r2(Math.max(o.start + MIN_LEN, edge));
      return g;
    });
  }

  function trimHook(e) {
    const o = hookEnd;
    const pts = snapPoints(d, player.time);
    drag(e, (dt) => {
      const [edge, g] = snapEdge(o + dt, pts);
      d.hook.end = r2(Math.max(0.5, Math.min(total, edge)));
      return g;
    });
  }

  function onWheel(e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const t = timeAt(e.clientX);
    const before = e.clientX - scroller.getBoundingClientRect().left;
    pps = Math.max(4, Math.min(400, pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    scroller.scrollLeft = LEFT + t * pps - before;
  }

  const r2 = (v) => Math.round(v * 100) / 100;
  const r3 = (v) => Math.round(v * 1000) / 1000;
</script>

{#snippet handles(onL, onR)}
  <button
    type="button"
    aria-label="Trim start"
    class="absolute inset-y-0 left-0 z-10 flex w-3 cursor-ew-resize touch-none items-center justify-center rounded-l-md bg-white"
    onpointerdown={onL}
  ><span class="h-1/2 w-0.5 rounded bg-black/60"></span></button>
  <button
    type="button"
    aria-label="Trim end"
    class="absolute inset-y-0 right-0 z-10 flex w-3 cursor-ew-resize touch-none items-center justify-center rounded-r-md bg-white"
    onpointerdown={onR}
  ><span class="h-1/2 w-0.5 rounded bg-black/60"></span></button>
{/snippet}

<div class="flex min-h-0 select-none">
  <!-- Track icons -->
  <div class="flex w-9 shrink-0 flex-col items-center border-r border-border bg-black text-muted-foreground">
    <div class="h-6 shrink-0"></div>
    <div class="flex flex-col items-center gap-1.5 py-1.5">
      <div class="grid place-items-center" style:height="{ROW.hook}px" title="Hook"><Sparkles class="size-3.5" /></div>
      <div class="grid place-items-center" style:height="{ROW.text}px" title="Captions"><Type class="size-3.5" /></div>
      <div class="grid place-items-center" style:height="{ROW.video}px" title="Video"><Film class="size-4" /></div>
      <div class="grid place-items-center" style:height="{ROW.audio}px" title="Sounds"><Music class="size-3.5" /></div>
    </div>
  </div>

  <div
    class="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:thin]"
    bind:this={scroller}
    bind:clientWidth={viewW}
    onwheel={onWheel}
  >
    <div class="relative" style:width="{contentW}px">
      <!-- Ruler -->
      <div class="relative h-6 cursor-col-resize touch-none border-b border-border" onpointerdown={scrub} role="slider" aria-label="Timeline position" aria-valuenow={player.time} tabindex="-1">
        {#each ticks as t (t)}
          <div class="absolute top-0 h-full border-l border-white/15 pl-1 text-[10px] leading-6 text-muted-foreground tabular-nums" style:left="{x(t)}px">
            {fmtTime(t, step < 1)}
          </div>
        {/each}
      </div>

      <!-- Tracks -->
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="flex flex-col gap-1.5 py-1.5" onclick={(e) => { if (e.target === e.currentTarget || e.target.dataset.track) { selection = null; player.seek(timeAt(e.clientX)); } }}>
        <!-- Hook -->
        <div class="relative" style:height="{ROW.hook}px" data-track="hook">
          {#if d.hook.text.trim() && total > 0}
            {@const sel = isSel('hook', 'hook')}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div
              class="absolute inset-y-0 overflow-hidden rounded-md bg-track-hook/80 px-2 text-[11px] leading-6 font-medium text-white {sel ? 'ring-2 ring-white' : ''}"
              style:left="{x(0)}px" style:width="{Math.max(8, hookEnd * pps)}px"
              onclick={(e) => { e.stopPropagation(); select('hook', 'hook'); }}
            >
              <span class="block truncate pr-3">{d.hook.text}</span>
              {#if sel}
                <button type="button" aria-label="Hook length" class="absolute inset-y-0 right-0 w-3 cursor-ew-resize touch-none rounded-r-md bg-white" onpointerdown={trimHook}></button>
              {/if}
            </div>
          {/if}
        </div>

        <!-- Captions -->
        <div class="relative" style:height="{ROW.text}px" data-track="text">
          {#each d.captions as c, i (i)}
            {@const sel = isSel('caption', i)}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div
              class="absolute inset-y-0 overflow-hidden rounded-md border border-black/40 bg-track-text/85 px-1.5 text-[11px] leading-7 text-black {sel ? 'z-10 ring-2 ring-white touch-none' : ''}"
              style:left="{x(c.start)}px" style:width="{Math.max(4, (c.end - c.start) * pps)}px"
              onclick={(e) => { e.stopPropagation(); select('caption', i); }}
              onpointerdown={(e) => moveCaption(e, c, i)}
            >
              <span class="block truncate {sel ? 'px-2' : ''}">{c.text}</span>
              {#if sel}{@render handles((e) => trimCaption(e, c, i, 'l'), (e) => trimCaption(e, c, i, 'r'))}{/if}
            </div>
          {/each}
        </div>

        <!-- Video clips (gaps between them play as black) -->
        <div class="relative" style:height="{ROW.video}px" data-track="video">
          {#each placed as c, i (c.id)}
            {@const gapStart = i ? placed[i - 1].end : 0}
            {#if c.start - gapStart > 0.01 && draggingClip !== c.id}
              <div class="gap pointer-events-none absolute inset-y-1 rounded-md border border-dashed border-white/15" style:left="{x(gapStart)}px" style:width="{(c.start - gapStart) * pps}px" data-track="video"></div>
            {/if}
          {/each}
          {#each placed as c (c.id)}
            {@const sel = isSel('clip', c.id)}
            {@const m = mediaById[c.mediaId]}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div
              class="clip absolute inset-y-0 overflow-hidden rounded-md border border-black/50 bg-track-video {sel ? 'z-10 cursor-grab touch-none ring-2 ring-white' : ''} {draggingClip === c.id ? 'opacity-80 shadow-lg shadow-black' : ''}"
              style:left="{x(c.start)}px" style:width="{Math.max(3, clipLen(c) * pps - 1)}px"
              onclick={(e) => { e.stopPropagation(); select('clip', c.id); }}
              onpointerdown={(e) => moveClip(e, c)}
            >
              <div class="flex h-full flex-col justify-between px-1.5 py-1 text-[11px] leading-tight text-white {sel ? 'px-3.5' : ''}">
                <span class="truncate font-medium">{m?.name ?? 'Missing'}</span>
                <span class="truncate text-white/70 tabular-nums">{fmtTime(clipLen(c))}{(c.volume ?? 1) === 0 ? ' · muted' : ''}</span>
              </div>
              {#if sel}{@render handles((e) => trimClip(e, c, 'l'), (e) => trimClip(e, c, 'r'))}{/if}
            </div>
          {/each}
        </div>

        <!-- Sounds -->
        <div class="relative" style:height="{ROW.audio}px" data-track="audio">
          {#each d.sounds as s (s.id)}
            {@const sel = isSel('sound', s.id)}
            {@const m = mediaById[s.mediaId]}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div
              class="sound absolute inset-y-0 overflow-hidden rounded-md border border-black/50 bg-track-audio {sel ? 'z-10 ring-2 ring-white touch-none cursor-grab' : ''}"
              style:left="{x(s.start)}px" style:width="{Math.max(3, clipLen(s) * pps - 1)}px"
              onclick={(e) => { e.stopPropagation(); select('sound', s.id); }}
              onpointerdown={(e) => moveSound(e, s)}
            >
              <div class="flex h-full items-center gap-1 px-1.5 text-[11px] text-white {sel ? 'px-3.5' : ''}">
                <Music class="size-3 shrink-0" /><span class="truncate font-medium">{m?.name ?? 'Missing'}</span>
              </div>
              {#if sel}{@render handles((e) => trimSound(e, s, 'l'), (e) => trimSound(e, s, 'r'))}{/if}
            </div>
          {/each}
        </div>
      </div>

      <!-- Snap guide -->
      {#if guide != null}
        <div class="pointer-events-none absolute top-6 bottom-0 z-30 w-px -translate-x-1/2 bg-amber-300 shadow-[0_0_6px_rgba(252,211,77,0.8)]" style:left="{x(guide)}px"></div>
      {/if}

      <!-- Playhead -->
      <div class="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 -translate-x-1/2 bg-white" style:left="{x(player.time)}px">
        <div class="pointer-events-auto absolute -top-0 left-1/2 h-4 w-3 -translate-x-1/2 cursor-col-resize touch-none rounded-b-sm bg-white" onpointerdown={scrub} role="presentation"></div>
      </div>
    </div>
  </div>
</div>

<style>
  .clip {
    background-image: linear-gradient(180deg, transparent 0 55%, rgb(0 0 0 / 0.25) 100%),
      repeating-linear-gradient(90deg, rgb(255 255 255 / 0.06) 0 2px, transparent 2px 28px);
  }
  .gap {
    background-image: repeating-linear-gradient(135deg, rgb(255 255 255 / 0.05) 0 6px, transparent 6px 12px);
  }
  .sound {
    background-image: repeating-linear-gradient(90deg, rgb(0 0 0 / 0.18) 0 2px, transparent 2px 5px);
    background-size: 100% 50%;
    background-repeat: repeat-x;
    background-position: 0 50%;
  }
</style>
