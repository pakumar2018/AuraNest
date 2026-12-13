// Photos and videos for a Nest, kept where the parent who made the Nest chose:
//   - the Aura cloud: an S3 bucket (`integration connect s3`), 1 GB per Nest. When it's full, sending more asks
//     first, then removes the Nest's oldest files to make room.
//   - their Google Drive (server/google.mjs): the whole family's files go into that one Drive.
// Phones lock every file with its own key before uploading (src/services/media.js), so either place only holds
// scrambled bytes. This server never sees a file: it hands Nest members one-time links, sized and short-lived.
import { randomUUID } from 'node:crypto';
import { UserError, spendOne } from './nest-admin.mjs';

const fail = msg => { throw new UserError(msg); };
const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
// A locked file is 28 bytes bigger than the original (AES-GCM); a little room for that.
export const MAX_BYTES = { photo: 10 * 1024 * 1024 + 64, video: 60 * 1024 * 1024 + 64 };
export const QUOTA = Number(process.env.MEDIA_QUOTA_BYTES ?? 1024 ** 3); // 1 GB per Nest in the Aura cloud
const PATH = /^nests\/([0-9A-Za-z_-]{1,64})\/([0-9a-f-]{36})$/;

async function nestOf(db, caller, nestId) {
  if (typeof nestId !== 'string' || nestId.length > 64) fail('Nest not found');
  const nest = check(await db.from('nests').select('id, owner_id, readers').eq('id', nestId).maybeSingle());
  if (!nest?.readers.includes(caller)) fail('Nest not found');
  return nest;
}
const storageOf = async (db, nestId) => check(await db.from('nest_storage').select('*').eq('nest_id', nestId).maybeSingle()) ?? { nest_id: nestId, store: 'aura' };
async function used(db, nestId) {
  const rows = check(await db.from('media_objects').select('path, size, created_at').eq('nest_id', nestId).order('created_at', { ascending: true }));
  return { rows, bytes: rows.reduce((n, r) => n + Number(r.size), 0) };
}

// What the app shows in My Nest: where the Nest's photos go, how full the Aura cloud is, who can change it.
export async function mediaSettings(db, deps, caller, { nestId } = {}) {
  const nest = await nestOf(db, caller, nestId), st = await storageOf(db, nestId), u = await used(db, nestId);
  return { store: st.store, used: u.bytes, quota: QUOTA, canChange: nest.owner_id === caller, driveAvailable: !!deps.google, auraAvailable: !!deps.s3 };
}

// The parent who made the Nest picks the place. Google Drive needs the code from Google's sign-in window.
export async function setMediaStore(db, deps, caller, { nestId, store, code } = {}) {
  const nest = await nestOf(db, caller, nestId);
  if (nest.owner_id !== caller) fail('Only the parent who made the Nest can change where photos are saved');
  const st = await storageOf(db, nestId);
  if (store === 'drive') {
    if (!deps.google) fail('Google Drive isn’t set up for this app yet.');
    if (typeof code !== 'string' || code.length > 512) fail('Connect your Google Drive first');
    let link;
    try { link = await deps.google.connect(code); } catch (e) { fail(e.message.startsWith('Google') || e.message.startsWith('Please') ? e.message : 'Google Drive couldn’t be connected. Try again.'); }
    check(await db.from('nest_storage').upsert({ nest_id: nestId, store: 'drive', drive_token: deps.google.seal(link.refresh), drive_folder: link.folder, updated_at: new Date().toISOString() }, { onConflict: 'nest_id' }));
  } else if (store === 'aura') {
    if (st.drive_token && deps.google) await deps.google.disconnect(deps.google.open(st.drive_token)).catch(() => {});
    check(await db.from('nest_storage').upsert({ nest_id: nestId, store: 'aura', drive_token: null, drive_folder: null, updated_at: new Date().toISOString() }, { onConflict: 'nest_id' }));
  } else fail('Pick the Aura cloud or Google Drive');
  return mediaSettings(db, deps, caller, { nestId });
}

// One upload. In the Aura cloud, a full Nest answers { full: true, ... } until the sender says purge: true.
export async function mediaUploadUrl(db, deps, caller, { nestId, size, kind, purge = false, origin } = {}) {
  await nestOf(db, caller, nestId);
  if (!MAX_BYTES[kind]) fail('Only photos and videos can be shared');
  if (!Number.isInteger(size) || size <= 0 || size > MAX_BYTES[kind]) fail(kind === 'video' ? 'That video is too big.' : 'That photo is too big.');
  const st = await storageOf(db, nestId);
  if (st.store === 'drive') {
    if (!deps.google || !st.drive_token) fail('Your Nest’s Google Drive isn’t connected. The parent who made the Nest can reconnect it in My Nest.');
    await spendOne(db, caller, 'media', 'That’s a lot of photos and videos today. Try again tomorrow.');
    const o = typeof origin === 'string' && /^https?:\/\/[\w.-]+(:\d+)?$/.test(origin) ? origin : undefined;
    try { return { store: 'drive', url: await deps.google.uploadLink(deps.google.open(st.drive_token), st.drive_folder, size, o) }; }
    catch { fail('Your Nest’s Google Drive didn’t answer. The parent who made the Nest may need to reconnect it in My Nest.'); }
  }
  if (!deps.s3) fail('Photo storage isn’t set up for this app yet.');
  if (size > QUOTA) fail('That file is bigger than your whole Aura cloud.');
  const u = await used(db, nestId);
  let now = u.bytes;
  if (u.bytes + size > QUOTA) {
    let free = QUOTA - u.bytes; const drop = [];
    for (const r of u.rows) { if (free >= size) break; drop.push(r); free += Number(r.size); }
    if (!purge) return { full: true, used: u.bytes, quota: QUOTA, removes: drop.length, oldest: drop[0]?.created_at ?? null };
    for (const r of drop) {
      await deps.s3.remove(r.path).catch(e => console.warn('remove', r.path, e?.message));
      check(await db.from('media_objects').delete().eq('path', r.path));
      now -= Number(r.size);
    }
  }
  await spendOne(db, caller, 'media', 'That’s a lot of photos and videos today. Try again tomorrow.');
  const path = `nests/${nestId}/${randomUUID()}`;
  check(await db.from('media_objects').insert({ path, nest_id: nestId, owner_id: caller, size }));
  return { store: 'aura', path, url: await deps.s3.uploadUrl(path, size), used: now + size, quota: QUOTA };
}

// After a Google Drive upload: the file must be in the Nest's folder; then it's shared by link for the family.
export async function mediaFinish(db, deps, caller, { nestId, fileId } = {}) {
  await nestOf(db, caller, nestId);
  if (typeof fileId !== 'string' || !/^[\w-]{10,200}$/.test(fileId)) fail('That upload can’t be found');
  const st = await storageOf(db, nestId);
  if (st.store !== 'drive' || !deps.google || !st.drive_token) fail('Your Nest’s Google Drive isn’t connected.');
  if ((await deps.google.finish(deps.google.open(st.drive_token), st.drive_folder, fileId)) === false) fail('That upload can’t be found');
  return { ok: true };
}

export async function mediaDownloadUrl(db, deps, caller, { nestId, path } = {}) {
  await nestOf(db, caller, nestId);
  const m = PATH.exec(path ?? '');
  if (!m || m[1] !== nestId) fail('This photo or video can’t be opened.');
  if (!deps.s3) fail('Photo storage isn’t set up for this app yet.');
  if (!check(await db.from('media_objects').select('path').eq('path', path).maybeSingle())) fail('This photo or video was removed to make space in your Aura cloud.');
  return { url: await deps.s3.downloadUrl(path) };
}

// Signed links for the connected bucket (BUCKET_NAME, BUCKET_REGION from the integration); none without one.
export async function s3Links(credentials) {
  const Bucket = process.env.BUCKET_NAME, region = process.env.BUCKET_REGION;
  if (!Bucket || !region) return null;
  const [{ S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand }, { getSignedUrl }] = await Promise.all([import('@aws-sdk/client-s3'), import('@aws-sdk/s3-request-presigner')]);
  const client = new S3Client({ region, credentials });
  return {
    // The size is part of the signature, so the link uploads exactly that many bytes and nothing else.
    uploadUrl: (Key, ContentLength) => getSignedUrl(client, new PutObjectCommand({ Bucket, Key, ContentLength, ContentType: 'application/octet-stream' }),
      { expiresIn: 300, signableHeaders: new Set(['content-length', 'content-type']) }),
    downloadUrl: Key => getSignedUrl(client, new GetObjectCommand({ Bucket, Key }), { expiresIn: 600 }),
    remove: Key => client.send(new DeleteObjectCommand({ Bucket, Key })),
  };
}
