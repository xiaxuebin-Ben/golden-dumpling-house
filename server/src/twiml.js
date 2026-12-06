'use strict';

/**
 * twiml.js — the TwiML returned by POST /voice, and Twilio request
 * signature validation (HMAC-SHA1 over URL + sorted POST params, per
 * https://www.twilio.com/docs/usage/security#validating-requests).
 *
 * The <ConversationRelay> verb connects the live call to our WebSocket.
 * transcriptionLanguage="multi" lets Twilio detect the caller's language
 * per utterance; the agent then switches TTS/STT with a `language` message.
 */

const crypto = require('node:crypto');

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildVoiceTwiml({ wsUrl, welcomeGreeting }) {
  const greeting =
    welcomeGreeting ||
    'Hello, thank you for calling Golden Dumpling House. How can I help you today?';
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Response>\n' +
    '  <Connect>\n' +
    `    <ConversationRelay url="${escapeXml(wsUrl)}" ` +
    'voice="Google.en-US-Neural2-F" language="en-US" ' +
    'transcriptionLanguage="multi" transcriptionProvider="google" ' +
    'dtmfDetection="true" interruptible="true" turnDetection="true" ' +
    `welcomeGreeting="${escapeXml(greeting)}" />\n` +
    '  </Connect>\n' +
    '</Response>\n'
  );
}

/**
 * Validate an incoming Twilio webhook request.
 * @param {string} authToken - TWILIO_AUTH_TOKEN
 * @param {string} url - full request URL as Twilio saw it
 * @param {object} params - POST body params (strings)
 * @param {string} signature - X-Twilio-Signature header
 * @returns {boolean}
 */
function validateTwilioSignature(authToken, url, params, signature) {
  if (!authToken || !signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', authToken).update(data).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { buildVoiceTwiml, validateTwilioSignature, escapeXml };
