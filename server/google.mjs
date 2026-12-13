// The main account's Google Drive, used for the whole Nest's photos and videos (server/media.mjs).
//
// The parent who made the Nest connects it once with Google's own sign-in window. Google gives this server a
// refresh token for the `drive.file` permission only: Aura Nest can see and change the files it creates, in an
// "Aura Nest photos" folder, and nothing else in that Drive. The token is kept encrypted with a server secret.
// Family members' phones then upload their (already locked) files straight to Google with a one-time upload link.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const TOKEN = 'https://oauth2.googleapis.com/token', REVOKE = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/drive/v3', UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'Aura Nest photos', FOLDER_TYPE = 'application/vnd.google-apps.folder';

export function googleDrive({ clientId, clientSecret, secret, fetchImpl = (...a) => globalThis.fetch(...a) }) {
  const key = Buffer.from(secret, 'base64');
  if (key.length !== 32) throw new Error('DRIVE_TOKEN_SECRET must be 32 random bytes, base64');
  const cache = new Map(); // refresh token -> { token, until }

  async function json(res, what) {
    if (!res.ok) throw new Error(`Google ${what} failed (${res.status})`);
    return res.json();
  }
  async function access(refresh) {
    const hit = cache.get(refresh);
    if (hit && Date.now() < hit.until) return hit.token;
    const r = await json(await fetchImpl(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refresh, grant_type: 'refresh_token' }) }), 'sign-in');
    cache.set(refresh, { token: r.access_token, until: Date.now() + ((r.expires_in ?? 3600) - 120) * 1000 });
    return r.access_token;
  }
  const authed = (token, init = {}) => ({ ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });

  return {
    // Seal and open the refresh token (AES-256-GCM with the server secret).
    seal(text) {
      const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
      return [iv, c.getAuthTag(), body].map(b => b.toString('base64')).join('.');
    },
    open(sealed) {
      const [iv, tag, body] = sealed.split('.').map(s => Buffer.from(s, 'base64'));
      const d = createDecipheriv('aes-256-gcm', key, iv); d.setAuthTag(tag);
      return Buffer.concat([d.update(body), d.final()]).toString('utf8');
    },
    // The code from Google's sign-in window (popup) -> a refresh token, and the photos folder.
    async connect(code) {
      const r = await json(await fetchImpl(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: 'postmessage', grant_type: 'authorization_code' }) }), 'sign-in');
      if (!r.refresh_token) throw new Error('Google didn’t give Aura Nest lasting access. Try connecting again.');
      if (!String(r.scope ?? '').split(' ').includes('https://www.googleapis.com/auth/drive.file')) throw new Error('Please allow Aura Nest to save its own files in your Drive.');
      const token = r.access_token;
      const folder = await json(await fetchImpl(`${API}/files?fields=id`, authed(token, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: FOLDER, mimeType: FOLDER_TYPE }) })), 'folder');
      cache.set(r.refresh_token, { token, until: Date.now() + ((r.expires_in ?? 3600) - 120) * 1000 });
      return { refresh: r.refresh_token, folder: folder.id };
    },
    // A one-time link a phone uses to upload one locked file of this size into the folder.
    async uploadLink(refresh, folder, size, origin) {
      const res = await fetchImpl(`${UPLOAD}/files?uploadType=resumable&fields=id`, authed(await access(refresh), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/octet-stream', 'X-Upload-Content-Length': String(size), ...(origin ? { Origin: origin } : {}) },
        body: JSON.stringify({ name: `aura-${Date.now().toString(36)}.locked`, parents: [folder], mimeType: 'application/octet-stream' }),
      }));
      if (!res.ok || !res.headers.get('location')) throw new Error(`Google upload link failed (${res.status})`);
      return res.headers.get('location');
    },
    // After the upload: check the file is in the folder, then share it by link (it's scrambled bytes) so the
    // family's phones can fetch it.
    async finish(refresh, folder, fileId) {
      const token = await access(refresh);
      const f = await json(await fetchImpl(`${API}/files/${encodeURIComponent(fileId)}?fields=parents,size`, authed(token)), 'file check');
      if (!f.parents?.includes(folder)) return false;
      await json(await fetchImpl(`${API}/files/${encodeURIComponent(fileId)}/permissions?fields=id`, authed(token, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'reader', type: 'anyone' }) })), 'sharing');
      return Number(f.size) || 0;
    },
    async disconnect(refresh) { cache.delete(refresh); await fetchImpl(`${REVOKE}?token=${encodeURIComponent(refresh)}`, { method: 'POST' }).catch(() => {}); },
  };
}

export function googleFromEnv() {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, DRIVE_TOKEN_SECRET: secret } = process.env;
  return clientId && clientSecret && secret ? googleDrive({ clientId, clientSecret, secret }) : null;
}
