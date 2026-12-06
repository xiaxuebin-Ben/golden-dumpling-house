# Golden Dumpling House — Bilingual Phone Reservation Agent

**Twilio Voice AI Hackathon, Track 1 (Voice AI Agent) entry.**
A phone agent for a Chinese dumpling restaurant in San Francisco: callers book,
change, or cancel tables by talking, in English or Chinese. The agent checks
real availability, sends an SMS confirmation, keeps a live reservation board,
and calls back the waitlist when a table frees up.

> Designed by Ben. Implemented with Muse's assistance. All code in this
> repository was written by hand for this hackathon — no starter kit, no
> copied code. See [JUDGING.md](JUDGING.md) for how the entry maps to the
> five judging criteria, [ARCHITECTURE.md](ARCHITECTURE.md) for the design,
> [DEMO-SCRIPT.md](DEMO-SCRIPT.md) for the demo video plan, and
> [TWILIO-SETUP.md](TWILIO-SETUP.md) for the steps Ben still needs to do
> (Twilio account, number, real-call recording).

## What the agent does

- **Book a table** — party size, date, time, name, phone; one question at a
  time, read back and confirmed before booking. 8 tables (two 2-tops, four
  4-tops, two 6-tops); parties of 7–12 get two tables pushed together.
- **Full?** Offers the nearest open seatings, or joins the **waitlist** — and
  when a cancellation frees a matching table, the waitlist party is texted
  automatically.
- **Change / cancel** a reservation by phone number.
- **Answer questions** — hours, address, menu, vegetarian options.
- **SMS confirmation** after every booking (real SMS when Twilio credentials
  are set; otherwise logged to `data/sms-log.json` so rehearsals still show
  exactly what the caller would have received).
- **Bilingual** — English by default; when the caller speaks Chinese,
  Conversation Relay detects it (`transcriptionLanguage="multi"`) and the
  agent switches TTS/STT to `zh-CN` mid-call, and back again.
- **Live dashboard** — the reservation board updates while the call is in
  progress, so the demo can show a table appearing the moment it is booked.

## Quickstart (no keys needed)

```bash
npm install
npm start          # http://localhost:3000
```

Then open:

- **Dashboard** — http://localhost:3000/dashboard.html (live reservation board)
- **Browser demo** — http://localhost:3000/demo.html (talk to the same agent
  with your keyboard or microphone, no phone needed)

With no API key configured, the agent runs on the built-in **local brain**
(`server/src/llm/local.js`): a deterministic bilingual state machine that
uses the exact same reservation tools as the LLM path. It is the fallback
brain, and it is what the tests and the demo rehearsal use — the same
dialogue script always produces the same reservation book.

To use a real LLM instead, set `LLM_PROVIDER=openai` (needs `OPENAI_API_KEY`,
any OpenAI-compatible endpoint via `OPENAI_BASE_URL`) or
`LLM_PROVIDER=anthropic` (needs `ANTHROPIC_API_KEY`). The LLM path uses
function calling against the same tools; if the LLM call ever fails, the
agent falls back to the local brain mid-call rather than dropping the caller.

## Wiring it to a real phone number

See [TWILIO-SETUP.md](TWILIO-SETUP.md). In short: create a Twilio account,
apply for the $25 promo credit, buy a number, point its voice webhook at
`POST https://<your-server>/voice`, and set the environment variables in
[.env.example](.env.example). For a public server, set
`VALIDATE_TWILIO_SIGNATURE=true` (off by default for local development) and
serve the WebSocket over `wss://` (`PUBLIC_WS_URL`).

## Tests

```bash
npm test   # 41 tests, 0 failures — tools, scripted calls, mock-Relay calls, held-out cases
```

The suite includes 8 **held-out scenarios** (`tests/unseen.test.js`) written
to be run against the finished brain without tuning to them first: fuzzy
party size ("maybe five or six"), a full night rebooked to another day,
changing your mind mid-call, a mid-call interruption, a Chinese caller,
gibberish/silence, and an out-of-range party size. See
[ARCHITECTURE.md](ARCHITECTURE.md#testing) for the full list and the bugs
they caught.

## Project layout

```
server/src/
  index.js        HTTP + WebSocket entry point (/voice, /api/*, /relay)
  twiml.js        TwiML for /voice + Twilio signature validation
  relay.js        Conversation Relay WebSocket protocol
  agent.js        one session per call: brain/LLM, tools, SMS, language
  tools.js        reservation logic (availability, book/modify/cancel/waitlist)
  store.js        JSON-file reservation book + seed data
  sms.js          Twilio SMS (real send, or logged-only without credentials)
  llm/
    local.js      deterministic bilingual brain (no key needed)
    openai.js     OpenAI-compatible client (streaming + function calling)
    anthropic.js  Anthropic Messages client (streaming + tool use)
server/public/
  dashboard.html  live reservation board (polls /api/bookings)
  demo.html       browser demo (type or speak, same agent, no phone)
data/seed.json    seed bookings as day-offsets, so the demo always looks alive
tests/            tools.test.js, local-brain.test.js, relay.test.js, unseen.test.js
```

## House rules (the restaurant)

- Open daily 11:00–22:00, seatings every 30 minutes, last seating 20:30.
- A party holds a table for 90 minutes.
- Parties over 12 must call the restaurant to arrange the private room.

## License

MIT — see [LICENSE](LICENSE).
