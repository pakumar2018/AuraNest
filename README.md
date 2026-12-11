# Aura Nest 🪺

> *Every family has an aura. Aura Nest gives it a safe home.*

**A cozy, private space for your family.** Parents and kids share a journal, a family calendar, chat, voice and video calls, and games, all end-to-end encrypted, with no ads and no tracking. Your family chooses where its data lives: your own Google Drive, this device, or a private AWS cloud.

Built on **AWS Amplify Gen 3** for the AWS Builder Center *Amplify Your Ideas* hackathon (category: `#daily-life-enhancement`).

## What it does

| | |
|---|---|
| 🏡 **Home** | A seasonal scene (auto, winter, spring, summer, autumn), who's online, pinned announcements, what's coming up, and an opt-in AI recap of your week |
| 💬 **Chat** | Family chat (kids too), Parents-only chat, and an opt-in AI Friend. Photos, videos and voice notes |
| 📞 **Calls** | WhatsApp-style voice and video calls, 2×2 family calls, screen sharing. Audio and video go device to device |
| 📒 **Journal** | Write, photo, voice and short-video entries with moods. AI summaries by day, week, month or year |
| 📅 **Family Board** | Events, repeating reminders, birthdays with countdowns, announcements with reactions |
| 🎨 **Play** | **Doodle & Guess**: the AI whispers an age-matched word to the artist, everyone else guesses, everyone takes a turn. Plus tic-tac-toe and more |

**Parents and kids.** A Nest has up to 4 members, each a *Parent* or a *Kid*.

| | Can share with |
|---|---|
| Parents | 👨‍👩‍👧 Family · 👪 Parents only · 🔒 Just me |
| Kids | 👨‍👩‍👧 Family · 👪 Parents only (no private option: parents can always see their kids' journals) |

Kids sign in with a username and a passphrase (at least 3 words) on a device a parent paired, and nowhere else. They need no email, can't invite anyone, and can't be found by anyone.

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
aws amplifygen3 integration connect bedrock --name aura_ai --app aura-nest --env preview \
  --arn arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0
aws amplifygen3 deploy                   # the preview environment; production only after checking it
```

## Cost (built to stay inside AWS free credits)

- **Hosting, database and sign-in:** the Amplify Gen 3 free plan. On it, a backend nobody uses for 7 days is paused (`aws amplifygen3 backend resume` wakes it).
- **AI:** Amazon Nova Lite, short inputs (2,000 characters) and short answers, at most **40 AI requests per person per day**. A family of 4 using it daily costs well under $1 a month.
- **Invites:** codes are 6 words (about 16.7 million combinations), expire after 48 hours, work once, and each person gets 20 guesses a day.
- **Calls:** audio and video go device to device and never through AWS, so calls cost nothing to host.
- Set an **AWS Budget** alert (Billing → Budgets) so you hear about any spending early.

## Status

- ✅ Look and feel, all screens (made-up demo family)
- ✅ End-to-end encryption library + tests
- ✅ Gen 3 backend: database with row level security (checked against real Postgres), sign-in, API for invites, kids' sign-ins and AI
- ✅ Service layer: chat, journal, board, announcements, reactions, AI Friend run through real encryption, on the real Gen 3 transport or the local stand-in
- ✅ Two-step sign-in for parents, device approval, kids' username + passphrase on paired devices (service layer + server, tested)
- ⏳ Next: sign-in / two-step setup / create Nest / invite / add-a-kid and pairing / device list screens, encrypted call set-up, photo and video upload (S3 integration), Google Drive and on-device storage
