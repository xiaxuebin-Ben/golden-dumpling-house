'use strict';

/** Shared helpers for the test suite: fresh temp stores pinned to a fixed date. */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { BookingStore } = require('../server/src/store');
const { SmsSender } = require('../server/src/sms');

// Reference "today" for every test: Friday 2026-12-18.
// Seed: tomorrow (Sat Dec 19) 19:00 is almost full — 6 of 8 tables taken.
const REFERENCE_DATE = '2026-12-18';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dumpling-test-'));
}

function freshStore() {
  const dir = tmpDir();
  const store = new BookingStore(path.join(dir, 'bookings.json'), {
    referenceDate: REFERENCE_DATE,
  });
  return { dir, store };
}

function freshSms(dir) {
  return new SmsSender({ logPath: path.join(dir || tmpDir(), 'sms-log.json') });
}

module.exports = { REFERENCE_DATE, tmpDir, freshStore, freshSms };
