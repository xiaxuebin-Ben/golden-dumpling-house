'use strict';

/**
 * BookingStore — a tiny JSON-file-backed store for reservations, the waitlist
 * and the call log. Everything is plain JSON so a judge can open the file and
 * see exactly what the agent did. No database, no cloud account needed.
 *
 * Seed data lives in data/seed.json as date *offsets* (days from "today"),
 * so the demo always has realistic bookings no matter when the server starts.
 * Tests pass an explicit reference date, which makes the seed fully
 * deterministic.
 */

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_SEED = path.join(__dirname, '..', '..', 'data', 'seed.json');

function isoDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

/** Expand the seed template (dateOffset entries) into concrete bookings. */
function expandSeed(seed, referenceDate) {
  const bookings = [];
  let counter = 1001;
  for (const entry of seed.bookings || []) {
    const date = isoDate(addDays(referenceDate, entry.dateOffset ?? 0));
    bookings.push({
      id: `R-${counter++}`,
      name: entry.name,
      phone: entry.phone,
      partySize: entry.partySize,
      date,
      time: entry.time,
      tables: entry.tables,
      status: 'confirmed',
      source: 'seed',
      createdAt: new Date(referenceDate).toISOString(),
    });
  }
  return { bookings, nextId: counter };
}

class BookingStore {
  /**
   * @param {string} filePath - where the live bookings JSON is kept.
   * @param {object} [opts]
   * @param {Date|string} [opts.referenceDate] - "today" for seed expansion
   *   and past-date validation. Defaults to now. Tests pin this down.
   * @param {string} [opts.seedPath] - seed template file.
   * @param {object} [opts.seedData] - seed template object (overrides file).
   */
  constructor(filePath, opts = {}) {
    this.filePath = filePath;
    this.referenceDate = opts.referenceDate
      ? new Date(opts.referenceDate)
      : new Date();
    this.seedPath = opts.seedPath || DEFAULT_SEED;
    this.seedData = opts.seedData || null;
    this.data = null;
    this.load();
  }

  load() {
    if (fs.existsSync(this.filePath)) {
      this.data = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return this.data;
    }
    const seed = this.seedData ||
      (fs.existsSync(this.seedPath)
        ? JSON.parse(fs.readFileSync(this.seedPath, 'utf8'))
        : { bookings: [] });
    const expanded = expandSeed(seed, this.referenceDate);
    this.data = {
      version: 1,
      referenceDate: isoDate(this.referenceDate),
      bookings: expanded.bookings,
      waitlist: [],
      nextId: expanded.nextId,
      nextWaitlistId: 1,
    };
    this.save();
    return this.data;
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2) + '\n');
  }

  /** "Today" as YYYY-MM-DD, from the pinned reference date. */
  today() {
    return isoDate(this.referenceDate);
  }

  allBookings() {
    return this.data.bookings;
  }

  activeBookings() {
    return this.data.bookings.filter((b) => b.status === 'confirmed');
  }

  findById(id) {
    return this.data.bookings.find((b) => b.id === id) || null;
  }

  findByPhone(phone) {
    // Compare the last 10 digits: callers say 10 digits, seeds store +1.
    const digits = String(phone).replace(/\D/g, '').slice(-10);
    return this.data.bookings.filter(
      (b) => String(b.phone).replace(/\D/g, '').slice(-10) === digits && b.status === 'confirmed'
    );
  }

  addBooking(booking) {
    const id = `R-${this.data.nextId++}`;
    const record = { id, status: 'confirmed', source: 'phone', ...booking };
    this.data.bookings.push(record);
    this.save();
    return record;
  }

  updateBooking(id, changes) {
    const booking = this.findById(id);
    if (!booking) return null;
    Object.assign(booking, changes);
    this.save();
    return booking;
  }

  cancelBooking(id) {
    const booking = this.findById(id);
    if (!booking || booking.status !== 'confirmed') return null;
    booking.status = 'cancelled';
    this.save();
    return booking;
  }

  addWaitlist(entry) {
    const record = {
      id: `W-${this.data.nextWaitlistId++}`,
      status: 'waiting',
      createdAt: new Date().toISOString(),
      ...entry,
    };
    this.data.waitlist.push(record);
    this.save();
    return record;
  }

  activeWaitlist() {
    return this.data.waitlist.filter((w) => w.status === 'waiting');
  }

  resolveWaitlist(id, outcome) {
    const entry = this.data.waitlist.find((w) => w.id === id);
    if (!entry) return null;
    entry.status = outcome; // 'notified' | 'expired'
    this.save();
    return entry;
  }
}

module.exports = { BookingStore, isoDate, addDays, expandSeed };
