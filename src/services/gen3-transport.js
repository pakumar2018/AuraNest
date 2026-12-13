// The real backend: Amplify Gen 3 (managed Postgres + Data API) behind the same interface as memory-transport.js.
// Row level security in migrations/ decides who gets each row; payloads arrive and leave already encrypted.
//
// Gen 3 has no live subscriptions, so `subscribe` polls for rows newer than the last one seen
// (every few seconds while the app is on screen, less often in the background).

const RECORD_COLUMNS = new Set(['id', 'nestId', 'owner', 'readers', 'vis', 'payload', 'createdAt', 'seq']);
const PAGE = 1000;

const fail = error => { throw new Error(error.message || String(error)); };
const check = ({ data, error }) => (error ? fail(error) : data);

// App record <-> database row
export function toRecordRow(model, rec) {
  const fields = Object.fromEntries(Object.entries(rec).filter(([k]) => !RECORD_COLUMNS.has(k)));
  const row = { model, nest_id: rec.nestId, readers: rec.readers, vis: rec.vis ?? null, payload: rec.payload ?? null, fields };
  if (rec.id) row.id = rec.id;
  return row;
}
export const fromRecordRow = row => row && ({
  ...row.fields, id: row.id, nestId: row.nest_id, owner: row.owner_id, readers: row.readers,
  vis: row.vis ?? undefined, payload: row.payload, createdAt: row.created_at, seq: row.seq,
});
export const toNestRow = rec => ({ payload: rec.payload, readers: rec.readers, parents: rec.parents });
export const fromNestRow = row => row && ({
  id: row.id, owner: row.owner_id, readers: row.readers, parents: row.parents, payload: row.payload, createdAt: row.created_at,
});

/**
 * backend: the Gen 3 client (src/services/backend.js), signed in.
 * apiBase: where server/ is served ('' in the app: same site, under /api).
 */
export async function createGen3Transport({ backend, apiBase = '', fetchImpl = globalThis.fetch, pollMs = 3000 } = {}) {
  const { data: { session } = {} } = await backend.auth.getSession();
  if (!session?.user?.id) throw new Error('Please sign in first');
  const me = session.user.id;

  async function listAll(build) {
    const out = [];
    for (let from = 0; ; from += PAGE) {
      const rows = check(await build().range(from, from + PAGE - 1));
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  }
  const records = () => backend.from('records');

  return {
    me: () => me,

    async create(model, rec) {
      if (model === 'Nest') return fromNestRow(check(await backend.from('nests').insert(toNestRow(rec)).select().single()));
      return fromRecordRow(check(await records().insert(toRecordRow(model, rec)).select().single()));
    },
    // Only the encrypted payload can change (the database grants nothing else).
    async update(model, rec) {
      const table = model === 'Nest' ? 'nests' : 'records';
      const row = check(await backend.from(table).update({ payload: rec.payload }).eq('id', rec.id).select().maybeSingle());
      if (!row) throw new Error('Not allowed');
      return model === 'Nest' ? fromNestRow(row) : fromRecordRow(row);
    },
    async remove(model, id) {
      const rows = check(await records().delete().eq('model', model).eq('id', id).select('id'));
      if (!rows.length) throw new Error('Not allowed');
    },
    async get(model, id) {
      if (model === 'Nest') return fromNestRow(check(await backend.from('nests').select('*').eq('id', id).maybeSingle()));
      return fromRecordRow(check(await records().select('*').eq('model', model).eq('id', id).maybeSingle()));
    },
    async list(model, nestId) {
      return (await listAll(() => records().select('*').eq('model', model).eq('nest_id', nestId).order('seq'))).map(fromRecordRow);
    },
    async listMine(model) {
      if (model !== 'Nest') throw new Error('listMine only supports Nest');
      return (await listAll(() => backend.from('nests').select('*').order('created_at'))).map(fromNestRow);
    },

    subscribe(model, nestId, cb, { every } = {}) {
      let last = null, timer = null, stopped = false;
      const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
      async function tick() {
        try {
          if (last === null) {
            const top = check(await records().select('seq').eq('model', model).eq('nest_id', nestId).order('seq', { ascending: false }).limit(1));
            last = top[0]?.seq ?? 0;
          } else {
            const rows = check(await records().select('*').eq('model', model).eq('nest_id', nestId).gt('seq', last).order('seq').limit(200));
            for (const r of rows) { last = Math.max(last, r.seq); cb(fromRecordRow(r)); }
          }
        } catch (e) { console.warn('live updates paused', e); }
        const ms = typeof every === 'function' ? every() : every ?? pollMs;
        if (!stopped) timer = setTimeout(tick, hidden() ? Math.max(ms, pollMs) * 5 : ms);
      }
      tick();
      return () => { stopped = true; clearTimeout(timer); };
    },

    // Kids' sign-ins in a Nest (public.dependents: its parents and the kid can read them).
    async kids(nestId) {
      return check(await backend.from('dependents').select('kid_id, username').eq('nest_id', nestId).order('created_at'))
        .map(r => ({ kidId: r.kid_id, username: r.username }));
    },

    // Server-side actions (server/): invites, kids' sign-ins and AI.
    async call(name, args) {
      const { data: { session: s } = {} } = await backend.auth.getSession();
      const res = await fetchImpl(`${apiBase}/api/${name}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${s?.access_token ?? ''}` },
        body: JSON.stringify(args ?? {}),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
      return body.result;
    },
  };
}
