<script>
  // A one-time "Install easycut" prompt. Opens instantly; closes with the app's short fade.
  import { onMount } from 'svelte';
  import Share from '@lucide/svelte/icons/share';
  import SquarePlus from '@lucide/svelte/icons/square-plus';
  import WifiOff from '@lucide/svelte/icons/wifi-off';
  import Zap from '@lucide/svelte/icons/zap';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { install, promptInstall } from '$lib/install.svelte.js';

  const KEY = 'easycut-install-asked';
  let open = $state(false);
  let ready = false;

  const asked = () => { try { return !!localStorage.getItem(KEY); } catch { return true; } };
  const remember = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch {} };

  onMount(() => {
    const t = setTimeout(() => { ready = true; maybeOpen(); }, 1200);
    return () => clearTimeout(t);
  });

  // Chrome may offer installing a little after load, so check again when it does.
  $effect(() => { install.prompt; install.ios; maybeOpen(); });

  function maybeOpen() {
    if (!ready || open || install.installed || asked()) return;
    if (install.prompt || install.ios) open = true;
  }

  async function installNow() {
    remember();
    open = false;
    await promptInstall();
  }

  function onOpenChange(v) {
    open = v;
    if (!v) remember();
  }
</script>

<Dialog.Root {open} {onOpenChange}>
  <Dialog.Content class="sm:max-w-sm">
    <div class="flex flex-col items-center gap-3 pt-2 text-center">
      <img src="/icons/icon-192.png" alt="" class="size-16 rounded-2xl" />
      <Dialog.Header class="items-center text-center">
        <Dialog.Title>Install easycut</Dialog.Title>
        <Dialog.Description>Open it from your home screen or dock like any other app.</Dialog.Description>
      </Dialog.Header>
    </div>
    <ul class="space-y-2 text-sm">
      <li class="flex items-center gap-2.5"><Zap class="size-4 shrink-0 text-primary" /> Opens instantly, full screen</li>
      <li class="flex items-center gap-2.5"><WifiOff class="size-4 shrink-0 text-primary" /> Works offline once set up</li>
      <li class="flex items-center gap-2.5"><ShieldCheck class="size-4 shrink-0 text-primary" /> Your videos still never leave the device</li>
    </ul>
    {#if install.prompt}
      <Dialog.Footer class="gap-2 sm:flex-col">
        <Button class="w-full" onclick={installNow}>Install</Button>
        <Button variant="ghost" class="w-full" onclick={() => onOpenChange(false)}>Not now</Button>
      </Dialog.Footer>
    {:else}
      <p class="rounded-lg border p-3 text-sm text-muted-foreground">
        Tap <Share class="inline size-4 align-text-bottom text-foreground" /> <b class="text-foreground">Share</b> in Safari, then
        <SquarePlus class="inline size-4 align-text-bottom text-foreground" /> <b class="text-foreground">Add to Home Screen</b>.
      </p>
      <Button variant="secondary" class="w-full" onclick={() => onOpenChange(false)}>Got it</Button>
    {/if}
  </Dialog.Content>
</Dialog.Root>
