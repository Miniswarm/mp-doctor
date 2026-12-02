#!/usr/bin/env node
'use strict';
// Rebuilds data/eligible-tax-codes.json from Stripe's public eligibility doc.
// Usage: node scripts/update-snapshot.js [path-to-saved-eligibility.md]
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = 'https://docs.stripe.com/payments/managed-payments/eligibility';

function parse(markdown) {
  const start = markdown.indexOf('Eligible tax codes');
  if (start === -1) throw new Error('"Eligible tax codes" section not found; the doc layout changed');
  const rest = markdown.slice(start);
  const end = rest.search(/\n## /);
  const section = end === -1 ? rest : rest.slice(0, end);
  const codes = {};
  for (const line of section.split('\n')) {
    const m = line.match(/^\|\s*`(txcd_\d+)`\s*\|\s*([^|]+?)\s*\|/);
    if (m) codes[m[1]] = m[2];
  }
  if (Object.keys(codes).length < 10) throw new Error('too few codes parsed; refusing to write snapshot');
  return codes;
}

async function main() {
  const file = process.argv[2];
  const markdown = file
    ? fs.readFileSync(file, 'utf8')
    : await (await fetch(SOURCE + '.md')).text();
  const codes = parse(markdown);
  const out = {
    source: SOURCE,
    retrieved: new Date().toISOString().slice(0, 10),
    note: 'Copy of the eligible product tax codes listed in Stripe\'s documentation on the retrieved date. Stripe can change this list at any time.',
    codes,
  };
  const target = path.join(__dirname, '..', 'data', 'eligible-tax-codes.json');
  fs.writeFileSync(target, JSON.stringify(out, null, 2) + '\n');
  console.log(`wrote ${Object.keys(codes).length} codes to ${target}`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { parse };
