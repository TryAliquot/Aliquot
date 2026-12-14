# Security policy

## Scope

This policy covers the Aliquot web app, API and settlement contracts in this repository. Elysium itself, tag registries, DEX venues, bridges, RPC providers and wallets are outside Aliquot's control.

## Reporting

Email **aliquotonely@atomicmail.io** with a concise report and reproduction steps. Do not open a public issue for a suspected vulnerability. Reports are acknowledged within 48 hours, and confirmed critical issues get a remediation plan within seven days where practical.

Please avoid accessing other users' data, disrupting live services, or submitting transactions without authorization. Good-faith reports are credited with the reporter's consent.

## Main attack surfaces

- Settlement that leaves funds in the contract or delivers to a stale or changed destination.
- Price-guard bypass, stale quotes and slippage outside the recipient's per-leg limit.
- Tag binding with stale registry ownership, expired names or zero destinations.
- Forged or replayed signed payloads and unsafe transaction construction.
- API authorization, CORS configuration and indexer data integrity.

## Current status

No contracts are deployed. The web app runs simulations only and never requests signatures for payments.
