// The real backend: Amplify Data (AppSync + DynamoDB) behind the same interface as memory-transport.js.
// Encrypted payloads are stored as JSON strings; the server never sees what's inside.
import { generateClient } from 'aws-amplify/data';
import { getCurrentUser } from 'aws-amplify/auth';

const JSON_FIELDS = ['payload', 'publicJwk'];
const toServer = rec => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, JSON_FIELDS.includes(k) && typeof v !== 'string' ? JSON.stringify(v) : v]));
const fromServer = rec => rec && Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, JSON_FIELDS.includes(k) && typeof v === 'string' ? JSON.parse(v) : v]));
const check = ({ data, errors }) => { if (errors?.length) throw new Error(errors[0].message); return data; };

export async function createAmplifyTransport() {
  const client = generateClient();
  const { userId, username } = await getCurrentUser();
  const me = `${userId}::${username}`;
  const model = name => client.models[name];

  async function listAll(fn) {
    const out = []; let nextToken;
    do { const page = await fn(nextToken); out.push(...check(page)); nextToken = page.nextToken; } while (nextToken);
    return out.map(fromServer);
  }

  return {
    me: () => me,
    async create(name, rec) { return fromServer(check(await model(name).create(toServer(rec)))); },
    async update(name, rec) { return fromServer(check(await model(name).update(toServer(rec)))); },
    async get(name, id) { return fromServer(check(await model(name).get({ id }))); },
    list(name, nestId) { return listAll(nextToken => model(name)[`list${name}ByNestId`]({ nestId }, { nextToken })); },
    listMine(name) { return listAll(nextToken => model(name).list({ nextToken })); },
    subscribe(name, nestId, cb) {
      const sub = model(name).onCreate({ filter: { nestId: { eq: nestId } } }).subscribe({ next: r => cb(fromServer(r)), error: e => console.warn('live updates paused', e) });
      return () => sub.unsubscribe();
    },
    async call(name, args) {
      const fn = name === 'askAi' ? client.queries[name] : client.mutations[name];
      const data = check(await fn(args));
      return typeof data === 'string' && name !== 'askAi' ? JSON.parse(data) : data;
    },
  };
}
