// The small Aura Nest API, served under /api next to the app (Amplify Gen 3 Node.js adapter in production,
// a Vite middleware in development). Every route needs a signed-in member.
import express from 'express';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { createServerAdmin } from '@aws-amplifygen3/auth-js/server';
import { acceptInvite, createKidLogin, resetKidDevice, UserError } from './nest-admin.mjs';
import { askAi } from './ai.mjs';
import { sealCapsule, openCapsule } from './capsules.mjs';
import { savePush, removePush, notify, webPush } from './notify.mjs';
import { mediaSettings, setMediaStore, mediaUploadUrl, mediaFinish, mediaDownloadUrl, s3Links } from './media.mjs';
import { googleFromEnv } from './google.mjs';

// Real connections, made on first use from the variables every deployment (and `local run`) sets.
// service_role comes from an AWS signature (the environment's role), never from a key in the code.
function liveDeps() {
  const url = process.env.AMPLIFY_BACKEND_URL, key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY are not set');
  let db, admin, model, pusher, links;
  const adminOf = () => (admin ??= createServerAdmin({ baseUrl: `${url}/auth` }));
  const creds = async () => (await import('@aws-sdk/credential-providers')).fromNodeProviderChain();
  return {
    // Who is calling: the backend checks the member's token and answers with their id.
    async whoIs(token) {
      const asUser = createClient(url, key, { webTokenProvider: () => token });
      const { data, error } = await asUser.rpc('whoami');
      return error ? null : data;
    },
    async db() { return (db ??= createClient(url, { awsCredentialsProvider: await creds() })); },
    // User accounts, as service_role (signed with the environment's AWS role).
    auth: {
      async isMfaOn(userId) {
        const { data, error } = await adminOf().getUser({ id: userId });
        if (error) throw new Error(`Could not read the account: ${error.message}`);
        return data?.user?.twoFactorEnabled === true;
      },
      async createUser(input) {
        const { data, error } = await adminOf().createUser(input);
        if (error || !data?.user?.id) throw new Error(`Could not create the kid sign-in: ${error?.message ?? 'no user id'}`);
        return data.user.id;
      },
      async deleteUser(userId) { await adminOf().deleteUser({ userId }); },
      // New password, every session signed out. Returns the account's (internal) email.
      async resetPassword(userId, newPassword) {
        const a = adminOf();
        const set = await a.setUserPassword({ userId, newPassword });
        if (set.error) throw new Error(`Could not reset the sign-in: ${set.error.message}`);
        await a.revokeUserSessions({ userId });
        const { data } = await a.getUser({ id: userId });
        return data?.user?.email;
      },
    },
    async push() { return (pusher ??= webPush()); },
    async s3() { return (links ??= creds().then(s3Links)); },
    google: googleFromEnv(),
    async generate({ instructions, prompt, maxOutputTokens, temperature }) {
      if (!model) {
        const [{ createAmazonBedrock }, credentialProvider] = await Promise.all([import('@ai-sdk/amazon-bedrock'), creds()]);
        const bedrock = createAmazonBedrock({ region: process.env.BEDROCK_REGION ?? process.env.AWS_REGION, credentialProvider });
        model = bedrock(process.env.BEDROCK_MODEL_ID ?? process.env.AI_MODEL_ID ?? 'us.amazon.nova-lite-v1:0');
      }
      const { generateText } = await import('ai');
      return (await generateText({ model, instructions, prompt, maxOutputTokens, temperature })).text;
    },
  };
}

export function createApp(deps) {
  let d = deps;
  const get = () => (d ??= liveDeps());
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  const route = (path, handler) => app.post(path, async (req, res) => {
    try {
      const token = (req.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
      const caller = token && (await get().whoIs(token));
      if (!caller) return res.status(401).json({ error: 'Please sign in' });
      res.json({ result: await handler(caller, req.body ?? {}) });
    } catch (e) {
      if (e instanceof UserError) return res.status(400).json({ error: e.message });
      console.error(`[${path}]`, e);
      res.status(500).json({ error: 'Something went wrong. Please try again.' });
    }
  });

  route('/api/acceptInvite', async (caller, body) => acceptInvite(await get().db(), id => get().auth.isMfaOn(id), caller, body));
  route('/api/createKidLogin', async (caller, body) => createKidLogin(await get().db(), get().auth, caller, body));
  route('/api/resetKidDevice', async (caller, body) => resetKidDevice(await get().db(), get().auth, caller, body));
  route('/api/askAi', async (caller, body) => askAi(await get().db(), opts => get().generate(opts), caller, body));
  route('/api/sealCapsule', async (caller, body) => sealCapsule(await get().db(), caller, body));
  route('/api/openCapsule', async (caller, body) => openCapsule(await get().db(), caller, body));
  const media = async () => ({ s3: await get().s3?.(), google: get().google ?? null });
  route('/api/mediaSettings', async (caller, body) => mediaSettings(await get().db(), await media(), caller, body));
  route('/api/setMediaStore', async (caller, body) => setMediaStore(await get().db(), await media(), caller, body));
  route('/api/mediaUploadUrl', async (caller, body) => mediaUploadUrl(await get().db(), await media(), caller, body));
  route('/api/mediaFinish', async (caller, body) => mediaFinish(await get().db(), await media(), caller, body));
  route('/api/mediaDownloadUrl', async (caller, body) => mediaDownloadUrl(await get().db(), await media(), caller, body));
  route('/api/savePush', async (caller, body) => savePush(await get().db(), caller, body));
  route('/api/removePush', async (caller, body) => removePush(await get().db(), caller, body));
  route('/api/notify', async (caller, body) => notify(await get().db(), await get().push?.(), caller, body));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  return app;
}
