<script>
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { listProjects, createProject, deleteProject, getFile, requestPersistence, storageEstimate } from '$lib/store.js';

  let projects = $state([]);
  let loaded = $state(false);
  let busy = $state('');
  let error = $state('');
  let dragging = $state(false);
  let usage = $state('');

  onMount(refresh);

  async function refresh() {
    try {
      projects = await listProjects();
    } catch (e) {
      error = `Couldn't open this browser's storage: ${e.message}`;
    }
    loaded = true;
    const est = await storageEstimate();
    if (est?.usage) usage = `${(est.usage / 1e6).toFixed(0)} MB used on this device`;
  }

  function savedStyle() {
    try { return JSON.parse(localStorage.getItem('easycut-style') || 'null'); } catch { return null; }
  }

  async function add(file) {
    if (!file) return;
    error = '';
    if (!file.type.startsWith('video/') && !/\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name)) {
      error = `${file.name} doesn't look like a video.`;
      return;
    }
    try {
      busy = `Adding ${file.name}…`;
      await requestPersistence();
      const style = savedStyle();
      const p = await createProject(file.name.replace(/\.[^.]+$/, ''), file, style ? { style } : {});
      await goto(`/edit/${p.id}`);
    } catch (e) {
      error = /quota/i.test(e.name + e.message)
        ? 'Not enough storage space in this browser. Delete some projects and try again.'
        : `Couldn't add the video: ${e.message}`;
    } finally {
      busy = '';
    }
  }

  async function remove(p) {
    if (!confirm(`Delete "${p.name}" and its videos from this device?`)) return;
    await deleteProject(p.id);
    await refresh();
  }

  async function download(p) {
    const blob = await getFile(p.id, 'output');
    if (!blob) return;
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${p.name}.mp4` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  function onDrop(e) {
    e.preventDefault();
    dragging = false;
    add(e.dataTransfer?.files?.[0]);
  }

  const when = (ms) => new Date(ms).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
</script>

<svelte:window
  ondragover={(e) => { e.preventDefault(); dragging = true; }}
  ondragleave={(e) => { if (!e.relatedTarget) dragging = false; }}
  ondrop={onDrop}
/>

<main>
  <header>
    <h1>easycut</h1>
    <label class="upload">
      <input type="file" accept="video/*" disabled={!!busy} onchange={(e) => add(e.currentTarget.files?.[0])} />
      <span>{busy || 'Open a video'}</span>
    </label>
  </header>
  <p class="private">Your videos stay on this device. Nothing is uploaded: cutting, captions and export all happen in your browser.</p>
  {#if error}<p class="err">{error}</p>{/if}

  {#if projects.length}
    <ul>
      {#each projects as p (p.id)}
        <li>
          <a href="/edit/{p.id}">{p.name}</a>
          <span class="muted">{when(p.updatedAt)}</span>
          {#if p.output}<button onclick={() => download(p)}>Download export</button>{/if}
          <button onclick={() => remove(p)}>Delete</button>
        </li>
      {/each}
    </ul>
    {#if usage}<p class="muted small">{usage}</p>{/if}
  {:else if loaded}
    <div class="drop" class:dragging>
      <p>Drop a video here, or click <b>Open a video</b>.</p>
      <p class="muted">Talking-head clips from your phone work best. Pauses are cut automatically.</p>
    </div>
  {/if}
</main>

{#if dragging}<div class="overlay">Drop to open</div>{/if}

<style>
  main { max-width: 760px; margin: 40px auto; padding: 0 16px; }
  header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
  h1 { margin: 0; font-size: 22px; }
  .upload input { display: none; }
  .upload span { background: #2563eb; border-radius: 6px; padding: 8px 14px; cursor: pointer; }
  .private { color: #8b93a3; font-size: 13px; margin: 0 0 24px; }
  ul { list-style: none; padding: 0; margin: 0; }
  li { display: flex; gap: 14px; align-items: center; padding: 10px 0; border-bottom: 1px solid #222632; }
  li > a:first-child { flex: 1; font-weight: 600; color: inherit; text-decoration: none; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .muted { color: #8b93a3; font-size: 13px; }
  .small { font-size: 12px; margin-top: 16px; }
  .err { color: #f87171; }
  .drop { border: 2px dashed #343a48; border-radius: 12px; padding: 48px 16px; text-align: center; }
  .drop p { margin: 4px 0; }
  .overlay {
    position: fixed; inset: 0; display: grid; place-items: center; pointer-events: none;
    background: rgba(37, 99, 235, 0.25); border: 4px dashed #3b82f6; font-size: 22px; font-weight: 600;
  }
  @media (max-width: 520px) { li { flex-wrap: wrap; } li > a:first-child { flex-basis: 100%; } }
</style>
