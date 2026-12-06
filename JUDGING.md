# How this entry maps to the judging criteria

The hackathon scores five criteria at 20% each, after a Stage 1 pass/fail
gate (on-theme + genuinely uses a Twilio API). This file maps each criterion
to the concrete implementation, so a judge can verify it without guessing.

## Stage 1 gate

- **On-theme (voice AI agent):** the whole product is a phone agent. A
  caller dials a number and talks; there is no chat UI pretending to be a
  call. The browser demo exists only so judges can try the agent without
  dialing.
- **Genuinely uses Twilio:** Conversation Relay (`<Connect>
  <ConversationRelay>`, `transcriptionLanguage="multi"`, `dtmfDetection`,
  `interruptible`, `turnDetection`) carries the call; the WebSocket protocol
  in `server/src/relay.js` implements the documented message types
  (`setup` / `prompt` / `dtmf` / `interrupt` / `info` / `error` inbound;
  `text` / `language` / `end` outbound). Twilio REST sends the SMS
  confirmations (`server/src/sms.js`). The TwiML webhook validates
  `X-Twilio-Signature` when enabled.

## 1. Technological Implementation (20%)

- Real-time bidirectional voice: Twilio Conversation Relay over WebSocket,
  streamed `text` tokens (word by word, `last=true` on the final token) so
  the agent starts speaking before the full reply is generated; `interrupt`
  aborts the in-flight LLM stream so the agent stops the moment the caller
  talks over it.
- Tool use, not chat: the agent books, modifies, cancels, checks
  availability, and manages the waitlist through typed tools
  (`server/src/tools.js`) with real validation — 90-minute seatings,
  30-minute grid, table-fit rules, parties of 7–12 across two tables,
  no double-booking. The LLM path uses function calling (OpenAI) / tool use
  (Anthropic) against those same tools.
- Two LLM providers plus a deterministic local brain, with automatic
  fallback to the local brain if an LLM call fails mid-call.
- Language switching is a protocol-level feature: a `language` message
  retunes TTS and STT to `zh-CN` (and back to `en-US`) mid-call.
- DTMF: pressing 1 confirms a booking.
- Tests: 41 tests, 0 failures, including mock-Relay clients speaking the
  real WebSocket protocol (`tests/relay.test.js`).

## 2. Design (20%)

- One question at a time. The agent never dumps a form on the caller; it
  collects party size → date → time → name → phone, reads the booking back,
  and only then books. Every reply is 1–3 sentences, written to be heard,
  not read.
- Availability is checked *before* asking for contact details — the caller
  is never asked for a phone number for a table that does not exist.
- Full-house path is a first-class flow, not an error: nearest open times
  are offered, the caller can pick one, suggest another day, or join the
  waitlist.
- The live dashboard is designed for the demo: a judge watching it sees the
  table appear the moment the booking is confirmed, and the waitlist clear
  when a cancellation frees a table.
- Bilingual by design, not by translation file: the Chinese flow uses
  natural phrasing ("请问贵姓，怎么称呼？") and Chinese date/time parsing
  ("明晚七点", "后天中午十二点半", "两位").

## 3. Potential Impact (20%)

- A real, common small-business pain: restaurants lose bookings to missed
  calls and no-shows. This agent answers every call, books correctly,
  texts a confirmation, and re-fills cancellations from the waitlist
  automatically — measurable in booked tables, not demo applause.
- Works with zero LLM cost (local brain) or with any OpenAI-compatible
  model, and on Twilio's free trial, so a small restaurant can actually run
  it.
- The pattern generalizes: any appointment business (clinic, salon, repair
  shop) can swap the tools and the script and keep the relay/agent/scaffold.

## 4. Innovation / Idea (20%)

- **Bilingual mid-call switching on a real phone line.** Most voice agents
  pick one language per call; this one follows the caller — an English
  speaker and a Chinese speaker can use the same number, and a caller who
  switches languages mid-call is followed, not lost.
- **Waitlist that closes the loop.** Joining a waitlist is easy; what is
  rare is the automatic callback: a cancellation triggers an SMS to the
  first matching waitlist party without any staff action.
- **Deterministic local brain as a first-class citizen.** The project runs,
  demos, and tests with zero API keys, and the same dialogue script always
  produces the same reservation book — which is what makes the scripted
  tests meaningful rather than decorative.

## 5. Presentation (20%)

- Demo video script: [DEMO-SCRIPT.md](DEMO-SCRIPT.md) — a real phone call
  in the first 10–15 seconds, a booking, an SMS confirmation on screen, and
  the dashboard updating live; Chinese call as the closing beat.
- README + architecture + setup docs written for a judge who has never seen
  the project: run it with no keys (`npm install && npm start`), try it in
  the browser, read the tests.
- Honest scope note: the submitted video must be re-recorded over a real
  phone call once the Twilio number is wired up (see
  [TWILIO-SETUP.md](TWILIO-SETUP.md)); the mock-Relay rehearsal is for
  practice only and is never presented as a real call.
