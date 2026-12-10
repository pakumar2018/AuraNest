import { a, defineData, type ClientSchema } from '@aws-amplify/backend';
import { ai } from '../functions/ai/resource';
import { nestAdmin } from '../functions/nest-admin/resource';

/**
 * Aura Nest data. Every family record is END-TO-END ENCRYPTED: `payload` holds ciphertext made on the
 * device by src/crypto/nest-crypto.js. The server only sees who may read a record (`readers`), never what it says.
 *
 * Two layers of protection:
 * 1. Server: AppSync only returns a record to the people listed in `readers` (Cognito "sub::username").
 *    Parents-only records list parents only, so kids' devices are never even sent them.
 * 2. Device: even if a record leaked, it can only be opened with the Family/Parents keys or the right member key.
 */
const visibility = a.enum(['family', 'parents', 'me']);

// Fields shared by every encrypted family record.
const sealed = {
  nestId: a.id().required(),
  vis: visibility,
  payload: a.json().required(), // { v, id, author, iv, ct, wraps[] } from encryptItem()
  readers: a.string().array().required(),
};
// The author (owner) can edit and delete; everyone in `readers` can read; nobody else can see it.
const sealedAuth = (allow: any) => [allow.owner(), allow.ownersDefinedIn('readers').to(['read'])];

const schema = a.schema({
  Role: a.enum(['parent', 'kid']),
  EntryKind: a.enum(['text', 'photo', 'voice', 'video']),
  SignalKind: a.enum(['ring', 'offer', 'answer', 'ice', 'hangup']),

  // A family space of up to 4 members. Its name and look are inside the encrypted payload.
  Nest: a.model({
    payload: a.json().required(),
    readers: a.string().array().required(), // every member
    parents: a.string().array().required(), // parents only: they can invite and add kids
  }).authorization(allow => [allow.owner(), allow.ownersDefinedIn('readers').to(['read'])]),

  // A person in a Nest: role and public key are readable by members so devices can wrap keys for each other.
  Member: a.model({
    nestId: a.id().required(),
    role: a.ref('Role').required(),
    publicJwk: a.json().required(),
    payload: a.json().required(), // encrypted: display name, avatar, colour, age
    readers: a.string().array().required(),
  }).secondaryIndexes(i => [i('nestId')]).authorization(sealedAuth),

  // A Nest key (family or parents) wrapped for one member's public key. Only that member can read it.
  KeyEnvelope: a.model({
    nestId: a.id().required(),
    name: a.string().required(), // 'family' | 'parents'
    version: a.integer().required(),
    senderId: a.string().required(),
    recipientId: a.string().required(),
    iv: a.string().required(),
    ct: a.string().required(),
    readers: a.string().array().required(), // [recipient]
  }).secondaryIndexes(i => [i('nestId')]).authorization(sealedAuth),

  // Invites: the 6-word code is shown on the parent's phone; only its SHA-256 hash is stored.
  Invite: a.model({
    nestId: a.id().required(),
    codeHash: a.string().required(),
    role: a.ref('Role').required(),
    expiresAt: a.datetime().required(),
    usedBy: a.string(),
    readers: a.string().array().required(), // parents of the Nest
  }).secondaryIndexes(i => [i('codeHash')]).authorization(sealedAuth),

  Message: a.model({ ...sealed, channel: a.string().required() }).secondaryIndexes(i => [i('nestId')]).authorization(sealedAuth),
  Entry: a.model({ ...sealed, kind: a.ref('EntryKind').required(), mediaKey: a.string() }).secondaryIndexes(i => [i('nestId')]).authorization(sealedAuth),
  Event: a.model({ ...sealed }).secondaryIndexes(i => [i('nestId')]).authorization(sealedAuth),
  Announcement: a.model({ ...sealed }).secondaryIndexes(i => [i('nestId')]).authorization(sealedAuth),
  Reaction: a.model({ ...sealed, targetId: a.id().required() }).secondaryIndexes(i => [i('nestId')]).authorization(sealedAuth),
  GameMove: a.model({ ...sealed, game: a.string().required() }).secondaryIndexes(i => [i('nestId')]).authorization(sealedAuth),

  // Call set-up messages (WebRTC offer/answer/ICE). Encrypted too, so the server can't swap in its own
  // connection details and sit in the middle of a call. Audio and video then go device to device.
  Signal: a.model({ ...sealed, kind: a.ref('SignalKind').required(), callId: a.string().required() })
    .secondaryIndexes(i => [i('nestId')]).authorization(sealedAuth),

  // Daily AI-use counter per person, kept by the AI function to stay well inside the AWS credits.
  // Members can't see or change it.
  AiUsage: a.model({ count: a.integer().required() }).authorization(allow => [allow.owner().to(['read'])]),

  // ---------- server-side actions ----------
  // AI is opt-in and only ever sees the text a member chooses to send it. Family chats never go here.
  askAi: a.query()
    .arguments({ mode: a.string().required(), text: a.string().required(), age: a.integer() })
    .returns(a.string())
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(ai)),

  acceptInvite: a.mutation()
    .arguments({ code: a.string().required() })
    .returns(a.json())
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(nestAdmin)),

  createKidLogin: a.mutation()
    .arguments({ nestId: a.id().required() })
    .returns(a.json())
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(nestAdmin)),
}).authorization(allow => [allow.resource(nestAdmin), allow.resource(ai)]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: { defaultAuthorizationMode: 'userPool' },
});
