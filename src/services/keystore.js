// Keeps this device's private key in IndexedDB. CryptoKey objects are stored as they are, so the key
// material is never written out as text. Nothing here is synced anywhere.
const DB = 'aura-nest-keys', STORE = 'keys';
const db = () => new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction(STORE, mode); const q = fn(t.objectStore(STORE)); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); });
};
export const browserKeystore = {
  get: key => tx('readonly', s => s.get(key)),
  set: (key, value) => tx('readwrite', s => s.put(value, key)),
  delete: key => tx('readwrite', s => s.delete(key)),
};
