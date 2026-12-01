<script>
  import { onMount, onDestroy, untrack } from 'svelte';
  import { toast } from 'svelte-sonner';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Play from '@lucide/svelte/icons/play';
  import Pause from '@lucide/svelte/icons/pause';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import Redo2 from '@lucide/svelte/icons/redo-2';
  import Scissors from '@lucide/svelte/icons/scissors';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import Copy from '@lucide/svelte/icons/copy';
  import Plus from '@lucide/svelte/icons/plus';
  import Film from '@lucide/svelte/icons/film';
  import Music from '@lucide/svelte/icons/music';
  import Type from '@lucide/svelte/icons/type';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
  import ZoomIn from '@lucide/svelte/icons/zoom-in';
  import ZoomOut from '@lucide/svelte/icons/zoom-out';
  import Maximize from '@lucide/svelte/icons/maximize-2';
  import Download from '@lucide/svelte/icons/download';
  import Wand from '@lucide/svelte/icons/wand-sparkles';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Loader from '@lucide/svelte/icons/loader-circle';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import Magnet from '@lucide/svelte/icons/magnet';
  import FoldHorizontal from '@lucide/svelte/icons/fold-horizontal';

  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Textarea } from '$lib/components/ui/textarea/index.js';
  import { Label } from '$lib/components/ui/label/index.js';
  import { Slider } from '$lib/components/ui/slider/index.js';
  import { Switch } from '$lib/components/ui/switch/index.js';
  import { Separator } from '$lib/components/ui/separator/index.js';
  import { Progress } from '$lib/components/ui/progress/index.js';
  import * as Tabs from '$lib/components/ui/tabs/index.js';
  import * as Sheet from '$lib/components/ui/sheet/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import * as Select from '$lib/components/ui/select/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';

  import Stage from '$lib/components/editor/Stage.svelte';
  import Timeline from '$lib/components/editor/Timeline.svelte';
  import { Player } from '$lib/player.svelte.js';
  import { cutAndResample } from '$lib/audio.js';
  import { chunkCaptions } from '$lib/captions.js';
  import { makeMeasurer, hookLayout } from '$lib/layout.js';
  import { defaultStyle, WHISPER_MODELS } from '$lib/defaults.js';
  import { getProject, getFile, putFile, updateProject, removeUnusedFiles, requestPersistence } from '$lib/store.js';
  import { exportVideo as renderVideo, warmFFmpeg, ffmpegMode } from '$lib/ffmpeg.js';
  import { transcribe as runWhisper, preloadModel } from '$lib/whisper.js';
  import { toSrt, toVtt, downloadText } from '$lib/subtitles.js';
  import FileText from '@lucide/svelte/icons/file-text';
  import { importMedia, clipsForMedia, playableBlob, mediaAudio, speechIn, isAudioFile, isVideoFile } from '$lib/importer.js';
  import {
    uid, clipAt, clipLen, clipEnd, totalDuration, splitAt, cutPauses, moveClip, clipsSignature, fmtTime, MIN_LEN,
    normalizeClips, placeClip, rippleReplace, closeGaps, hasGaps,
  } from '$lib/timeline.js';

  let { data: pageData } = $props();
  const project = untrack(() => pageData.project);

  let d = $state(project.data);
  let name = $state(project.name);

  let busy = $state('');
  let progress = $state(null); // 0..1 while a long job runs
  let saveState = $state('saved');
  let selection = $state(null); // { type: 'clip' | 'sound' | 'caption' | 'hook', id }
  let stageSel = $state(null); // 'hook' | 'caption' (dragging on the preview)
  let tab = $state('edit');
  let sheetOpen = $state(false);
  let pps = $state(40);
  let snapping = $state(true);
  let timeline = $state();
  let measure = $state(null);
  let mediaUrls = $state({});
  let exportOpen = $state(false);
  let exportStage = $state('options'); // 'options' | 'running' | 'done'
  let exportUrl = $state(null);
  let exportInfo = $state('');
  let fileInput = $state();
  let fileKind = 'video';

  const player = new Player(() => d.clips, () => d.sounds, (id) => mediaUrls[id]);

  const mediaById = $derived(Object.fromEntries(d.media.map((m) => [m.id, m])));
  const total = $derived(totalDuration(d.clips));
  const currentCaption = $derived(d.captions.find((c) => player.time >= c.start && player.time < c.end) ?? null);
  const hook = $derived(measure && d.hook.text.trim() ? hookLayout(d.hook.text, d.style.hook, measure) : null);
  const showHook = $derived(!!hook && total > 0 && (!(d.hook.end > 0) || player.time < d.hook.end));
  const captionsStale = $derived(d.captions.length > 0 && d.captionsFor != null && d.captionsFor !== clipsSignature(d.clips));
  const selClip = $derived(selection?.type === 'clip' ? d.clips.find((c) => c.id === selection.id) : null);
  const selClipIndex = $derived(selClip ? normalizeClips(d.clips).findIndex((c) => c.id === selClip.id) : -1);
  const gaps = $derived(hasGaps(d.clips));
  const selSound = $derived(selection?.type === 'sound' ? d.sounds.find((s) => s.id === selection.id) : null);
  const selCaption = $derived(selection?.type === 'caption' ? d.captions[selection.id] : null);

  // Open the matching panel when something is selected on the timeline.
  $effect(() => {
    const t = selection?.type;
    untrack(() => {
      if (t === 'clip' || t === 'sound') tab = 'edit';
      else if (t === 'caption') tab = 'text';
      else if (t === 'hook') tab = 'hook';
    });
  });

  // ---------- setup

  onMount(async () => {
    try {
      await Promise.all([document.fonts.load(`700 64px "DejaVu Sans"`), document.fonts.load(`400 40px "DejaVu Sans"`)]);
    } catch {}
    measure = makeMeasurer();
    // Re-read the saved project: the copy from the page load can be stale (another tab, or a
    // dev hot-reload remounting this page), and autosave must never write an older version back.
    const fresh = await getProject(project.id);
    if (fresh && fresh.updatedAt > project.updatedAt) {
      clearTimeout(saveTimer);
      restoring = true;
      for (const k of Object.keys(fresh.data)) d[k] = fresh.data[k];
      name = fresh.name;
      history = [JSON.stringify(fresh.data)];
      hpos = 0;
      hlen = 1;
    }
    for (const m of d.media) await loadUrl(m);
    player.refresh();
    removeUnusedFiles(project.id, d.media.map((m) => m.id)).catch(() => {});
    const out = project.output && (await getFile(project.id, 'output'));
    if (out) setExport(out);
    // Get the video engine ready while the user edits, so export starts straight away.
    (window.requestIdleCallback ?? setTimeout)(() => warmFFmpeg(), { timeout: 4000 });
  });

  // Opening the captions panel starts loading the speech model (downloaded once, then cached).
  $effect(() => {
    if (tab === 'text' && d.clips.length && (sheetOpen || matchMedia('(min-width: 1024px)').matches)) preloadModel(d.whisperModel);
  });

  onDestroy(() => {
    clearTimeout(saveTimer);
    clearTimeout(histTimer);
    for (const u of Object.values(mediaUrls)) URL.revokeObjectURL(u);
    if (exportUrl) URL.revokeObjectURL(exportUrl);
  });

  async function loadUrl(m) {
    const blob = await playableBlob(project.id, m);
    if (blob) mediaUrls[m.id] = URL.createObjectURL(blob);
  }

  // ---------- autosave + undo

  let saveTimer;
  let firstSave = true;
  $effect(() => {
    const body = JSON.stringify({ name, data: d });
    if (firstSave) { firstSave = false; return; }
    saveState = 'unsaved';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save(body), 700);
  });

  async function save(body) {
    saveState = 'saving';
    try {
      const v = JSON.parse(body);
      await updateProject(project.id, { name: String(v.name || 'Untitled').slice(0, 200), data: v.data });
      saveState = 'saved';
    } catch {
      saveState = 'save failed';
    }
  }

  let history = [JSON.stringify(project.data)];
  let hpos = $state(0);
  let hlen = $state(1);
  let histTimer;
  let restoring = false;
  $effect(() => {
    const snap = JSON.stringify(d);
    if (restoring) { restoring = false; return; }
    clearTimeout(histTimer);
    histTimer = setTimeout(() => {
      if (snap === history[hpos]) return;
      history = [...history.slice(0, hpos + 1), snap].slice(-80);
      hpos = history.length - 1;
      hlen = history.length;
    }, 350);
  });

  function restore(i) {
    clearTimeout(histTimer);
    hpos = i;
    restoring = true;
    const v = JSON.parse(history[i]);
    for (const k of Object.keys(v)) d[k] = v[k];
    selection = null;
    player.refresh();
  }
  const undo = () => hpos > 0 && restore(hpos - 1);
  const redo = () => hpos < hlen - 1 && restore(hpos + 1);

  // Keep the picture right after edits (not while playing: the player handles that).
  $effect(() => {
    clipsSignature(d.clips);
    untrack(() => { if (!player.playing) player.refresh(); });
  });

  // ---------- keyboard

  function onKey(e) {
    if (e.target?.closest?.('input, textarea, select, [contenteditable], [role="slider"], [role="dialog"]')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.code === 'Space') { e.preventDefault(); player.toggle(); }
    else if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { if (selection) { e.preventDefault(); deleteSelected(); } }
    else if (e.key.toLowerCase() === 's' && !mod) split();
    else if (e.key === 'ArrowLeft') player.seek(player.time - (e.shiftKey ? 1 : 1 / 30));
    else if (e.key === 'ArrowRight') player.seek(player.time + (e.shiftKey ? 1 : 1 / 30));
  }

  // ---------- adding media

  function pickFiles(kind) {
    fileKind = kind;
    fileInput.accept = kind === 'audio' ? 'audio/*,.mp3,.m4a,.wav,.aac,.ogg' : 'video/*';
    fileInput.value = '';
    fileInput.click();
  }

  async function addFiles(files) {
    if (!files?.length || busy) return;
    await requestPersistence();
    for (const file of files) {
      const asSound = fileKind === 'audio' || (isAudioFile(file) && !isVideoFile(file));
      try {
        busy = `Adding ${file.name}…`;
        const media = await importMedia(project.id, file, (s) => (busy = s));
        if (asSound && !media.hasAudio) throw new Error(`${file.name} has no sound.`);
        if (asSound) media.kind = 'audio';
        d.media.push(media);
        await loadUrl(media);
        if (asSound) {
          const id = uid();
          const start = Math.min(player.time, Math.max(0, total - 0.5));
          d.sounds.push({ id, mediaId: media.id, start: Math.round(start * 100) / 100, in: 0, out: media.duration, volume: 0.5 });
          selection = { type: 'sound', id };
          toast.success(`Added sound “${media.name}”`);
        } else {
          const clips = await clipsForMedia(project.id, media, d, totalDuration(d.clips), (s) => (busy = s));
          d.clips.push(...clips);
          const cut = media.duration - totalDuration(clips);
          toast.success(`Added “${media.name}”`, { description: cut > 0.05 ? `Cut ${cut.toFixed(1)}s of pauses.` : undefined });
        }
      } catch (e) {
        toast.error(`Couldn't add ${file.name}`, { description: e.message });
      } finally {
        busy = '';
      }
    }
    player.refresh();
    timeline?.fit();
  }

  function onDrop(e) {
    e.preventDefault();
    fileKind = 'auto';
    addFiles([...(e.dataTransfer?.files || [])]);
  }

  // ---------- editing

  function split() {
    if (selSound) {
      const local = player.time - selSound.start;
      if (local < MIN_LEN || clipLen(selSound) - local < MIN_LEN) return toast('Move the playhead inside the sound to split it.');
      const cut = Math.round((selSound.in + local) * 1000) / 1000;
      const right = { ...$state.snapshot(selSound), id: uid(), in: cut, start: Math.round(player.time * 1000) / 1000 };
      selSound.out = cut;
      d.sounds.push(right);
      return;
    }
    const before = d.clips.length;
    d.clips = splitAt(d.clips, player.time);
    if (d.clips.length === before) toast('Move the playhead inside a clip to split it.');
    else selection = { type: 'clip', id: clipAt(d.clips, player.time + 0.001)?.id };
  }

  function deleteSelected() {
    if (!selection) return;
    if (selection.type === 'clip') d.clips = d.clips.filter((c) => c.id !== selection.id);
    else if (selection.type === 'sound') d.sounds = d.sounds.filter((s) => s.id !== selection.id);
    else if (selection.type === 'caption') d.captions = d.captions.filter((_, i) => i !== selection.id);
    else if (selection.type === 'hook') d.hook.text = '';
    selection = null;
    player.refresh();
  }

  function duplicateClip() {
    if (!selClip) return;
    const copy = { ...$state.snapshot(selClip), id: uid(), start: clipEnd(selClip) };
    d.clips = placeClip([...$state.snapshot(d.clips), copy], copy.id, copy.start);
    selection = { type: 'clip', id: copy.id };
  }

  function move(dir) {
    if (selClipIndex < 0) return;
    d.clips = moveClip($state.snapshot(d.clips), selClipIndex, dir);
  }

  async function cutPausesIn(clips) {
    if (busy) return;
    try {
      let removed = 0;
      for (const clip of clips) {
        const m = mediaById[clip.mediaId];
        const speech = m && (await speechIn(project.id, m, $state.snapshot(d.pauses), (s) => (busy = s)));
        if (!speech) continue;
        const current = d.clips.find((c) => c.id === clip.id);
        if (!current) continue;
        const parts = cutPauses($state.snapshot(current), speech);
        removed += clipLen(current) - parts.reduce((n, p) => n + clipLen(p), 0);
        d.clips = rippleReplace($state.snapshot(d.clips), current.id, parts);
      }
      toast.success(removed > 0.05 ? `Cut ${removed.toFixed(1)}s of pauses` : 'No pauses found');
    } catch (e) {
      toast.error("Couldn't find pauses", { description: e.message });
    } finally {
      busy = '';
    }
  }

  // ---------- captions

  async function transcribe() {
    if (busy || !d.clips.length) return;
    try {
      busy = 'Reading audio…';
      // The timeline's sound at 16 kHz: each clip's audio, with silence for gaps.
      const parts = [];
      let at = 0;
      for (const c of normalizeClips($state.snapshot(d.clips))) {
        if (c.start > at) parts.push(new Float32Array(Math.round((c.start - at) * 16000)));
        const a = await mediaAudio(project.id, mediaById[c.mediaId], (s) => (busy = s));
        parts.push(a ? cutAndResample(a.samples, a.sampleRate, [[c.in, c.out]], 16000) : new Float32Array(Math.round(clipLen(c) * 16000)));
        at = clipEnd(c);
      }
      const pcm = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
      let o = 0;
      for (const p of parts) { pcm.set(p, o); o += p.length; }
      busy = 'Starting speech recognition…';
      const result = await runWhisper(pcm, d.whisperModel, (s) => (busy = s));
      d.captions = chunkCaptions(result);
      d.captionsFor = clipsSignature(d.clips);
      toast.success(`${d.captions.length} captions`, { description: 'Check the words before exporting.' });
    } catch (e) {
      toast.error('Transcription failed', { description: e.message });
    } finally {
      busy = '';
    }
  }

  function addCaption() {
    const start = Math.round(player.time * 100) / 100;
    const c = { start, end: Math.round(Math.min(Math.max(total, start + 1.5), start + 1.5) * 100) / 100, text: 'New caption' };
    d.captions = [...d.captions, c].sort((a, b) => a.start - b.start);
    selection = { type: 'caption', id: d.captions.indexOf(d.captions.find((x) => x.start === c.start && x.text === c.text)) };
  }

  // ---------- style presets (this browser only)

  function saveDefaultStyle() {
    try { localStorage.setItem('easycut-style', JSON.stringify($state.snapshot(d.style))); toast.success('Saved as the style for new projects'); }
    catch { toast.error("Couldn't save the style in this browser"); }
  }
  function useDefaultStyle() {
    try {
      const s = JSON.parse(localStorage.getItem('easycut-style') || 'null');
      if (s) { d.style = s; toast.success('Applied your saved style'); } else toast('No saved style yet');
    } catch { toast.error("Couldn't read the saved style"); }
  }
  function resetPositions() {
    const def = defaultStyle();
    d.style.hook.x = def.hook.x; d.style.hook.y = def.hook.y;
    d.style.caption.x = def.caption.x; d.style.caption.y = def.caption.y;
  }

  // ---------- export

  function setExport(blob, took) {
    if (exportUrl) URL.revokeObjectURL(exportUrl);
    exportUrl = URL.createObjectURL(blob);
    exportInfo = `${(blob.size / 1e6).toFixed(1)} MB${took ? ` · made in ${Math.round(took)}s (${ffmpegMode()})` : ''}`;
  }

  function openExport() {
    if (busy || !d.clips.length) return;
    player.pause();
    exportStage = 'options';
    exportOpen = true;
  }

  function downloadCaptions(kind) {
    const base = name || 'easycut';
    if (kind === 'srt') downloadText(toSrt($state.snapshot(d.captions)), `${base}.srt`, 'application/x-subrip');
    else downloadText(toVtt($state.snapshot(d.captions)), `${base}.vtt`, 'text/vtt');
  }

  async function exportVideo() {
    if (busy || !d.clips.length) return;
    player.pause();
    exportOpen = true;
    exportStage = 'running';
    busy = 'Exporting…';
    progress = 0;
    const t0 = performance.now();
    try {
      const used = new Set([...d.clips.map((c) => c.mediaId), ...d.sounds.map((s) => s.mediaId)]);
      const files = {};
      for (const id of used) {
        const f = await getFile(project.id, 'm', id);
        if (!f) throw new Error(`The file for “${mediaById[id]?.name ?? id}” is missing.`);
        files[id] = f;
      }
      const spec = $state.snapshot({
        duration: total,
        clips: d.clips.map((c) => ({ ...c, hasAudio: mediaById[c.mediaId]?.hasAudio !== false })),
        sounds: d.sounds,
        captions: d.burnCaptions === false ? [] : d.captions,
        style: d.style,
        hook: hook ? { lines: hook.lines, boxW: hook.boxW, boxH: hook.boxH, end: d.hook.end } : null,
        audio: d.audio,
      });
      const out = await renderVideo(files, spec, {
        onStatus: (s) => (busy = s),
        onTime: (t) => { progress = Math.min(1, t / total); busy = 'Exporting…'; },
      });
      await putFile(project.id, 'output', null, out);
      await updateProject(project.id, { output: { bytes: out.size, at: Date.now() } });
      setExport(out, (performance.now() - t0) / 1000);
      exportStage = 'done';
    } catch (e) {
      exportStage = 'options';
      toast.error('Export failed', { description: e.message });
    } finally {
      busy = '';
      progress = null;
    }
  }

  function downloadExport() {
    const a = Object.assign(document.createElement('a'), { href: exportUrl, download: `${name || 'easycut'}.mp4` });
    a.click();
  }

  const pct = (v) => `${Math.round(v * 100)}%`;
  const TABS = [
    { value: 'edit', label: 'Edit', icon: SlidersHorizontal },
    { value: 'text', label: 'Captions', icon: Type },
    { value: 'hook', label: 'Hook', icon: Sparkles },
    { value: 'audio', label: 'Audio', icon: Music },
  ];
</script>

<svelte:window onkeydown={onKey} ondragover={(e) => e.preventDefault()} ondrop={onDrop} />

<input bind:this={fileInput} type="file" multiple class="hidden" onchange={(e) => addFiles([...e.currentTarget.files])} />

<!-- ============ small building blocks ============ -->

{#snippet num(label, obj, key, attrs = {})}
  <label class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
    <span>{label}</span>
    <Input type="number" class="h-7 w-20 text-right tabular-nums" bind:value={obj[key]} {...attrs} />
  </label>
{/snippet}

{#snippet color(label, obj, key)}
  <label class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
    <span>{label}</span>
    <input type="color" bind:value={obj[key]} class="h-7 w-10 cursor-pointer rounded-md border border-input bg-transparent p-0.5" />
  </label>
{/snippet}

{#snippet volume(obj, max = 2)}
  <div class="space-y-2">
    <div class="flex items-center justify-between text-xs text-muted-foreground"><span>Volume</span><span class="tabular-nums">{pct(obj.volume ?? 1)}</span></div>
    <Slider type="single" bind:value={obj.volume} min={0} max={max} step={0.05} />
  </div>
{/snippet}

{#snippet section(title, body)}
  <div class="space-y-3">
    <h3 class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
    {@render body()}
  </div>
{/snippet}

<!-- ============ panels (side panel on desktop, bottom sheet on mobile) ============ -->

{#snippet editPanel()}
  {#if selClip}
    {@const m = mediaById[selClip.mediaId]}
    {#snippet clipBody()}
      <p class="truncate text-sm font-medium">{m?.name}</p>
      <p class="text-xs text-muted-foreground tabular-nums">
        At {fmtTime(selClip.start)} · {fmtTime(selClip.in)} – {fmtTime(selClip.out)} of the file · {fmtTime(clipLen(selClip))} long
      </p>
      <p class="text-xs text-muted-foreground">Drag it on the timeline to move it. Leave a gap for a black pause, or drop it on another clip to swap places.</p>
      <div class="grid grid-cols-2 gap-2">
        <Button variant="secondary" size="sm" onclick={split}><Scissors /> Split</Button>
        <Button variant="secondary" size="sm" onclick={duplicateClip}><Copy /> Duplicate</Button>
        <Button variant="secondary" size="sm" onclick={() => move(-1)} disabled={selClipIndex <= 0}><ChevronLeft /> Move left</Button>
        <Button variant="secondary" size="sm" onclick={() => move(1)} disabled={selClipIndex >= d.clips.length - 1}>Move right <ChevronRight /></Button>
        <Button variant="secondary" size="sm" class="col-span-2" onclick={() => cutPausesIn([selClip])} disabled={!!busy || !m?.hasAudio}><Wand /> Cut pauses in this clip</Button>
      </div>
      {@render volume(selClip)}
      <Button variant="ghost" size="sm" class="w-full text-destructive" onclick={deleteSelected}><Trash2 /> Delete clip</Button>
    {/snippet}
    {@render section('Clip', clipBody)}
  {:else if selSound}
    {@const m = mediaById[selSound.mediaId]}
    {#snippet soundBody()}
      <p class="truncate text-sm font-medium">{m?.name}</p>
      {@render num('Starts at (s)', selSound, 'start', { step: 0.1, min: 0 })}
      <p class="text-xs text-muted-foreground tabular-nums">{fmtTime(clipLen(selSound))} long · drag it on the timeline to move it</p>
      {@render volume(selSound)}
      <div class="grid grid-cols-2 gap-2">
        <Button variant="secondary" size="sm" onclick={split}><Scissors /> Split</Button>
        <Button variant="ghost" size="sm" class="text-destructive" onclick={deleteSelected}><Trash2 /> Delete</Button>
      </div>
    {/snippet}
    {@render section('Sound', soundBody)}
  {:else}
    {#snippet mediaBody()}
      <div class="grid grid-cols-2 gap-2">
        <Button variant="secondary" onclick={() => pickFiles('video')} disabled={!!busy}><Film /> Add video</Button>
        <Button variant="secondary" onclick={() => pickFiles('audio')} disabled={!!busy}><Music /> Add sound</Button>
      </div>
      <p class="text-xs text-muted-foreground">Videos go on the end of the timeline. Sounds go at the playhead. You can also drop files anywhere.</p>
    {/snippet}
    {@render section('Add', mediaBody)}
    <Separator />
    {#snippet pausesBody()}
      <label class="flex items-center justify-between gap-2 text-sm">
        <span>Cut pauses when adding a video</span>
        <Switch bind:checked={d.autoCut} />
      </label>
      {@render num('Silence level (dB)', d.pauses, 'thresholdDb', { step: 1 })}
      {@render num('Shortest pause (s)', d.pauses, 'minSilence', { step: 0.1, min: 0.1 })}
      {@render num('Padding (s)', d.pauses, 'pad', { step: 0.05, min: 0 })}
      <Button variant="secondary" size="sm" class="w-full" onclick={() => cutPausesIn([...d.clips])} disabled={!!busy || !d.clips.length}><Wand /> Cut pauses in all clips</Button>
      <p class="text-xs text-muted-foreground">If words get clipped, lower the silence level (e.g. -40) or add padding. Select a clip to split, move or delete it.</p>
    {/snippet}
    {@render section('Pauses', pausesBody)}
  {/if}
{/snippet}

{#snippet textPanel()}
  {#snippet transcribeBody()}
    <Button class="w-full" onclick={transcribe} disabled={!!busy || !d.clips.length}><Wand /> {d.captions.length ? 'Transcribe again' : 'Make captions'}</Button>
    <Select.Root type="single" bind:value={d.whisperModel} disabled={!!busy}>
      <Select.Trigger class="w-full" size="sm">{WHISPER_MODELS.find((m) => m.id === d.whisperModel)?.label ?? 'Speech model'}</Select.Trigger>
      <Select.Content>
        {#each WHISPER_MODELS as m (m.id)}<Select.Item value={m.id} label={m.label}>{m.label}</Select.Item>{/each}
      </Select.Content>
    </Select.Root>
    <p class="text-xs text-muted-foreground">Speech recognition runs on this device. The model downloads once, then works offline.</p>
    {#if captionsStale}
      <p class="rounded-md bg-amber-500/10 p-2 text-xs text-amber-300">You changed the clips after making captions, so their timings may be off. Make them again, or adjust them.</p>
    {/if}
  {/snippet}
  {@render section('Captions', transcribeBody)}

  {#if selCaption}
    {#snippet capBody()}
      <Input bind:value={selCaption.text} aria-label="Caption text" />
      <div class="grid grid-cols-2 gap-2">
        {@render num('Start', selCaption, 'start', { step: 0.05, min: 0 })}
        {@render num('End', selCaption, 'end', { step: 0.05, min: 0 })}
      </div>
      <Button variant="ghost" size="sm" class="w-full text-destructive" onclick={deleteSelected}><Trash2 /> Delete caption</Button>
    {/snippet}
    <Separator />
    {@render section('Selected caption', capBody)}
  {/if}

  <Separator />
  {#snippet listBody()}
    <Button variant="secondary" size="sm" onclick={addCaption}><Plus /> Add at playhead</Button>
    <div class="max-h-72 space-y-1 overflow-y-auto pr-1">
      {#each d.captions as c, i (i)}
        <div class="flex items-center gap-1.5 rounded-md p-0.5 {c === currentCaption ? 'bg-accent' : ''}">
          <button type="button" class="w-11 shrink-0 text-left text-[11px] text-muted-foreground tabular-nums hover:text-foreground" onclick={() => { player.seek(c.start); selection = { type: 'caption', id: i }; }}>{fmtTime(c.start)}</button>
          <Input class="h-7 text-xs" bind:value={c.text} aria-label="Caption {i + 1}" onfocus={() => (selection = { type: 'caption', id: i })} />
        </div>
      {:else}
        <p class="text-xs text-muted-foreground">No captions yet.</p>
      {/each}
    </div>
  {/snippet}
  {@render section(`All captions (${d.captions.length})`, listBody)}

  <Separator />
  {#snippet styleBody()}
    <div class="grid grid-cols-2 gap-x-4 gap-y-2">
      {@render color('Text', d.style.caption, 'color')}
      {@render color('Background', d.style.caption, 'bg')}
      {@render num('Size', d.style.caption, 'fontSize', { min: 16, max: 120 })}
      {@render num('Padding', d.style.caption, 'pad', { min: 0, max: 60 })}
    </div>
    <div class="space-y-2">
      <div class="flex items-center justify-between text-xs text-muted-foreground"><span>Background opacity</span><span class="tabular-nums">{pct(d.style.caption.bgOpacity)}</span></div>
      <Slider type="single" bind:value={d.style.caption.bgOpacity} min={0} max={1} step={0.05} />
    </div>
    <label class="flex items-center justify-between text-sm"><span>Bold</span><Switch bind:checked={d.style.caption.bold} /></label>
    <p class="text-xs text-muted-foreground">Drag the caption on the preview to move it.</p>
  {/snippet}
  {@render section('Caption style', styleBody)}
{/snippet}

{#snippet hookPanel()}
  {#snippet hookBody()}
    <Textarea rows={3} bind:value={d.hook.text} placeholder="Hook text, e.g. Why are you paying for leads you don't win?" />
    {@render num('Show for (s, 0 = whole video)', d.hook, 'end', { step: 0.5, min: 0 })}
    <div class="grid grid-cols-2 gap-x-4 gap-y-2">
      {@render color('Text', d.style.hook, 'color')}
      {@render color('Box', d.style.hook, 'bg')}
      {@render num('Size', d.style.hook, 'fontSize', { min: 20, max: 140 })}
      {@render num('Corners', d.style.hook, 'radius', { min: 0, max: 80 })}
      {@render num('Side pad', d.style.hook, 'padX', { min: 0, max: 200 })}
      {@render num('Top pad', d.style.hook, 'padY', { min: 0, max: 200 })}
      {@render num('Max width', d.style.hook, 'maxWidth', { min: 200, max: 1060, step: 10 })}
    </div>
    <p class="text-xs text-muted-foreground">Drag the hook box on the preview to move it. Leave the text empty for no hook.</p>
  {/snippet}
  {@render section('Hook', hookBody)}
  <Separator />
  {#snippet presetBody()}
    <div class="grid grid-cols-2 gap-2">
      <Button variant="secondary" size="sm" onclick={saveDefaultStyle}>Save as my style</Button>
      <Button variant="secondary" size="sm" onclick={useDefaultStyle}>Use my style</Button>
      <Button variant="ghost" size="sm" class="col-span-2" onclick={resetPositions}>Reset positions</Button>
    </div>
  {/snippet}
  {@render section('Style', presetBody)}
{/snippet}

{#snippet audioPanel()}
  {#snippet voiceBody()}
    <label class="flex items-center justify-between gap-2 text-sm"><span>Reduce background hiss</span><Switch bind:checked={d.audio.denoise} /></label>
    <label class="flex items-center justify-between gap-2 text-sm"><span>Even out volume (-16 LUFS)</span><Switch bind:checked={d.audio.loudnorm} /></label>
    <p class="text-xs text-muted-foreground">Applied to the video's own sound when you export.</p>
  {/snippet}
  {@render section('Voice', voiceBody)}
  <Separator />
  {#snippet soundsBody()}
    <Button variant="secondary" size="sm" class="w-full" onclick={() => pickFiles('audio')} disabled={!!busy}><Plus /> Add sound or music</Button>
    {#each d.sounds as s (s.id)}
      <div class="space-y-2 rounded-lg border p-2.5 {selection?.id === s.id ? 'border-primary' : ''}">
        <button type="button" class="flex w-full items-center gap-2 text-left text-sm" onclick={() => (selection = { type: 'sound', id: s.id })}>
          <Music class="size-3.5 text-track-audio" /><span class="truncate">{mediaById[s.mediaId]?.name}</span>
          <span class="ml-auto text-xs text-muted-foreground tabular-nums">at {fmtTime(s.start)}</span>
        </button>
        {@render volume(s)}
      </div>
    {:else}
      <p class="text-xs text-muted-foreground">No sounds yet. Add music or sound effects; they're mixed under the voice.</p>
    {/each}
  {/snippet}
  {@render section('Sounds', soundsBody)}
{/snippet}

{#snippet panel(which)}
  <div class="space-y-5">
    {#if which === 'edit'}{@render editPanel()}
    {:else if which === 'text'}{@render textPanel()}
    {:else if which === 'hook'}{@render hookPanel()}
    {:else}{@render audioPanel()}{/if}
  </div>
{/snippet}

<!-- ============ layout ============ -->

<div class="flex h-dvh flex-col overflow-hidden bg-background">
  <!-- Top bar -->
  <header class="flex h-12 shrink-0 items-center gap-2 border-b px-2 sm:px-3">
    <Button variant="ghost" size="icon" href="/" aria-label="Back to projects"><ArrowLeft /></Button>
    <input
      bind:value={name}
      aria-label="Project name"
      class="min-w-0 flex-1 truncate rounded-md bg-transparent px-1.5 py-1 text-sm font-semibold outline-none hover:bg-muted focus:bg-muted sm:max-w-72 sm:flex-none"
    />
    <span class="hidden text-xs text-muted-foreground sm:inline">{saveState}</span>
    <div class="flex-1"></div>
    {#if busy && !exportOpen}
      <span class="hidden max-w-80 items-center gap-1.5 truncate text-xs text-primary md:flex"><Loader class="size-3.5 animate-spin" />{busy}</span>
    {/if}
    <span class="hidden items-center gap-1 text-xs text-muted-foreground lg:flex" title="Nothing leaves this device"><ShieldCheck class="size-3.5" /> On-device</span>
    <Button onclick={openExport} disabled={!!busy || !d.clips.length}><Download /> Export</Button>
  </header>

  {#if busy && !exportOpen}
    <div class="flex items-center gap-2 border-b bg-primary/10 px-3 py-1.5 text-xs text-primary md:hidden">
      <Loader class="size-3.5 shrink-0 animate-spin" /><span class="truncate">{busy}</span>
    </div>
  {/if}

  <!-- Preview + side panel -->
  <div class="flex min-h-0 flex-1">
    <main class="flex min-w-0 flex-1 flex-col">
      <div class="min-h-0 flex-1 p-2 sm:p-4">
        <Stage
          {player}
          style={d.style}
          {hook}
          {showHook}
          caption={currentCaption}
          selected={stageSel}
          onselect={(w) => { stageSel = w; if (w === 'hook') { selection = { type: 'hook', id: 'hook' }; } else if (w === 'caption') tab = 'text'; }}
          empty={!d.clips.length}
        />
      </div>
    </main>

    <aside class="hidden w-[340px] shrink-0 flex-col border-l bg-card/40 lg:flex">
      <Tabs.Root bind:value={tab} class="flex min-h-0 flex-1 flex-col">
        <div class="border-b p-2">
          <Tabs.List class="grid w-full grid-cols-4">
            {#each TABS as t (t.value)}<Tabs.Trigger value={t.value} class="text-xs">{t.label}</Tabs.Trigger>{/each}
          </Tabs.List>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto p-4">
          {@render panel(tab)}
        </div>
      </Tabs.Root>
    </aside>
  </div>

  <!-- Toolbar -->
  <div class="flex h-11 shrink-0 items-center gap-0.5 border-t px-1.5 sm:gap-1 sm:px-2">
    <Button variant="ghost" size="icon-sm" onclick={undo} disabled={hpos <= 0} aria-label="Undo"><Undo2 /></Button>
    <Button variant="ghost" size="icon-sm" onclick={redo} disabled={hpos >= hlen - 1} aria-label="Redo"><Redo2 /></Button>
    <Separator orientation="vertical" class="mx-1 h-5" />
    <Button variant="ghost" size="icon-sm" onclick={split} disabled={!d.clips.length} aria-label="Split at playhead" title="Split (S)"><Scissors /></Button>
    <Button variant="ghost" size="icon-sm" onclick={deleteSelected} disabled={!selection} aria-label="Delete selected" title="Delete"><Trash2 /></Button>
    <Button
      variant="ghost" size="icon-sm" aria-label="Snapping" aria-pressed={snapping} title={snapping ? 'Snapping on' : 'Snapping off'}
      class={snapping ? 'text-primary' : 'text-muted-foreground'} onclick={() => (snapping = !snapping)}
    ><Magnet /></Button>
    {#if gaps}
      <Button variant="ghost" size="sm" onclick={() => (d.clips = closeGaps($state.snapshot(d.clips)))} title="Close gaps between clips"><FoldHorizontal /> <span class="hidden sm:inline">Close gaps</span></Button>
    {/if}

    <div class="flex flex-1 items-center justify-center gap-2">
      <span class="hidden w-14 text-right text-xs text-muted-foreground tabular-nums sm:block">{fmtTime(player.time)}</span>
      <Button size="icon" class="rounded-full" onclick={() => player.toggle()} disabled={!d.clips.length} aria-label={player.playing ? 'Pause' : 'Play'}>
        {#if player.playing}<Pause class="fill-current" />{:else}<Play class="fill-current" />{/if}
      </Button>
      <span class="w-14 text-xs text-muted-foreground tabular-nums"><span class="sm:hidden">{fmtTime(player.time)}<br /></span>{fmtTime(total)}</span>
    </div>

    <div class="hidden items-center sm:flex">
      <Button variant="ghost" size="icon-sm" onclick={() => (pps = Math.max(4, pps / 1.4))} aria-label="Zoom out"><ZoomOut /></Button>
      <Button variant="ghost" size="icon-sm" onclick={() => (pps = Math.min(400, pps * 1.4))} aria-label="Zoom in"><ZoomIn /></Button>
      <Button variant="ghost" size="icon-sm" onclick={() => timeline?.fit()} aria-label="Fit timeline"><Maximize /></Button>
    </div>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button {...props} variant="secondary" size="sm" disabled={!!busy}><Plus /> <span class="hidden sm:inline">Add</span></Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item onSelect={() => pickFiles('video')}><Film /> Video clip</DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => pickFiles('audio')}><Music /> Sound or music</DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => { addCaption(); tab = 'text'; }} disabled={!d.clips.length}><Type /> Caption at playhead</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>

  <!-- Timeline -->
  <div class="shrink-0 border-t bg-black">
    {#if d.clips.length || d.sounds.length}
      <Timeline bind:this={timeline} {d} {player} {mediaById} bind:selection bind:pps {snapping} onedit={() => {}} />
    {:else}
      <button
        type="button"
        class="m-3 flex h-[178px] w-[calc(100%-1.5rem)] flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary/40 text-sm text-muted-foreground transition hover:border-primary hover:text-foreground"
        onclick={() => pickFiles('video')}
        disabled={!!busy}
      >
        <Plus class="size-6 text-primary" />
        Add a video clip, or drop files here
      </button>
    {/if}
  </div>

  <!-- Mobile tool bar -->
  <nav class="grid h-14 shrink-0 grid-cols-5 border-t bg-card/60 pb-[env(safe-area-inset-bottom)] lg:hidden">
    {#each TABS as t (t.value)}
      <button
        type="button"
        class="flex flex-col items-center justify-center gap-0.5 text-[11px] {tab === t.value && sheetOpen ? 'text-primary' : 'text-muted-foreground'}"
        onclick={() => { tab = t.value; sheetOpen = true; }}
      ><t.icon class="size-5" />{t.label}</button>
    {/each}
    <button type="button" class="flex flex-col items-center justify-center gap-0.5 text-[11px] text-muted-foreground" onclick={() => pickFiles('video')} disabled={!!busy}>
      <Plus class="size-5" />Add
    </button>
  </nav>
</div>

<!-- Mobile panel -->
<Sheet.Root bind:open={sheetOpen}>
  <Sheet.Content side="bottom" class="max-h-[70dvh] gap-0 rounded-t-2xl p-0 lg:hidden">
    <Sheet.Header class="border-b px-4 py-3">
      <Sheet.Title>{TABS.find((t) => t.value === tab)?.label}</Sheet.Title>
    </Sheet.Header>
    <div class="overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">{@render panel(tab)}</div>
  </Sheet.Content>
</Sheet.Root>

<!-- Export -->
<Dialog.Root bind:open={exportOpen}>
  <Dialog.Content class="max-h-[92dvh] overflow-y-auto sm:max-w-md">
    <Dialog.Header>
      <Dialog.Title>{exportStage === 'running' ? 'Exporting' : exportStage === 'done' ? 'Your video' : 'Export'}</Dialog.Title>
      <Dialog.Description>
        {#if exportStage === 'running'}Made on this device; nothing is uploaded. Keep this tab open.
        {:else if exportStage === 'done'}{exportInfo}
        {:else}1080×1920 MP4, {fmtTime(total)} long. Made on this device.{/if}
      </Dialog.Description>
    </Dialog.Header>

    {#if exportStage === 'running'}
      <div class="space-y-2 py-4">
        <Progress value={(progress ?? 0) * 100} />
        <p class="text-xs text-muted-foreground">{busy} {progress != null ? pct(progress) : ''}</p>
      </div>
    {:else if exportStage === 'done' && exportUrl}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video src={exportUrl} controls playsinline class="mx-auto max-h-[50dvh] rounded-lg bg-black"></video>
      <Button class="w-full" onclick={downloadExport}><Download /> Download MP4</Button>
    {:else}
      <label class="flex items-start justify-between gap-4 rounded-lg border p-3">
        <span class="space-y-0.5">
          <span class="block text-sm font-medium">Burn captions into the video</span>
          <span class="block text-xs text-muted-foreground">Turn off if you'll upload a caption file instead (YouTube, LinkedIn, Facebook), so they don't show twice.</span>
        </span>
        <Switch checked={d.burnCaptions !== false} onCheckedChange={(v) => (d.burnCaptions = v)} />
      </label>
      <Button class="w-full" onclick={exportVideo} disabled={!!busy}><Download /> Export MP4</Button>
      {#if exportUrl}
        <Button variant="ghost" size="sm" class="w-full" onclick={() => (exportStage = 'done')}>See the last export ({exportInfo})</Button>
      {/if}
    {/if}

    {#if exportStage !== 'running'}
      <div class="space-y-2 border-t pt-4">
        <p class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Caption files</p>
        {#if d.captions.length}
          <div class="grid grid-cols-2 gap-2">
            <Button variant="secondary" size="sm" onclick={() => downloadCaptions('srt')}><FileText /> .srt</Button>
            <Button variant="secondary" size="sm" onclick={() => downloadCaptions('vtt')}><FileText /> .vtt</Button>
          </div>
          <p class="text-xs text-muted-foreground">Upload alongside the video on platforms that support captions. Times match the exported video.</p>
        {:else}
          <p class="text-xs text-muted-foreground">Make captions first (Captions panel) to download them as .srt or .vtt.</p>
        {/if}
      </div>
    {/if}
  </Dialog.Content>
</Dialog.Root>
