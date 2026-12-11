// The one Amplify Gen 3 client for the browser: sign-in and the database (Data API) in one.
// The backend URL and publishable key are inlined at build time by vite.config.js. Both are safe in
// browser code: the publishable key only grants what each table's row level security allows.
import { createClient } from '@aws-amplifygen3/backend-client-js';

let client;
export function backend() {
  if (!client) {
    const url = import.meta.env.AMPLIFY_BACKEND_URL, key = import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
    if (!url || !key) throw new Error('Aura Nest is not connected to its backend yet (run it with `aws amplifygen3 local run`).');
    client = createClient(url, key);
  }
  return client;
}
