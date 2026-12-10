import { defineAuth, secret } from '@aws-amplify/backend';

/**
 * Sign-in for Aura Nest.
 * - Parents: "Continue with Google", or email with a one-time code (no password to remember).
 * - Kids: no email or Google. A parent creates the kid's sign-in from their own phone
 *   (see functions/nest-admin) and pairs the kid's device; the kid's PIN only unlocks that device.
 *
 * Before the first deploy, set the Google secrets in the Amplify console (or `npx ampx sandbox secret set`):
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
 */
export const auth = defineAuth({
  loginWith: {
    email: {
      otpLogin: true,
      verificationEmailStyle: 'CODE',
      verificationEmailSubject: 'Your Aura Nest code',
      verificationEmailBody: code => `Your Aura Nest code is ${code()}. It expires soon. If you didn't ask for it, you can ignore this email.`,
    },
    externalProviders: {
      google: {
        clientId: secret('GOOGLE_CLIENT_ID'),
        clientSecret: secret('GOOGLE_CLIENT_SECRET'),
        scopes: ['openid', 'email', 'profile'],
        attributeMapping: { email: 'email' },
      },
      // Add the deployed Amplify URL here once it exists, e.g. https://main.<app-id>.amplifyapp.com/
      callbackUrls: ['http://localhost:5173/'],
      logoutUrls: ['http://localhost:5173/'],
    },
  },
});
