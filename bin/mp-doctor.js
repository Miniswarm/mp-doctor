#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { audit, render, exitCode, redact } = require('../lib/audit');

// Every line printed goes through redact(), including argument and snapshot diagnostics.
const KEY = process.env.STRIPE_API_KEY || null;
const out = (text) => console.log(redact(text, KEY));
const err = (text) => console.error(redact(text, KEY));

const USAGE = `mp-doctor: read-only check of Stripe catalog products for Managed Payments tax codes

Usage:
  STRIPE_API_KEY=rk_... mp-doctor --products prod_A,prod_B [--json] [--snapshot file.json]

Options:
  --products <ids>   Comma-separated product IDs to check (required; repeatable)
  --json             Print the report as JSON
  --snapshot <file>  Use your own eligible-code snapshot instead of the bundled one
  --version, --help

The key is read from the STRIPE_API_KEY environment variable only. Use a restricted
key with read access to Products and Prices. mp-doctor only sends GET requests.

Exit codes: 0 no errors (warnings and info allowed), 1 errors found, 2 usage error or incomplete read.`;

function parseArgs(argv) {
  const opts = { products: [], json: false, snapshot: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--version') opts.version = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--products') opts.products.push(...value().split(','));
    else if (a.startsWith('--products=')) opts.products.push(...a.slice(11).split(','));
    else if (a === '--snapshot') opts.snapshot = value();
    else if (a.startsWith('--snapshot=')) opts.snapshot = a.slice(11);
    else throw new Error(`unknown argument: ${a}`);
  }
  opts.products = [...new Set(opts.products.map((s) => s.trim()).filter(Boolean))];
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    err(`${e.message}\n\n${USAGE}`);
    return 2;
  }
  if (opts.help) { out(USAGE); return 0; }
  if (opts.version) { out(require('../package.json').version); return 0; }
  if (opts.products.length === 0) {
    err(`No products selected. Pass --products with the product IDs to check.\n\n${USAGE}`);
    return 2;
  }
  const bad = opts.products.filter((id) => !/^[A-Za-z0-9_-]+$/.test(id));
  if (bad.length) { err(`Not valid product IDs: ${bad.join(', ')}`); return 2; }

  const key = KEY;
  if (!key) { err('STRIPE_API_KEY is not set. Use a restricted key with Products and Prices read access.'); return 2; }
  if (/^pk_/.test(key)) { err('STRIPE_API_KEY is a publishable key. Use a restricted (rk_...) key.'); return 2; }
  if (/^sk_/.test(key)) err('Warning: this is a full secret key. A restricted key with Products and Prices read access is enough.');

  let snapshot;
  const snapshotPath = opts.snapshot || path.join(__dirname, '..', 'data', 'eligible-tax-codes.json');
  try {
    snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  } catch (e) {
    err(`Cannot read snapshot ${snapshotPath}: ${e.message}`);
    return 2;
  }

  let report;
  try {
    report = await audit({ key, productIds: opts.products, snapshot });
  } catch (e) {
    err(`mp-doctor failed: ${e.message}`);
    return 2;
  }
  console.log(render(report, { json: opts.json, key }));
  return exitCode(report);
}

main().then((code) => { process.exitCode = code; });
