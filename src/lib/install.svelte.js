// "Install app": Chrome/Edge/Android fire beforeinstallprompt; iPhone/iPad need Share → Add to Home Screen.
export const install = $state({ prompt: null, installed: false, ios: false });

export function setUpInstall() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  install.installed = standalone;
  install.ios = !standalone && /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); install.prompt = e; });
  addEventListener('appinstalled', () => { install.installed = true; install.prompt = null; });
}

export async function promptInstall() {
  const p = install.prompt;
  if (!p) return false;
  install.prompt = null;
  p.prompt();
  const { outcome } = await p.userChoice;
  return outcome === 'accepted';
}
