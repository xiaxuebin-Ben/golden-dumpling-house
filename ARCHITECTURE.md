# Architecture

## Call flow

```
Caller ──phone──▶ Twilio number ──POST /voice──▶ server
                                        │  TwiML: <Connect><ConversationRelay>
                                        ▼
Caller ◀── audio ── Twilio ◀── wss://…/relay ──▶ relay.js
                                          │  setup / prompt(last) / dtmf /
                                          │  interrupt / info / error
                                          ▼
                                     agent.js (one AgentSession per call)
                                          │
                    ┌─────────────────────┼─────────────────────┐
                    ▼                     ▼                     ▼
              local brain          OpenAI client        Anthropic client
              (llm/local.js)       (llm/openai.js)      (llm/anthropic.js)
                    │                     │                     │
                    └──────────┬──────────┴──────────┬──────────┘
                               ▼                     ▼
                          tools.js              sms.js
                     (availability, book,   (Twilio REST SMS,
                      modify, cancel,        or logged-only)
                      waitlist)
                               │
                               ▼
                          store.js → data/bookings.json
                               │
                               ▼
                     dashboard.html (polls /api/bookings)
```

## Components

### `server/src/index.js` — entry point
Express + `ws` on one HTTP server. Routes: `POST /voice` (TwiML),
`GET /health`, `GET /api/bookings`, `GET /api/calls`, `GET /api/sms-log`,
`POST /api/demo` (browser demo, one `AgentSession` per `sessionId`),
static `server/public`. WebSocket server on `/relay`. The call log is
persisted to `data/calls.json` (last 50 calls) so the dashboard can show
recent calls.

### `server/src/twiml.js` — TwiML + signature validation
Builds the `<ConversationRelay>` verb: Google Neural2 voice, `language`
`en-US`, `transcriptionLanguage="multi"` (per-utterance language detection),
Google transcription, DTMF detection, interruptible, turn detection, and a
welcome greeting. `validateTwilioSignature` implements Twilio's documented
HMAC-SHA1 check; it is behind the `VALIDATE_TWILIO_SIGNATURE` switch (off
for local dev, on in production).

### `server/src/relay.js` — Conversation Relay protocol
One `RelaySession` per WebSocket connection. Rules that matter:

- Only `prompt` messages with `last=true` are answered. Partial transcripts
  (`last=false`) are ignored, so the agent never talks over the caller.
- Replies are streamed as `text` tokens (word by word, small delay) with
  `last=true` on the final token, so Twilio starts speaking early.
- On `interrupt`, the in-flight LLM stream is aborted via `AbortController`.
- On `dtmf`, digit `1` confirms a pending booking.
- On language change, a `language` message (TTS + transcription language,
  voice) is sent *before* the reply tokens.

### `server/src/agent.js` — dialogue manager
`AgentSession` owns one call: transcript, language, outcome, and the
provider. Provider selection (`LLM_PROVIDER`): `openai` → OpenAI-compatible
chat completions with function calling; `anthropic` → Claude Messages API
with tool use; `local` (default) → the deterministic brain. If the requested
provider has no key, or an LLM call fails mid-call, the agent falls back to
the local brain instead of dropping the caller. Tool results are the single
source of truth: the LLM never invents availability, and SMS is sent from
`runTool` right after a successful booking/cancellation, so the text and the
book can never disagree.

### `server/src/llm/local.js` — deterministic bilingual brain
A state machine, no network, no randomness — the same script always yields
the same reservation book. Modes: `booking`, `modifying`, `cancelling`,
`waitlisting`, `idle`. It parses party size (digits, number words, Chinese
numerals including 两/十二, "five or six", "4 of us"), dates (today,
tomorrow, 后天, weekday names, "December 20", "12月20日"), times ("7pm",
"7:30", "half past seven", "晚上七点半", "noon", bare "7" = 7 PM in a
restaurant), names ("my name is…", "我叫…", bare "Ben", "Ben, 415…"),
and phone numbers (digit runs, spoken digit words). It asks one question at
a time, checks availability *before* asking for contact details, offers the
nearest slots or the waitlist when full, and handles yes/no confirmation,
changing your mind mid-call, side questions (hours/address/menu) without
losing the flow, gibberish, and silence.

### `server/src/tools.js` — reservation logic
Pure functions over the store. House rules: 8 tables, 11:00–22:00,
30-minute grid, last seating 20:30, 90-minute seatings, smallest fitting
table wins, parties of 7–12 get a 6-top plus the smallest table covering the
rest, over 12 is refused with a pointer to the private room.
`findNearestSlots` scans the same day from the requested time, then up to
7 days out. `firstMatchingWaitlistEntry` finds the first waiting party a
freed table fits.

### `server/src/store.js` — JSON reservation book
`BookingStore` persists `data/bookings.json`. Seed data
(`data/seed.json`) is expressed as *day offsets* from a reference date, so
the demo always has realistic bookings: tomorrow 19:00 is almost full (6 of
8 tables), which is exactly the full-house demo path. Reservation IDs are
sequential (`R-1001`, …); waitlist IDs are `W-1`, … — deterministic, so
tests can assert on them. A reference date can be pinned (tests use Friday
2026-12-18).

### `server/src/sms.js` — SMS
With `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_PHONE_NUMBER`
set, sends a real SMS via Twilio REST. Without them, the message is written
to `data/sms-log.json` and the console ("logged-only") — rehearsals and
tests still show exactly what the caller would have received. Sends never
throw: a failed send is recorded, never fatal to the call.

## Testing

```bash
npm test   # 41 tests, 0 failures, ~9s
```

| File | What it covers |
|---|---|
| `tests/tools.test.js` (14) | Slot grid, availability incl. 90-minute overlap, two-table parties, double-booking, validation, modify/cancel, waitlist handoff, determinism |
| `tests/local-brain.test.js` (13) | Scripted calls: happy path, one-shot booking, info questions, full → pick a slot, full → waitlist, modify, cancel (+waitlist SMS), unknown phone, Chinese booking, gibberish/silence recovery, change of mind, declined confirmation, name+phone in one breath |
| `tests/relay.test.js` (6) | Mock Twilio clients over the real WebSocket: full booking call, Chinese language-switch message ordering, interrupt, DTMF confirm, partial prompts ignored, `/voice` TwiML + `/health` + `/api/demo` |
| `tests/unseen.test.js` (8) | Held-out cases, written to be run against the finished brain: fuzzy party size, full night rebooked to another day, booking → cancel mid-call, mid-call side question, Chinese lunch booking, gibberish/silence, party of 25, determinism |

Bugs the held-out cases caught (fixed, with regression tests): Chinese
measure-word parsing (`两位` — the regex class was missing 两, and `\b`
never matches after a CJK character), "Sunday at 7" bare-hour parsing,
a bare date ("how about Sunday?") wrongly picking that day's first offered
slot instead of keeping the requested time, and "Ben, 415…" (name + phone
in one breath) stalling the name question. The full-slot test also caught a
wrong expectation of mine: at 20:00 a 6-top *is* free (T8's 18:30 seating
ends at 20:00) — the code was right, the test was wrong.

## Decisions and trade-offs

- **Express + `ws`, no framework magic** — matches Twilio's official
  quickstart shape and keeps the whole server readable in one sitting.
- **No Twilio helper library** — TwiML is a string template and SMS is a
  `fetch` call; signature validation is ~10 lines of `crypto`. Fewer
  dependencies, nothing to version-drift.
- **JSON file, not a database** — the reservation book is small, human
  readable (a judge can open it), and trivially reset for a demo.
- **Local brain is a fallback, not a demo prop** — it runs the same tools,
  so a no-key run exercises the real booking logic end to end.
- **No cloud accounts required** — the only external service is Twilio
  itself (and an optional LLM provider).
