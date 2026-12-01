<script>
  import '../app.css';
  import { onMount } from 'svelte';
  import { dev } from '$app/environment';
  import { Toaster } from '$lib/components/ui/sonner/index.js';
  import { setUpInstall } from '$lib/install.svelte.js';

  let { children } = $props();

  onMount(() => {
    setUpInstall();
    if (!dev && 'serviceWorker' in navigator) navigator.serviceWorker.register('/service-worker.js').catch(() => {});
  });
</script>

<svelte:head><title>easycut</title></svelte:head>
{@render children()}
<Toaster position="top-center" richColors={false} />
