# Demo video script — Golden Dumpling House voice agent

**Target length: 2 minutes 30 seconds (limit: 3:00). Public YouTube video.**
**Rule: the first 10–15 seconds must show a real phone call.** This script is
written for a real call on the Twilio number. The mock-Relay rehearsal
(`tests/relay.test.js`, `/demo.html`) is for practice only — it must never be
presented as a real call. Re-record the whole video once the Twilio number
is live (see [TWILIO-SETUP.md](TWILIO-SETUP.md)).

**Setup before recording:** start the server, open the dashboard
(`http://localhost:3000/dashboard.html`) on screen, set the dashboard date
to *tomorrow* and time to 19:00. The seed data makes tomorrow 19:00 almost
full (6 of 8 tables taken) — that is what makes Scene 2 work. Have two
phones ready: one to dial from, one to receive the SMS.

> Dates below are written as [Tomorrow] / [Day after] — fill in the real
> dates on recording day. Agent lines are quoted from the tested flows; the
> exact date/time words will follow the recording day.

## Scene 0 — Title (0:00–0:05)

- **Visual:** title card: "Golden Dumpling House — a phone agent that books
  tables. Built on Twilio Conversation Relay." Restaurant photo / dumpling
  emoji background.
- **Audio:** none (or soft music).

## Scene 1 — The real call: book a table (0:05–0:55)

- **0:05–0:12 — Visual:** close-up of a phone dialing the Twilio number.
  The call connects; speakerphone on. **This is the real call — it must be
  in the first 15 seconds.**
- **0:12 — Agent (real audio):** "Hello, thank you for calling Golden
  Dumpling House. Would you like to book a table, or can I help with
  something else?"
- **0:16 — Caller:** "Hi, I'd like to book a table for four tomorrow at
  7pm."
- **0:20 — Agent:** "Lovely. I have a table for 4 on [Tomorrow] at 7 PM.
  May I have your name for the reservation?"
- **0:26 — Caller:** "Ben."
- **0:28 — Agent:** "Thanks, Ben. And a phone number where we can text your
  confirmation?"
- **0:33 — Caller:** "415 555 0132."
- **0:36 — Agent:** "Just to confirm: a table for 4 on [Tomorrow] at 7 PM,
  under the name Ben. Shall I book it?"
- **0:42 — Caller:** "Yes, please."
- **0:44 — Agent:** "All booked! Reservation R-1009 is confirmed for 4
  people on [Tomorrow] at 7 PM. I have texted the confirmation to
  4155550132. We look forward to seeing you at Golden Dumpling House!"
- **0:50–0:55 — Visual:** split screen — the SMS arriving on the second
  phone ("Golden Dumpling House: your table for 4 is confirmed…") AND the
  dashboard, where a new row (R-1009, Ben, 4, [Tomorrow] 7 PM, T6) appears
  live and the table grid flips T6 to "Booked".

## Scene 2 — Full house: nearest slot + waitlist (0:55–1:35)

- **0:55 — Caller (second call, same number):** "Hi, I need a table for
  six tomorrow at 7pm."
- **1:00 — Agent:** "I'm sorry, we're fully booked at 7 PM on [Tomorrow].
  The closest open times are [Tomorrow] 8 PM, [Day after] 11 AM… Would any
  of those work, or shall I put you on the waitlist?"
- **1:10 — Caller:** "The first one, please."
- **1:12 — Agent:** "Lovely. I have a table for 6 on [Tomorrow] at 8 PM.
  May I have your name for the reservation?"
- **1:18 — Caller:** "Ana, 415 555 0144." *(name + phone in one breath —
  show the caption)*
- **1:22 — Agent:** confirms, caller says yes, booking confirmed.
- **1:28–1:35 — Visual:** dashboard — the 6-top table flips to booked at
  8 PM. Caption: "Full? It offers the nearest open time — or the waitlist."

## Scene 3 — Cancel frees a table, waitlist gets the text (1:35–2:00)

- **1:35 — Caller (third call):** "I need to cancel my reservation."
- **1:39 — Agent:** "Sure. What phone number did you book with?"
- **1:42 — Caller:** gives the number of the 6-top booking from Scene 2's
  seed (or the Scene 1 booking — pick whichever frees a waitlist match;
  rehearse with the seeded 6-top, phone 415 555 0103).
- **1:46 — Agent:** reads the booking back, asks to confirm; caller says
  "Yes, cancel it."
- **1:52 — Agent:** "Cancelled. … We hope to see you another time!"
- **1:55–2:00 — Visual:** the waitlist phone receives the text: "Good news
  — a table for 6 opened up on [Tomorrow] at 7 PM…" Caption: "A
  cancellation automatically texts the waitlist. No staff needed."

## Scene 4 — The same number, in Chinese (2:00–2:20)

- **2:00 — Caller (fourth call, in Chinese):** "你好，我想订明晚七点四位。"
- **2:05 — Agent (in Chinese, zh-CN voice):** "好的，[明天]晚上7点，4 位的
  桌子有了。请问贵姓，怎么称呼？"
- **2:10 — Caller:** "我叫小明，13812345678。"
- **2:14 — Agent:** confirms in Chinese; caller says "好的。"
- **2:17 — Agent:** "订好了！预订号 R-1011，[明天]晚上7点，4 位，已确认。
  确认短信已发到 13812345678。期待您的光临！"
- **2:20 — Caption:** "One number. English or Chinese — the agent follows
  the caller."

## Scene 5 — Close (2:20–2:30)

- **Visual:** dashboard full board + GitHub repo on screen.
- **Voiceover / caption:** "Golden Dumpling House. A bilingual phone agent
  on Twilio Conversation Relay. Books tables, handles the waitlist, texts
  confirmations. Open source — link below."
- **End card:** GitHub URL, Twilio Voice AI Hackathon — Track 1.

## Recording checklist

- [ ] Twilio number live, webhook pointing at the public server
  ([TWILIO-SETUP.md](TWILIO-SETUP.md)).
- [ ] Fresh `data/bookings.json` (delete it so the seed loads cleanly) and
  fresh `data/sms-log.json`.
- [ ] Dashboard open on the recording screen, date = tomorrow, time 19:00.
- [ ] Two phones: one to dial, one to show the SMS arriving.
- [ ] Record the calls on speakerphone — the agent's real voice must be
  audible; do not dub it later.
- [ ] Keep every scene in one continuous take where possible; if a call
  drops, re-record that scene, never splice in the browser demo.
