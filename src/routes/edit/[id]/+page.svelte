<script>
  import { onMount, onDestroy } from 'svelte';
  import {
    decodeToMono, detectSpeech, cutAndResample,
    sourceToOutput, outputToSource, nextKeptTime, outputDuration,
  } from '$lib/audio.js';
  import { chunkCaptions } from '$lib/captions.js';
  import { makeMeasurer, hookLayout } from '$lib/layout.js';
  import { OUT_W, OUT_H, defaultStyle, WHISPER_MODELS } from '$lib/defaults.js';
  import { getFile, putFile, updateProject } from '$lib/store.js';
  import { exportVideo as renderVideo, makePreview as renderPreview, extractAudio } from '$lib/ffmpeg.js';
  import { transcribe as runWhisper } from '$lib/whisper.js';

  let { data: pageData } = $props();
  const project = pageData.project;

  let d = $state(project.data);
  let name = $state(project.name);

  // Preview: the 1080x1920 stage is drawn at PREVIEW_W pixels wide.
  const PREVIEW_W = 360;
  const SCALE = PREVIEW_W / OUT_W;

  let video = $state();
  let srcTime = $state(0);
  let srcDuration = $state(0);
  let paused = $state(true);
  let measure = $state(null);
  let busy = $state('');
  let message = $state('');
  let saveState = $state('saved');
  let exportUrl = $state(null);
  let exportInfo = $state('');
  let selected = $state(null); // 'hook' | 'caption' | null
  let progress = $state(null); // 0..1 while ffmpeg runs

  // Videos live in this browser's storage. The editor plays the original, or a small
  // H.264 copy (same timeline) if this browser can't play it; exports always use the original.
  let source = null;  // Blob
  let playable = null; // Blob the <video> plays
  let videoUrl = $state('');

  let audio = null; // decoded soundtrack, kept in memory for pause detection and transcription
  let raf = 0;
  const urls = [];
  const blobUrl = (b) => { const u = URL.createObjectURL(b); urls.push(u); return u; };

  const segments = $derived(d.segments ?? (srcDuration ? [[0, srcDuration]] : []));
  const outTime = $derived(sourceToOutput(srcTime, segments));
  const outDur = $derived(outputDuration(segments));
  const currentCaption = $derived(outTime == null ? null : d.captions.find((c) => outTime >= c.start && outTime < c.end));
  const hook = $derived(measure && d.hook.text.trim() ? hookLayout(d.hook.text, d.style.hook, measure) : null);
  const showHook = $derived(!!hook && outTime != null && (!(d.hook.end > 0) || outTime < d.hook.end));
  const captionsStale = $derived(
    d.captions.length > 0 && JSON.stringify(d.captionsFor) !== JSON.stringify(d.segments)
  );

  // ---------- setup

  onMount(async () => {
    try {
      await Promise.all([
        document.fonts.load(`700 64px "DejaVu Sans"`),
        document.fonts.load(`400 40px "DejaVu Sans"`),
      ]);
    } catch {}
    measure = makeMeasurer();
    raf = requestAnimationFrame(tick);
    source = await getFile(project.id, 'source');
    if (!source) { message = 'The video for this project is missing from this browser.'; return; }
    const out = project.output && (await getFile(project.id, 'output'));
    if (out) { exportUrl = blobUrl(out); exportInfo = `${(out.size / 1e6).toFixed(1)} MB`; }
    await setUpPlayback();
    if (!d.segments) await findPauses();
  });

  onDestroy(() => {
    if (raf) cancelAnimationFrame(raf);
    clearTimeout(saveTimer);
    urls.forEach((u) => URL.revokeObjectURL(u));
  });

  // ---------- autosave

  let saveTimer;
  let firstRun = true;
  $effect(() => {
    const body = JSON.stringify({ name, data: d }); // reading d tracks every change
    if (firstRun) { firstRun = false; return; }
    saveState = 'unsaved';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save(body), 800);
  });

  async function save(body) {
    saveState = 'saving';
    try {
      const { name: n, data } = JSON.parse(body);
      await updateProject(project.id, { name: String(n || 'Untitled').slice(0, 200), data });
      saveState = 'saved';
    } catch {
      saveState = 'save failed';
    }
  }

  // ---------- playback (skips the cut parts)

  function tick() {
    if (video) {
      if (!video.paused && segments.length) {
        const t = video.currentTime;
        const next = nextKeptTime(t, segments);
        if (next === null) { video.pause(); video.currentTime = segments[0][0]; }
        else if (next > t + 0.01) video.currentTime = next;
      }
      srcTime = video.currentTime;
      paused = video.paused;
    }
    raf = requestAnimationFrame(tick);
  }

  function togglePlay() {
    if (!video) return;
    if (video.paused) {
      if (outTime == null) video.currentTime = nextKeptTime(video.currentTime, segments) ?? segments[0]?.[0] ?? 0;
      video.play();
    } else video.pause();
  }

  function seekOut(t) {
    if (video) video.currentTime = outputToSource(Math.max(0, Math.min(outDur, t)), segments);
  }

  function onKey(e) {
    if (e.target.closest('input, textarea, select')) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  }

  // ---------- pauses & captions

  /** Can this browser show the video's picture? (Phones often record HEVC, which many can't.) */
  function canPlay(blob) {
    return new Promise((resolve) => {
      const v = document.createElement('video');
      v.muted = true;
      v.preload = 'auto';
      const url = URL.createObjectURL(blob);
      const done = (ok) => { clearTimeout(timer); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); resolve(ok); };
      const timer = setTimeout(() => done(false), 8000);
      v.onloadeddata = () => done(v.videoWidth > 0);
      v.onerror = () => done(false);
      v.src = url;
    });
  }

  async function setUpPlayback() {
    const preview = project.hasPreview ? await getFile(project.id, 'preview') : null;
    if (preview) playable = preview;
    else if (await canPlay(source)) playable = source;
    else {
      busy = 'This browser can’t play this video format, so making a preview copy…';
      try {
        playable = await renderPreview(source, {
          onStatus: (s) => (busy = s),
          onTime: (t) => { progress = srcDuration ? t / srcDuration : null; busy = 'Making a preview copy…'; },
        });
        await putFile(project.id, 'preview', playable);
        await updateProject(project.id, { hasPreview: true });
      } catch (e) {
        playable = source;
        message = `Couldn't make a preview copy (${e.message}). Showing the original, which may not play in this browser.`;
      } finally {
        busy = '';
        progress = null;
      }
    }
    videoUrl = blobUrl(playable);
  }

  async function loadAudio() {
    if (audio) return audio;
    busy = 'Reading audio…';
    try {
      audio = await decodeToMono(await playable.arrayBuffer());
    } catch {
      // Some formats (e.g. .mov from older phones) need ffmpeg to get the sound out.
      busy = 'Reading audio with ffmpeg…';
      audio = await decodeToMono(await extractAudio(source, { onStatus: (s) => (busy = s) }));
    }
    return audio;
  }

  async function findPauses() {
    try {
      const a = await loadAudio();
      busy = 'Finding pauses…';
      d.segments = detectSpeech(a.samples, a.sampleRate, $state.snapshot(d.pauses));
      const cut = a.samples.length / a.sampleRate - outputDuration(d.segments);
      message = `Cut ${cut.toFixed(1)}s of pauses (${d.segments.length} sections kept).`;
    } catch (e) {
      message = `Couldn't read the audio: ${e.message}`;
    } finally {
      busy = '';
    }
  }

  function keepEverything() {
    d.segments = [[0, srcDuration]];
    message = 'Keeping the whole video.';
  }

  function cutSection(i) {
    if (d.segments.length <= 1) return;
    d.segments = d.segments.filter((_, j) => j !== i);
  }

  async function transcribe() {
    try {
      const a = await loadAudio();
      busy = 'Starting speech recognition…';
      const pcm = cutAndResample(a.samples, a.sampleRate, $state.snapshot(segments), 16000);
      const t0 = performance.now();
      const result = await runWhisper(pcm, d.whisperModel, (s) => (busy = s));
      console.info(`Transcribed ${(pcm.length / 16000).toFixed(1)}s in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
      d.captions = chunkCaptions(result);
      d.captionsFor = $state.snapshot(d.segments);
      message = `${d.captions.length} captions. Check the words before exporting.`;
    } catch (e) {
      message = `Transcription failed: ${e.message}`;
    } finally {
      busy = '';
    }
  }

  function addCaption() {
    const start = Math.round((outTime ?? 0) * 100) / 100;
    const c = { start, end: Math.round(Math.min(outDur, start + 1.5) * 100) / 100, text: 'New caption' };
    d.captions = [...d.captions, c].sort((a, b) => a.start - b.start);
  }

  function removeCaption(i) {
    d.captions = d.captions.filter((_, j) => j !== i);
  }

  // ---------- dragging the hook / captions on the preview

  function startDrag(e, which) {
    e.preventDefault();
    selected = which;
    const st = d.style[which];
    const sx = e.clientX, sy = e.clientY, ox = st.x, oy = st.y;
    const move = (ev) => {
      let x = Math.round(ox + (ev.clientX - sx) / SCALE);
      const y = Math.round(oy + (ev.clientY - sy) / SCALE);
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

  function resetPositions() {
    const def = defaultStyle();
    d.style.hook.x = def.hook.x; d.style.hook.y = def.hook.y;
    d.style.caption.x = def.caption.x; d.style.caption.y = def.caption.y;
  }

  // ---------- style presets (this browser only)

  function saveDefaultStyle() {
    try { localStorage.setItem('easycut-style', JSON.stringify($state.snapshot(d.style))); message = 'Saved as the style for new projects.'; }
    catch { message = "Couldn't save the style in this browser."; }
  }

  function useDefaultStyle() {
    try {
      const s = JSON.parse(localStorage.getItem('easycut-style') || 'null');
      if (s) { d.style = s; message = 'Applied your saved style.'; } else message = 'No saved style yet.';
    } catch { message = "Couldn't read the saved style."; }
  }

  // ---------- export

  async function exportVideo() {
    if (!segments.length) return;
    const spec = $state.snapshot({
      segments,
      captions: d.captions,
      style: d.style,
      hook: hook ? { lines: hook.lines, boxW: hook.boxW, boxH: hook.boxH, end: d.hook.end } : null,
      audio: d.audio,
    });
    busy = 'Exporting…';
    exportInfo = '';
    progress = 0;
    const t0 = performance.now();
    try {
      const out = await renderVideo(source, spec, {
        onStatus: (s) => (busy = s),
        onTime: (t) => { progress = Math.min(1, t / outDur); busy = 'Exporting…'; },
      });
      await putFile(project.id, 'output', out);
      await updateProject(project.id, { output: { bytes: out.size, at: Date.now() } });
      if (exportUrl) URL.revokeObjectURL(exportUrl);
      exportUrl = blobUrl(out);
      exportInfo = `${(out.size / 1e6).toFixed(1)} MB, made in ${((performance.now() - t0) / 1000).toFixed(0)}s`;
    } catch (e) {
      message = `Export failed: ${e.message}`;
    } finally {
      busy = '';
      progress = null;
    }
  }

  function downloadExport() {
    const a = Object.assign(document.createElement('a'), { href: exportUrl, download: `${name || 'easycut'}.mp4` });
    a.click();
  }

  // ---------- helpers

  function rgba(hex, a) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  const fmt = (t) => (t == null ? '–' : `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`);
</script>

<svelte:window onkeydown={onKey} />

<div class="top">
  <a href="/">← Projects</a>
  <input class="name" bind:value={name} aria-label="Project name" />
  <span class="save">{saveState}</span>
  <div class="grow"></div>
  {#if busy}
    <span class="busy">{busy}{progress != null ? ` ${Math.round(progress * 100)}%` : ''}</span>
    {#if progress != null}<progress value={progress}></progress>{/if}
  {/if}
  <button class="primary" onclick={exportVideo} disabled={!!busy || !segments.length}>Export MP4</button>
</div>

{#if message}<div class="msg">{message} <button class="x" onclick={() => (message = '')}>×</button></div>{/if}

<div class="layout">
  <!-- Preview -->
  <section class="preview-col">
    <div class="stage" style:width="{PREVIEW_W}px" style:height="{PREVIEW_W * OUT_H / OUT_W}px">
      <div class="canvas" style:transform="scale({SCALE})">
        <!-- svelte-ignore a11y_media_has_caption -->
        <video
          bind:this={video}
          src={videoUrl || undefined}
          playsinline
          preload="auto"
          onloadedmetadata={() => (srcDuration = video.duration)}
          onclick={togglePlay}
        ></video>

        {#if showHook && hook}
          {@const hs = d.style.hook}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="hook"
            class:sel={selected === 'hook'}
            style:left="{hs.x - hook.boxW / 2}px"
            style:top="{hs.y}px"
            style:width="{hook.boxW}px"
            style:height="{hook.boxH}px"
            style:background={hs.bg}
            style:border-radius="{hs.radius}px"
            onpointerdown={(e) => startDrag(e, 'hook')}
          >
            {#each hook.lines as line, i}
              <div
                class="hook-line"
                style:top="{hs.padY + i * hs.fontSize * hs.lineHeight}px"
                style:font-size="{hs.fontSize}px"
                style:color={hs.color}
              >{line}</div>
            {/each}
          </div>
        {/if}

        {#if currentCaption}
          {@const cs = d.style.caption}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="caption"
            class:sel={selected === 'caption'}
            style:left="{cs.x}px"
            style:top="{cs.y}px"
            style:font-size="{cs.fontSize}px"
            style:font-weight={cs.bold ? 700 : 400}
            style:color={cs.color}
            style:background={rgba(cs.bg, cs.bgOpacity)}
            style:padding="{cs.pad}px"
            onpointerdown={(e) => startDrag(e, 'caption')}
          >{currentCaption.text}</div>
        {/if}
      </div>
    </div>

    <div class="controls">
      <button onclick={togglePlay}>{paused ? '▶ Play' : '❚❚ Pause'}</button>
      <input
        type="range" min="0" max={outDur || 0} step="0.01" value={outTime ?? 0}
        oninput={(e) => seekOut(Number(e.currentTarget.value))}
        aria-label="Position"
      />
      <span class="time">{fmt(outTime)} / {fmt(outDur)}</span>
    </div>
    <p class="hint">Drag the hook box or a caption to move it. Space plays and pauses.</p>

    <!-- Kept sections over the original video -->
    {#if srcDuration}
      <div class="timeline" title="Kept sections. Click one to cut it.">
        {#each segments as [s, e], i}
          <button
            class="seg"
            style:left="{(s / srcDuration) * 100}%"
            style:width="{((e - s) / srcDuration) * 100}%"
            onclick={() => cutSection(i)}
            aria-label="Cut section {i + 1}"
          ></button>
        {/each}
        <div class="playhead" style:left="{(srcTime / srcDuration) * 100}%"></div>
      </div>
      <p class="hint">Blue = kept. Click a section to cut it out.</p>
    {/if}

    {#if exportUrl}
      <div class="export">
        <h3>Latest export {exportInfo ? `(${exportInfo})` : ''}</h3>
        <!-- svelte-ignore a11y_media_has_caption -->
        <video src={exportUrl} controls playsinline style:width="{PREVIEW_W}px"></video>
        <button class="primary" onclick={downloadExport}>Download MP4</button>
      </div>
    {/if}
  </section>

  <!-- Side panel -->
  <section class="panel">
    <details open>
      <summary>Pauses</summary>
      <div class="row">
        <label>Silence level <input type="number" step="1" bind:value={d.pauses.thresholdDb} /> dB</label>
        <label>Shortest pause <input type="number" step="0.1" min="0.1" bind:value={d.pauses.minSilence} /> s</label>
        <label>Padding <input type="number" step="0.05" min="0" bind:value={d.pauses.pad} /> s</label>
      </div>
      <div class="row">
        <button onclick={findPauses} disabled={!!busy}>Find pauses</button>
        <button onclick={keepEverything} disabled={!!busy || !srcDuration}>Keep everything</button>
      </div>
      <p class="hint">If words get clipped, lower the silence level (e.g. -40) or add padding.</p>
    </details>

    <details open>
      <summary>Hook</summary>
      <textarea rows="2" bind:value={d.hook.text} placeholder="Hook text, e.g. Why are you paying for leads you don't win?"></textarea>
      <div class="row">
        <label>Show for <input type="number" step="0.5" min="0" bind:value={d.hook.end} /> s <span class="hint">(0 = whole video)</span></label>
      </div>
      <div class="row">
        <label>Text <input type="color" bind:value={d.style.hook.color} /></label>
        <label>Box <input type="color" bind:value={d.style.hook.bg} /></label>
        <label>Size <input type="number" min="20" max="140" bind:value={d.style.hook.fontSize} /></label>
      </div>
      <div class="row">
        <label>Corners <input type="number" min="0" max="80" bind:value={d.style.hook.radius} /></label>
        <label>Side pad <input type="number" min="0" max="200" bind:value={d.style.hook.padX} /></label>
        <label>Top pad <input type="number" min="0" max="200" bind:value={d.style.hook.padY} /></label>
        <label>Max width <input type="number" min="200" max="1060" step="10" bind:value={d.style.hook.maxWidth} /></label>
      </div>
    </details>

    <details open>
      <summary>Caption style</summary>
      <div class="row">
        <label>Text <input type="color" bind:value={d.style.caption.color} /></label>
        <label>Background <input type="color" bind:value={d.style.caption.bg} /></label>
        <label>Opacity <input type="range" min="0" max="1" step="0.05" bind:value={d.style.caption.bgOpacity} /></label>
      </div>
      <div class="row">
        <label>Size <input type="number" min="16" max="120" bind:value={d.style.caption.fontSize} /></label>
        <label>Padding <input type="number" min="0" max="60" bind:value={d.style.caption.pad} /></label>
        <label><input type="checkbox" bind:checked={d.style.caption.bold} /> Bold</label>
      </div>
      <div class="row">
        <button onclick={resetPositions}>Reset positions</button>
        <button onclick={saveDefaultStyle}>Save as my style</button>
        <button onclick={useDefaultStyle}>Use my style</button>
      </div>
    </details>

    <details open>
      <summary>Captions ({d.captions.length})</summary>
      {#if captionsStale}
        <p class="warn">You changed the cuts after transcribing, so caption timings may be off. Transcribe again, or adjust the times.</p>
      {/if}
      <div class="row">
        <button onclick={transcribe} disabled={!!busy || !segments.length}>{d.captions.length ? 'Transcribe again' : 'Transcribe'}</button>
        <button onclick={addCaption}>Add at playhead</button>
      </div>
      <div class="row">
        <label>Speech model
          <select bind:value={d.whisperModel} disabled={!!busy}>
            {#each WHISPER_MODELS as m}<option value={m.id}>{m.label}</option>{/each}
          </select>
        </label>
      </div>
      <p class="hint">Transcription runs on this device. The model downloads once, then works offline.</p>
      <div class="caps">
        {#each d.captions as c, i}
          <div class="cap" class:now={c === currentCaption}>
            <button class="mini" onclick={() => seekOut(c.start)} title="Go to this caption">▶</button>
            <input type="number" step="0.05" min="0" bind:value={c.start} aria-label="Start" />
            <input type="number" step="0.05" min="0" bind:value={c.end} aria-label="End" />
            <input class="text" bind:value={c.text} aria-label="Caption text" />
            <button class="mini" onclick={() => removeCaption(i)} title="Delete">×</button>
          </div>
        {/each}
      </div>
    </details>

    <details>
      <summary>Audio</summary>
      <label><input type="checkbox" bind:checked={d.audio.denoise} /> Reduce background hiss</label>
      <label><input type="checkbox" bind:checked={d.audio.loudnorm} /> Even out volume (-16 LUFS)</label>
    </details>
  </section>
</div>

<style>
  .top { display: flex; gap: 12px; align-items: center; padding: 10px 16px; border-bottom: 1px solid #222632; }
  .top a { text-decoration: none; }
  .name { width: 260px; font-weight: 600; }
  .save, .time, .hint { color: #8b93a3; font-size: 12px; }
  .busy { color: #fbbf24; }
  .grow { flex: 1; }
  .msg { margin: 10px 16px 0; padding: 8px 12px; background: #1b2333; border-radius: 6px; display: flex; justify-content: space-between; }
  .x { padding: 0 8px; }
  .layout { display: grid; grid-template-columns: auto 1fr; gap: 24px; padding: 16px; align-items: start; }
  @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }

  .stage { position: relative; overflow: hidden; background: #000; border-radius: 8px; }
  .canvas { position: absolute; top: 0; left: 0; width: 1080px; height: 1920px; transform-origin: 0 0; }
  .canvas video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
  .hook { position: absolute; cursor: move; touch-action: none; }
  .hook-line {
    position: absolute; left: 0; right: 0; text-align: center; white-space: nowrap;
    font-family: 'DejaVu Sans'; font-weight: 700; line-height: 1.164; /* = FONT_LINE */
  }
  .caption {
    position: absolute; transform: translate(-50%, -50%); white-space: nowrap; cursor: move; touch-action: none;
    font-family: 'DejaVu Sans'; line-height: 1.164;
  }
  .sel { outline: 4px dashed #60a5fa; outline-offset: 6px; }

  .controls { display: flex; gap: 8px; align-items: center; margin-top: 10px; width: 360px; }
  .controls input[type='range'] { flex: 1; }
  .timeline { position: relative; height: 22px; width: 360px; background: #2a2f3b; border-radius: 4px; margin-top: 12px; }
  .seg { position: absolute; top: 2px; bottom: 2px; padding: 0; border: 0; background: #3b82f6; border-radius: 3px; }
  .seg:hover { background: #ef4444 !important; }
  .playhead { position: absolute; top: -3px; bottom: -3px; width: 2px; background: #fff; pointer-events: none; }
  .export { margin-top: 20px; display: grid; gap: 8px; }
  .export h3 { margin: 0; font-size: 14px; }

  .panel { display: grid; gap: 12px; max-width: 640px; }
  details { background: #151821; border: 1px solid #222632; border-radius: 8px; padding: 10px 14px; }
  summary { font-weight: 600; cursor: pointer; margin-bottom: 8px; }
  .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin: 8px 0; }
  .row label { display: flex; gap: 6px; align-items: center; }
  .row input[type='number'] { width: 70px; }
  details > label { display: block; margin: 6px 0; }
  textarea { width: 100%; box-sizing: border-box; }
  input[type='color'] { padding: 0; width: 34px; height: 26px; }
  .warn { color: #fbbf24; font-size: 13px; }
  .caps { display: grid; gap: 4px; max-height: 420px; overflow: auto; }
  .cap { display: grid; grid-template-columns: auto 70px 70px 1fr auto; gap: 6px; align-items: center; padding: 2px; border-radius: 4px; }
  .cap.now { background: #1e293b; }
  .cap .text { min-width: 0; }
  .mini { padding: 2px 8px; }
</style>
