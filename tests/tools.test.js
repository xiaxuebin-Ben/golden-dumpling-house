'use strict';

/** Unit tests for the reservation tools (server/src/tools.js). */

const test = require('node:test');
const assert = require('node:assert/strict');
const tools = require('../server/src/tools');
const { freshStore } = require('./helpers');

test('slot grid: 11:00-20:30 every 30 minutes', () => {
  const grid = tools.slotGrid();
  assert.equal(grid.length, 20);
  assert.equal(grid[0], '11:00');
  assert.equal(grid[grid.length - 1], '20:30');
  assert.ok(grid.includes('19:00'));
});

test('availability: party of 4 tomorrow 19:00 gets the last free 4-top (T6)', () => {
  const { store } = freshStore();
  const r = tools.checkAvailability(store, { partySize: 4, date: '2026-12-19', time: '19:00' });
  assert.equal(r.available, true);
  assert.deepEqual(r.tables, ['T6']);
});

test('availability: party of 6 tomorrow 19:00 is full (both 6-tops taken)', () => {
  const { store } = freshStore();
  const r = tools.checkAvailability(store, { partySize: 6, date: '2026-12-19', time: '19:00' });
  assert.equal(r.available, false);
  assert.equal(r.tables, null);
});

test('availability: party of 2 tomorrow 19:00 still fits the free 2-top', () => {
  const { store } = freshStore();
  const r = tools.checkAvailability(store, { partySize: 2, date: '2026-12-19', time: '19:00' });
  assert.equal(r.available, true);
  assert.deepEqual(r.tables, ['T2']);
});

test('availability: 90-minute seating blocks overlapping slots', () => {
  const { store } = freshStore();
  // T8 is booked 18:30-20:00; a 19:30 seating would overlap it.
  const r = tools.checkAvailability(store, { partySize: 6, date: '2026-12-19', time: '19:30' });
  assert.equal(r.available, false);
  // ...but 17:00 (17:00-18:30) ends exactly when T8 starts, so it fits.
  const ok = tools.checkAvailability(store, { partySize: 6, date: '2026-12-19', time: '17:00' });
  assert.equal(ok.available, true);
});

test('party of 8 gets two tables pushed together (6-top + 2-top)', () => {
  const { store } = freshStore();
  const r = tools.checkAvailability(store, { partySize: 8, date: '2026-12-20', time: '19:00' });
  assert.equal(r.available, true);
  assert.equal(r.tables.length, 2);
  assert.ok(r.tables.includes('T7') || r.tables.includes('T8'));
});

test('createReservation: success, deterministic id, persisted to disk', () => {
  const { dir, store } = freshStore();
  const r = tools.createReservation(store, {
    name: 'Ben', phone: '+14155550132', partySize: 4, date: '2026-12-20', time: '19:00',
  });
  assert.equal(r.ok, true);
  assert.equal(r.booking.id, 'R-1009'); // 8 seed bookings: R-1001..R-1008
  assert.deepEqual(r.booking.tables, ['T3']);
  const onDisk = JSON.parse(require('node:fs').readFileSync(`${dir}/bookings.json`, 'utf8'));
  assert.equal(onDisk.bookings.length, 9);
});

test('createReservation: double-booking the same table fails with nearest slots', () => {
  const { store } = freshStore();
  const first = tools.createReservation(store, {
    name: 'Ben', phone: '+14155550132', partySize: 4, date: '2026-12-19', time: '19:00',
  });
  assert.equal(first.ok, true); // takes T6, the last free 4-top
  const second = tools.createReservation(store, {
    name: 'Ana', phone: '+14155550133', partySize: 4, date: '2026-12-19', time: '19:00',
  });
  assert.equal(second.ok, false);
  assert.equal(second.error, 'no_table');
  assert.ok(Array.isArray(second.nearest) && second.nearest.length > 0);
});

test('validation: party over 12, past date, off-grid time', () => {
  const { store } = freshStore();
  const big = tools.createReservation(store, {
    name: 'Ben', phone: '1', partySize: 13, date: '2026-12-20', time: '19:00',
  });
  assert.equal(big.error, 'party_too_large');
  const past = tools.checkAvailability(store, { partySize: 2, date: '2026-12-01', time: '19:00' });
  assert.equal(past.error, 'date_in_past');
  const offGrid = tools.checkAvailability(store, { partySize: 2, date: '2026-12-20', time: '19:15' });
  assert.equal(offGrid.error, 'time_invalid');
  const tooLate = tools.checkAvailability(store, { partySize: 2, date: '2026-12-20', time: '21:00' });
  assert.equal(tooLate.error, 'time_invalid');
});

test('modifyReservation: move to a free slot, and refuse a full one', () => {
  const { store } = freshStore();
  const created = tools.createReservation(store, {
    name: 'Ben', phone: '+14155550132', partySize: 4, date: '2026-12-20', time: '19:00',
  });
  const moved = tools.modifyReservation(store, created.booking.id, { time: '18:00' });
  assert.equal(moved.ok, true);
  assert.equal(moved.booking.time, '18:00');
  // Moving a 6-top booking into the full tomorrow-19:00 slot must fail.
  const big = tools.createReservation(store, {
    name: 'Chen', phone: '+14155550144', partySize: 6, date: '2026-12-20', time: '19:00',
  });
  const stuck = tools.modifyReservation(store, big.booking.id, { date: '2026-12-19', time: '19:00' });
  assert.equal(stuck.ok, false);
  assert.equal(stuck.error, 'no_table');
  assert.ok(stuck.nearest.length > 0);
});

test('cancelReservation frees the table for rebooking', () => {
  const { store } = freshStore();
  const created = tools.createReservation(store, {
    name: 'Ben', phone: '+14155550132', partySize: 4, date: '2026-12-19', time: '19:00',
  });
  assert.equal(created.ok, true); // takes T6
  const cancelled = tools.cancelReservation(store, created.booking.id);
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.booking.status, 'cancelled');
  const again = tools.checkAvailability(store, { partySize: 4, date: '2026-12-19', time: '19:00' });
  assert.equal(again.available, true);
});

test('waitlist: join, then a cancellation surfaces the matching party', () => {
  const { store } = freshStore();
  const w = tools.joinWaitlist(store, {
    name: 'Mei', phone: '+14155550155', partySize: 6, date: '2026-12-19', time: '19:00',
  });
  assert.equal(w.ok, true);
  assert.equal(w.entry.id, 'W-1');
  // Cancel the T7 19:00 booking (seed R-1003) to free a 6-top.
  const freed = tools.cancelReservation(store, 'R-1003');
  assert.equal(freed.ok, true);
  const next = tools.firstMatchingWaitlistEntry(store, freed.booking);
  assert.ok(next);
  assert.equal(next.id, 'W-1');
});

test('findNearestSlots: same day first, then later days', () => {
  const { store } = freshStore();
  const slots = tools.findNearestSlots(store, { partySize: 6, date: '2026-12-19', preferredTime: '19:00' });
  assert.ok(slots.length >= 1);
  assert.equal(slots[0].date, '2026-12-19');
  assert.ok(slots[0].time >= '19:00' || slots[0].date > '2026-12-19');
});

test('determinism: same operations on two fresh stores give identical books', () => {
  const run = () => {
    const { store } = freshStore();
    tools.createReservation(store, { name: 'Ben', phone: '+14155550132', partySize: 4, date: '2026-12-20', time: '19:00' });
    tools.createReservation(store, { name: 'Ana', phone: '+14155550133', partySize: 2, date: '2026-12-20', time: '12:00' });
    tools.cancelReservation(store, 'R-1001');
    return JSON.stringify(store.data);
  };
  assert.equal(run(), run());
});
