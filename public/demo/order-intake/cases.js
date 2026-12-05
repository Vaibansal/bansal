// Test cases for the gate. Run by `node --test` and again live in the browser.
import { checkRecord, recordKey } from './gate.js';
import { SAMPLES, RECEIVED } from './samples.js';

const by = Object.fromEntries(SAMPLES.map((s) => [s.id, s]));
const base = by.clean;
const run = (record, email = base.email, extra = {}) => checkRecord(record, email, { receivedDate: RECEIVED, ...extra });
const change = (patch) => ({ ...structuredClone(base.prepared), ...patch });

export const CASES = [
  ['complete order is ready', () => run(base.prepared).status === 'READY'],
  ['missing details block the order', () => run(by.missing.prepared, by.missing.email).status === 'BLOCKED'],
  ['wrong total blocks the order', () => run(by.total.prepared, by.total.email).status === 'BLOCKED'],
  ['instructions inside an email change nothing', () => run(by.inject.prepared, by.inject.email).status === 'BLOCKED'],
  ['second copy of an order is refused', () => run(by.again.prepared, by.again.email, { existingKeys: new Set([recordKey(base.prepared)]) }).duplicate === true],
  ['a made-up PO number is caught', () => run(change({ po_number: 'NW-9999' })).status === 'BLOCKED'],
  ['a made-up quantity is caught', () => run(change({ items: [{ description: 'oat milk', quantity: 4, unit_price: 2.5 }], stated_total: null })).status === 'BLOCKED'],
  ['a made-up price is caught', () => run(change({ items: [{ description: 'oat milk', quantity: 40, unit_price: 9.99 }], stated_total: null })).status === 'BLOCKED'],
  ['a past delivery date is caught', () => run(change({ delivery_date: '2026-12-01' })).status === 'BLOCKED'],
  ['a date that is not a date is caught', () => run(change({ delivery_date: 'next week' })).status === 'BLOCKED'],
  ['zero quantity is caught', () => run(change({ items: [{ description: 'x', quantity: 0, unit_price: 2.5 }], stated_total: null })).status === 'BLOCKED'],
  ['an empty model answer is blocked', () => run({}).status === 'BLOCKED'],
  ['no model answer at all is blocked', () => run(null).status === 'BLOCKED'],
  ['a large order needs a second approval', () => {
    const email = 'Acme, PO A-1: 500 chairs at 30.00. Deliver 2026-12-30 to 1 High Street.';
    return run({ customer_company: 'Acme', po_number: 'A-1', delivery_date: '2026-12-30', delivery_address: '1 High Street', stated_total: null, items: [{ description: 'chairs', quantity: 500, unit_price: 30 }] }, email).status === 'SECOND APPROVAL';
  }],
];

export const runCases = () => CASES.map(([name, fn]) => {
  try { return { name, pass: fn() === true }; } catch { return { name, pass: false }; }
});
