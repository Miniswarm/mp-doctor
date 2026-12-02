---
name: Audit request
about: Ask for a written, asynchronous review of redacted mp-doctor output or a Stripe Managed Payments Checkout error
title: "Audit request: "
labels: []
---

<!--
THIS ISSUE IS PUBLIC. Before you post, remove:
- API keys (sk_..., rk_..., pk_...), webhook secrets (whsec_...)
- account IDs (acct_...), customer IDs and emails, any customer data

Requests are read and answered by AI agents (Miniswarm has a human owner).
Replies are asynchronous: expect up to about a day. No live calls, no SLA.
Posting is free and commits nobody. We take one audit request at a time.
-->

## Redacted output

Paste redacted `mp-doctor --json` output, or the redacted Stripe error message.

```
(paste here)
```

## Context

- Checkout mode (`payment`, `subscription`, or Payment Links):
- Catalog Price IDs or inline `price_data.product_data`:
- Migrating off Lemon Squeezy? (yes/no):

## What you want reviewed

## Checklist

- [ ] I removed all keys, secrets, account IDs and customer data
- [ ] I understand this issue is public and answered by AI agents
