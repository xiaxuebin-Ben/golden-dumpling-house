'use strict';

/**
 * Mock-Relay tests: a fake Twilio Conversation Relay client speaks the real
 * WebSocket protocol to the real server and runs scripted calls end to end.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { BookingStore } = require('../server/src/store');
const { SmsSender } = require('../server/src/sms');
const { createServer } = require('../server/src/index');
const { tmpDir } = require('./helpers');
const path = require('node:path');

function startTestServer() {
  const dir = tmpDir();
  const store = new BookingStore(path.join(dir, 'bookings.json'), { referenceDate: '2026-12-18' });
  const sms = new SmsSender({ logPath: path.join(dir, 'sms-log.json') });
  const { server } = createServer({ store, sms, dataDir: dir });
  return new Promise((resolve) => {
    server.listen(0, () => {
      const port = server.address().port;
      resolve({ server, store, sms, port, dir });
    });
  });
}

/** Minimal Conversation Relay client. */
class MockRelayClient {
  constructor(port) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/relay`);
    this.received = []; // parsed server messages in order
    this.waiters = [];
    this.ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      this.received.push(msg);
      for (const w of this.waiters) w(msg);
    });
  }

  ready() {
    return new Promise((resolve) => this.ws.on('open', resolve));
  }

  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  /** Resolve with the next server message matching `pred`. */
  waitFor(pred, timeoutMs = 5000) {
    const found = this.received.find(pred);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for relay message')), timeoutMs);
      const waiter = (msg) => {
        if (pred(msg)) {
          clearTimeout(timer);
          this.waiters = this.waiters.filter((w) => w !== waiter);
          resolve(msg);
        }
      };
      this.waiters.push(waiter);
    });
  }

  /** Collect streamed `text` tokens until last=true; return joined text. */
  async collectReply() {
    let text = '';
    for (;;) {
      const msg = await this.waitFor(
        (m) => m.type === 'text' && m.last === true && !m._consumed,
        5000
      );
      // Join all text tokens received so far that belong to this turn.
      const idx = this.received.indexOf(msg);
      // Walk back to the previous last=true boundary.
      let start = idx;
      while (start > 0 && !(this.received[start - 1].type === 'text' && this.received[start - 1].last === true)) {
        start--;
      }
      text = this.received
        .slice(start, idx + 1)
        .filter((m) => m.type === 'text')
        .map((m) => m.token)
        .join('');
      msg._consumed = true;
      return text;
    }
  }

  /** Say one caller line and wait for the full agent reply. */
  async say(text, lang = 'en-US') {
    this.send({ type: 'prompt', voicePrompt: text, lang, last: true });
    return this.collectReply();
  }

  close() {
    this.ws.close();
  }
}

test('relay: full booking call over the real WebSocket protocol', async () => {
  const { server, store, port } = await startTestServer();
  try {
    const client = new MockRelayClient(port);
    await client.ready();
    client.send({
      type: 'setup',
      sessionId: 'test-session-1',
      callSid: 'CA111',
      from: '+14155550132',
      to: '+14155550100',
      direction: 'inbound',
      callType: 'PSTN',
    });
    const greeting = await client.collectReply();
    assert.match(greeting, /Golden Dumpling House/);

    const r1 = await client.say('I would like to book a table for four tomorrow at 7pm');
    assert.match(r1, /your name/i);
    const r2 = await client.say('My name is Ben');
    assert.match(r2, /phone number/i);
    const r3 = await client.say('415 555 0132');
    assert.match(r3, /confirm/i);
    const r4 = await client.say('Yes, book it');
    assert.match(r4, /All booked! Reservation R-1009/);

    assert.equal(store.findById('R-1009').partySize, 4);
    assert.equal(store.findById('R-1009').time, '19:00');
    client.close();
  } finally {
    server.close();
  }
});

test('relay: language switch — Chinese caller gets a `language` message first', async () => {
  const { server, store, port } = await startTestServer();
  try {
    const client = new MockRelayClient(port);
    await client.ready();
    client.send({
      type: 'setup', sessionId: 'test-session-2', callSid: 'CA222',
      from: '+8613812345678', to: '+14155550100', direction: 'inbound',
    });
    await client.collectReply(); // greeting
    const before = client.received.length;
    client.send({ type: 'prompt', voicePrompt: '你好，我想订明晚七点四位', lang: 'zh-CN', last: true });
    const langMsg = await client.waitFor((m) => m.type === 'language' && m.ttsLanguage === 'zh-CN');
    assert.equal(langMsg.transcriptionLanguage, 'zh-CN');
    // The language message must precede the Chinese text reply.
    const langIdx = client.received.indexOf(langMsg);
    const firstTextAfter = client.received.slice(langIdx).find((m) => m.type === 'text');
    assert.ok(firstTextAfter, 'expected a text reply after the language switch');
    const reply = await client.collectReply();
    assert.match(reply, /贵姓/);
    assert.ok(client.received.indexOf(langMsg) < before + 10);
    client.close();
  } finally {
    server.close();
  }
});

test('relay: interrupt is accepted and the call continues', async () => {
  const { server, port } = await startTestServer();
  try {
    const client = new MockRelayClient(port);
    await client.ready();
    client.send({
      type: 'setup', sessionId: 'test-session-3', callSid: 'CA333',
      from: '+14155550132', to: '+14155550100', direction: 'inbound',
    });
    await client.collectReply();
    // Caller starts talking while the agent would be speaking.
    client.send({ type: 'interrupt', utteranceUntilInterrupt: 'Wait, actually', durationUntilInterruptMs: 800 });
    const r = await client.say('What time do you close?');
    assert.match(r, /10 at night|10:00 PM/i);
    client.close();
  } finally {
    server.close();
  }
});

test('relay: DTMF 1 confirms a booking', async () => {
  const { server, store, port } = await startTestServer();
  try {
    const client = new MockRelayClient(port);
    await client.ready();
    client.send({
      type: 'setup', sessionId: 'test-session-4', callSid: 'CA444',
      from: '+14155550132', to: '+14155550100', direction: 'inbound',
    });
    await client.collectReply();
    await client.say('Book a table for 2 on Sunday at 7pm');
    await client.say('Ben');
    const confirm = await client.say('4155550132');
    assert.match(confirm, /confirm/i);
    client.send({ type: 'dtmf', digit: '1' });
    const booked = await client.collectReply();
    assert.match(booked, /All booked!/);
    assert.equal(store.findById('R-1009').partySize, 2);
    client.close();
  } finally {
    server.close();
  }
});

test('relay: partial prompts (last=false) are ignored', async () => {
  const { server, port } = await startTestServer();
  try {
    const client = new MockRelayClient(port);
    await client.ready();
    client.send({
      type: 'setup', sessionId: 'test-session-5', callSid: 'CA555',
      from: '+14155550132', to: '+14155550100', direction: 'inbound',
    });
    await client.collectReply();
    const countBefore = client.received.filter((m) => m.type === 'text').length;
    client.send({ type: 'prompt', voicePrompt: 'I would like to', lang: 'en-US', last: false });
    await new Promise((r) => setTimeout(r, 300));
    const countAfter = client.received.filter((m) => m.type === 'text').length;
    assert.equal(countAfter, countBefore, 'partial prompt must not produce a reply');
    client.close();
  } finally {
    server.close();
  }
});

test('http: /voice returns TwiML with ConversationRelay; /health and /api/demo work', async () => {
  const { server, store, port } = await startTestServer();
  try {
    const base = `http://127.0.0.1:${port}`;
    const voice = await fetch(`${base}/voice`, { method: 'POST' });
    const twiml = await voice.text();
    assert.match(twiml, /<ConversationRelay/);
    assert.match(twiml, /transcriptionLanguage="multi"/);
    assert.match(twiml, /wss?:\/\/[^/]+\/relay/);

    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.ok, true);

    const demo = await (await fetch(`${base}/api/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'http-test', text: 'Book a table for 2 on Sunday at 7pm' }),
    })).json();
    assert.match(demo.reply, /your name/i);

    const bookings = await (await fetch(`${base}/api/bookings`)).json();
    assert.equal(bookings.bookings.length, store.allBookings().length);
  } finally {
    server.close();
  }
});
