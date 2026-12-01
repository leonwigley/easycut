<script>
  import '../app.css';
  let { children } = $props();
</script>

<svelte:head><title>easycut</title></svelte:head>
{@render children()}
