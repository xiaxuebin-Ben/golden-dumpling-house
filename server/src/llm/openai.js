'use strict';

/**
 * openai.js — OpenAI-compatible chat completions client (OpenAI, or any
 * OpenAI-compatible endpoint via OPENAI_BASE_URL). Streams tokens so the
 * agent can start speaking before the full reply is ready, and supports
 * function calling so the model can use the reservation tools.
 *
 * Uses only the global fetch — no SDK needed.
 */

const SYSTEM_PROMPT = `You are the phone reservation agent for Golden Dumpling House (金饺子馆), a Chinese dumpling restaurant in San Francisco Chinatown. You speak with callers on the phone, so keep replies short (1-3 sentences), warm, and natural to hear. Never read out URLs, IDs, or JSON.

House facts:
- Open daily 11:00 AM - 10:00 PM, last seating 8:30 PM. Seatings every 30 minutes. A party holds a table for 90 minutes.
- 8 tables: two 2-tops, four 4-tops, two 6-tops. Parties of 7-12 sit at two tables pushed together; over 12 must call the restaurant.
- Address: 88 Dumpling Lane, Chinatown, San Francisco, CA 94108. Phone: +1 (415) 555-0132.
- Specialties: pork and chive dumplings, shrimp har gow, hand-pulled noodles, hot and sour soup. Full vegetarian menu available.

Rules:
- Collect party size, date, time, name, and phone — one missing piece at a time, one question per turn.
- Before booking, read the details back and ask the caller to confirm.
- If a time is full, offer the nearest open times or the waitlist; never invent availability — always use the tools.
- If the caller speaks Chinese, reply in Chinese.
- If you cannot understand the caller, say so politely and offer the options: book, change, cancel, or ask about hours, address, or menu.`;

const TOOL_SCHEMAS = [
  {
    type: 'function',
    function: {
      name: 'checkAvailability',
      description: 'Check whether a table is free for a party at a date and time.',
      parameters: {
        type: 'object',
        properties: {
          partySize: { type: 'integer' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          time: { type: 'string', description: 'HH:MM, 30-minute grid, 11:00-20:30' },
        },
        required: ['partySize', 'date', 'time'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'findNearestSlots',
      description: 'Find the nearest open seatings when the requested time is full.',
      parameters: {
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
  },
  {
    type: 'function',
    function: {
      name: 'createReservation',
      description: 'Create a confirmed reservation. Call only after the caller confirmed the details.',
      parameters: {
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
  },
  {
    type: 'function',
    function: {
      name: 'findReservationsByPhone',
      description: 'Find confirmed reservations by the caller phone number.',
      parameters: {
        type: 'object',
        properties: { phone: { type: 'string' } },
        required: ['phone'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'modifyReservation',
      description: 'Move a reservation to a new date, time, or party size.',
      parameters: {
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
  },
  {
    type: 'function',
    function: {
      name: 'cancelReservation',
      description: 'Cancel a confirmed reservation.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'joinWaitlist',
      description: 'Put the caller on the waitlist for a full time.',
      parameters: {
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
  },
];

/** Parse a streamed SSE chat-completions body into tokens + tool calls. */
async function* streamChatCompletions({ baseUrl, apiKey, model, messages, tools, signal }) {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages,
      tools: tools ? TOOL_SCHEMAS : undefined,
      stream: true,
      temperature: 0.3,
    }),
    signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`LLM request failed (${res.status}): ${body.slice(0, 200)}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let toolCalls = [];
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
      if (payload === '[DONE]') continue;
      let chunk;
      try {
        chunk = JSON.parse(payload);
      } catch {
        continue;
      }
      const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
      if (!delta) continue;
      if (delta.content) yield { type: 'token', token: delta.content };
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          toolCalls[idx] = toolCalls[idx] || { id: tc.id || '', name: '', args: '' };
          if (tc.id) toolCalls[idx].id = tc.id;
          if (tc.function && tc.function.name) toolCalls[idx].name = tc.function.name;
          if (tc.function && tc.function.arguments) toolCalls[idx].args += tc.function.arguments;
        }
      }
    }
  }
  yield { type: 'done', toolCalls: toolCalls.filter(Boolean) };
}

class OpenAIClient {
  constructor(opts = {}) {
    this.apiKey = opts.apiKey || process.env.OPENAI_API_KEY || '';
    this.baseUrl = opts.baseUrl || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
    this.model = opts.model || process.env.OPENAI_MODEL || 'gpt-4o-mini';
  }

  get configured() {
    return Boolean(this.apiKey);
  }

  /**
   * Run one agent turn. `onToken` receives streamed text tokens.
   * `runTool` executes a tool by name with parsed args and returns a string.
   * Returns { text, toolCalls } — text is the final spoken reply.
   */
  async chat({ messages, runTool, onToken, signal, maxRounds = 5 }) {
    const history = [{ role: 'system', content: SYSTEM_PROMPT }, ...messages];
    let text = '';
    for (let round = 0; round < maxRounds; round++) {
      let roundText = '';
      let toolCalls = [];
      for await (const event of streamChatCompletions({
        baseUrl: this.baseUrl,
        apiKey: this.apiKey,
        model: this.model,
        messages: history,
        tools: true,
        signal,
      })) {
        if (event.type === 'token') {
          roundText += event.token;
          if (onToken) onToken(event.token);
        } else if (event.type === 'done') {
          toolCalls = event.toolCalls;
        }
      }
      if (toolCalls.length === 0) {
        text = roundText;
        break;
      }
      // One assistant message carrying ALL tool calls, then one tool
      // result per call — that is the shape the API requires.
      const assistantMsg = {
        role: 'assistant',
        content: roundText || null,
        tool_calls: toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: tc.args || '{}' },
        })),
      };
      history.push(assistantMsg);
      for (const tc of toolCalls) {
        let args = {};
        try {
          args = JSON.parse(tc.args || '{}');
        } catch {
          args = {};
        }
        const result = await runTool(tc.name, args);
        history.push({ role: 'tool', tool_call_id: tc.id, content: String(result) });
      }
      text = roundText;
    }
    return { text };
  }
}

module.exports = { OpenAIClient, SYSTEM_PROMPT, TOOL_SCHEMAS };
