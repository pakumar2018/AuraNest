import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// In development, serve the API (server/app.mjs) from the Vite dev server too, so `aws amplifygen3 local run`
// starts everything. In production the Amplify Gen 3 Node.js adapter serves it (see amplify.jsonc).
const devApi = {
  name: 'aura-nest-dev-api',
  async configureServer(server) {
    const { createApp } = await import('./server/app.mjs');
    server.middlewares.use(createApp());
  },
};

export default defineConfig({
  // The backend URL and publishable key are safe to put in browser code (row level security protects the
  // data). `local run` and every Amplify deployment set them; nothing that grants service_role goes here.
  define: {
    'import.meta.env.AMPLIFY_BACKEND_URL': JSON.stringify(process.env.AMPLIFY_BACKEND_URL ?? ''),
    'import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY': JSON.stringify(process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? ''),
    // Google Drive backups (src/services/drive.js): a Google OAuth client ID. Public, not a secret; empty = Drive off.
    'import.meta.env.AURA_GOOGLE_CLIENT_ID': JSON.stringify(process.env.GOOGLE_CLIENT_ID ?? ''),
    // Photos in the main account's Google Drive are fetched with a public, restricted browser API key (Drive API only).
    'import.meta.env.AURA_GOOGLE_API_KEY': JSON.stringify(process.env.GOOGLE_API_KEY ?? ''),
    // Notifications (public/sw.js, server/notify.mjs): the VAPID public key. Public, not a secret; empty = notifications off.
    'import.meta.env.AURA_VAPID_PUBLIC_KEY': JSON.stringify(process.env.VAPID_PUBLIC_KEY ?? ''),
  },
  // PREVIEW=1 builds one self-contained HTML file (fonts inlined) for sharing the look-and-feel preview.
  plugins: process.env.PREVIEW ? [viteSingleFile()] : [devApi],
});
