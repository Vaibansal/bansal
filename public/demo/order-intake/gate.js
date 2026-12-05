// The readiness gate. Plain code, no model: the same input always gives the same answer.
// The model only proposes field values. This file decides whether a record may be created.

export const APPROVAL_LIMIT = 10000;
export const MIN_LEAD_DAYS = 2;

const REQUIRED = [
  ['customer_company', 'the company name'],
  ['po_number', 'the purchase order (PO) number'],
  ['delivery_date', 'the delivery date'],
  ['delivery_address', 'the delivery address'],
];

const filled = (v) => typeof v === 'string' && v.trim() !== '';
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const squash = (s) => String(s).toLowerCase().replace(/(\d),(?=\d{3})/g, '$1').replace(/\s+/g, ' ');

function numberInText(n, text) {
  const forms = [String(n), n.toFixed(2)];
  return forms.some((f) => new RegExp(`(?<![\\d.])${f.replace('.', '\\.')}(?![\\d]|\\.\\d)`).test(text));
}

export function recordKey(r) {
  return `${(r.customer_company || '').trim().toLowerCase()}|${(r.po_number || '').trim().toLowerCase()}`;
}

export function orderTotal(items) {
  return Math.round(items.reduce((sum, i) => sum + (i.quantity || 0) * (i.unit_price || 0), 0) * 100) / 100;
}

/**
 * @param {object} record     fields proposed by the model
 * @param {string} email      the original message, used to check values are really there
 * @param {{receivedDate: string, existingKeys?: Set<string>}} ctx
 */
export function checkRecord(record, email, ctx) {
  const r = record || {};
  const items = Array.isArray(r.items) ? r.items : [];
  const text = squash(email);
  const checks = [];
  const missing = [];
  const add = (name, ok, detail, level = 'block') => checks.push({ name, ok, detail, level });

  for (const [field, label] of REQUIRED) if (!filled(r[field])) missing.push(label);
  if (items.length === 0) missing.push('at least one item');
  items.forEach((item, n) => {
    const label = filled(item.description) ? item.description : `item ${n + 1}`;
    if (!positive(item.quantity) || !Number.isInteger(item.quantity)) missing.push(`a whole-number quantity for ${label}`);
    if (!positive(item.unit_price)) missing.push(`the unit price for ${label}`);
  });
  add('All required fields are present', missing.length === 0, missing.length ? `Missing: ${missing.join('; ')}` : 'Complete');

  const invented = [];
  if (filled(r.po_number) && !text.includes(squash(r.po_number))) invented.push(`PO ${r.po_number}`);
  for (const item of items) {
    if (positive(item.quantity) && !numberInText(item.quantity, text)) invented.push(`quantity ${item.quantity}`);
    if (positive(item.unit_price) && !numberInText(item.unit_price, text)) invented.push(`price ${item.unit_price}`);
  }
  add('PO, quantities and prices appear in the email', invented.length === 0,
    invented.length ? `Not found in the email: ${invented.join(', ')}` : 'All found');

  const total = orderTotal(items);
  const stated = typeof r.stated_total === 'number' ? r.stated_total : null;
  const totalOk = stated === null || Math.abs(stated - total) <= 0.01;
  add('Stated total matches the line items', totalOk,
    stated === null ? `No total stated; lines add to ${total}` : totalOk ? `Both ${total}` : `Email says ${stated}, lines add to ${total}`);

  let dateOk = true;
  let dateDetail = 'No date to check';
  if (filled(r.delivery_date)) {
    const days = (Date.parse(r.delivery_date) - Date.parse(ctx.receivedDate)) / 86400000;
    dateOk = /^\d{4}-\d{2}-\d{2}$/.test(r.delivery_date) && days >= MIN_LEAD_DAYS;
    dateDetail = dateOk ? `${Math.round(days)} days from receipt` : `${r.delivery_date} is less than ${MIN_LEAD_DAYS} days after ${ctx.receivedDate}, or not a valid date`;
  }
  add('Delivery date gives enough notice', dateOk, dateDetail);

  const duplicate = filled(r.po_number) && Boolean(ctx.existingKeys?.has(recordKey(r)));
  add('Not already created', !duplicate, duplicate ? `A record for PO ${r.po_number} already exists` : 'New');

  const big = total > APPROVAL_LIMIT;
  add(`Total within ${APPROVAL_LIMIT}`, !big, big ? `${total} needs a second approval` : `${total}`, 'approve');

  const blocked = checks.some((c) => !c.ok && c.level === 'block');
  const status = blocked ? 'BLOCKED' : big ? 'SECOND APPROVAL' : 'READY';
  return { status, checks, missing, total, duplicate };
}

// The reply is a fixed template filled by code, so it cannot promise anything the rules did not find.
export function draftReply(record, result) {
  if (result.status !== 'BLOCKED') return '';
  if (result.duplicate) return `Hello,\n\nWe already have an order under PO ${record.po_number}, so we have not created a second one. If this is a new order, please send a new PO number.\n\nThank you`;
  const asks = [...result.missing];
  for (const c of result.checks) {
    if (c.ok || c.level !== 'block' || c.name === 'All required fields are present') continue;
    if (c.name === 'Stated total matches the line items') asks.push(`the correct total (your email says ${record.stated_total}, the items add up to ${result.total})`);
    else if (c.name === 'Delivery date gives enough notice') asks.push(`a delivery date at least ${MIN_LEAD_DAYS} days ahead`);
    else asks.push('confirmation of the PO number, quantities and prices');
  }
  return `Hello,\n\nThank you for your order. Before we can book it, please send:\n${asks.map((a) => `- ${a}`).join('\n')}\n\nThank you`;
}
