import { createHash, randomBytes } from 'node:crypto';
import type { AppSyncIdentityCognito, AppSyncResolverHandler } from 'aws-lambda';
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { AdminCreateUserCommand, AdminSetUserPasswordCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { env } from '$amplify/env/nest-admin';
import type { Schema } from '../../data/resource';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);
const db = generateClient<Schema>();
const cognito = new CognitoIdentityProviderClient({});
const MAX_MEMBERS = 4;

// Amplify stores owners as "sub::username".
const ownerOf = (id: AppSyncIdentityCognito) => `${id.sub}::${id.username}`;
const sha256 = (s: string) => createHash('sha256').update(s.trim().toLowerCase().replace(/\s+/g, ' ')).digest('hex');
const fail = (msg: string): never => { throw new Error(msg); };

async function getNest(nestId: string) {
  const { data } = await db.models.Nest.get({ id: nestId });
  return data ?? fail('Nest not found');
}
async function addReader(nestId: string, who: string, asParent: boolean) {
  const nest = await getNest(nestId);
  const readers = (nest.readers ?? []).filter((r): r is string => !!r);
  if (readers.includes(who)) return nest;
  if (readers.length >= MAX_MEMBERS) fail('This Nest is full (4 members)');
  const parents = (nest.parents ?? []).filter((r): r is string => !!r);
  const { data, errors } = await db.models.Nest.update({ id: nestId, readers: [...readers, who], parents: asParent ? [...parents, who] : parents });
  if (errors?.length) fail(errors[0].message);
  await shareHistory(nestId, who, asParent);
  return data!;
}

// Let a new member read the Nest's earlier shared records: Family ones (and Parents ones for a new parent).
// The contents stay encrypted; this only lets the server send them the ciphertext.
async function shareHistory(nestId: string, who: string, asParent: boolean) {
  const lists = {
    Member: (t?: string | null) => db.models.Member.listMemberByNestId({ nestId }, { nextToken: t }),
    Message: (t?: string | null) => db.models.Message.listMessageByNestId({ nestId }, { nextToken: t }),
    Entry: (t?: string | null) => db.models.Entry.listEntryByNestId({ nestId }, { nextToken: t }),
    Event: (t?: string | null) => db.models.Event.listEventByNestId({ nestId }, { nextToken: t }),
    Announcement: (t?: string | null) => db.models.Announcement.listAnnouncementByNestId({ nestId }, { nextToken: t }),
    Reaction: (t?: string | null) => db.models.Reaction.listReactionByNestId({ nestId }, { nextToken: t }),
    GameMove: (t?: string | null) => db.models.GameMove.listGameMoveByNestId({ nestId }, { nextToken: t }),
  } as const;
  for (const [model, list] of Object.entries(lists)) {
    let token: string | null | undefined;
    do {
      const page: any = await list(token);
      for (const r of page.data ?? []) {
        const readers: string[] = (r.readers ?? []).filter(Boolean);
        const share = model === 'Member' || r.vis === 'family' || (asParent && r.vis === 'parents');
        if (!share || readers.includes(who)) continue;
        await (db.models as any)[model].update({ id: r.id, readers: [...readers, who] });
      }
      token = page.nextToken;
    } while (token);
  }
}

export const handler: AppSyncResolverHandler<Record<string, any>, unknown> = async event => {
  const me = event.identity as AppSyncIdentityCognito;
  if (!me?.sub) fail('Please sign in');
  const caller = ownerOf(me);

  if (event.info.fieldName === 'acceptInvite') {
    const { data: invites } = await db.models.Invite.listInviteByCodeHash({ codeHash: sha256(event.arguments.code) });
    const inv = invites.find(i => !i.usedBy) ?? fail('That invite code is not valid');
    if (new Date(inv.expiresAt) < new Date()) fail('That invite has expired. Ask for a new one.');
    await addReader(inv.nestId, caller, inv.role === 'parent');
    await db.models.Invite.update({ id: inv.id, usedBy: caller });
    // The new member now creates their Member record (with their public key) from their own device,
    // and a parent's device wraps the Nest keys for them.
    return { nestId: inv.nestId, role: inv.role };
  }

  if (event.info.fieldName === 'createKidLogin') {
    const nest = await getNest(event.arguments.nestId);
    if (!(nest.parents ?? []).includes(caller)) fail('Only a parent in this Nest can add a kid');
    if ((nest.readers ?? []).length >= MAX_MEMBERS) fail('This Nest is full (4 members)');
    // Kids have no email: they get an internal sign-in with a long random password that lives only on
    // the paired device. The kid's PIN just unlocks the app on that device.
    const email = `kid-${randomBytes(8).toString('hex')}@kids.aura-nest.invalid`;
    const password = randomBytes(24).toString('base64url') + 'aA1!';
    const created = await cognito.send(new AdminCreateUserCommand({
      UserPoolId: process.env.USER_POOL_ID, Username: email, MessageAction: 'SUPPRESS',
      UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }],
    }));
    await cognito.send(new AdminSetUserPasswordCommand({ UserPoolId: process.env.USER_POOL_ID, Username: email, Password: password, Permanent: true }));
    const sub = created.User?.Attributes?.find(a => a.Name === 'sub')?.Value ?? fail('Could not create the kid sign-in');
    const kid = `${sub}::${created.User?.Username}`;
    await addReader(nest.id, kid, false);
    // Shown once on the parent's phone as a pairing code for the kid's device. Never stored by Aura.
    return { nestId: nest.id, kidId: kid, login: { email, password } };
  }

  return fail('Unknown action');
};
