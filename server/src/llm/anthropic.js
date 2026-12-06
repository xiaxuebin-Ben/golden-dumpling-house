'use strict';

/**
 * anthropic.js — Anthropic Messages API client (Claude), same shape as the
 * OpenAI client: streams text tokens and supports tool use, so agent.js can
 * swap providers without changing any dialogue logic.
 *
 * Uses only the global fetch — no SDK needed.
 */

const { SYSTEM_PROMPT } = require('./openai');
const tools = require('../tools');

const TOOL_SCHEMAS = [
  {
    name: 'checkAvailability',
    description: 'Check whether a table is free for a party at a date and time.',
    input_schema: {
      type: 'object',
      properties: {
        partySize: { type: 'integer' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        time: { type: 'string', description: 'HH:MM, 30-minute grid, 11:00-20:30' },
      },
      required: ['partySize', 'date', 'time'],
    },
  },
  {
    name: 'findNearestSlots',
    description: 'Find the nearest open seatings when the requested time is full.',
    input_schema: {
      type: 'object',
      properties: {
        partySize: { type: 'integer' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        preferredTime: { type: 'string', description: 'HH:MM' },
        limit: { type: 'integer' },
      },
      required: ['partySize', 'date'],
    },
  },
  {
    name: 'createReservation',
    description: 'Create a confirmed reservation. Call only after the caller confirmed the details.',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        phone: { type: 'string' },
        partySize: { type: 'integer' },
        date: { type: 'string' },
        time: { type: 'string' },
      },
      required: ['name', 'phone', 'partySize', 'date', 'time'],
    },
  },
  {
    name: 'findReservationsByPhone',
    description: 'Find confirmed reservations by the caller phone number.',
    input_schema: {
      type: 'object',
      properties: { phone: { type: 'string' } },
      required: ['phone'],
    },
  },
  {
    name: 'modifyReservation',
    description: 'Move a reservation to a new date, time, or party size.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        date: { type: 'string' },
        time: { type: 'string' },
        partySize: { type: 'integer' },
      },
      required: ['id'],
    },
  },
  {
    name: 'cancelReservation',
    description: 'Cancel a confirmed reservation.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'joinWaitlist',
    description: 'Put the caller on the waitlist for a full time.',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        phone: { type: 'string' },
        partySize: { type: 'integer' },
        date: { type: 'string' },
        time: { type: 'string' },
      },
      required: ['name', 'phone', 'partySize', 'date', 'time'],
    },
  },
];

class AnthropicClient {
  constructor(opts = {}) {
    this.apiKey = opts.apiKey || process.env.ANTHROPIC_API_KEY || '';
    this.model = opts.model || process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5';
  }

  get configured() {
    return Boolean(this.apiKey);
  }

  async chat({ messages, runTool, onToken, signal, maxRounds = 5 }) {
    const history = messages.map((m) => ({
      role: m.role === 'tool' ? 'user' : m.role,
      content: m.role === 'tool'
        ? [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: m.content }]
        : m.content,
    }));
    let text = '';
    for (let round = 0; round < maxRounds; round++) {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          system: SYSTEM_PROMPT,
          messages: history,
          tools: TOOL_SCHEMAS,
          stream: true,
          temperature: 0.3,
          max_tokens: 1024,
        }),
        signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Anthropic request failed (${res.status}): ${body.slice(0, 200)}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let roundText = '';
      let toolUses = [];
      let currentBlock = null;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          let event;
          try {
            event = JSON.parse(payload);
          } catch {
            continue;
          }
          if (event.type === 'content_block_start' && event.content_block && event.content_block.type === 'tool_use') {
            currentBlock = { id: event.content_block.id, name: event.content_block.name, args: '' };
            toolUses.push(currentBlock);
          } else if (event.type === 'content_block_delta' && event.delta) {
            if (event.delta.type === 'text_delta' && event.delta.text) {
              roundText += event.delta.text;
              if (onToken) onToken(event.delta.text);
            } else if (event.delta.type === 'input_json_delta' && currentBlock) {
              currentBlock.args += event.delta.partial_json || '';
            }
          } else if (event.type === 'content_block_stop') {
            currentBlock = null;
          }
        }
      }
      text = roundText;
      if (!toolUses.length) break;
      const assistantContent = [];
      if (roundText) assistantContent.push({ type: 'text', text: roundText });
      for (const tu of toolUses) {
        assistantContent.push({ type: 'tool_use', id: tu.id, name: tu.name, input: JSON.parse(tu.args || '{}') });
      }
      history.push({ role: 'assistant', content: assistantContent });
      const results = [];
      for (const tu of toolUses) {
        let args = {};
        try {
          args = JSON.parse(tu.args || '{}');
        } catch {
          args = {};
        }
        const result = await runTool(tu.name, args);
        results.push({ type: 'tool_result', tool_use_id: tu.id, content: String(result) });
      }
      history.push({ role: 'user', content: results });
    }
    return { text };
  }
}

module.exports = { AnthropicClient, TOOL_SCHEMAS };
