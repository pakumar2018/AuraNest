// Rules shared by the app, the server and the in-memory test backend.

// Kids' usernames: unique across Aura Nest, chosen by a parent.
export const KID_USERNAME = /^[a-z0-9][a-z0-9._-]{2,23}$/;
// Kids' passphrases: at least 3 words, e.g. "purple tiger pancake".
export const KID_PASSPHRASE_WORDS = 3;
export const kidPassphraseOk = p => String(p ?? '').trim().split(/\s+/).filter(w => w.length >= 2).length >= KID_PASSPHRASE_WORDS;
