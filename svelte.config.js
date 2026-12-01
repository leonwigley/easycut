import adapter from '@sveltejs/adapter-static';

// A plain static site: everything (storage, transcription, export) runs in the visitor's browser.
export default {
  kit: { adapter: adapter({ fallback: 'index.html' }) },
};
