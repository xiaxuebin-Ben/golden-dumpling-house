'use strict';

/**
 * relay.js — Twilio Conversation Relay WebSocket protocol.
 *
 * Twilio -> us: setup, prompt (last=true means the turn is complete),
 *   dtmf, interrupt, info, error.
 * Us -> Twilio: text (token by token, last=true on the final token),
 *   language (switch TTS/STT mid-call), play, sendDigits, end.
 *
 * Docs: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
 *
 * Only prompts with last=true are answered — answering partial transcripts
 * would make the agent talk over the caller. On `interrupt` we abort the
 * in-flight LLM stream so the agent stops speaking immediately.
 */

const TTS_VOICE = {
  en: { ttsLanguage: 'en-US', voice: 'Google.en-US-Neural2-F' },
  zh: { ttsLanguage: 'zh-CN', voice: 'Google.zh-CN-Neural2-A' },
};

function languageMessage(lang) {
  const voice = TTS_VOICE[lang] || TTS_VOICE.en;
  return {
    type: 'language',
    ttsLanguage: voice.ttsLanguage,
    transcriptionLanguage: voice.ttsLanguage,
    ttsProvider: 'google',
    voice: voice.voice,
    transcriptionProvider: 'google',
  };
}

class RelaySession {
  constructor(ws, { createAgent, onCallEnd, streamDelayMs = 25 }) {
    this.ws = ws;
    this.createAgent = createAgent;
    this.onCallEnd = onCallEnd || (() => {});
    this.streamDelayMs = streamDelayMs;
    this.agent = null;
    this.setup = null;
    this.ended = false;
    this.speaking = false;
    this.sendQueue = Promise.resolve();
    ws.on('message', (data) => this.onMessage(data).catch((err) => console.error('[relay]', err.message)));
    ws.on('close', () => this.end());
    ws.on('error', (err) => console.error('[relay] ws error:', err.message));
  }

  send(obj) {
    if (this.ws.readyState !== 1) return;
    this.ws.send(JSON.stringify(obj));
  }

  /** Queue text sends so streamed tokens never overtake each other. */
  sendTextTokens(text, lang) {
    // Split into word-ish tokens; stream them with a small gap so Twilio
    // starts speaking before the whole reply is ready (lower latency).
    const tokens = text.match(/\S+\s*/g) || [];
    this.sendQueue = this.sendQueue.then(async () => {
      for (let i = 0; i < tokens.length; i++) {
        if (this.ended) return;
        const last = i === tokens.length - 1;
        this.send({ type: 'text', token: tokens[i], last });
        if (!last && this.streamDelayMs > 0) {
          await new Promise((r) => setTimeout(r, this.streamDelayMs));
        }
      }
      if (tokens.length === 0) {
        this.send({ type: 'text', token: '', last: true });
      }
    });
    return this.sendQueue;
  }

  async onMessage(data) {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      console.error('[relay] non-JSON message ignored');
      return;
    }
    switch (msg.type) {
      case 'setup': {
        this.setup = msg;
        this.agent = this.createAgent(msg);
        this.agent.caller = { from: msg.from, to: msg.to, callSid: msg.callSid };
        console.log(`[relay] call ${msg.callSid} from ${msg.from} (${msg.direction || 'inbound'})`);
        // Greet first; the caller usually answers the greeting.
        await this.sendTextTokens(this.agent.greeting(), 'en');
        break;
      }
      case 'prompt': {
        if (!msg.last || !this.agent) break;
        const text = (msg.voicePrompt || '').trim();
        if (!text) break; // silence / noise-only turn
        console.log(`[relay] caller (${msg.lang || '?'}): ${text}`);
        let streamed = false;
        const result = await this.agent.handleUtterance(text, msg.lang, {
          onToken: (token) => {
            streamed = true;
            this.send({ type: 'text', token, last: false });
          },
          onLanguageChange: (lang) => this.send(languageMessage(lang)),
        });
        if (streamed) {
          // Close the streamed turn.
          this.send({ type: 'text', token: '', last: true });
        } else {
          if (result.languageChanged) {
            this.send(languageMessage(result.language));
          }
          if (result.reply) {
            await this.sendTextTokens(result.reply, result.language);
          }
        }
        if (result.endCall) {
          this.send({ type: 'end', handoffData: JSON.stringify({ reason: 'caller said goodbye' }) });
        }
        break;
      }
      case 'dtmf': {
        if (!this.agent) break;
        console.log(`[relay] dtmf: ${msg.digit}`);
        const result = await this.agent.handleDtmf(msg.digit);
        if (result && result.reply) {
          if (result.languageChanged) this.send(languageMessage(result.language));
          await this.sendTextTokens(result.reply, result.language);
        }
        break;
      }
      case 'interrupt': {
        // The caller started talking over the agent — stop generating.
        console.log(`[relay] interrupt after "${(msg.utteranceUntilInterrupt || '').slice(0, 60)}"`);
        if (this.agent) this.agent.cancel();
        break;
      }
      case 'info':
        console.log('[relay] info:', JSON.stringify(msg).slice(0, 200));
        break;
      case 'error':
        console.error('[relay] error from Twilio:', JSON.stringify(msg).slice(0, 300));
        break;
      default:
        console.log('[relay] unknown message type:', msg.type);
        break;
    }
  }

  end() {
    if (this.ended) return;
    this.ended = true;
    if (this.agent) {
      this.onCallEnd(this.agent);
    }
  }
}

/** Attach the relay to a `ws` WebSocketServer (path /relay). */
function attachRelay(wss, { createAgent, onCallEnd, streamDelayMs }) {
  wss.on('connection', (ws) => {
    new RelaySession(ws, { createAgent, onCallEnd, streamDelayMs });
  });
}

module.exports = { RelaySession, attachRelay, languageMessage };
