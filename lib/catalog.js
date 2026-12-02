'use strict';
// Offline check of pasted Stripe product JSON (for example the output of `stripe products list`)
// against the eligible tax-code snapshot. No network, no API key. Used by the browser page and tests.

const STALE_DAYS = 90;

function extractProducts(input) {
  if (Array.isArray(input)) return { products: input, truncated: false };
  if (input && typeof input === 'object') {
    if (Array.isArray(input.data)) return { products: input.data, truncated: input.has_more === true };
    if (typeof input.id === 'string') return { products: [input], truncated: false };
  }
  throw new Error('Expected the JSON from `stripe products list`: an object with a "data" array, an array of products, or one product object.');
}

function auditCatalog(input, snapshot, now = new Date()) {
  if (!snapshot || !snapshot.codes || Object.keys(snapshot.codes).length === 0) throw new Error('snapshot has no "codes" map');
  const { products, truncated } = extractProducts(input);
  const notes = [];
  if (truncated) notes.push('The pasted list says has_more: true, so it is only part of your catalog. Fetch the remaining pages (for example with --limit 100 and --starting-after) and check them too.');
  const t = Date.parse(snapshot.retrieved);
  const age = Number.isNaN(t) ? null : Math.floor((now.getTime() - t) / 86400000);
  if (age === null || age > STALE_DAYS) notes.push('The eligible-code snapshot may be out of date. Check results against Stripe\'s current list.');
  const rows = [];
  for (const p of products) {
    const row = { id: null, name: null, tax_code: null, tax_code_name: null, status: 'ok', messages: [] };
    rows.push(row);
    if (!p || typeof p !== 'object' || typeof p.id !== 'string') {
      row.status = 'skipped';
      row.messages.push('Not a product object (no "id"). Skipped.');
      continue;
    }
    row.id = p.id;
    row.name = typeof p.name === 'string' ? p.name : null;
    if (p.object && p.object !== 'product') {
      row.status = 'skipped';
      row.messages.push(`This is a "${p.object}" object, not a product. Skipped.`);
      continue;
    }
    const code = p.tax_code && typeof p.tax_code === 'object' ? p.tax_code.id : p.tax_code;
    row.tax_code = typeof code === 'string' && code ? code : null;
    if (!row.tax_code) {
      row.status = 'fail';
      row.messages.push('No tax_code. Managed Payments Checkout rejects products without an eligible tax code.');
    } else if (!Object.prototype.hasOwnProperty.call(snapshot.codes, row.tax_code)) {
      row.status = 'fail';
      row.messages.push(`tax_code ${row.tax_code} is not in the eligible-code snapshot dated ${snapshot.retrieved || 'unknown'}.`);
    } else {
      row.tax_code_name = snapshot.codes[row.tax_code];
    }
    if (p.active === false) {
      if (row.status === 'ok') row.status = 'warn';
      row.messages.push('Product is archived (inactive).');
    }
  }
  const count = (s) => rows.filter((r) => r.status === s).length;
  return {
    summary: { total: rows.length, ok: count('ok'), warn: count('warn'), fail: count('fail'), skipped: count('skipped') },
    snapshot: { source: snapshot.source || null, retrieved: snapshot.retrieved || null, eligible_codes: Object.keys(snapshot.codes).length },
    notes,
    products: rows,
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { auditCatalog, extractProducts };
