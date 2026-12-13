// Photos and videos, end-to-end encrypted.
//
// 1. On the phone: a photo is shrunk (longest side 1600 px) and re-saved small; a small preview (thumbnail) is
//    made for photos and videos.
// 2. The file is locked with a fresh random key (AES-256-GCM) before it leaves the phone.
// 3. The locked file goes to the place its sender picked:
//      - "aura": the Aura cloud (an Amazon S3 bucket, 1 GB per Nest), through a short-lived upload link, or
//      - "drive": the Google Drive of the parent who made the Nest, through a one-time Google upload link,
//    whichever that parent picked for the whole Nest (server/media.mjs).
//    Either way the storage only ever holds scrambled bytes.
// 4. The key, the preview and where the file is go inside the chat message or journal entry, which is itself
//    end-to-end encrypted. So only the Nest can find and open the file.
import { b64, unb64 } from '../crypto/nest-crypto.js';

const subtle = globalThis.crypto.subtle;
export const LIMITS = { photo: 10 * 1024 * 1024, video: 60 * 1024 * 1024 }; // after shrinking, before locking
export const MAX_VIDEO_SECONDS = 90;

// ---------- locking ----------
export async function lockBytes(bytes) {
  const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  return { cipher, key: b64(await subtle.exportKey('raw', key)), iv: b64(iv) };
}
export async function unlockBytes(cipher, key, iv) {
  const k = await subtle.importKey('raw', unb64(key), 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, k, cipher));
}

// ---------- saving and opening ----------
// Where a Nest's files go is the choice of the parent who made the Nest (server/media.mjs): the Aura cloud
// (1 GB per Nest) or their Google Drive. file: { bytes, mime, kind: 'photo'|'video' }.
// A full Aura cloud throws an error with .full = { used, quota, removes, oldest }; send again with purge: true
// (after asking) to remove the oldest files and make room. Returns the reference for the message or entry.
export let lastUsage = null;
export async function saveMedia(svc, file, { purge = false, fetchImpl = (...a) => globalThis.fetch(...a) } = {}) {
  if (!LIMITS[file.kind]) throw new Error('Only photos and videos can be shared');
  if (file.bytes.length > LIMITS[file.kind]) throw new Error(file.kind === 'video' ? 'That video is too big. Try a shorter one (up to about a minute).' : 'That photo is too big.');
  const { cipher, key, iv } = await lockBytes(file.bytes);
  const base = { kind: file.kind, mime: file.mime, size: file.bytes.length, key, iv };
  const r = await svc.call('mediaUploadUrl', { nestId: svc.nest.id, size: cipher.length, kind: file.kind, purge, origin: globalThis.location?.origin });
  if (r.full) throw Object.assign(new Error('Your Aura cloud is full'), { full: r });
  if (r.store === 'drive') {
    const res = await fetchImpl(r.url, { method: 'PUT', body: cipher, headers: { 'Content-Type': 'application/octet-stream' } });
    if (!res.ok) throw new Error('The upload to Google Drive didn’t finish. Check your connection and try again.');
    const { id } = await res.json();
    await svc.call('mediaFinish', { nestId: svc.nest.id, fileId: id });
    lastUsage = null;
    return { ...base, store: 'drive', fileId: id };
  }
  if (r.url.startsWith('memory:')) await svc.call('mediaPut', { path: r.path, data: b64(cipher) }); // the tour's pretend cloud
  else {
    const res = await fetchImpl(r.url, { method: 'PUT', body: cipher, headers: { 'Content-Type': 'application/octet-stream' } });
    if (!res.ok) throw new Error('The upload didn’t finish. Check your connection and try again.');
  }
  lastUsage = { used: r.used, quota: r.quota };
  return { ...base, store: 'aura', path: r.path };
}

const opened = new Map(); // ref key -> object URL, so a photo is fetched once per visit
export async function openMedia(svc, ref, { drive, fetchImpl = (...a) => globalThis.fetch(...a), asUrl = true } = {}) {
  const id = ref.path || ref.fileId;
  if (asUrl && opened.has(id)) return opened.get(id);
  let cipher;
  if (ref.store === 'drive') cipher = await drive.fetchShared(ref.fileId);
  else {
    const { url } = await svc.call('mediaDownloadUrl', { nestId: svc.nest.id, path: ref.path });
    if (url.startsWith('memory:')) cipher = unb64((await svc.call('mediaGet', { path: ref.path })).data);
    else {
      const res = await fetchImpl(url);
      if (!res.ok) throw new Error('This photo or video couldn’t be loaded.');
      cipher = new Uint8Array(await res.arrayBuffer());
    }
  }
  const bytes = await unlockBytes(cipher, ref.key, ref.iv);
  if (!asUrl) return bytes;
  const url = URL.createObjectURL(new Blob([bytes], { type: ref.mime || 'application/octet-stream' }));
  opened.set(id, url);
  return url;
}

// ---------- on the phone: shrink photos, make previews ----------
const canvasFor = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const toBlob = (c, type, q) => new Promise(res => c.toBlob(res, type, q));
async function encode(c, quality) {
  const webp = await toBlob(c, 'image/webp', quality);
  return webp && webp.type === 'image/webp' ? webp : toBlob(c, 'image/jpeg', quality); // Safari can't make WebP
}
const fit = (w, h, max) => { const k = Math.min(1, max / Math.max(w, h)); return [Math.round(w * k), Math.round(h * k)]; };

export async function preparePhoto(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('That photo couldn’t be opened. Try a JPEG, PNG or HEIC photo.'); }
  const [w, h] = fit(bmp.width, bmp.height, 1600), c = canvasFor(w, h);
  c.getContext('2d').drawImage(bmp, 0, 0, w, h);
  const blob = await encode(c, 0.82);
  const [tw, th] = fit(w, h, 360), t = canvasFor(tw, th);
  t.getContext('2d').drawImage(c, 0, 0, tw, th);
  bmp.close?.();
  return { kind: 'photo', bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type, w, h, thumb: t.toDataURL('image/jpeg', 0.7) };
}

export function prepareVideo(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('video/')) return reject(new Error('That isn’t a video.'));
    if (file.size > LIMITS.video) return reject(new Error('That video is too big. Try a shorter one (up to about a minute).'));
    const v = document.createElement('video'), url = URL.createObjectURL(file);
    v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.src = url;
    v.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That video couldn’t be opened on this device.')); };
    v.onloadedmetadata = () => {
      if (v.duration > MAX_VIDEO_SECONDS + 1) { URL.revokeObjectURL(url); return reject(new Error(`Videos can be up to ${MAX_VIDEO_SECONDS} seconds.`)); }
      v.currentTime = Math.min(0.5, v.duration / 2 || 0);
    };
    v.onseeked = async () => {
      const [tw, th] = fit(v.videoWidth || 360, v.videoHeight || 240, 360), t = canvasFor(tw, th);
      try { t.getContext('2d').drawImage(v, 0, 0, tw, th); } catch { /* no preview frame */ }
      const thumb = t.toDataURL('image/jpeg', 0.7);
      URL.revokeObjectURL(url);
      resolve({ kind: 'video', bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type || 'video/mp4', w: v.videoWidth, h: v.videoHeight, seconds: Math.round(v.duration), thumb });
    };
  });
}
export const prepareMedia = file => (file.type.startsWith('video/') ? prepareVideo(file) : preparePhoto(file));

// The part of a media reference that goes into a message or entry (everything but the bytes).
export const refOf = (saved, prepared) => ({ ...saved, w: prepared.w, h: prepared.h, seconds: prepared.seconds, thumb: prepared.thumb });
