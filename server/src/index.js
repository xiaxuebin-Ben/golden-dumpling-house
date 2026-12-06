'use strict';

/**
 * index.js — HTTP + WebSocket entry point.
 *
 * HTTP routes:
 *   POST /voice            Twilio webhook -> TwiML with <ConversationRelay>
 *   GET  /health           liveness check (also used by the tests)
 *   GET  /api/bookings     live reservation book (dashboard polls this)
 *   GET  /api/calls        call log with transcripts
 *   GET  /api/sms-log      SMS record (real sends or logged-only)
 *   POST /api/demo         browser demo: { sessionId, text, lang } -> agent reply
 *   GET  /                 the dashboard
 *   GET  /dashboard.html   live reservation board
 *   GET  /demo.html        try the agent in the browser, no phone needed
 *
 * WebSocket:
 *   /relay                 Twilio Conversation Relay
 *
 * Env:
 *   PORT (default 3000), PUBLIC_WS_URL (wss:// host for the TwiML),
 *   VALIDATE_TWILIO_SIGNATURE (default false for local dev; true in prod),
 *   LLM_PROVIDER (local | openai | anthropic), DATA_DIR (default ./data).
 */

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const { WebSocketServer } = require('ws');

const { BookingStore } = require('./store');
const { AgentSession } = require('./agent');
const { attachRelay } = require('./relay');
const { buildVoiceTwiml, validateTwilioSignature } = require('./twiml');
const { SmsSender } = require('./sms');

const PORT = parseInt(process.env.PORT || '3000', 10);
const DEFAULT_DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data');
const VALIDATE_SIGNATURE = process.env.VALIDATE_TWILIO_SIGNATURE === 'true';

function loadCalls(callsFile) {
  try {
    if (fs.existsSync(callsFile)) return JSON.parse(fs.readFileSync(callsFile, 'utf8'));
  } catch {
    // fall through
  }
  return [];
}

function saveCalls(callsFile, calls) {
  try {
    fs.mkdirSync(path.dirname(callsFile), { recursive: true });
    fs.writeFileSync(callsFile, JSON.stringify(calls, null, 2) + '\n');
  } catch (err) {
    console.error('[server] could not save call log:', err.message);
  }
}

function createServer(opts = {}) {
  const dataDir = opts.dataDir || DEFAULT_DATA_DIR;
  const callsFile = path.join(dataDir, 'calls.json');
  const store = opts.store || new BookingStore(path.join(dataDir, 'bookings.json'));
  const sms = opts.sms || new SmsSender({ logPath: path.join(dataDir, 'sms-log.json') });
  const calls = loadCalls(callsFile);
  const demoSessions = new Map();

  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(express.json());
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.get('/health', (_req, res) => res.json({ ok: true, bookings: store.activeBookings().length }));

  app.post('/voice', (req, res) => {
    if (VALIDATE_SIGNATURE) {
      const signature = req.headers['x-twilio-signature'] || '';
      const url = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
      if (!validateTwilioSignature(process.env.TWILIO_AUTH_TOKEN || '', url, req.body, signature)) {
        console.warn('[voice] rejected request with bad Twilio signature');
        return res.status(403).send('Forbidden');
      }
    }
    const host = req.get('host');
    const wsUrl = process.env.PUBLIC_WS_URL || `wss://${host}/relay`;
    res.type('text/xml').send(buildVoiceTwiml({ wsUrl }));
  });

  app.get('/api/bookings', (_req, res) => {
    res.json({
      referenceDate: store.today(),
      bookings: store.allBookings(),
      waitlist: store.activeWaitlist(),
    });
  });

  app.get('/api/calls', (_req, res) => res.json(calls));

  app.get('/api/sms-log', (_req, res) => res.json(sms.sent));

  // Browser demo: same agent, no phone. Keeps one session per sessionId.
  app.post('/api/demo', async (req, res) => {
    const { sessionId, text, lang } = req.body || {};
    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'text is required' });
    }
    let session = demoSessions.get(sessionId || 'default');
    if (!session) {
      session = new AgentSession({ store, sms });
      demoSessions.set(sessionId || 'default', session);
    }
    const result = await session.handleUtterance(text, lang);
    res.json({ reply: result.reply, language: result.language, outcome: session.outcome });
  });

  app.get('/', (_req, res) => res.redirect('/dashboard.html'));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/relay' });
  attachRelay(wss, {
    streamDelayMs: parseInt(process.env.RELAY_STREAM_DELAY_MS || '25', 10),
    createAgent: () => new AgentSession({ store, sms }),
    onCallEnd: (agent) => {
      const summary = agent.summary();
      summary.endedAt = new Date().toISOString();
      calls.unshift(summary);
      if (calls.length > 50) calls.length = 50;
      saveCalls(callsFile, calls);
      console.log(`[server] call ended: ${summary.outcome} (${summary.turns} turns, ${summary.language})`);
    },
  });

  return { app, server, store, sms, calls };
}

if (require.main === module) {
  const { server } = createServer();
  server.listen(PORT, () => {
    console.log(`Golden Dumpling House voice agent listening on http://localhost:${PORT}`);
    console.log(`  TwiML webhook : POST http://localhost:${PORT}/voice`);
    console.log(`  Relay socket  : ws://localhost:${PORT}/relay`);
    console.log(`  Dashboard     : http://localhost:${PORT}/dashboard.html`);
    console.log(`  Browser demo  : http://localhost:${PORT}/demo.html`);
    console.log(`  LLM provider  : ${process.env.LLM_PROVIDER || 'local'} (set LLM_PROVIDER=openai|anthropic with a key to switch)`);
    if (VALIDATE_SIGNATURE) console.log('  Twilio signature validation: ON');
  });
}

module.exports = { createServer };
