'use strict';
// Read-only audit of selected Stripe catalog products for Managed Payments tax-code readiness.

const API = 'https://api.stripe.com';
const STALE_AFTER_DAYS = 90;

class ReadError extends Error {}

function redact(text, key) {
  let out = String(text);
  if (key) out = out.split(key).join('[redacted]');
  return out.replace(/\b(sk|rk)_(live|test)_[A-Za-z0-9]+/g, '[redacted]');
}

async function getJson(fetchImpl, key, path) {
  let res;
  try {
    res = await fetchImpl(API + path, {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
    });
  } catch (e) {
    throw new ReadError(`network error: ${redact(e.message, key)}`);
  }
  let body;
  try {
    body = await res.json();
  } catch {
    throw new ReadError(`HTTP ${res.status} with a non-JSON body`);
  }
  if (!res.ok) {
    const msg = body && body.error && body.error.message ? body.error.message : 'request failed';
    throw new ReadError(`HTTP ${res.status}: ${redact(msg, key)}`);
  }
  return body;
}

async function listActivePrices(fetchImpl, key, productId) {
  const prices = [];
  let after = null;
  for (let page = 0; page < 1000; page++) {
    const q = new URLSearchParams({ product: productId, active: 'true', limit: '100' });
    if (after) q.set('starting_after', after);
    const body = await getJson(fetchImpl, key, `/v1/prices?${q}`);
    if (!body || !Array.isArray(body.data)) throw new ReadError('unexpected price list response');
    prices.push(...body.data);
    if (!body.has_more) return prices;
    if (body.data.length === 0) throw new ReadError('price list said has_more but returned no rows');
    after = body.data[body.data.length - 1].id;
  }
  throw new ReadError('price list did not end after 1000 pages');
}

function snapshotAgeDays(snapshot, now) {
  const t = Date.parse(snapshot && snapshot.retrieved);
  if (Number.isNaN(t)) return null;
  return Math.floor((now.getTime() - t) / 86400000);
}

function validateSnapshot(snapshot) {
  if (!snapshot || typeof snapshot.codes !== 'object' || snapshot.codes === null ||
      Object.keys(snapshot.codes).length === 0) {
    throw new Error('snapshot has no "codes" map');
  }
}

/**
 * @returns {Promise<object>} report: { status: 'ok'|'findings'|'incomplete', products: [...], snapshot: {...}, notes: [...] }
 */
async function audit({ key, productIds, snapshot, fetchImpl = fetch, now = new Date() }) {
  validateSnapshot(snapshot);
  const notes = [];
  const age = snapshotAgeDays(snapshot, now);
  if (age === null) {
    notes.push('The eligible-code snapshot has no valid "retrieved" date. Check it against Stripe\'s current list.');
  } else if (age > STALE_AFTER_DAYS) {
    notes.push(`The eligible-code snapshot is ${age} days old. Check results against Stripe's current list or update the snapshot.`);
  }

  const products = [];
  for (const id of productIds) {
    const entry = { id, name: null, active: null, tax_code: null, tax_code_name: null,
      active_prices: null, errors: [], warnings: [], info: [], incomplete: null };
    products.push(entry);
    try {
      const product = await getJson(fetchImpl, key, `/v1/products/${encodeURIComponent(id)}`);
      entry.name = product.name || null;
      entry.active = product.active !== false;
      const code = product.tax_code && typeof product.tax_code === 'object' ? product.tax_code.id : product.tax_code;
      entry.tax_code = code || null;
      if (!entry.active) entry.warnings.push({ code: 'product_inactive', message: 'Product is archived (inactive).' });
      if (!code) {
        entry.errors.push({ code: 'tax_code_missing', message: 'Product has no tax_code. Managed Payments Checkout rejects it.' });
      } else if (!Object.prototype.hasOwnProperty.call(snapshot.codes, code)) {
        entry.errors.push({ code: 'tax_code_not_in_snapshot',
          message: `tax_code ${code} is not in the eligible-code snapshot dated ${snapshot.retrieved || 'unknown'}.` });
      } else {
        entry.tax_code_name = snapshot.codes[code];
      }
      const prices = await listActivePrices(fetchImpl, key, id);
      entry.active_prices = prices.length;
      for (const p of prices) {
        if (!p.tax_behavior || p.tax_behavior === 'unspecified') {
          entry.info.push({ code: 'price_tax_behavior_unspecified', price: p.id,
            message: `Price ${p.id} has tax_behavior unspecified: your account's default tax behavior setting applies. Check that prices show inclusive/exclusive tax the way you intend.` });
        }
      }
    } catch (e) {
      if (!(e instanceof ReadError)) throw e;
      entry.incomplete = e.message;
    }
  }

  let status = 'ok';
  if (products.some((p) => p.errors.length)) status = 'findings';
  if (products.some((p) => p.incomplete)) status = 'incomplete';
  return {
    status,
    snapshot: { source: snapshot.source || null, retrieved: snapshot.retrieved || null,
      age_days: age, eligible_codes: Object.keys(snapshot.codes).length },
    notes,
    products,
    scope: 'Catalog data only: product tax codes, plus a note on active price tax behavior. Stripe applies further account, product and customer eligibility rules that this tool does not check. Inline products created with price_data.product_data are not in the catalog and are not covered.',
  };
}

function formatText(report) {
  const lines = [];
  for (const p of report.products) {
    const mark = p.incomplete ? 'INCOMPLETE' : p.errors.length ? 'FAIL' : p.warnings.length ? 'WARN' : 'OK';
    lines.push(`${mark.padEnd(10)} ${p.id}${p.name ? `  ${p.name}` : ''}`);
    if (p.incomplete) lines.push(`           could not read completely: ${p.incomplete}`);
    if (p.tax_code) lines.push(`           tax_code ${p.tax_code}${p.tax_code_name ? ` (${p.tax_code_name})` : ''}${p.active_prices === null ? '' : `; ${p.active_prices} active price(s)`}`);
    for (const e of p.errors) lines.push(`           error: ${e.message}`);
    for (const w of p.warnings) lines.push(`           warning: ${w.message}`);
    for (const i of p.info) lines.push(`           info: ${i.message}`);
  }
  lines.push('');
  const n = (f) => report.products.filter(f).length;
  lines.push(`${report.products.length} product(s) checked: ${n((p) => !p.incomplete && p.errors.length)} with errors, ` +
    `${n((p) => !p.incomplete && !p.errors.length && p.warnings.length)} with warnings only, ${n((p) => p.incomplete)} not fully read.`);
  lines.push(`Eligible-code snapshot: ${report.snapshot.eligible_codes} codes, retrieved ${report.snapshot.retrieved || 'unknown'} from ${report.snapshot.source || 'unknown'}`);
  for (const note of report.notes) lines.push(`Note: ${note}`);
  if (report.status === 'incomplete') lines.push('Result is INCOMPLETE: at least one product could not be read. Do not treat this as a pass.');
  lines.push(report.scope);
  return lines.join('\n');
}

// Final output boundary: everything the CLI prints goes through redact().
function render(report, { json = false, key = null } = {}) {
  return redact(json ? JSON.stringify(report, null, 2) : formatText(report), key);
}

function exitCode(report) {
  return report.status === 'ok' ? 0 : report.status === 'findings' ? 1 : 2;
}

module.exports = { audit, formatText, render, exitCode, redact, STALE_AFTER_DAYS };
