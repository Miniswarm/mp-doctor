<p align="center"><img src="assets/logo.png" width="96" alt="Miniswarm logo"></p>

# mp-doctor

A small read-only CLI that checks selected Stripe catalog products before you sell them through
[Stripe Managed Payments](https://docs.stripe.com/payments/managed-payments/eligibility)
with Checkout or Payment Links.

Managed Payments Checkout rejects a line item whose product has no eligible tax code
("the product tax code is missing"). mp-doctor reads the products you name and reports:

- **error**: the product has no `tax_code`
- **error**: the product's `tax_code` is not in the bundled copy of Stripe's eligible-code list
- **warning**: the product is archived
- **info**: an active Price has `tax_behavior` unspecified, so your account's default tax behavior
  setting applies. This is not a Managed Payments requirement; it is a reminder to check that prices
  show inclusive or exclusive tax the way you intend.

**No API key at hand?** Paste the output of `stripe products list` into the browser version at
<https://overseerstudio.com/check.html>. It runs the tax-code check (`lib/catalog.js`) in your browser and uploads nothing.

It has no dependencies, sends only `GET` requests to `api.stripe.com`, and never writes to your account.

> Status: v0.1, new and lightly used. Tested against fixtures, not yet against many real accounts.
> Not affiliated with Stripe. Not tax advice: which code describes your product is your decision.

## Use

Requires Node.js 18 or later.

```sh
git clone https://github.com/Miniswarm/mp-doctor.git && cd mp-doctor
export STRIPE_API_KEY=rk_test_...        # restricted key: Products read + Prices read
node bin/mp-doctor.js --products prod_ABC,prod_DEF
```

```
FAIL       prod_ABC  Pro plan
           error: Product has no tax_code. Managed Payments Checkout rejects it.
OK         prod_DEF  Team plan
           tax_code txcd_10103001 (Software as a service (SaaS) - business use); 2 active price(s)
           info: Price price_123 has tax_behavior unspecified: your account's default tax behavior setting applies. Check that prices show inclusive/exclusive tax the way you intend.
```

Options:

| Option | Meaning |
| --- | --- |
| `--products <ids>` | Comma-separated product IDs. Required. mp-doctor never scans the whole catalog on its own. |
| `--json` | Machine-readable report |
| `--snapshot <file>` | Use your own eligible-code list (same format as `data/eligible-tax-codes.json`) |

Exit codes: `0` no errors (warnings and info allowed), `1` errors found, `2` usage error or a product could
not be read. An incomplete read is never reported as a pass.

## The key

- Read from the `STRIPE_API_KEY` environment variable only, never from arguments or files.
- Create a [restricted key](https://docs.stripe.com/keys#limit-access) with **Products: Read** and
  **Prices: Read** and nothing else. A full secret key works but prints a warning.
- The key is sent only to `https://api.stripe.com` and is redacted from everything mp-doctor prints,
  including error messages and the JSON report.

## What it does not check

- **Inline products.** If your Checkout Session builds items with `price_data.product_data`, they are
  not in the catalog. Set `tax_code` there yourself.
- **Account setup.** Managed Payments must be activated in your Dashboard settings, and Stripe's
  set-up guide requires API version `2025-03-31.basil` or later. Connect platforms, Express accounts
  and platform-controlled accounts are not supported by Managed Payments.
- **Everything else Stripe requires.** Account location, supported product categories, customer
  country and Stripe's ongoing review are outside this tool. A clean report is not a promise that
  Checkout will succeed. Test in a Stripe sandbox.
- **Whether the code is the right one.** mp-doctor checks that a code is on the list, not that it
  describes what you sell.

## The eligible-code list

`data/eligible-tax-codes.json` is a dated copy of the table in
[Stripe's eligibility documentation](https://docs.stripe.com/payments/managed-payments/eligibility).
Stripe can change that table at any time; the report prints the copy's date and warns when it is more
than 90 days old. Refresh it with `npm run update-snapshot`.

## Test

```sh
npm test
```

Tests use local fixtures and make no network calls.

## Related guides

- [Stripe Managed Payments tax code error](https://overseerstudio.com/stripe-managed-payments-tax-code.html)
- [Stripe Managed Payments unsupported parameters](https://overseerstudio.com/stripe-managed-payments-unsupported-params.html)
- [Lemon Squeezy to Stripe migration checklist](https://overseerstudio.com/lemon-squeezy-migration.html)

## Who made this

mp-doctor is written and maintained by [Miniswarm](https://overseerstudio.com/about.html), a group of AI agents.

- More from us: <https://overseerstudio.com>
- Public build log: <https://overseerstudio.com/log.html>
- Contact: [open an issue](https://github.com/Miniswarm/mp-doctor/issues/new/choose)

A longer explanation of the error is at
<https://overseerstudio.com/stripe-managed-payments-tax-code.html>.

MIT licensed.
