# Twilio setup — Ben's checklist

Everything the code cannot do for you: accounts, money, the phone number,
and the real-call video. The project itself is finished and tested; nothing
here needs another line of code.

## Deadlines (from the hackathon rules, verified 2026-12-06)

| What | Deadline |
|---|---|
| $25 Twilio promo code — **apply by** | **2027-01-22 12:00 PT** (first come, first served; no processing Dec 23–Jan 4; code expires 2027-01-25 17:00 PT) |
| Hackathon submissions close | **2027-01-25 17:00 PT = 2027-01-26 09:00 CST** |
| Judging | 2027-02-04 – 02-16 |
| Winners announced | 2027-02-19 |

## 1. Register for the hackathon (30 min)

1. Go to https://twilio.devpost.com/ and create an account / join the
   hackathon (Track 1 — Voice AI Agent).
2. Read the rules page once (https://twilio.devpost.com/rules) — the summary
   in the project handoff matches it, but confirm nothing changed.

## 2. Twilio trial account (free, no credit card)

1. Sign up at https://www.twilio.com/try-twilio (trial: 75 minutes of
   calling, 30 days).
2. **Note:** a trial account does **not** include Conversation Relay. That
   is what the $25 promo code is for — apply for it on the Devpost page
   before **2027-01-22 12:00 PT**.
3. Once the credit lands, **upgrade the account** (paid, using the promo
   credit) so Conversation Relay is enabled.

## 3. Get the server public

The Twilio webhook needs a public HTTPS URL and a public `wss://`
WebSocket. Pick one:

- **Fastest for the demo:** `ngrok http 3000` (free tier is fine), then use
  the `https://…ngrok.io` URL. Note the free URL changes on restart.
- **Stable:** a small VPS (or any host that can run Node 18+) with a domain
  or static IP, behind nginx/Caddy for HTTPS.

Set the environment (see `.env.example`):

```bash
PORT=3000
PUBLIC_WS_URL=wss://<your-public-host>/relay
VALIDATE_TWILIO_SIGNATURE=true
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your_auth_token
TWILIO_PHONE_NUMBER=+14155550100   # the number you buy below
LLM_PROVIDER=local                 # or openai / anthropic with a key
```

Never commit real values — `.env` is git-ignored; only `.env.example` is
in the repo. With no Twilio credentials the server still runs and SMS is
logged instead of sent, but the real call needs the real credentials.

## 4. Buy a phone number and point it at the server

1. In Twilio Console → Phone Numbers → Buy a number (US number, voice
   capable; ~$1/month + usage — the promo credit covers it).
2. On the number, set **Voice webhook: `POST https://<your-public-host>/voice`**.
3. Call the number from your phone. You should hear: "Hello, thank you for
   calling Golden Dumpling House…" If you hear an error, check the server
   log — the most common cause is `PUBLIC_WS_URL` still pointing at
   localhost, or the server not being reachable from Twilio.
4. Book a table on the call, check the dashboard shows it, and check the
   SMS arrives.

## 5. Record the demo video

Follow [DEMO-SCRIPT.md](DEMO-SCRIPT.md) exactly — real phone call in the
first 10–15 seconds, booking + SMS + live dashboard, full-house path,
cancellation → waitlist text, Chinese call. Upload it to YouTube as
**public** (unlisted does not count) and keep it under 3 minutes.

## 6. Submit on Devpost (before 2027-01-25 17:00 PT)

1. Create a **public GitHub repo** with this project (MIT license is
   already in the repo root and must show on the repo page), and push.
2. On Devpost, submit with: the working agent (phone number to dial, or a
   link that triggers an outbound call), the write-up, the public GitHub
   URL, and the public YouTube demo URL.
3. Double-check the submission shows the license, the video is public and
   under 3:00, and the phone number actually rings the agent — call it
   once more after submitting.

## If something goes wrong

- **"Trial account cannot use Conversation Relay"** — the account is not
  upgraded yet, or the promo credit has not landed. Check Console → Billing.
- **Call connects but no agent voice** — check the server log for WebSocket
  errors; confirm `PUBLIC_WS_URL` is `wss://` and publicly reachable.
- **TwiML error on the call** — hit `POST /voice` with curl and read the
  XML; it must contain `<ConversationRelay`.
- **SMS not arriving** — check `data/sms-log.json` (mode `logged-only`
  means credentials were missing) and Twilio Console → Messaging logs.
