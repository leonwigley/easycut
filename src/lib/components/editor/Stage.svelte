<script>
  // The 9:16 preview. Draws the 1080x1920 frame scaled to fit, with the hook box and the
  // current caption on top, positioned exactly as the export will place them.
  import { onMount } from 'svelte';
  import { OUT_W, OUT_H } from '$lib/defaults.js';

  let { player, style, hook, showHook, caption, selected = null, onselect, empty = false } = $props();

  let box = $state();
  let w = $state(0);
  let h = $state(0);
  let video;
  const scale = $derived(w && h ? Math.min(w / OUT_W, h / OUT_H) : 0);

  onMount(() => {
    player.attach(video);
    return () => player.destroy();
  });

  function startDrag(e, which) {
    e.preventDefault();
    e.stopPropagation();
    onselect?.(which);
    const st = style[which];
    const sx = e.clientX, sy = e.clientY, ox = st.x, oy = st.y;
    const move = (ev) => {
      let x = Math.round(ox + (ev.clientX - sx) / scale);
      const y = Math.round(oy + (ev.clientY - sy) / scale);
      if (Math.abs(x - OUT_W / 2) < 24) x = OUT_W / 2; // snap to centre
      st.x = Math.max(0, Math.min(OUT_W, x));
      st.y = Math.max(0, Math.min(OUT_H, y));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function rgba(hex, a) {
    const s = hex.replace('#', '');
    const n = parseInt(s.length === 3 ? s.split('').map((c) => c + c).join('') : s, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
</script>

<div class="flex size-full items-center justify-center" bind:this={box} bind:clientWidth={w} bind:clientHeight={h}>
  <div
    class="relative overflow-hidden rounded-lg bg-black ring-1 ring-white/10"
    style:width="{OUT_W * scale}px"
    style:height="{OUT_H * scale}px"
  >
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class="absolute top-0 left-0 origin-top-left"
      style:width="{OUT_W}px"
      style:height="{OUT_H}px"
      style:transform="scale({scale})"
      onclick={() => { onselect?.(null); player.toggle(); }}
    >
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={video} playsinline preload="auto" class="absolute inset-0 size-full object-contain" class:invisible={player.gap}></video>

      {#if showHook && hook}
        {@const hs = style.hook}
        <div
          class="absolute cursor-move touch-none"
          class:ring-sel={selected === 'hook'}
          style:left="{hs.x - hook.boxW / 2}px"
          style:top="{hs.y}px"
          style:width="{hook.boxW}px"
          style:height="{hook.boxH}px"
          style:background={hs.bg}
          style:border-radius="{hs.radius}px"
          onpointerdown={(e) => startDrag(e, 'hook')}
          onclick={(e) => e.stopPropagation()}
        >
          {#each hook.lines as line, i}
            <div
              class="stage-text absolute inset-x-0 text-center whitespace-nowrap"
              style:top="{hs.padY + i * hs.fontSize * hs.lineHeight}px"
              style:font-size="{hs.fontSize}px"
              style:font-weight="700"
              style:color={hs.color}
            >{line}</div>
          {/each}
        </div>
      {/if}

      {#if caption}
        {@const cs = style.caption}
        <div
          class="stage-text absolute -translate-x-1/2 -translate-y-1/2 cursor-move whitespace-nowrap touch-none"
          class:ring-sel={selected === 'caption'}
          style:left="{cs.x}px"
          style:top="{cs.y}px"
          style:font-size="{cs.fontSize}px"
          style:font-weight={cs.bold ? 700 : 400}
          style:color={cs.color}
          style:background={rgba(cs.bg, cs.bgOpacity)}
          style:padding="{cs.pad}px"
          onpointerdown={(e) => startDrag(e, 'caption')}
          onclick={(e) => e.stopPropagation()}
        >{caption.text}</div>
      {/if}
    </div>

    {#if empty}
      <div class="absolute inset-0 grid place-items-center p-6 text-center text-sm text-muted-foreground">
        Add a video to start
      </div>
    {/if}
  </div>
</div>

<style>
  .stage-text { font-family: 'DejaVu Sans'; line-height: 1.164; /* = FONT_LINE */ }
  .ring-sel { outline: 6px dashed var(--primary); outline-offset: 8px; }
</style>
