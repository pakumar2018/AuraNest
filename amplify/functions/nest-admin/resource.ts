import { defineFunction } from '@aws-amplify/backend';

// Joins people to a Nest (invite codes) and creates kids' sign-ins for parents.
export const nestAdmin = defineFunction({
  name: 'nest-admin',
  entry: './handler.ts',
  timeoutSeconds: 15,
  memoryMB: 256,
});
