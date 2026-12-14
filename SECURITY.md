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

- **Not deployed.** No Aliquot contract exists on any chain; see [deployments/README.md](deployments/README.md).
- **Not independently audited.** The contracts have had an internal review, static analysis (Slither, CI fails on
  Medium or above), unit, fuzz, invariant and fork tests, and an end-to-end run on a local Elysium fork. None of that
  replaces an independent audit, which is a deployment gate.
- The web app runs simulations only and never requests signatures for payments.
- The API never holds keys or sends transactions; it returns unsigned typed data and calldata.

## Supported versions

| Version | Supported |
|---|---|
| 0.1.x | Yes (pre-launch) |

## Known limitations

- Governance is a 48-hour timelock behind a governor that must be a Safe; the Safe does not exist yet.
- `PriceGuard` reads pool TWAPs and spot prices on Elysium. Thin liquidity makes it refuse conversions (payments then
  settle in USDC or the paying token), not mis-price them. `MIN_TWAP_LIQUIDITY` is a placeholder until measured.
- Bridged assets (USDC, kHYPE, KNTQ) carry their bridge's risk; Aliquot cannot detect a bridge failure on chain and
  the API reports bridge health as unknown (`null`).
