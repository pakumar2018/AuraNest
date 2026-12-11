// A tiny in-memory stand-in for the Gen 3 Data API (PostgREST-style query builder), for tests only.
// It stores rows and runs the filters the app uses. It does NOT apply row level security: that is checked
// against real Postgres by scripts/check-rls.mjs.
export function createFakeDataApi({ defaults = {} } = {}) {
  const tables = {};
  let seq = 0;
  const rows = t => (tables[t] ||= []);
  const field = (row, key) => {
    const [col, sub] = key.split('->>');
    return sub ? row[col]?.[sub] ?? null : row[col];
  };
  const clone = x => structuredClone(x);

  function from(table) {
    const q = { table, filters: [], order: null, limit: null, range: null, single: null, op: 'select', values: null };
    const b = {
      select() { if (q.op === 'select') q.op = 'select'; q.returning = true; return b; },
      eq(k, v) { q.filters.push(r => field(r, k) === v); return b; },
      in(k, vs) { q.filters.push(r => vs.includes(field(r, k))); return b; },
      gt(k, v) { q.filters.push(r => field(r, k) > v); return b; },
      is(k, v) { q.filters.push(r => (field(r, k) ?? null) === v); return b; },
      order(k, { ascending = true } = {}) { q.order = [k, ascending]; return b; },
      limit(n) { q.limit = n; return b; },
      range(a, z) { q.range = [a, z]; return b; },
      single() { q.single = 'one'; return b; },
      maybeSingle() { q.single = 'maybe'; return b; },
      insert(v) { q.op = 'insert'; q.values = v; return b; },
      update(v) { q.op = 'update'; q.values = v; return b; },
      delete() { q.op = 'delete'; return b; },
      upsert(v, { onConflict } = {}) { q.op = 'upsert'; q.values = v; q.conflict = onConflict.split(','); return b; },
      then(resolve, reject) { try { resolve(run(q)); } catch (e) { reject(e); } },
    };
    return b;
  }

  function run(q) {
    const t = rows(q.table);
    let out;
    if (q.op === 'insert') {
      const r = { id: globalThis.crypto.randomUUID(), created_at: new Date(Date.now() + seq).toISOString(), ...(defaults[q.table] ?? {}), ...clone(q.values), seq: ++seq };
      t.push(r); out = [r];
    } else if (q.op === 'upsert') {
      const hit = t.find(r => q.conflict.every(k => r[k] === q.values[k]));
      if (hit) Object.assign(hit, clone(q.values)); else t.push(clone(q.values));
      out = [];
    } else {
      out = t.filter(r => q.filters.every(f => f(r)));
      if (q.op === 'update') { for (const r of out) Object.assign(r, clone(q.values)); }
      if (q.op === 'delete') { for (const r of out) t.splice(t.indexOf(r), 1); }
      if (q.order) { const [k, asc] = q.order; out = [...out].sort((a, z) => (a[k] > z[k] ? 1 : a[k] < z[k] ? -1 : 0) * (asc ? 1 : -1)); }
      if (q.range) out = out.slice(q.range[0], q.range[1] + 1);
      if (q.limit != null) out = out.slice(0, q.limit);
    }
    out = clone(out);
    if (q.single === 'one') return out.length === 1 ? { data: out[0], error: null } : { data: null, error: { message: 'not exactly one row' } };
    if (q.single === 'maybe') return { data: out[0] ?? null, error: null };
    return { data: out, error: null };
  }

  return { from, tables, rows };
}
