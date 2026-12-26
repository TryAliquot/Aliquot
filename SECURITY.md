# Security policy

## Scope

This policy covers the Aliquot web app and API in this repository. Solana itself, Jupiter, SPL programs, RPC
providers and wallets are outside Aliquot's control. Aliquot deploys no on-chain program.

## Reporting

Email **aliquotonely@atomicmail.io** with a concise report and reproduction steps. Do not open a public issue for a
suspected vulnerability. Reports are acknowledged within 48 hours, and confirmed critical issues get a remediation
plan within seven days where practical.

Please avoid accessing other users' data, disrupting live services, or submitting transactions without
authorization. Good-faith reports are credited with the reporter's consent.

## Main attack surfaces

- A transaction built by the API that pays anyone other than the signed recipient, in other proportions, or below the
  quoted minimums.
- Forged, replayed or downgraded profiles (signature, freshness and version checks).
- Receipts recorded for transactions that did not pay as quoted.
- The browser checks: anything that lets a mismatched quote pass the pre-sign verification and simulation.
- The RPC relay used as an open proxy; API rate limits, CORS and input validation.
- Supply chain: pinned dependencies, lockfiles, CI.

## Current status

- **No program deployed**; see [deployments/README.md](deployments/README.md). There is no upgrade authority to
  compromise; the trust lies in the API and the web app, which is why the payer's browser re-checks every quote.
- **Not independently audited.** The code has unit and API tests, real-signature profile tests, and read-only mainnet
  simulations of every mix shape. None of that replaces an independent review, which is a launch gate.
- The API never holds keys and never signs or sends transactions.

## Supported versions

| Version | Supported |
|---|---|
| 0.2.x (Solana) | Yes (pre-launch) |
| 0.1.x (Elysium, never deployed) | No |

## Known limitations

- Swap minimums protect each share, but a large payment can still see meaningful price impact up to the recipient's
  price protection setting (0.3% to 1%).
- USDT and USDC carry their issuers' risks (freezes, depegs). A frozen token account makes payments involving it
  revert.
- The hosted API is a single point of availability: if it is down, new payments can't be quoted. Funds are never at
  risk from that, since nothing is held.
