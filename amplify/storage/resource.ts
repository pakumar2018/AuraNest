import { defineStorage } from '@aws-amplify/backend';

/**
 * "Aura Private Cloud" storage for photos, voice notes and short videos.
 * Files are encrypted on the device before upload (src/crypto/nest-crypto.js), so S3 only holds scrambled bytes.
 * Each member uploads into their own folder; other Nest members fetch through short-lived links
 * that the app hands out after checking Nest membership.
 * (Families who choose "My Google Drive" or "This device" don't use this bucket at all.)
 */
export const storage = defineStorage({
  name: 'auraNestMedia',
  access: allow => ({
    'media/{entity_id}/*': [allow.entity('identity').to(['read', 'write', 'delete'])],
  }),
});
