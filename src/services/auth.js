// Sign-in with Amplify Gen 3.
// Parents: first and last name, email and password, the email confirmed by a link, and two-step sign-in (MFA)
// with an authenticator app, required before they can use a Nest. Kids: a username and passphrase on a device
// a parent paired (kid-login.js).
import { backend } from './backend.js';
import { browserKeystore } from './keystore.js';
import { createKidLogins } from './kid-login.js';

const MESSAGES = {
  INVALID_EMAIL_OR_PASSWORD: 'That email or password is not right.',
  PASSWORD_TOO_SHORT: 'Use at least 8 characters for your password.',
  INVALID_EMAIL: 'That email doesn’t look right.',
  EMAIL_NOT_VERIFIED: 'Please confirm your email first. We’ve sent you a new link.',
  INVALID_TOKEN: 'That link has already been used or isn’t valid. Try signing in.',
  TOKEN_EXPIRED: 'That link has expired. Sign in and we’ll send you a new one.',
  INVALID_TWO_FACTOR_CODE: 'That code isn’t right. Check your authenticator app and try again.',
  INVALID_CODE: 'That code isn’t right. Try again.',
  INVALID_BACKUP_CODE: 'That backup code isn’t right, or it was already used.',
  over_request_rate_limit: 'Too many tries. Please wait a minute and try again.',
};
const friendly = error => error.status === 0
  ? 'Can’t reach Aura Nest right now. Check your connection.'
  : MESSAGES[error.code] ?? error.message ?? 'Something went wrong. Please try again.';
const check = ({ data, error }) => { if (error) { const e = new Error(friendly(error)); e.code = error.code; throw e; } return data; };
// The emailed link confirms the address and comes back here (it doesn't sign the person in: they sign in next).
const confirmedPage = () => `${location.origin}/?confirmed=1`;
const MAX_NAME = 50;

export async function currentUser() {
  const { data } = await backend().auth.getSession();
  return data?.session?.user ?? null;
}

// ---------- registering ----------
// First name, last name, email and password. No session yet: the backend emails a link, and opening it
// confirms the address and opens this site's sign-in (see justConfirmed).
// The name is kept with the account (it isn't end-to-end encrypted); everything inside a Nest is.
export async function register({ firstName, lastName, email, password }) {
  const first = String(firstName ?? '').trim(), last = String(lastName ?? '').trim();
  if (!first || !last) throw new Error('Please enter your first and last name.');
  if (first.length > MAX_NAME || last.length > MAX_NAME) throw new Error(`Names can be up to ${MAX_NAME} characters.`);
  check(await backend().auth.signUp.email({ email: email.trim(), password, name: `${first} ${last}`, callbackURL: confirmedPage() }));
  // With verification on, the answer is the same for a new and an existing address (so nobody can
  // check who has an account): "check your email" either way.
  return { checkEmail: email.trim() };
}

export async function resendVerification(email) {
  check(await backend().auth.resendVerificationEmail({ email: email.trim(), callbackURL: confirmedPage() }));
}

// After the emailed link the person lands back on this site's root with ?confirmed=1. Call these once on load:
// justConfirmed() says the link worked (and tidies the address bar), linkProblem() shows any problem with it.
export function justConfirmed() {
  const url = new URL(location.href);
  if (!url.searchParams.has('confirmed')) return false;
  url.searchParams.delete('confirmed');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  return true;
}
export function linkProblem() {
  const { error } = backend().auth.getRedirectResult?.() ?? {};
  return error ? friendly(error) : null;
}

// ---------- signing in (parents) ----------
// Resolves to { needsCode: true } when two-step sign-in asks for the authenticator code on this device.
export async function signIn(email, password) {
  const data = check(await backend().auth.signIn.email({ email: email.trim(), password }));
  return data?.twoFactorRedirect ? { needsCode: true } : { needsCode: false };
}
// The 6-digit code from the authenticator app. trustDevice: don't ask again on this device for a while.
export async function enterCode(code, { trustDevice = false } = {}) {
  check(await backend().auth.twoFactor.verifyTotp({ code: String(code).replace(/\s/g, ''), trustDevice }));
}
// Lost the phone with the authenticator app: one of the backup codes (each works once).
export async function enterBackupCode(code) {
  check(await backend().auth.twoFactor.verifyBackupCode({ code: String(code).trim() }));
}

// ---------- setting up two-step sign-in (required for parents) ----------
export async function mfaIsOn() { return (await currentUser())?.twoFactorEnabled === true; }
// Step 1 (needs the password again): returns the QR link for the authenticator app and 10 backup codes
// to write down. Two-step sign-in isn't on until step 2.
export async function startMfaSetup(password) {
  const { totpURI, backupCodes } = check(await backend().auth.twoFactor.enable({ password, issuer: 'Aura Nest' }));
  return { qrLink: totpURI, backupCodes };
}
// Step 2: the first code the app shows. From now on new devices ask for a code.
export async function finishMfaSetup(code) { await enterCode(code); }
export async function newBackupCodes(password) { return check(await backend().auth.twoFactor.generateBackupCodes({ password })).backupCodes; }

// ---------- signing out ----------
export async function logOut() { check(await backend().auth.signOut()); }
// For a lost or stolen device: signs this account out on every device, this one too.
export async function signOutEverywhere() { check(await backend().auth.revokeSessions()); }

// ---------- kids ----------
export const kids = createKidLogins({
  keystore: browserKeystore,
  signIn: async ({ email, password }) => { check(await backend().auth.signIn.email({ email, password })); },
});
export { makePairingCode } from './kid-login.js';
