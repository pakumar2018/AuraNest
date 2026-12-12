// Backups to this device or the member's own Google Drive: locked with a passphrase, restored item by item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNestService } from '../src/services/nest-service.js';
import { createMemoryCloud, memoryKeystore } from '../src/services/memory-transport.js';
import { makeBackup, lockBackup, unlockBackup, restoreBackup, countItems, backupFileName } from '../src/services/backup.js';
import { createDrive, SCOPE } from '../src/services/drive.js';

async function family() {
  const cloud = createMemoryCloud();
  const dev = who => createNestService({ transport: cloud.server(who), keystore: memoryKeystore() });
  const mom = dev('mom'), dad = dev('dad');
  await mom.createNest({ name: 'Test Nest', profile: { name: 'Mom' } });
  await dad.acceptInvite(await mom.createInvite('parent'));
  await mom.openNest(mom.nest.id); await dad.openNest(mom.nest.id);
  return { cloud, mom, dad };
}
const PASS = 'maple river lantern';

test('a backup holds what the member can read, and only the right passphrase opens it', async () => {
  const f = await family();
  await f.mom.send('Entry', { vis: 'me', kind: 'text', data: { title: 'Mom only' } });
  await f.dad.send('Message', { vis: 'family', channel: 'family', data: { text: 'Hi all' } });
  await f.dad.send('Entry', { vis: 'me', kind: 'text', data: { title: 'Dad only' } });
  const backup = await makeBackup(f.mom);
  assert.deepEqual(backup.items.Entry.map(e => e.data.title), ['Mom only'], "Dad's private entry isn't in Mom's backup");
  assert.equal(backup.items.Message[0].data.text, 'Hi all');
  assert.equal(backup.items.Message[0].channel, 'family');
  assert.equal(countItems(backup), 2);

  await assert.rejects(lockBackup(backup, 'short'), /at least 3 words/);
  const file = await lockBackup(backup, PASS);
  assert.ok(!file.includes('Mom only') && !file.includes('Hi all'), 'the file is unreadable without the passphrase');
  await assert.rejects(unlockBackup(file, 'wrong river lantern'), /doesn’t open/);
  await assert.rejects(unlockBackup('{"not":"a backup"}', PASS), /isn’t an Aura Nest backup/);
  assert.deepEqual(await unlockBackup(file, PASS), backup);
  assert.match(backupFileName('Test Nest', new Date('2026-12-12T10:00:00Z')), /^Test Nest backup 2026-12-12\.auranest$/);
});

test('restoring puts back my missing items under their original ids, and leaves others alone', async () => {
  const f = await family();
  const kept = await f.mom.send('Entry', { vis: 'family', kind: 'text', data: { title: 'Still here' } });
  const lost = await f.mom.send('Entry', { vis: 'parents', kind: 'text', data: { title: 'Lost one' } });
  await f.dad.send('Message', { vis: 'family', channel: 'family', data: { text: 'From Dad' } });
  const backup = await unlockBackup(await lockBackup(await makeBackup(f.mom), PASS), PASS);

  // The "lost" entry disappears from the cloud (and Dad's message is gone too).
  const t = f.cloud.tables;
  t.Entry.delete(lost.id);
  for (const [id, r] of t.Message) if (r.owner === 'dad') t.Message.delete(id);

  const r = await restoreBackup(f.mom, backup);
  assert.deepEqual(r, { added: 1, alreadyThere: 1, othersItems: 1, failed: 0 });
  const entries = await f.mom.list('Entry');
  assert.deepEqual(entries.map(e => [e.id, e.data.title, e.vis]).sort(), [[kept.id, 'Still here', 'family'], [lost.id, 'Lost one', 'parents']].sort());
  assert.ok((await f.dad.list('Entry')).some(e => e.data.title === 'Lost one'), 'Dad (a parent) can read the restored Parents-only entry');
  assert.deepEqual(await restoreBackup(f.mom, backup), { added: 0, alreadyThere: 2, othersItems: 1, failed: 0 }, 'running it again changes nothing');
});

test('a backup from another Nest is refused', async () => {
  const f = await family();
  const backup = { ...(await makeBackup(f.mom)), nestId: 'another-nest' };
  await assert.rejects(restoreBackup(f.mom, backup), /different Nest/);
});

// ---------- Google Drive, with a pretend Google ----------
function fakeGoogle({ grant = true } = {}) {
  const asked = [];
  return {
    asked,
    load: async () => ({ accounts: { oauth2: {
      initTokenClient: cfg => ({ requestAccessToken: o => { asked.push({ scope: cfg.scope, client: cfg.client_id, ...o }); cfg.callback(grant ? { access_token: 'tok', expires_in: 3600, scope: cfg.scope } : { error: 'access_denied' }); } }),
      hasGrantedAllScopes: (r, s) => r.scope === s,
      revoke: (t, cb) => { asked.push({ revoked: t }); cb(); },
    } } }),
  };
}
function fakeDriveApi() {
  const files = [], calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', auth: init.headers?.Authorization });
    const json = x => ({ ok: true, status: 200, json: async () => x, text: async () => (typeof x === 'string' ? x : JSON.stringify(x)) });
    if (url.includes('/upload/drive/v3/files')) {
      const meta = JSON.parse(init.body.split('\r\n\r\n')[1].split('\r\n')[0]);
      const content = init.body.split('\r\n\r\n')[2].split('\r\n--')[0];
      const f = { id: 'f' + files.length, name: meta.name, parents: meta.parents, content, createdTime: '2026-12-12' }; files.push(f); return json(f);
    }
    if (url.endsWith('/files?fields=id') && init.method === 'POST') { const f = { id: 'folder1', name: 'Aura Nest backups', folder: true }; files.push(f); return json({ id: f.id }); }
    if (url.includes('alt=media')) return json(files.find(f => url.includes(`/files/${f.id}?`)).content);
    if (url.includes('/drive/v3/files?q=')) {
      const q = decodeURIComponent(url.split('q=')[1].split('&')[0]);
      if (q.startsWith('name=')) return json({ files: files.filter(f => f.folder).map(f => ({ id: f.id })) });
      return json({ files: files.filter(f => !f.folder) });
    }
    return { ok: false, status: 404 };
  };
  return { files, calls, fetchImpl };
}

test('Drive asks Google only for its own files, saves into its folder, and reads the backup back', async () => {
  const g = fakeGoogle(), api = fakeDriveApi();
  const drive = createDrive({ clientId: 'client-123', fetchImpl: api.fetchImpl, loadGoogle: g.load });
  assert.equal(drive.available(), true);
  await drive.connect();
  assert.deepEqual(g.asked[0], { scope: SCOPE, client: 'client-123', prompt: 'consent' });
  assert.equal(SCOPE, 'https://www.googleapis.com/auth/drive.file', 'never the whole Drive');

  await drive.upload('Nest backup 2026-12-12.auranest', '{"locked":true}');
  await drive.upload('Nest backup 2026-12-13.auranest', '{"locked":2}');
  assert.equal(api.files.filter(f => f.folder).length, 1, 'one Aura Nest folder, reused');
  assert.ok(api.files.filter(f => !f.folder).every(f => f.parents[0] === 'folder1'));
  assert.ok(api.calls.every(c => c.auth === 'Bearer tok'));
  const list = await drive.list();
  assert.equal(list.length, 2);
  assert.equal(await drive.download(list[0].id), '{"locked":true}');
  await assert.rejects(drive.download('../../etc'), /can’t be opened/);
  await drive.disconnect();
  assert.equal(drive.connected(), false);
  assert.deepEqual(g.asked.at(-1), { revoked: 'tok' });
});

test('Drive reports clearly when it isn’t set up or the person says no', async () => {
  await assert.rejects(createDrive({ clientId: '' }).connect(), /isn’t set up/);
  const drive = createDrive({ clientId: 'c', fetchImpl: fakeDriveApi().fetchImpl, loadGoogle: fakeGoogle({ grant: false }).load });
  await assert.rejects(drive.connect(), /wasn’t connected/);
});
