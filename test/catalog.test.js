'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { auditCatalog } = require('../lib/catalog');
const snapshot = require('../data/eligible-tax-codes.json');
const good = Object.keys(snapshot.codes)[0];
const now = new Date(snapshot.retrieved);

test('list object: ok, missing, ineligible, archived', () => {
  const r = auditCatalog({ object: 'list', has_more: false, data: [
    { id: 'prod_1', object: 'product', name: 'A', tax_code: good, active: true },
    { id: 'prod_2', object: 'product', name: 'B', tax_code: null },
    { id: 'prod_3', object: 'product', tax_code: 'txcd_99999999' },
    { id: 'prod_4', object: 'product', tax_code: { id: good }, active: false },
  ] }, snapshot, now);
  assert.deepStrictEqual(r.products.map((p) => p.status), ['ok', 'fail', 'fail', 'warn']);
  assert.deepStrictEqual(r.summary, { total: 4, ok: 1, warn: 1, fail: 2, skipped: 0 });
  assert.strictEqual(r.products[0].tax_code_name, snapshot.codes[good]);
  assert.strictEqual(r.notes.length, 0);
});

test('array, single product, truncated list, non-products', () => {
  assert.strictEqual(auditCatalog([{ id: 'prod_1', tax_code: good }], snapshot, now).summary.ok, 1);
  assert.strictEqual(auditCatalog({ id: 'prod_1', object: 'product' }, snapshot, now).summary.fail, 1);
  assert.match(auditCatalog({ data: [], has_more: true }, snapshot, now).notes[0], /has_more/);
  const r = auditCatalog([{ id: 'price_1', object: 'price' }, 5], snapshot, now);
  assert.strictEqual(r.summary.skipped, 2);
});

test('rejects other shapes and prototype keys; flags stale snapshot', () => {
  assert.throws(() => auditCatalog('x', snapshot, now));
  assert.throws(() => auditCatalog({ foo: 1 }, snapshot, now));
  assert.strictEqual(auditCatalog([{ id: 'p', tax_code: 'constructor' }], snapshot, now).summary.fail, 1);
  assert.strictEqual(auditCatalog([], snapshot, new Date('2030-01-01')).notes.length, 1);
});
