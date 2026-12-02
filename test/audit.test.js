'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const path = require('node:path');
const { audit, formatText, render, exitCode, redact } = require('../lib/audit');
const { parse } = require('../scripts/update-snapshot');

const KEY = 'rk_test_FAKEKEYFORTESTS123';
const NOW = new Date('2026-12-10T00:00:00Z');
const SNAP = { source: 'fixture', retrieved: '2026-12-02', codes: { txcd_10103001: 'SaaS - business use' } };

function res(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// Fake Stripe: products map + prices map (array of pages per product). Records every call.
function fakeStripe({ products = {}, prices = {} }) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    const u = new URL(url);
    if (u.pathname.startsWith('/v1/products/')) {
      const id = decodeURIComponent(u.pathname.split('/').pop());
      const p = products[id];
      if (!p) return res(404, { error: { message: `No such product: '${id}'` } });
      if (p.__status) return res(p.__status, p.body);
      return res(200, { id, active: true, name: id, ...p });
    }
    if (u.pathname === '/v1/prices') {
      const id = u.searchParams.get('product');
      const pages = prices[id] || [[]];
      const after = u.searchParams.get('starting_after');
      const idx = after ? pages.findIndex((pg) => pg.length && pg[pg.length - 1].id === after) + 1 : 0;
      if (pages[idx] === 'FAIL') return res(500, { error: { message: 'boom' } });
      return res(200, { object: 'list', data: pages[idx], has_more: idx < pages.length - 1 });
    }
    return res(404, { error: { message: 'unknown path' } });
  };
  return { impl, calls };
}

const run = (stripe, ids, snapshot = SNAP) =>
  audit({ key: KEY, productIds: ids, snapshot, fetchImpl: stripe.impl, now: NOW });

test('eligible code and specified tax behavior passes', async () => {
  const s = fakeStripe({ products: { prod_ok: { tax_code: 'txcd_10103001' } },
    prices: { prod_ok: [[{ id: 'price_1', tax_behavior: 'exclusive' }]] } });
  const r = await run(s, ['prod_ok']);
  assert.equal(r.status, 'ok');
  assert.equal(exitCode(r), 0);
  assert.equal(r.products[0].tax_code_name, 'SaaS - business use');
  assert.equal(r.products[0].active_prices, 1);
});

test('missing tax code is an error', async () => {
  const s = fakeStripe({ products: { prod_none: { tax_code: null } } });
  const r = await run(s, ['prod_none']);
  assert.equal(r.status, 'findings');
  assert.equal(exitCode(r), 1);
  assert.equal(r.products[0].errors[0].code, 'tax_code_missing');
});

test('code outside the snapshot is an error; expanded tax_code objects are read', async () => {
  const s = fakeStripe({ products: { prod_phys: { tax_code: { id: 'txcd_99999999', name: 'Physical' } } } });
  const r = await run(s, ['prod_phys']);
  assert.equal(r.products[0].errors[0].code, 'tax_code_not_in_snapshot');
  assert.equal(r.products[0].tax_code, 'txcd_99999999');
});

test('unspecified tax behavior is info-only and exits 0', async () => {
  const s = fakeStripe({ products: { prod_w: { tax_code: 'txcd_10103001' } },
    prices: { prod_w: [[{ id: 'price_u', tax_behavior: 'unspecified' }, { id: 'price_i', tax_behavior: 'inclusive' }]] } });
  const r = await run(s, ['prod_w']);
  assert.equal(r.status, 'ok');
  assert.equal(exitCode(r), 0);
  assert.deepEqual(r.products[0].info.map((w) => w.price), ['price_u']);
  assert.equal(r.products[0].warnings.length, 0);
  assert.match(formatText(r), /^OK/);
  assert.match(formatText(r), /info: Price price_u/);
});

test('prices are paginated to the end', async () => {
  const page = (a, b) => Array.from({ length: b - a }, (_, i) => ({ id: `price_${a + i}`, tax_behavior: 'exclusive' }));
  const s = fakeStripe({ products: { prod_p: { tax_code: 'txcd_10103001' } },
    prices: { prod_p: [page(0, 100), page(100, 200), [{ id: 'price_last', tax_behavior: 'unspecified' }]] } });
  const r = await run(s, ['prod_p']);
  assert.equal(r.products[0].active_prices, 201);
  assert.equal(r.products[0].info.length, 1);
  const priceCalls = s.calls.filter((c) => c.url.includes('/v1/prices'));
  assert.equal(priceCalls.length, 3);
  assert.ok(priceCalls.every((c) => c.url.includes('active=true')));
  assert.ok(priceCalls[2].url.includes('starting_after=price_199'));
});

test('unreadable product makes the run incomplete, not a pass', async () => {
  const s = fakeStripe({ products: { prod_ok: { tax_code: 'txcd_10103001' } } });
  const r = await run(s, ['prod_ok', 'prod_gone']);
  assert.equal(r.status, 'incomplete');
  assert.equal(exitCode(r), 2);
  assert.match(r.products[1].incomplete, /404/);
  assert.match(formatText(r), /INCOMPLETE/);
});

test('failure midway through price pages is incomplete', async () => {
  const s = fakeStripe({ products: { prod_h: { tax_code: 'txcd_10103001' } },
    prices: { prod_h: [[{ id: 'price_a', tax_behavior: 'exclusive' }], 'FAIL'] } });
  const r = await run(s, ['prod_h']);
  assert.equal(r.status, 'incomplete');
  assert.equal(r.products[0].active_prices, null);
});

test('incomplete outranks findings', async () => {
  const s = fakeStripe({ products: { prod_none: { tax_code: null } } });
  const r = await run(s, ['prod_none', 'prod_gone']);
  assert.equal(exitCode(r), 2);
});

test('stale or undated snapshot adds a note', async () => {
  const s = fakeStripe({ products: { prod_ok: { tax_code: 'txcd_10103001' } } });
  const old = await run(s, ['prod_ok'], { ...SNAP, retrieved: '2026-01-01' });
  assert.match(old.notes[0], /days old/);
  const undated = await run(s, ['prod_ok'], { codes: SNAP.codes });
  assert.match(undated.notes[0], /no valid/);
  const fresh = await run(s, ['prod_ok']);
  assert.equal(fresh.notes.length, 0);
});

test('empty snapshot is rejected', async () => {
  const s = fakeStripe({});
  await assert.rejects(run(s, ['prod_x'], { retrieved: '2026-12-02', codes: {} }), /codes/);
});

test('only GET requests to api.stripe.com; key never appears in output', async () => {
  const s = fakeStripe({
    products: { prod_ok: { tax_code: 'txcd_10103001' },
      prod_leak: { __status: 401, body: { error: { message: `Invalid API Key provided: ${KEY}` } } } },
  });
  const r = await run(s, ['prod_ok', 'prod_leak']);
  for (const c of s.calls) {
    assert.equal(c.init.method, 'GET');
    assert.equal(new URL(c.url).origin, 'https://api.stripe.com');
    assert.equal(c.init.body, undefined);
  }
  assert.ok(!JSON.stringify(r).includes(KEY));
  assert.ok(!formatText(r).includes(KEY));
  assert.equal(redact('x sk_live_abc123 y'), 'x [redacted] y');
});

test('network errors are incomplete and redacted', async () => {
  const impl = async () => { throw new Error(`connect failed for ${KEY}`); };
  const r = await audit({ key: KEY, productIds: ['prod_a'], snapshot: SNAP, fetchImpl: impl, now: NOW });
  assert.equal(r.status, 'incomplete');
  assert.ok(!JSON.stringify(r).includes(KEY));
});

test('bundled snapshot is well formed', () => {
  const snap = require('../data/eligible-tax-codes.json');
  assert.match(snap.retrieved, /^\d{4}-\d{2}-\d{2}$/);
  const ids = Object.keys(snap.codes);
  assert.ok(ids.length >= 10);
  assert.ok(ids.every((id) => /^txcd_\d+$/.test(id)));
});

test('snapshot parser reads only the eligible-codes table', () => {
  const rows = Array.from({ length: 12 }, (_, i) => `| \`txcd_100000${String(i).padStart(2, '0')}\` | Name ${i} | text |`).join('\n');
  const md = `# Doc\n| \`txcd_00000001\` | Outside | x |\n#### Eligible tax codes\n| Tax code | Category name | Use |\n| --- | --- | --- |\n${rows}\n## Customer eligibility\n| \`txcd_00000002\` | After | x |\n`;
  const codes = parse(md);
  assert.equal(Object.keys(codes).length, 12);
  assert.equal(codes.txcd_10000003, 'Name 3');
  assert.throws(() => parse('# nothing here'), /not found/);
});

const BIN = path.join(__dirname, '..', 'bin', 'mp-doctor.js');
const cli = (args, env = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });

test('CLI: usage errors exit 2 before any network call', () => {
  assert.equal(cli([]).status, 2);
  assert.equal(cli(['--products', 'prod_a']).status, 2); // no key
  assert.equal(cli(['--products', 'prod_a'], { STRIPE_API_KEY: 'pk_test_x' }).status, 2);
  assert.equal(cli(['--products', '../evil'], { STRIPE_API_KEY: KEY }).status, 2);
  assert.equal(cli(['--bogus']).status, 2);
  assert.equal(cli(['--products']).status, 2);
  assert.match(execFileSync(process.execPath, [BIN, '--help'], { encoding: 'utf8' }), /read-only/);
});

test('rendered text and JSON never contain a key, even one echoed inside report fields', async () => {
  const leaked = 'sk_live_OTHERKEY999';
  const s = fakeStripe({ products: { prod_leak: { tax_code: null, name: `Plan ${KEY} ${leaked}` } } });
  const r = await run(s, ['prod_leak']);
  for (const json of [false, true]) {
    const outText = render(r, { json, key: KEY });
    assert.ok(!outText.includes(KEY));
    assert.ok(!outText.includes(leaked));
    assert.match(outText, /\[redacted\]/);
  }
});

test('CLI argument and snapshot diagnostics are redacted', () => {
  const bin = path.join(__dirname, '..', 'bin', 'mp-doctor.js');
  const env = { ...process.env, STRIPE_API_KEY: KEY };
  for (const args of [[`--${KEY}`], ['--products', `prod_x,${KEY}!`], ['--products', 'prod_x', '--snapshot', `/nonexistent/${KEY}.json`]]) {
    const r = spawnSync(process.execPath, [bin, ...args], { env, encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.ok(!(r.stdout + r.stderr).includes(KEY), args.join(' '));
  }
});

test('price listing failure after product load: errors shown, counted only as not fully read', async () => {
  const s = fakeStripe({ products: { prod_half: { tax_code: null } }, prices: { prod_half: ['FAIL'] } });
  const r = await run(s, ['prod_half']);
  assert.equal(exitCode(r), 2);
  const text = formatText(r);
  assert.match(text, /error: Product has no tax_code/);
  assert.match(text, /0 with errors, 0 with warnings only, 1 not fully read/);
});
