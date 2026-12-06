'use strict';

/**
 * agent.js — one AgentSession per phone call.
 *
 * Owns the conversation: keeps the transcript, picks the brain (local
 * deterministic brain by default, OpenAI or Anthropic when a key is set),
 * runs the reservation tools the LLM asks for, sends the SMS confirmation
 * after a booking, and tracks language switches so the relay can retune
 * TTS/STT mid-call.
 *
 * Provider selection (env LLM_PROVIDER):
 * - "openai"     — OpenAI-compatible chat completions (needs OPENAI_API_KEY)
 * - "anthropic"  — Claude via the Messages API (needs ANTHROPIC_API_KEY)
 * - "local"      — deterministic rule-based brain (default, no key needed)
 * If the requested provider is not configured, we fall back to local and
 * say so in the log — the call never fails for lack of an API key.
 */

const tools = require('./tools');
const { LocalBrain } = require('./llm/local');
const { OpenAIClient } = require('./llm/openai');
const { AnthropicClient } = require('./llm/anthropic');

function pickProvider() {
  const wanted = (process.env.LLM_PROVIDER || 'local').toLowerCase();
  if (wanted === 'openai') {
    const client = new OpenAIClient();
    if (client.configured) return { name: 'openai', client };
    console.warn('[agent] OPENAI_API_KEY not set — falling back to the local brain.');
  }
  if (wanted === 'anthropic') {
    const client = new AnthropicClient();
    if (client.configured) return { name: 'anthropic', client };
    console.warn('[agent] ANTHROPIC_API_KEY not set — falling back to the local brain.');
  }
  return { name: 'local', client: null };
}

class AgentSession {
  constructor({ store, sms, provider, onEvent }) {
    this.store = store;
    this.sms = sms || null;
    this.onEvent = onEvent || (() => {});
    this.provider = provider || pickProvider();
    this.brain = new LocalBrain({ store, sms: this.sms });
    this.language = 'en';
    this.messages = []; // LLM chat history ({role, content})
    this.transcript = []; // [{who: 'caller'|'agent', text, at}]
    this.caller = {};
    this.outcome = null;
    this.ended = false;
    this.abort = null; // AbortController for the in-flight LLM call
  }

  greeting() {
    return this.brain.t('greeting');
  }

  /** Cancel the in-flight LLM stream (called on Conversation Relay `interrupt`). */
  cancel() {
    if (this.abort) {
      this.abort.abort();
      this.abort = null;
    }
  }

  /** Execute one tool the LLM asked for. Returns a JSON string result. */
  async runTool(name, args) {
    const store = this.store;
    try {
      switch (name) {
        case 'checkAvailability': {
          const r = tools.checkAvailability(store, args);
          return JSON.stringify(r);
        }
        case 'findNearestSlots': {
          return JSON.stringify(tools.findNearestSlots(store, args));
        }
        case 'createReservation': {
          const r = tools.createReservation(store, args);
          if (r.ok && this.sms) {
            await this.sms.send({ to: r.booking.phone, body: this.sms.confirmationText(r.booking) });
          }
          if (r.ok) this.outcome = `booked ${r.booking.id}`;
          return JSON.stringify(r);
        }
        case 'findReservationsByPhone': {
          const list = store.findByPhone(args.phone || '');
          return JSON.stringify(list);
        }
        case 'modifyReservation': {
          const r = tools.modifyReservation(store, args.id, args);
          if (r.ok) this.outcome = `modified ${r.booking.id}`;
          return JSON.stringify(r);
        }
        case 'cancelReservation': {
          const r = tools.cancelReservation(store, args.id);
          if (r.ok) {
            this.outcome = `cancelled ${r.booking.id}`;
            if (this.sms) {
              const next = tools.firstMatchingWaitlistEntry(store, r.booking);
              if (next) {
                store.resolveWaitlist(next.id, 'notified');
                await this.sms.send({ to: next.phone, body: this.sms.waitlistOpenedText(next, r.booking) });
              }
            }
          }
          return JSON.stringify(r);
        }
        case 'joinWaitlist': {
          const r = tools.joinWaitlist(store, args);
          if (r.ok) {
            this.outcome = `waitlisted ${r.entry.id}`;
            if (this.sms) {
              await this.sms.send({ to: r.entry.phone, body: this.sms.waitlistText(r.entry) });
            }
          }
          return JSON.stringify(r);
        }
        default:
          return JSON.stringify({ ok: false, error: 'unknown_tool', message: `No tool named ${name}.` });
      }
    } catch (err) {
      return JSON.stringify({ ok: false, error: 'tool_error', message: err.message });
    }
  }

  /**
   * Handle one caller utterance. Returns:
   * { reply, language, languageChanged, endCall }
   * `callbacks.onToken` receives streamed reply tokens (LLM path only).
   * `callbacks.onLanguageChange` fires before the first token when the
   * reply language changes, so the relay can retune TTS/STT first.
   */
  async handleUtterance(text, langHint, callbacks = {}) {
    const { onToken, onLanguageChange } = callbacks;
    this.transcript.push({ who: 'caller', text, at: new Date().toISOString() });

    if (this.provider.name === 'local') {
      const result = await this.brain.process(text, langHint);
      this.language = result.language;
      if (this.brain.outcome) this.outcome = this.brain.outcome;
      this.transcript.push({ who: 'agent', text: result.reply, at: new Date().toISOString() });
      this.onEvent({ type: 'reply', reply: result.reply, language: result.language });
      return result;
    }

    // --- LLM path ---
    // Detect the language up front so the relay can switch voices before
    // the first streamed token arrives.
    const detected = this.brain.detectLanguage(text, langHint);
    if (detected !== this.language) {
      this.language = detected;
      if (onLanguageChange) onLanguageChange(detected);
    }
    this.messages.push({ role: 'user', content: text });
    this.abort = new AbortController();
    let reply = '';
    try {
      const { text: finalText } = await this.provider.client.chat({
        messages: this.messages,
        runTool: (name, args) => this.runTool(name, args),
        onToken: (token) => {
          reply += token;
          if (onToken) onToken(token);
        },
        signal: this.abort.signal,
      });
      reply = finalText || reply;
    } catch (err) {
      if (err.name === 'AbortError') {
        reply = reply || ''; // interrupted mid-stream; keep what we said
      } else {
        console.error('[agent] LLM error, falling back to local brain:', err.message);
        const prevLanguage = this.language;
        const fallback = await this.brain.process(text, langHint);
        this.language = fallback.language;
        this.transcript.push({ who: 'agent', text: fallback.reply, at: new Date().toISOString() });
        return { ...fallback, languageChanged: fallback.language !== prevLanguage };
      }
    } finally {
      this.abort = null;
    }
    this.messages.push({ role: 'assistant', content: reply });
    this.transcript.push({ who: 'agent', text: reply, at: new Date().toISOString() });
    this.onEvent({ type: 'reply', reply, language: this.language });
    return { reply, language: this.language, languageChanged: false, endCall: false };
  }

  handleDtmf(digit) {
    this.transcript.push({ who: 'dtmf', text: digit, at: new Date().toISOString() });
    // "Press 1 to confirm" — only meaningful while the local brain is
    // waiting for a yes/no.
    if (digit === '1' && this.brain.confirm) {
      return this.brain.applyConfirm(true).then((r) => ({ ...r, language: this.language, languageChanged: false }));
    }
    return Promise.resolve(null);
  }

  summary() {
    const lastAgent = [...this.transcript].reverse().find((t) => t.who === 'agent');
    return {
      caller: this.caller,
      outcome: this.outcome || this.brain.outcome || 'no booking',
      turns: this.transcript.filter((t) => t.who === 'caller').length,
      language: this.language,
      provider: this.provider.name,
      lastReply: lastAgent ? lastAgent.text : '',
      transcript: this.transcript,
    };
  }
}

module.exports = { AgentSession, pickProvider };
