// Sign-in with Amplify Auth (Cognito). Parents: Google or an emailed one-time code. Kids: a pairing code from a parent.
import { signInWithRedirect, signIn, signUp, confirmSignIn, confirmSignUp, autoSignIn, signOut, getCurrentUser } from 'aws-amplify/auth';

export const currentUser = () => getCurrentUser().catch(() => null);
export const google = () => signInWithRedirect({ provider: 'Google' });
export const logOut = () => signOut();

// Step 1: send a code to the email. New emails get an account first (no password ever).
export async function emailStart(email) {
  try {
    const r = await signIn({ username: email, options: { authFlowType: 'USER_AUTH', preferredChallenge: 'EMAIL_OTP' } });
    return { step: r.nextStep.signInStep, isNew: false };
  } catch (e) {
    if (e.name !== 'UserNotFoundException') throw e;
    const r = await signUp({ username: email, options: { userAttributes: { email }, autoSignIn: { authFlowType: 'USER_AUTH' } } });
    return { step: r.nextStep.signUpStep, isNew: true };
  }
}
// Step 2: the code from the email.
export async function emailFinish(email, code, isNew) {
  if (isNew) { await confirmSignUp({ username: email, confirmationCode: code }); await autoSignIn(); return; }
  const r = await confirmSignIn({ challengeResponse: code });
  if (!r.isSignedIn) throw new Error('That code did not work. Try again.');
}

// Kids: the parent's phone shows a pairing code; the kid's device turns it back into a sign-in.
export const makePairingCode = login => btoa(JSON.stringify(login)).replace(/=+$/, '');
export async function pairKidDevice(pairingCode) {
  const { email, password } = JSON.parse(atob(pairingCode.trim()));
  const r = await signIn({ username: email, password });
  if (!r.isSignedIn) throw new Error('Pairing did not finish. Ask a parent for a new code.');
}
