// Checks Aura Nest's row level security rules without Docker or AWS: it applies the migrations to a throwaway
// Postgres (with a small stand-in for Amplify's `auth` schema) and tries every rule as different family members.
// Run:  npm install --no-save embedded-postgres pg  &&  npm run check:rls
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync, rmSync } from 'node:fs';

const dir = new URL('../.rls-check-db', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
rmSync(dir, { recursive: true, force: true });
const server = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'pw', port: 54329, persistent: false });
await server.initialise(); await server.start();
const db = new pg.Client({ host: 'localhost', port: 54329, user: 'postgres', password: 'pw', database: 'postgres' });
await db.connect();

await db.query(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth."user" (id text primary key);
  create function auth.uid() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '') $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  insert into auth."user" values ('mom'), ('dad'), ('kid'), ('eve');
`);
const migrations = new URL('../migrations/', import.meta.url);
for (const f of readdirSync(migrations).filter(f => f.endsWith('.sql')).sort()) await db.query(readFileSync(new URL(f, migrations), 'utf8'));
await db.query(`grant usage on schema public to anon, authenticated, service_role;
  grant all on all tables in schema public to service_role;`); // the platform's own grants, simulated

let pass = 0, fail = 0;
const as = async (who, sql, params = []) => {
  await db.query('begin');
  try {
    await db.query(`set local role ${who === 'service' ? 'service_role' : who ? 'authenticated' : 'anon'}`);
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [who && who !== 'service' ? who : '']);
    const r = await db.query(sql, params); await db.query('commit'); return r;
  } catch (e) { await db.query('rollback'); throw e; }
};
const ok = async (name, fn) => { try { await fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '-', e.message); } };
const refused = async (name, fn) => { try { await fn(); fail++; console.log('FAIL', name, '- was allowed'); } catch (e) { pass++; console.log('ok  ', name, '(refused:', e.message + ')'); } };
const eq = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };

let nest;
await ok('mom creates a Nest with only herself', async () => {
  nest = (await as('mom', `insert into public.nests (payload, readers, parents) values ('{}', '{mom}', '{mom}') returning id`)).rows[0].id;
});
await refused('mom cannot create a Nest that already includes dad', () => as('mom', `insert into public.nests (payload, readers, parents) values ('{}', '{mom,dad}', '{mom}')`));
await refused('mom cannot add dad to readers herself (no column grant)', () => as('mom', `update public.nests set readers = '{mom,dad}' where id = $1`, [nest]));
await ok('dad (not a member yet) sees no Nest', async () => eq((await as('dad', 'select id from public.nests')).rowCount, 0));
await refused('eve cannot post into mom\'s Nest', () => as('eve', `insert into public.records (model, nest_id, readers, vis, payload) values ('Message', $1, '{eve}', 'family', '{}')`, [nest]));
await ok('signed-out visitor sees nothing', async () => { try { eq((await as(null, 'select * from public.nests')).rowCount, 0); } catch (e) { if (!/permission denied/.test(e.message)) throw e; } });

await ok('server adds dad (parent) and the kid', async () => {
  await as('service', `update public.nests set readers = '{mom,dad,kid}', parents = '{mom,dad}' where id = $1`, [nest]);
});
await ok('dad now sees the Nest', async () => eq((await as('dad', 'select id from public.nests')).rowCount, 1));

await ok('mom posts a Family message to everyone', () => as('mom', `insert into public.records (model, nest_id, readers, vis, payload) values ('Message', $1, '{mom,dad,kid}', 'family', '{}')`, [nest]));
await ok('dad posts a Parents-only message', () => as('dad', `insert into public.records (model, nest_id, readers, vis, payload) values ('Message', $1, '{mom,dad}', 'parents', '{}')`, [nest]));
await refused('a parent cannot sneak the kid onto a Parents-only message', () => as('dad', `insert into public.records (model, nest_id, readers, vis, payload) values ('Message', $1, '{mom,dad,kid}', 'parents', '{}')`, [nest]));
await refused('nobody can address a record to an outsider', () => as('mom', `insert into public.records (model, nest_id, readers, vis, payload) values ('Message', $1, '{mom,eve}', 'family', '{}')`, [nest]));
await ok('the kid sees the Family message but not the Parents-only one', async () => eq((await as('kid', `select vis from public.records where model = 'Message' order by seq`)).rows.map(r => r.vis), ['family']));
await ok('the kid writes a Parents-only journal entry (parents + kid)', () => as('kid', `insert into public.records (model, nest_id, readers, vis, payload) values ('Entry', $1, '{mom,dad,kid}', 'parents', '{}')`, [nest]));
await refused('the kid has no "Just me"', () => as('kid', `insert into public.records (model, nest_id, readers, vis, payload) values ('Entry', $1, '{kid}', 'me', '{}')`, [nest]));
await ok('mom writes a "Just me" entry', () => as('mom', `insert into public.records (model, nest_id, readers, vis, payload) values ('Entry', $1, '{mom}', 'me', '{}')`, [nest]));
await refused('"Just me" cannot list anyone else', () => as('mom', `insert into public.records (model, nest_id, readers, vis, payload) values ('Entry', $1, '{mom,dad}', 'me', '{}')`, [nest]));
await ok('dad cannot see mom\'s "Just me" entry', async () => eq((await as('dad', `select vis from public.records where model = 'Entry' order by seq`)).rows.map(r => r.vis), ['parents']));
await refused('the kid cannot create invites', () => as('kid', `insert into public.records (model, nest_id, readers, vis, fields) values ('Invite', $1, '{kid}', null, '{}')`, [nest]));
await ok('mom creates an invite for the parents', () => as('mom', `insert into public.records (model, nest_id, readers, fields) values ('Invite', $1, '{mom,dad}', '{"codeHash":"x"}')`, [nest]));
await refused('dad cannot rewrite mom\'s message', async () => { const r = await as('dad', `update public.records set payload = '{"x":1}' where owner_id = 'mom' returning id`); if (!r.rowCount) throw new Error('0 rows'); });
await refused('mom cannot change who may read a record (no column grant)', () => as('mom', `update public.records set readers = '{mom,eve}' where owner_id = 'mom'`));
await ok('mom can re-encrypt her own record', async () => eq((await as('mom', `update public.records set payload = '{"v":2}' where owner_id = 'mom' and model = 'Message' returning id`)).rowCount, 1));
await refused('members cannot read the usage counters', () => as('mom', 'select * from public.usage_counters'));
await ok('whoami returns the caller', async () => eq((await as('dad', 'select public.whoami() as me')).rows[0].me, 'dad'));
await refused('signed-out callers cannot call whoami', () => as(null, 'select public.whoami()'));

// ---------- devices and kids ----------
await ok('mom publishes her member key', () => as('mom', `insert into public.records (model, nest_id, readers, fields) values ('Member', $1, '{mom,dad,kid}', '{"deviceId":"phone"}')`, [nest]));
await refused('a second member key for mom is refused (a new device must be approved)', () => as('mom', `insert into public.records (model, nest_id, readers, fields) values ('Member', $1, '{mom,dad,kid}', '{"deviceId":"laptop"}')`, [nest]));
await refused('mom cannot swap her published key (no column grant on fields)', () => as('mom', `update public.records set fields = '{"publicJwk":"evil"}' where model = 'Member'`));
await ok('a new device registers itself, waiting', () => as('mom', `insert into public.records (model, nest_id, readers, fields) values ('Device', $1, '{mom,dad}', '{"deviceId":"laptop"}')`, [nest]));
await ok('mom\'s phone approves it', () => as('mom', `insert into public.records (model, nest_id, readers, fields) values ('DeviceGrant', $1, '{mom}', '{"deviceId":"laptop"}')`, [nest]));
await ok('dad cannot read mom\'s device approval', async () => eq((await as('dad', `select id from public.records where model = 'DeviceGrant'`)).rowCount, 0));
await ok('mom removes a device approval of hers', async () => eq((await as('mom', `delete from public.records where model = 'DeviceGrant' returning id`)).rowCount, 1));
await ok('dad cannot delete mom\'s device record', async () => eq((await as('dad', `delete from public.records where model = 'Device' returning id`)).rowCount, 0));
await ok('the server links the kid to mom', () => as('service', `insert into public.dependents (kid_id, username, parent_id, nest_id) values ('kid', 'anya.sunny', 'mom', $1)`, [nest]));
await refused('usernames are unique', () => as('service', `insert into public.dependents (kid_id, username, parent_id, nest_id) values ('eve', 'anya.sunny', 'mom', $1)`, [nest]));
await refused('usernames must be lowercase letters, numbers, . _ -', () => as('service', `insert into public.dependents (kid_id, username, parent_id, nest_id) values ('eve', 'Bad Name', 'mom', $1)`, [nest]));
await ok('parents see the kid\'s link, and so does the kid', async () => { eq((await as('dad', 'select username from public.dependents')).rowCount, 1); eq((await as('kid', 'select username from public.dependents')).rowCount, 1); });
await ok('an outsider sees no kids', async () => eq((await as('eve', 'select username from public.dependents')).rowCount, 0));
await refused('members cannot add kids themselves', () => as('mom', `insert into public.dependents (kid_id, username, parent_id, nest_id) values ('eve', 'eve.kid', 'mom', $1)`, [nest]));

// ---------- family recaps: a parent asks, each member answers for themselves ----------
let recap;
await refused('a kid cannot start a recap', () => as('kid', `insert into public.records (model, nest_id, readers, vis, payload, fields) values ('Recap', $1, '{mom,dad,kid}', 'family', '{}', '{}')`, [nest]));
await refused('a recap must go to the whole Nest', () => as('mom', `insert into public.records (model, nest_id, readers, vis, payload, fields) values ('Recap', $1, '{mom,dad}', 'family', '{}', '{}')`, [nest]));
await ok('mom starts a recap for everyone', async () => {
  recap = (await as('mom', `insert into public.records (model, nest_id, readers, vis, payload, fields) values ('Recap', $1, '{mom,dad,kid}', 'family', '{}', '{}') returning id`, [nest])).rows[0].id;
});
await ok('the kid answers yes', () => as('kid', `insert into public.records (model, nest_id, readers, vis, payload, fields) values ('RecapConsent', $1, '{mom,dad,kid}', 'family', '{}', $2)`, [nest, JSON.stringify({ recapId: recap, answer: 'yes', entryIds: [] })]));
await refused('one answer per member per recap', () => as('kid', `insert into public.records (model, nest_id, readers, vis, payload, fields) values ('RecapConsent', $1, '{mom,dad,kid}', 'family', '{}', $2)`, [nest, JSON.stringify({ recapId: recap, answer: 'no' })]));
await refused('an answer has to name its recap', () => as('dad', `insert into public.records (model, nest_id, readers, vis, payload, fields) values ('RecapConsent', $1, '{mom,dad,kid}', 'family', '{}', '{"answer":"yes"}')`, [nest]));
await refused('an answer is a Family record', () => as('dad', `insert into public.records (model, nest_id, readers, vis, payload, fields) values ('RecapConsent', $1, '{mom,dad}', 'parents', '{}', $2)`, [nest, JSON.stringify({ recapId: recap, answer: 'yes' })]));
await refused('nobody answers for someone else', () => as('dad', `insert into public.records (model, nest_id, owner_id, readers, vis, payload, fields) values ('RecapConsent', $1, 'mom', '{mom,dad,kid}', 'family', '{}', $2)`, [nest, JSON.stringify({ recapId: recap, answer: 'yes' })]));
await refused('nobody can change an answer\'s fields (no column grant)', () => as('kid', `update public.records set fields = '{"answer":"no"}' where model = 'RecapConsent'`));
await ok('the kid changes their mind: removes the answer', async () => eq((await as('kid', `delete from public.records where model = 'RecapConsent' returning id`)).rowCount, 1));

// ---------- family tools ----------
const ins = (who, model, vis, readers, fields = {}) => as(who, `insert into public.records (model, nest_id, readers, vis, payload, fields) values ($2, $1, $3, $4, '{}', $5) returning id`, [nest, model, readers, vis, JSON.stringify(fields)]);
const ALL = '{mom,dad,kid}', PARENTS = '{mom,dad}';
let item, chore;
await ok('the kid adds milk to the grocery list', async () => { item = (await ins('kid', 'ListItem', 'family', ALL)).rows[0].id; });
await ok('dad ticks it', () => ins('dad', 'ListDone', 'family', ALL, { itemId: item }));
await refused('an item is ticked once', () => ins('mom', 'ListDone', 'family', ALL, { itemId: item }));
await refused('a tick names its item', () => ins('mom', 'ListDone', 'family', ALL));
await refused('a kid cannot add a chore', () => ins('kid', 'Chore', 'family', ALL));
await ok('mom adds a chore', async () => { chore = (await ins('mom', 'Chore', 'family', ALL)).rows[0].id; });
await ok('the kid ticks the chore today', () => ins('kid', 'ChoreDone', 'family', ALL, { choreId: chore, day: '2026-12-12' }));
await refused('one tick per chore per day', () => ins('kid', 'ChoreDone', 'family', ALL, { choreId: chore, day: '2026-12-12' }));
await refused('a kid cannot write a time capsule', () => ins('kid', 'Capsule', 'family', ALL, { openOn: '2030-01-01', forId: 'kid' }));
await refused('a capsule needs its date and child', () => ins('mom', 'Capsule', 'family', ALL));
await ok('mom seals a capsule for the kid', () => ins('mom', 'Capsule', 'family', ALL, { openOn: '2030-01-01', forId: 'kid' }));
await refused('members cannot see capsule keys', () => as('mom', `select * from public.capsule_keys`));
await refused('a kid cannot switch on their own rules', () => ins('kid', 'KidRule', 'family', ALL, { kidId: 'kid', rule: 'location' }));
await ok('mom turns on location sharing for the kid', () => ins('mom', 'KidRule', 'family', ALL, { kidId: 'kid', rule: 'location' }));
await refused('a location cannot go to the whole family', () => ins('kid', 'Location', 'family', ALL));
await ok('the kid shares a location with parents only', () => ins('kid', 'Location', 'parents', '{mom,dad,kid}'));
await refused('a kid cannot make a meal plan', () => ins('kid', 'MealPlan', 'family', ALL));
await ok('a check-in goes to the family', () => ins('kid', 'CheckIn', 'family', ALL));

// ---------- notifications and "Where are you?" ----------
await refused('members cannot read push subscriptions', () => as('mom', `select * from public.push_subscriptions`));
await refused('a kid cannot ask where someone is', () => ins('kid', 'LocationAsk', 'family', ALL, { kidId: 'kid' }));
await refused('an ask names the kid', () => ins('mom', 'LocationAsk', 'family', ALL));
await ok('a parent asks where the kid is', () => ins('dad', 'LocationAsk', 'family', ALL, { kidId: 'kid' }));

// ---------- photos and videos ----------
await refused('members cannot read where photos are kept or the Google token', () => as('mom', `select * from public.nest_storage`));
await refused('members cannot read the list of stored files', () => as('mom', `select * from public.media_objects`));

console.log(`\n${pass} passed, ${fail} failed`);
await db.end(); await server.stop();
process.exit(fail ? 1 : 0);
