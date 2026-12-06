'use strict';

/** Scripted-call tests for the local brain (server/src/llm/local.js). */

const test = require('node:test');
const assert = require('node:assert/strict');
const { LocalBrain } = require('../server/src/llm/local');
const tools = require('../server/src/tools');
const { freshStore, freshSms } = require('./helpers');

function freshBrain() {
  const { dir, store } = freshStore();
  const sms = freshSms(dir);
  const brain = new LocalBrain({ store, sms });
  return { dir, store, sms, brain };
}

/** Feed lines to the brain in order, return all replies. */
async function runScript(brain, lines) {
  const replies = [];
  for (const line of lines) {
    const r = await brain.process(line.text, line.lang);
    replies.push(r.reply);
  }
  return replies;
}

test('happy path: book 4 tomorrow 7pm, confirm, SMS logged', async () => {
  const { store, sms, brain } = freshBrain();
  const replies = await runScript(brain, [
    { text: 'Hi, I would like to book a table for four tomorrow at 7pm' },
    { text: 'My name is Ben' },
    { text: '415 555 0132' },
    { text: 'Yes, please book it' },
  ]);
  assert.match(replies[0], /your name/i);
  assert.match(replies[1], /phone number/i);
  assert.match(replies[2], /confirm/i);
  assert.match(replies[3], /All booked! Reservation R-1009/);
  const booking = store.findById('R-1009');
  assert.equal(booking.partySize, 4);
  assert.equal(booking.date, '2026-12-19');
  assert.equal(booking.time, '19:00');
  assert.deepEqual(booking.tables, ['T6']);
  assert.equal(sms.sent.length, 1);
  assert.match(sms.sent[0].body, /R-1009/);
});

test('one-shot booking: everything in a single utterance', async () => {
  const { store, brain } = freshBrain();
  const replies = await runScript(brain, [
    { text: 'Book a table for 2 tomorrow at 7pm, name Ben, phone 4155550132' },
    { text: 'Yes' },
  ]);
  assert.match(replies[0], /confirm/i);
  assert.match(replies[1], /All booked! Reservation R-1009/);
  assert.equal(store.findById('R-1009').partySize, 2);
});

test('info questions do not break the booking flow', async () => {
  const { store, brain } = freshBrain();
  const replies = await runScript(brain, [
    { text: 'What time do you open?' },
    { text: 'Do you have vegetarian dumplings?' },
    { text: 'Where are you located?' },
    { text: 'Okay, book a table for 2 on Sunday at 7pm' },
    { text: 'Ben' },
    { text: '4155550132' },
    { text: 'Yes' },
  ]);
  assert.match(replies[0], /11 in the morning until 10/i);
  assert.match(replies[1], /vegetarian/i);
  assert.match(replies[2], /88 Dumpling Lane/i);
  assert.match(replies[6], /All booked!/);
  assert.equal(store.findById('R-1009').date, '2026-12-20'); // Sunday
});

test('full slot: offers nearest times, caller picks the first one', async () => {
  const { store, brain } = freshBrain();
  const replies = await runScript(brain, [
    { text: 'I need a table for six tomorrow at 7pm' },
    { text: 'The first one, please' },
    { text: 'My name is Ana' },
    { text: '415 555 0144' },
    { text: 'Yes' },
  ]);
  assert.match(replies[0], /fully booked/i);
  assert.match(replies[0], /8 PM/); // nearest open slot that evening (T8 frees at 20:00)
  assert.match(replies[1], /your name/i);
  assert.match(replies[4], /All booked!/);
  const booking = store.findById('R-1009');
  assert.equal(booking.date, '2026-12-19');
  assert.equal(booking.time, '20:00');
  assert.equal(booking.partySize, 6);
});

test('full slot: caller declines alternatives and joins the waitlist', async () => {
  const { store, sms, brain } = freshBrain();
  const replies = await runScript(brain, [
    { text: 'Table for six tomorrow at 7pm please' },
    { text: 'No, put me on the waitlist' },
    { text: 'My name is Mei' },
    { text: '415 555 0155' },
  ]);
  assert.match(replies[0], /fully booked/i);
  assert.match(replies[3], /waitlist/i);
  assert.equal(store.activeWaitlist().length, 1);
  assert.equal(store.activeWaitlist()[0].partySize, 6);
  assert.equal(sms.sent.length, 1);
  assert.match(sms.sent[0].body, /waitlist/i);
});

test('modify: move a booking to 8pm', async () => {
  const { store, brain } = freshBrain();
  tools.createReservation(store, {
    name: 'Ben', phone: '+14155550132', partySize: 4, date: '2026-12-20', time: '19:00',
  });
  const replies = await runScript(brain, [
    { text: 'I want to change my reservation' },
    { text: 'My number is 415 555 0132' },
    { text: 'Move it to 8pm' },
    { text: 'Yes' },
  ]);
  assert.match(replies[0], /phone number/i);
  assert.match(replies[2], /move it to .*8.*PM/i);
  assert.match(replies[3], /Done!.*now for 4 people on .* at 8 PM/i);
  assert.equal(store.findById('R-1009').time, '20:00');
});

test('cancel: lookup by phone, confirm, table freed + waitlist notified', async () => {
  const { store, sms, brain } = freshBrain();
  // Seed a waitlist party for the slot we are about to free.
  tools.joinWaitlist(store, { name: 'Mei', phone: '+14155550155', partySize: 6, date: '2026-12-19', time: '19:00' });
  const replies = await runScript(brain, [
    { text: 'I need to cancel my reservation' },
    { text: '415 555 0103' }, // seed booking R-1003: Wang Tao, 6-top, tomorrow 19:00
    { text: 'Yes, cancel it' },
  ]);
  assert.match(replies[1], /cancel the reservation for 6 people/i);
  assert.match(replies[2], /Cancelled/);
  assert.equal(store.findById('R-1003').status, 'cancelled');
  // The waitlist party was told a table opened up.
  assert.equal(sms.sent.length, 1);
  assert.match(sms.sent[0].body, /opened up/i);
  assert.equal(sms.sent[0].to, '+14155550155');
});

test('cancel: unknown phone number', async () => {
  const { brain } = freshBrain();
  const replies = await runScript(brain, [
    { text: 'Cancel my booking' },
    { text: '415 555 0999' },
  ]);
  assert.match(replies[1], /couldn't find a reservation/i);
});

test('Chinese caller: full booking in Chinese', async () => {
  const { store, brain } = freshBrain();
  const replies = await runScript(brain, [
    { text: '你好，我想订明晚七点四位', lang: 'zh-CN' },
    { text: '我叫小明' },
    { text: '13812345678' },
    { text: '好的' },
  ]);
  assert.match(replies[0], /贵姓/);
  assert.match(replies[1], /手机号/);
  assert.match(replies[2], /确认一下/);
  assert.match(replies[3], /订好了！预订号 R-1009/);
  const booking = store.findById('R-1009');
  assert.equal(booking.name, '小明');
  assert.equal(booking.date, '2026-12-19');
  assert.equal(booking.time, '19:00');
});

test('name and phone in one breath, comma-separated', async () => {
  const { store, brain } = freshBrain();
  const replies = await runScript(brain, [
    { text: 'Book a table for 2 on Sunday at 7pm' },
    { text: 'Ben, 415 555 0132' },
    { text: 'Yes' },
  ]);
  assert.match(replies[1], /confirm/i);
  assert.match(replies[2], /All booked!/);
  assert.equal(store.findById('R-1009').name, 'Ben');
});

test('gibberish and silence get a polite fallback, then the call recovers', async () => {
  const { store, brain } = freshBrain();
  const replies = await runScript(brain, [
    { text: 'blorp zzz flim flam' },
    { text: '' },
    { text: 'Book a table for 2 on Sunday at noon' },
    { text: 'Ben' },
    { text: '4155550132' },
    { text: 'Yes' },
  ]);
  assert.match(replies[0], /didn't catch that/i);
  assert.match(replies[1], /still there/i);
  assert.match(replies[5], /All booked!/);
  assert.equal(store.findById('R-1009').time, '12:00');
});

test('change of mind mid-booking: switch to cancel', async () => {
  const { store, brain } = freshBrain();
  tools.createReservation(store, {
    name: 'Ben', phone: '+14155550132', partySize: 4, date: '2026-12-20', time: '19:00',
  });
  const replies = await runScript(brain, [
    { text: 'Book a table for 4 tomorrow at 7pm' },
    { text: 'Actually, never mind — I want to cancel my other booking instead' },
    { text: '415 555 0132' },
    { text: 'Yes' },
  ]);
  assert.match(replies[0], /your name/i);
  assert.match(replies[1], /phone number/i);
  assert.match(replies[3], /Cancelled/);
  assert.equal(store.findById('R-1009').status, 'cancelled');
});

test('declining the confirmation cancels nothing and ends politely', async () => {
  const { store, brain } = freshBrain();
  const replies = await runScript(brain, [
    { text: 'Book a table for 2 on Sunday at 7pm' },
    { text: 'Ben' },
    { text: '4155550132' },
    { text: 'No, wait, not that day' },
  ]);
  assert.match(replies[2], /confirm/i);
  assert.match(replies[3], /No problem/i);
  assert.equal(store.activeBookings().filter((b) => b.name === 'Ben').length, 0);
});
