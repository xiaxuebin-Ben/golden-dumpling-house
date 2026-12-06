'use strict';

/**
 * sms.js — confirmation texts via Twilio REST.
 *
 * When TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_PHONE_NUMBER are set,
 * a real SMS is sent. Otherwise the message is written to data/sms-log.json
 * and the console, so local tests and rehearsals still show exactly what the
 * caller would have received. Nothing here ever throws: a failed send is
 * reported, never fatal to the call.
 */

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_LOG = path.join(__dirname, '..', '..', 'data', 'sms-log.json');

class SmsSender {
  constructor(opts = {}) {
    this.accountSid = opts.accountSid || process.env.TWILIO_ACCOUNT_SID || '';
    this.authToken = opts.authToken || process.env.TWILIO_AUTH_TOKEN || '';
    this.from = opts.from || process.env.TWILIO_PHONE_NUMBER || '';
    this.logPath = opts.logPath || DEFAULT_LOG;
    this.sent = []; // in-memory record, also persisted to the log file
    this.loadLog();
  }

  get configured() {
    return Boolean(this.accountSid && this.authToken && this.from);
  }

  loadLog() {
    try {
      if (fs.existsSync(this.logPath)) {
        this.sent = JSON.parse(fs.readFileSync(this.logPath, 'utf8'));
      }
    } catch {
      this.sent = [];
    }
  }

  persistLog() {
    try {
      fs.mkdirSync(path.dirname(this.logPath), { recursive: true });
      fs.writeFileSync(this.logPath, JSON.stringify(this.sent, null, 2) + '\n');
    } catch (err) {
      console.error('[sms] could not write log:', err.message);
    }
  }

  record(entry) {
    this.sent.push(entry);
    this.persistLog();
    return entry;
  }

  async send({ to, body }) {
    const entry = {
      to,
      body,
      at: new Date().toISOString(),
      mode: this.configured ? 'twilio' : 'logged-only',
      delivered: false,
    };
    if (!this.configured) {
      entry.delivered = true; // "delivered" to the log, for demo/test purposes
      this.record(entry);
      console.log(`[sms:logged-only] to ${to}: ${body}`);
      return entry;
    }
    try {
      const url = `https://api.twilio.com/2010-04-01/Accounts/${this.accountSid}/Messages.json`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: 'Basic ' + Buffer.from(`${this.accountSid}:${this.authToken}`).toString('base64'),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: to, From: this.from, Body: body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        entry.error = data.message || `Twilio SMS failed with HTTP ${res.status}`;
        console.error('[sms] Twilio error:', entry.error);
      } else {
        entry.delivered = true;
        entry.sid = data.sid;
      }
    } catch (err) {
      entry.error = err.message;
      console.error('[sms] send failed:', err.message);
    }
    this.record(entry);
    return entry;
  }

  confirmationText(booking) {
    return (
      `Golden Dumpling House: your table for ${booking.partySize} is confirmed ` +
      `for ${booking.date} at ${booking.time}. Reservation ${booking.id}. ` +
      `88 Dumpling Lane, SF. Reply CANCEL ${booking.id} to cancel.`
    );
  }

  waitlistText(entry) {
    return (
      `Golden Dumpling House: you are on the waitlist for a table for ` +
      `${entry.partySize} on ${entry.date} around ${entry.time}. ` +
      `We will call you as soon as a table opens up.`
    );
  }

  waitlistOpenedText(entry, booking) {
    return (
      `Golden Dumpling House: good news — a table for ${entry.partySize} opened ` +
      `up on ${booking.date} at ${booking.time}. Reply YES to book it, or call us ` +
      `at +1 (415) 555-0132.`
    );
  }
}

module.exports = { SmsSender };
