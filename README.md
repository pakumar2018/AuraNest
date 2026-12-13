# Aura Nest 🪺

> *Every family has an aura. Aura Nest gives it a safe home.*

**A cozy, private space for your family.** Parents and kids share a journal, a family calendar, chat, voice and video calls, and games, all end-to-end encrypted, with no ads and no tracking. Your family chooses where its data lives: your own Google Drive, this device, or a private AWS cloud.

Built on **AWS Amplify Gen 3** for the AWS Builder Center *Amplify Your Ideas* hackathon (category: `#daily-life-enhancement`).

## What it does

Two kinds of Nest: **💞 Just us two** (a couple; all kid features hidden) or **👨‍👩‍👧 Family with kids** (parents and up to 2 kids, up to 4 people). The look is a cozy pastel ✨ anime style by default, with the Classic scrapbook look one tap away.

| | |
|---|---|
| 🏡 **Home** | Seasonal scene, who's in the Nest, pinned announcements, what's coming up, **✅ Home safe** one-tap check-ins, and the weekly family recap |
| 💬 **Chat** | Family chat (kids too), Parents-only chat, photos and videos, and an opt-in ✨ AI Friend (Amazon Bedrock) |
| 📞 **Calls** | Voice, video and family calls (up to 4), phone to phone with WebRTC: sound and video never pass through AWS, and the call set-up is end-to-end encrypted |
| 🖼️ **Photos & videos** | Shrunk and locked on the phone, then stored where the parent who made the Nest chose: the Aura cloud (Amazon S3, 1 GB per Nest; when full, the oldest make room after asking) or their own Google Drive |
| 📒 **Journal** | Entries with moods, shared with the Family, Parents only or just you. **Family recap**: AI writes a weekly recap only when *everyone* says yes, from the entries each person picks |
| 📅 **Board** | Calendar and reminders · 🛒 **Shopping list** anyone can add to, plus AI meal plans for parents · ⭐ **Chores & stars** for kids · 💌 **Time capsule letters** sealed until a date |
| 📍 **Kids' location** | Off until a parent turns it on for a kid. Encrypted for parents only, latest place only, and the kid always sees it's on. A parent can ask **"Where are you?"**: the kid's phone answers by itself while Aura Nest is open, or with one tap on the notification |
| 🎨 **Play** | Doodle & Guess (AI picks an age-matched word) and tic-tac-toe |
| 📲 **App** | Installable on phones, tablets and computers (Add to Home Screen), with notifications that never carry names or messages |

**Parents and kids.**

| | Can share with |
|---|---|
| Parents | 👨‍👩‍👧 Family · 👪 Parents only · 🔒 Just me |
| Kids | 👨‍👩‍👧 Family · 👪 Parents only (no private option: parents can always see their kids' journals) |

Kids sign in with a username and a passphrase (at least 3 words) on a device a parent paired, and nowhere else. They need no email, can't invite anyone, and can't be found by anyone.

**Characters.** The 12 anime-style character portraits (public/characters) were made for Aura Nest by the project's author with Google Gemini, as original characters (not based on any existing anime, film or game character). The painted seasonal Home scenes, the welcome dawn sky and the sign-in room (public/scenes) were made the same way. Members can also pick one of 16 animal avatars or use their own photo, which is encrypted.

**Honest limits.** Aura Nest is a web app, so phones only let it read location while it's open (no background tracking). Calls connect directly (no relay server yet), so on a few strict mobile networks a call may not connect; the app says so.

## Privacy and security

- **End-to-end encryption** (`src/crypto/nest-crypto.js`, tested in `tests/`):
  - Each device has its own key pair (ECDH P-256). The private key never leaves the device, except in a passphrase-locked backup for moving to a new phone.
  - Each Nest has a **Family key** and a **Parents key** (AES-256-GCM). Kids' devices are never given the Parents key, so they *can't* open parents-only content, even if a server bug sent it.
  - Every item gets its own key, wrapped for exactly who may read it. A kid's "Parents only" entry is wrapped for each parent and the kid.
  - Item id, Nest and visibility are sealed into the ciphertext, so the server can't move or relabel items.
  - **Safety codes** let two members compare 30 digits in person to rule out anyone in the middle.
- **Sign-in and devices:**
  - Parents confirm their email and must turn on two-step sign-in (an authenticator app, plus backup codes). The server refuses to add kids, reset kids' devices or let a parent join a Nest without it.
  - **Every new device needs approval.** A new phone or browser gets the member's key only from one of that member's approved devices. With a stolen password and MFA code, a new device can sign in but can't open anything. Each member publishes one key per Nest and can't swap it, so nobody can slip in a key of their own.
  - **Kids' sign-in lives on the paired device.** The real sign-in is a long random secret locked with the kid's passphrase on that device; nothing guessable is sent over the internet. 5 wrong passphrases lock the device until a parent pairs it again, and a parent can reset a lost device (the old one stops working).
- **Server-side checks too:** every record lists its `readers`, and Postgres row level security only returns it to them (`migrations/`). Parents-only records are never sent to kids' devices, a kid can't have a "Just me" entry, and nobody can address a record to someone outside their Nest. `npm run check:rls` proves each rule against a real Postgres.
- **Calls:** WebRTC (DTLS-SRTP) device to device. The call set-up messages are themselves encrypted, so the server can't swap in its own connection.
- **AI is opt-in.** The AI only sees text a member chooses to send it (AI Friend, summaries, game words). Family chats never go to the AI, and nothing is stored. Kids' AI is off by default.
- **What the server can see:** who is in a Nest, parents' account names and emails, kids' usernames, when items were created, and their sizes. It can't see Nest names, profiles, messages, photos, entries, events or call content.

## How it's built

Aura Nest runs entirely on **AWS Amplify Gen 3**: one `aws amplifygen3 deploy` ships the app, its API and its backend.

```
amplify.jsonc    Build settings + sign-in (name, email and password, email verification, two-step sign-in)
migrations/      The database: Nests and encrypted records, each with row level security policies
server/          A small API under /api (Node.js adapter): invites, kids' sign-ins, AI via Amazon Bedrock
src/
  crypto/        End-to-end encryption
  services/      The app's door to the backend: gen3-transport.js (real), memory-transport.js (tests/offline)
  main.js        The app (currently the clickable preview with a made-up family)
  doodle.js      Doodle & Guess
tests/           Encryption, family flow, transport and API tests (npm test)
scripts/         check-rls.mjs: the security rules, tested against a real Postgres
```

| Feature | Gen 3 building block |
|---|---|
| Sign-in | Amplify Gen 3 backend auth: name, email and password, confirmed by an emailed link, with two-step sign-in (`twoFactor`); server-created kids' logins |
| Device approval, kids' passphrases | End-to-end encryption keys handed from device to device (`src/crypto`), checked by Postgres rules |
| Encrypted family data | Managed Postgres + Data API, with row level security on every table |
| New messages, call set-up | The app checks for new rows every few seconds (Gen 3 has no live subscriptions) |
| AI Friend, summaries, Doodle words | Amazon Bedrock integration (Amazon Nova Lite), called only from `server/` |

## Run it

You need Node.js 22.12+, the latest AWS CLI v2 (`aws amplifygen3`), and Docker Desktop for the local stack.

```bash
npm install
npm test                                # encryption, family flow, transport and API tests
aws amplifygen3 local init --type fullstack   # once: creates .secrets/ (keeps the settings in amplify.jsonc)
aws amplifygen3 local run               # local database + sign-in + the app at the URL it prints
```

## Deploy

```bash
# AI (Amazon Bedrock, Nova Lite)
aws amplifygen3 integration connect bedrock --name aura_ai --app auranest --env preview \
  --arn arn:aws:bedrock:us-east-1:<ACCOUNT_ID>:inference-profile/us.amazon.nova-lite-v1:0
# Photos and videos in the Aura cloud: a private S3 bucket (see docs below for its CORS rule)
aws amplifygen3 integration connect s3 --name aura_media --id <bucket-name> --app auranest --env preview
# Notifications (optional): a VAPID key pair. The public key is public; the private key is a secret.
npx web-push generate-vapid-keys
aws amplifygen3 var set VAPID_PUBLIC_KEY <public key> --app auranest -e preview
aws amplifygen3 var set VAPID_PRIVATE_KEY --secret --app auranest -e preview
# Google Drive for backups and photos (optional): GOOGLE_CLIENT_ID and GOOGLE_API_KEY (public),
# GOOGLE_CLIENT_SECRET and DRIVE_TOKEN_SECRET (secrets, 32 random bytes base64 for the latter)
aws amplifygen3 deploy --app auranest --env preview   # production only after checking preview
```

## Cost (built to stay inside AWS free credits)

- **Hosting, database and sign-in:** the Amplify Gen 3 free plan. On it, a backend nobody uses for 7 days is paused (`aws amplifygen3 backend resume` wakes it).
- **AI:** Amazon Nova Lite, short inputs (2,000 characters) and short answers, at most **40 AI requests per person per day**. A family of 4 using it daily costs well under $1 a month.
- **Invites:** codes are 6 words (about 16.7 million combinations), expire after 48 hours, work once, and each person gets 20 guesses a day.
- **Calls:** audio and video go device to device and never through AWS, so calls cost nothing to host.
- Set an **AWS Budget** alert (Billing → Budgets) so you hear about any spending early.

## Status

- ✅ Gen 3 backend: Postgres with row level security on every table (74 checks against real Postgres), sign-in with email verification, two-step sign-in for parents, device approval
- ✅ End-to-end encryption for everything: chat, journal, board, lists, check-ins, letters, locations, photos, videos, backups, call set-up
- ✅ Kids' sign-in on paired devices, kid rules enforced by the database
- ✅ AI (Bedrock, Nova Lite): AI Friend, consent-based family recap, meal plans, Doodle & Guess words, with daily limits
- ✅ Shopping & meals, Home safe, chores & stars, time capsules, kids' location with "Where are you?"
- ✅ Photos and videos (S3 or the main account's Google Drive), voice/video/family calls (WebRTC)
- ✅ Installable app, notifications (Web Push), couple and family Nests, anime look
- Tests: 73 unit and API tests, plus a real-browser WebRTC check
