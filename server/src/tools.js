'use strict';

/**
 * Reservation tools — pure business logic over a BookingStore.
 * The voice agent (and the LLM tool-calling loop) only ever talks to these
 * functions, so every booking the agent makes goes through the same checks
 * a human host would apply.
 *
 * House rules (Golden Dumpling House):
 * - 8 tables: T1-T2 seat 2, T3-T6 seat 4, T7-T8 seat 6.
 * - Open 11:00-22:00, seatings every 30 minutes, last seating 20:30.
 * - A party occupies a table for 90 minutes.
 * - Parties of 7-12 are seated at two tables pushed together.
 * - Parties above 12 must call the restaurant directly.
 */

const TABLES = [
  { id: 'T1', seats: 2 },
  { id: 'T2', seats: 2 },
  { id: 'T3', seats: 4 },
  { id: 'T4', seats: 4 },
  { id: 'T5', seats: 4 },
  { id: 'T6', seats: 4 },
  { id: 'T7', seats: 6 },
  { id: 'T8', seats: 6 },
];

const OPEN_MINUTES = 11 * 60; // 11:00
const CLOSE_MINUTES = 22 * 60; // 22:00
const LAST_SEATING_MINUTES = 20 * 60 + 30; // 20:30
const SLOT_MINUTES = 30;
const SEATING_DURATION_MINUTES = 90;
const MAX_PARTY_SIZE = 12;

function timeToMinutes(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
}

function minutesToTime(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** All bookable start times, e.g. ["11:00", "11:30", ..., "20:30"]. */
function slotGrid() {
  const slots = [];
  for (let t = OPEN_MINUTES; t <= LAST_SEATING_MINUTES; t += SLOT_MINUTES) {
    slots.push(minutesToTime(t));
  }
  return slots;
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

/** Tables already occupied on `date` at `time` (90-minute seating). */
function occupiedTableIds(store, date, time) {
  const start = timeToMinutes(time);
  const end = start + SEATING_DURATION_MINUTES;
  const taken = new Set();
  for (const b of store.activeBookings()) {
    if (b.date !== date) continue;
    const bStart = timeToMinutes(b.time);
    const bEnd = bStart + SEATING_DURATION_MINUTES;
    if (overlaps(start, end, bStart, bEnd)) {
      for (const t of b.tables) taken.add(t);
    }
  }
  return taken;
}

/**
 * Best-fit table combination for a party, from the free tables.
 * Smallest single table that fits wins; larger parties get two tables.
 * Returns an array of table ids, or null when nothing fits.
 */
function pickTables(freeTables, partySize) {
  const sorted = [...freeTables].sort((a, b) => a.seats - b.seats);
  for (const t of sorted) {
    if (t.seats >= partySize) return [t.id];
  }
  if (partySize > 6) {
    // Two tables pushed together: a 6-top plus the smallest table that
    // covers the rest (2-top for 7-8, 4-top for 9-10, 6-top for 11-12).
    const six = sorted.find((t) => t.seats === 6);
    const rest = partySize - 6;
    const other = sorted.find((t) => t.id !== (six && six.id) && t.seats >= rest);
    if (six && other) return [six.id, other.id];
  }
  return null;
}

function validateBookingInput(store, { partySize, date, time }) {
  if (!Number.isInteger(partySize) || partySize < 1) {
    return { ok: false, error: 'party_size_invalid', message: 'Party size must be at least 1.' };
  }
  if (partySize > MAX_PARTY_SIZE) {
    return {
      ok: false,
      error: 'party_too_large',
      message: `Parties over ${MAX_PARTY_SIZE} need to call the restaurant directly so we can arrange the private room.`,
    };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
    return { ok: false, error: 'date_invalid', message: 'Date must be YYYY-MM-DD.' };
  }
  if (date < store.today()) {
    return { ok: false, error: 'date_in_past', message: 'That date is in the past.' };
  }
  if (!/^\d{2}:\d{2}$/.test(time || '') || !slotGrid().includes(time)) {
    return {
      ok: false,
      error: 'time_invalid',
      message: `Seatings are every 30 minutes from 11:00 to 20:30. ${time || ''} is not a seating time.`,
    };
  }
  return { ok: true };
}

/**
 * Check whether a party can be seated at date/time.
 * @returns {{available: boolean, tables: string[]|null, error?: string, message?: string}}
 */
function checkAvailability(store, { partySize, date, time }) {
  const valid = validateBookingInput(store, { partySize, date, time });
  if (!valid.ok) return { available: false, tables: null, ...valid };
  const taken = occupiedTableIds(store, date, time);
  const free = TABLES.filter((t) => !taken.has(t.id));
  const tables = pickTables(free, partySize);
  return { available: tables !== null, tables };
}

/**
 * Nearest open seatings for a party: up to `limit` slots, same day first
 * (from `preferredTime` onwards), then the following days, up to 7 days out.
 */
function findNearestSlots(store, { partySize, date, preferredTime, limit = 3 }) {
  const found = [];
  const startDate = new Date(`${date}T12:00:00`);
  for (let day = 0; day < 7 && found.length < limit; day++) {
    const d = new Date(startDate);
    d.setDate(d.getDate() + day);
    const iso = d.toISOString().slice(0, 10);
    for (const slot of slotGrid()) {
      if (day === 0 && preferredTime && slot < preferredTime) continue;
      const check = checkAvailability(store, { partySize, date: iso, time: slot });
      if (check.available) {
        found.push({ date: iso, time: slot, tables: check.tables });
        if (found.length >= limit) break;
      }
    }
  }
  return found;
}

function createReservation(store, { name, phone, partySize, date, time }) {
  const valid = validateBookingInput(store, { partySize, date, time });
  if (!valid.ok) return { ok: false, ...valid };
  if (!name || !phone) {
    return { ok: false, error: 'missing_contact', message: 'A name and phone number are needed to hold the table.' };
  }
  const check = checkAvailability(store, { partySize, date, time });
  if (!check.available) {
    return {
      ok: false,
      error: 'no_table',
      message: 'No table is free at that time.',
      nearest: findNearestSlots(store, { partySize, date, preferredTime: time }),
    };
  }
  const booking = store.addBooking({ name, phone, partySize, date, time, tables: check.tables });
  return { ok: true, booking };
}

/**
 * Check whether a party can be seated at date/time, ignoring one booking
 * (used when moving a reservation: its own tables don't block it).
 */
function checkAvailabilityExcluding(store, { partySize, date, time }, excludeId) {
  const valid = validateBookingInput(store, { partySize, date, time });
  if (!valid.ok) return { available: false, tables: null, ...valid };
  const start = timeToMinutes(time);
  const end = start + SEATING_DURATION_MINUTES;
  const taken = new Set();
  for (const b of store.activeBookings()) {
    if (b.id === excludeId || b.date !== date) continue;
    const bStart = timeToMinutes(b.time);
    const bEnd = bStart + SEATING_DURATION_MINUTES;
    if (overlaps(start, end, bStart, bEnd)) {
      for (const t of b.tables) taken.add(t);
    }
  }
  const free = TABLES.filter((t) => !taken.has(t.id));
  const tables = pickTables(free, partySize);
  return { available: tables !== null, tables };
}

function modifyReservation(store, id, changes) {
  const booking = store.findById(id);
  if (!booking || booking.status !== 'confirmed') {
    return { ok: false, error: 'not_found', message: 'I could not find that reservation.' };
  }
  const next = {
    partySize: changes.partySize ?? booking.partySize,
    date: changes.date ?? booking.date,
    time: changes.time ?? booking.time,
  };
  const check = checkAvailabilityExcluding(store, next, id);
  if (!check.available) {
    if (check.error) return { ok: false, ...check };
    return {
      ok: false,
      error: 'no_table',
      message: 'No table is free at the new time.',
      nearest: findNearestSlots(store, { partySize: next.partySize, date: next.date, preferredTime: next.time }),
    };
  }
  const updated = store.updateBooking(id, { ...next, tables: check.tables });
  return { ok: true, booking: updated };
}

function cancelReservation(store, id) {
  const booking = store.cancelBooking(id);
  if (!booking) {
    return { ok: false, error: 'not_found', message: 'I could not find that reservation.' };
  }
  return { ok: true, booking };
}

function joinWaitlist(store, { name, phone, partySize, date, time }) {
  if (!name || !phone) {
    return { ok: false, error: 'missing_contact', message: 'A name and phone number are needed for the waitlist.' };
  }
  const entry = store.addWaitlist({ name, phone, partySize, date, time });
  return { ok: true, entry };
}

/**
 * After a cancellation, find the first waiting party that fits the freed
 * slot so the agent can offer (or SMS) them the table. Returns the entry
 * or null. The caller marks it notified.
 */
function firstMatchingWaitlistEntry(store, freedBooking) {
  for (const w of store.activeWaitlist()) {
    if (w.date !== freedBooking.date) continue;
    if (w.partySize > MAX_PARTY_SIZE) continue;
    const check = checkAvailability(store, { partySize: w.partySize, date: w.date, time: w.time });
    if (check.available) return w;
  }
  return null;
}

const RESTAURANT = {
  name: 'Golden Dumpling House',
  chineseName: '金饺子馆',
  phone: '+1 (415) 555-0132',
  address: '88 Dumpling Lane, Chinatown, San Francisco, CA 94108',
  hours: 'Open daily 11:00 AM – 10:00 PM. Last seating 8:30 PM.',
  specialties:
    'Pork and chive dumplings, shrimp har gow, vegetarian mushroom dumplings, ' +
    'hand-pulled noodles, and hot and sour soup.',
  vegetarian:
    'Yes — we have vegetarian mushroom dumplings, spinach dumplings, and a ' +
    'full vegetarian menu. Please tell us when you book so the kitchen can prepare.',
};

module.exports = {
  TABLES,
  RESTAURANT,
  slotGrid,
  timeToMinutes,
  minutesToTime,
  checkAvailability,
  checkAvailabilityExcluding,
  findNearestSlots,
  createReservation,
  modifyReservation,
  cancelReservation,
  joinWaitlist,
  firstMatchingWaitlistEntry,
  MAX_PARTY_SIZE,
};
