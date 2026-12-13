// Google Drive backups: the person's OWN Google Drive, connected with Google's sign-in.
//
// - Aura Nest never sees the Google password: Google's own window asks, and hands back a short-lived token.
// - The only permission asked for is `drive.file`: Aura Nest can see and change only the files it created
//   (an "Aura Nest backups" folder), never anything else in the Drive.
// - Files are already locked with the backup passphrase (backup.js), so Google can't read them either.
// - Nothing is kept on our servers: the token lives in this page only, and "Disconnect" revokes it.
//
// Needs a Google OAuth client ID (public, not a secret) at build time: GOOGLE_CLIENT_ID (vite.config.js).

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER = 'Aura Nest backups';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
const API = 'https://www.googleapis.com/drive/v3', UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export function createDrive({ clientId = import.meta.env?.AURA_GOOGLE_CLIENT_ID, apiKey = import.meta.env?.AURA_GOOGLE_API_KEY, fetchImpl = (...a) => globalThis.fetch(...a), loadGoogle = loadGis } = {}) {
  let token = null, expiresAt = 0, folderId = null;

  async function getToken({ prompt } = {}) {
    if (token && Date.now() < expiresAt - 60e3) return token;
    if (!clientId) throw new Error('Google Drive isn’t set up for this app yet.');
    const google = await loadGoogle();
    return new Promise((resolve, reject) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: clientId, scope: SCOPE,
        callback: r => {
          if (r.error || !r.access_token) return reject(new Error(r.error === 'access_denied' ? 'Google Drive wasn’t connected.' : 'Google sign-in didn’t finish. Try again.'));
          if (!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return reject(new Error('Please allow Aura Nest to save its own files in your Drive.'));
          token = r.access_token; expiresAt = Date.now() + (Number(r.expires_in) || 3600) * 1000; resolve(token);
        },
        error_callback: () => reject(new Error('The Google window was closed before connecting.')),
      });
      client.requestAccessToken({ prompt: prompt ?? (token ? '' : 'consent') });
    });
  }

  async function call(url, init = {}) {
    const res = await fetchImpl(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${await getToken()}` } });
    if (res.status === 401) { token = null; throw new Error('Your Google connection expired. Tap Connect Google Drive again.'); }
    if (!res.ok) throw new Error(`Google Drive said no (${res.status}). Try again in a moment.`);
    return res;
  }

  async function findOrMake(name) {
    const q = encodeURIComponent(`name='${name}' and mimeType='${FOLDER_TYPE}' and trashed=false`);
    const found = await (await call(`${API}/files?q=${q}&fields=files(id)&spaces=drive`)).json();
    return found.files?.[0]?.id ?? (await (await call(`${API}/files?fields=id`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER_TYPE }),
    })).json()).id;
  }
  const folder = async () => (folderId ??= await findOrMake(FOLDER));

  return {
    available: () => !!clientId,
    connected: () => !!token && Date.now() < expiresAt,
    connect: () => getToken({ prompt: 'consent' }),
    async upload(name, text) {
      const meta = { name, parents: [await folder()], mimeType: 'application/json' };
      const boundary = 'aura' + Math.random().toString(36).slice(2);
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
        `--${boundary}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${boundary}--`;
      return (await call(`${UPLOAD}/files?uploadType=multipart&fields=id,name,createdTime`, {
        method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
      })).json();
    },
    async list() {
      const q = encodeURIComponent(`'${await folder()}' in parents and trashed=false`);
      return (await (await call(`${API}/files?q=${q}&orderBy=createdTime desc&pageSize=20&fields=files(id,name,createdTime,size)`)).json()).files ?? [];
    },
    async download(fileId) {
      if (!/^[\w-]+$/.test(fileId)) throw new Error('That backup can’t be opened.');
      return (await call(`${API}/files/${fileId}?alt=media`)).text();
    },
    // Photos and videos (media.js, server/media.mjs). The parent who made the Nest connects their Drive for the whole
    // Nest: Google's window gives a one-time code, and our server turns it into lasting access to the files Aura
    // Nest creates (drive.file) and nothing else. Locked files are shared by link so the family's phones can fetch
    // them without their own Google sign-in; whoever had a link would only get scrambled bytes.
    mediaAvailable: () => !!clientId && !!apiKey,
    async nestCode() {
      if (!clientId) throw new Error('Google Drive isn’t set up for this app yet.');
      const google = await loadGoogle();
      return new Promise((resolve, reject) => {
        google.accounts.oauth2.initCodeClient({
          client_id: clientId, scope: SCOPE, ux_mode: 'popup', select_account: true,
          callback: r => (r.error || !r.code ? reject(new Error(r.error === 'access_denied' ? 'Google Drive wasn’t connected.' : 'Google sign-in didn’t finish. Try again.')) : resolve(r.code)),
          error_callback: () => reject(new Error('The Google window was closed before connecting.')),
        }).requestCode();
      });
    },
    async fetchShared(fileId) {
      if (!/^[\w-]{10,}$/.test(fileId ?? '')) throw new Error('This photo or video can’t be opened.');
      if (!apiKey) throw new Error('Google Drive photos aren’t set up for this app yet.');
      const res = await fetchImpl(`${API}/files/${fileId}?alt=media&key=${encodeURIComponent(apiKey)}`);
      if (!res.ok) throw new Error(res.status === 404 ? 'This photo or video was removed from Google Drive.' : 'This photo or video couldn’t be loaded from Google Drive.');
      return new Uint8Array(await res.arrayBuffer());
    },
    async disconnect() {
      if (token) { try { (await loadGoogle()).accounts.oauth2.revoke(token, () => {}); } catch { /* already gone */ } }
      token = null; expiresAt = 0; folderId = null;
    },
  };
}

// Google's sign-in library, loaded only when someone taps "Connect Google Drive".
let gis;
function loadGis() {
  return (gis ??= new Promise((resolve, reject) => {
    if (globalThis.google?.accounts?.oauth2) return resolve(globalThis.google);
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => resolve(globalThis.google);
    s.onerror = () => { gis = null; reject(new Error('Couldn’t reach Google. Check your connection.')); };
    document.head.append(s);
  }));
}
