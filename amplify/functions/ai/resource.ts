import { defineFunction } from '@aws-amplify/backend';

// Amazon Bedrock for the AI Friend, journal summaries and Doodle & Guess words.
// BEDROCK_MODEL_ID: any Bedrock model your account has access to in this region (set it in the Amplify console).
export const ai = defineFunction({
  name: 'ai',
  entry: './handler.ts',
  timeoutSeconds: 20,
  environment: { BEDROCK_MODEL_ID: process.env.BEDROCK_MODEL_ID ?? 'amazon.nova-lite-v1:0', AI_DAILY_LIMIT: '40' },
  // Small and short-lived: keeps Lambda inside the free allowance.
  memoryMB: 256,
});
