<script>
  import '../app.css';
  import { Toaster } from '$lib/components/ui/sonner/index.js';
  let { children } = $props();
</script>

<svelte:head><title>easycut</title></svelte:head>
{@render children()}
<Toaster position="top-center" richColors={false} />
