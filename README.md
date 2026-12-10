# Aura Nest 🪺

> *Every family has an aura. Aura Nest gives it a safe home.*

**A cozy, private space for your family.** Parents and kids share a journal, a family calendar, chat, voice and video calls, and games, all end-to-end encrypted, with no ads and no tracking. Your family chooses where its data lives: your own Google Drive, this device, or a private AWS cloud.

Built on **AWS Amplify Gen 2** for the AWS Builder Center *Amplify Your Ideas* hackathon (category: `#daily-life-enhancement`).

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

Kids sign in with a picture and PIN on a device a parent pairs. They need no email, can't invite anyone, and can't be found by anyone.

## Privacy and security

- **End-to-end encryption** (`src/crypto/nest-crypto.js`, tested in `tests/`):
  - Each device has its own key pair (ECDH P-256). The private key never leaves the device, except in a passphrase-locked backup for moving to a new phone.
  - Each Nest has a **Family key** and a **Parents key** (AES-256-GCM). Kids' devices are never given the Parents key, so they *can't* open parents-only content, even if a server bug sent it.
  - Every item gets its own key, wrapped for exactly who may read it. A kid's "Parents only" entry is wrapped for each parent and the kid.
  - Item id, Nest and visibility are sealed into the ciphertext, so the server can't move or relabel items.
  - **Safety codes** let two members compare 30 digits in person to rule out anyone in the middle.
- **Server-side checks too:** every record lists its `readers`, and AppSync only returns it to them. Parents-only records are never sent to kids' devices.
- **Calls:** WebRTC (DTLS-SRTP) device to device. The call set-up messages are themselves encrypted, so the server can't swap in its own connection.
- **AI is opt-in.** The AI only sees text a member chooses to send it (AI Friend, summaries, game words). Family chats never go to the AI, and nothing is stored. Kids' AI is off by default.
- **What the server can see:** who is in a Nest, when items were created, and their sizes. It can't see names, messages, photos, entries, events or call content.

## How it's built

```
amplify/
  auth/          Google sign-in + email one-time codes (Cognito)
  data/          Encrypted records with per-record readers (AppSync + DynamoDB, real-time)
  storage/       Encrypted photos, voice and video ("Aura Private Cloud", S3)
  functions/ai   Amazon Bedrock: AI Friend, summaries, Doodle & Guess words
  functions/nest-admin  Invite codes, kids' sign-ins
src/
  crypto/        End-to-end encryption
  main.js        The app (currently the clickable preview with a made-up family)
  doodle.js      Doodle & Guess
tests/           Encryption tests (npm test)
```

## Run it

```bash
npm install
npm test             # encryption tests
npm run dev          # the app at http://localhost:5173
npx ampx sandbox     # your own cloud backend (needs AWS credentials)
```

Before the first deploy, set these secrets (Amplify console → Secrets, or `npx ampx sandbox secret set NAME`):
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. Optionally set `BEDROCK_MODEL_ID` to a Bedrock model enabled in your region.

Deploy: connect this repo in the AWS Amplify console. `amplify.yml` builds the backend and the site.

## Cost (built to stay inside AWS free credits)

- **AI:** Amazon Nova Lite, short inputs (2,000 characters) and short answers, and at most **40 AI requests per person per day**. A family of 4 using it daily costs well under $1 a month.
- **Functions:** 256 MB, short time-outs, well inside Lambda's free allowance.
- **Data, sign-in, storage:** pay-per-use (DynamoDB on demand, AppSync, Cognito, S3), so a quiet app costs close to nothing.
- **Calls:** audio and video go device to device and never through AWS, so calls cost nothing to host.
- Set an **AWS Budget** alert (Billing → Budgets) so you hear about any spending early.

## Status

- ✅ Look and feel, all screens (made-up demo family)
- ✅ End-to-end encryption library + tests
- ✅ Backend definition: sign-in, encrypted data model, storage, AI, invites, kids' sign-ins (type-checked, not yet deployed)
- ✅ Service layer: every screen (chat, journal, board, announcements, reactions, AI Friend) now runs through real encryption, with a local stand-in backend that applies the same rules as AWS (`src/services`, tested in `tests/nest-flow.test.js`)
- ⏳ Next: sign-in / create Nest / invite / kid pairing screens, encrypted call set-up, photo and video upload, Google Drive and on-device storage, deploy
