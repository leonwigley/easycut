import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// Same cross-origin isolation headers as static/_headers (used when deployed), added to every
// response of the dev and preview servers so multi-threaded ffmpeg works locally too.
function crossOriginIsolation() {
  const add = (_req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    next();
  };
  return {
    name: 'cross-origin-isolation',
    configureServer: (server) => { server.middlewares.use(add); },
    configurePreviewServer: (server) => { server.middlewares.use(add); },
  };
}

export default defineConfig({
  plugins: [crossOriginIsolation(), tailwindcss(), sveltekit()],
  // ffmpeg.wasm and transformers.js start their own web workers; pre-bundling breaks them.
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util', '@huggingface/transformers'] },
  worker: { format: 'es' },
});
