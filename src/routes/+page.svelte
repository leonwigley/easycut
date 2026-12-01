<script>
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { toast } from 'svelte-sonner';
  import Plus from '@lucide/svelte/icons/plus';
  import Film from '@lucide/svelte/icons/film';
  import Download from '@lucide/svelte/icons/download';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import Loader from '@lucide/svelte/icons/loader-circle';
  import Scissors from '@lucide/svelte/icons/scissors';
  import MonitorDown from '@lucide/svelte/icons/monitor-down';
  import Share from '@lucide/svelte/icons/share';
  import { install, promptInstall } from '$lib/install.svelte.js';
  import InstallDialog from '$lib/components/InstallDialog.svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { listProjects, createProject, deleteProject, getFile, updateProject, requestPersistence, storageEstimate } from '$lib/store.js';
  import { importMedia, clipsForMedia, isAudioFile, isVideoFile } from '$lib/importer.js';
  import { totalDuration, fmtTime } from '$lib/timeline.js';

  let projects = $state([]);
  let loaded = $state(false);
  let busy = $state('');
  let dragging = $state(false);
  let usage = $state('');
  let toDelete = $state(null);
  let fileInput = $state();

  onMount(refresh);

  async function refresh() {
    try {
      projects = await listProjects();
    } catch (e) {
      toast.error("Couldn't open this browser's storage", { description: e.message });
    }
    loaded = true;
    const est = await storageEstimate();
    if (est?.usage) usage = `${(est.usage / 1e6).toFixed(0)} MB used on this device`;
  }

  function savedStyle() {
    try { return JSON.parse(localStorage.getItem('easycut-style') || 'null'); } catch { return null; }
  }

  /** New project from one or more files: videos go on the timeline, audio files become sounds. */
  async function start(files) {
    files = [...(files || [])].filter((f) => isVideoFile(f) || isAudioFile(f));
    if (!files.length || busy) return;
    const videos = files.filter((f) => isVideoFile(f));
    if (!videos.length) return toast.error('Start with a video', { description: 'You can add sounds once a video is on the timeline.' });
    try {
      busy = 'Creating project…';
      await requestPersistence();
      const style = savedStyle();
      const p = await createProject(videos[0].name.replace(/\.[^.]+$/, ''), style ? { style } : {});
      const data = p.data;
      for (const file of files) {
        const media = await importMedia(p.id, file, (s) => (busy = s));
        data.media.push(media);
        if (isVideoFile(file)) data.clips.push(...(await clipsForMedia(p.id, media, data, totalDuration(data.clips), (s) => (busy = s))));
        else data.sounds.push({ id: media.id, mediaId: media.id, start: 0, in: 0, out: media.duration, volume: 0.5 });
      }
      await updateProject(p.id, { data });
      await goto(`/edit/${p.id}`);
    } catch (e) {
      toast.error("Couldn't open the video", {
        description: /quota/i.test(e.name + e.message) ? 'Not enough storage space in this browser. Delete some projects and try again.' : e.message,
      });
    } finally {
      busy = '';
    }
  }

  async function confirmDelete() {
    const p = toDelete;
    toDelete = null;
    await deleteProject(p.id);
    toast.success(`Deleted “${p.name}”`);
    await refresh();
  }

  async function download(p) {
    const blob = await getFile(p.id, 'output');
    if (!blob) return;
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${p.name}.mp4` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  const when = (ms) => new Date(ms).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
</script>

<svelte:window
  ondragover={(e) => { e.preventDefault(); dragging = true; }}
  ondragleave={(e) => { if (!e.relatedTarget) dragging = false; }}
  ondrop={(e) => { e.preventDefault(); dragging = false; start(e.dataTransfer?.files); }}
/>

<input bind:this={fileInput} type="file" accept="video/*,audio/*" multiple class="hidden" onchange={(e) => start(e.currentTarget.files)} />

<div class="min-h-dvh bg-background">
  <header class="sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
    <div class="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
      <div class="flex items-center gap-2 font-semibold tracking-tight">
        <span class="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground"><Scissors class="size-4" /></span>
        easycut
      </div>
      <div class="flex-1"></div>
      {#if install.prompt}
        <Button variant="secondary" onclick={promptInstall}><MonitorDown /> <span class="hidden sm:inline">Install app</span></Button>
      {/if}
      <Button onclick={() => fileInput.click()} disabled={!!busy}>
        {#if busy}<Loader class="animate-spin" />{:else}<Plus />{/if} New project
      </Button>
    </div>
  </header>

  <main class="mx-auto max-w-5xl px-4 py-6">
    <p class="mb-6 flex items-start gap-2 text-sm text-muted-foreground">
      <ShieldCheck class="mt-0.5 size-4 shrink-0 text-primary" />
      Your videos stay on this device. Cutting, captions and export all happen in your browser; nothing is uploaded.
    </p>

    {#if install.ios}
      <p class="mb-6 flex items-center gap-1.5 rounded-lg border p-3 text-sm text-muted-foreground">
        Install it: tap <Share class="size-4 text-foreground" /> Share, then <b class="text-foreground">Add to Home Screen</b>.
      </p>
    {/if}

    {#if busy}
      <div class="mb-6 flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm text-primary">
        <Loader class="size-4 shrink-0 animate-spin" /><span class="truncate">{busy}</span>
      </div>
    {/if}

    {#if projects.length}
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <button
          type="button"
          class="flex aspect-[9/12] flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border text-sm text-muted-foreground transition hover:border-primary hover:text-foreground"
          onclick={() => fileInput.click()}
          disabled={!!busy}
        >
          <Plus class="size-6 text-primary" /> New project
        </button>
        {#each projects as p (p.id)}
          <div class="group relative flex aspect-[9/12] flex-col overflow-hidden rounded-xl border bg-card transition hover:border-primary/60">
            <a href="/edit/{p.id}" class="flex flex-1 flex-col">
              <div class="grid flex-1 place-items-center bg-gradient-to-br from-primary/25 via-black to-black">
                <Film class="size-8 text-primary/70" />
              </div>
              <div class="space-y-0.5 p-3">
                <p class="truncate text-sm font-medium">{p.name}</p>
                <p class="truncate text-xs text-muted-foreground">
                  {fmtTime(totalDuration(p.data?.clips), false)} · {when(p.updatedAt)}
                </p>
              </div>
            </a>
            <div class="absolute top-2 right-2 flex gap-1 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100">
              {#if p.output}
                <Button variant="secondary" size="icon-sm" onclick={() => download(p)} aria-label="Download export"><Download /></Button>
              {/if}
              <Button variant="secondary" size="icon-sm" onclick={() => (toDelete = p)} aria-label="Delete project"><Trash2 /></Button>
            </div>
          </div>
        {/each}
      </div>
      {#if usage}<p class="mt-6 text-xs text-muted-foreground">{usage}</p>{/if}
    {:else if loaded}
      <button
        type="button"
        class="flex w-full flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-6 py-20 text-center transition hover:border-primary {dragging ? 'border-primary bg-primary/10' : 'border-border'}"
        onclick={() => fileInput.click()}
        disabled={!!busy}
      >
        <span class="grid size-12 place-items-center rounded-full bg-primary/15 text-primary"><Plus class="size-6" /></span>
        <span class="text-base font-medium">Drop a video here, or tap to choose one</span>
        <span class="max-w-sm text-sm text-muted-foreground">Talking-head clips from your phone work best. Pauses are cut automatically; add more clips and music on the timeline.</span>
      </button>
    {/if}
  </main>
</div>

{#if dragging}
  <div class="pointer-events-none fixed inset-0 z-50 grid place-items-center border-4 border-dashed border-primary bg-primary/15 text-xl font-semibold">
    Drop to start a project
  </div>
{/if}

<InstallDialog />

<AlertDialog.Root open={!!toDelete} onOpenChange={(o) => { if (!o) toDelete = null; }}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>Delete “{toDelete?.name}”?</AlertDialog.Title>
      <AlertDialog.Description>Its videos and exports are removed from this device. This can't be undone.</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
      <AlertDialog.Action class="bg-destructive text-white hover:bg-destructive/90" onclick={confirmDelete}>Delete</AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
