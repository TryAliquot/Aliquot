# Changelog

All notable changes. Versions follow [Semantic Versioning](https://semver.org). Nothing in this changelog is
hosted yet; see [`deployments/README.md`](deployments/README.md).

## [Unreleased]

Aliquot ported to Solana on the `solana` branch: **no on-chain program**, mix tokens SOL, USDC and USDT, names stored
by the API, pay-and-deliver in one atomic transaction (no escrow, no refunds). Planned as 0.2.0. Not deployed. Not
independently audited.

### Removed

- The Elysium contracts, their CI, the ABI generator, indexer, guard sampler and chain verification runner. They stay
  on `main` and the `v0.1.0` tag.
- RainbowKit, wagmi and viem; the local payment simulator.

### Backend

- Transaction builder (`src/solana/build.ts`): one unsigned v0 transaction per payment from System, Token,
  Associated Token, Memo and Compute Budget instructions plus Jupiter swaps delivered straight to the recipient.
  Single wSOL wrap for SOL input, account-budget step-down to fit 1,232 bytes, simulation, priority fees, one
  automatic re-quote on a price move.
- Signed profiles (ed25519, versioned, ±15 min freshness) with names in Postgres.
- `confirm` and a watcher that record receipts only from confirmed on-chain balance changes and mark them finalized.
- Solana Pay transaction requests at `/pay/:to`; a read-only, allowlisted browser RPC relay at `/rpc`.
- `DATABASE_URL=pglite:<dir>` for local development without Postgres.
- `scripts/smoke.ts`: read-only mainnet build and simulation of three payments. It found and fixed the
  double-wrap bug (Jupiter's per-swap cleanup closing the payer's wSOL account).
- 56 tests.

### Web app

- Wallet Standard connection: every installed Solana wallet, silent reconnect, account switches followed, deep links
  into wallet apps on phones, install links on desktop, a calm retry after a rejected request.
- Get paid: name with live availability, mix presets and sliders, price protection, one signature, share card with
  QR. Pay: balances and Max, review with a countdown, browser verification and simulation before signing, live
  confirmation, Solana Pay QR. Payments history and a 30-day overview; Network health with no deployed program.
- Landing, guide and case study rewritten for Solana.
- `bun run verify` rewritten: a Wallet Standard fixture wallet with real ed25519 signatures (and a watch-only mode
  for a live quote check) that fails the run if the app ever asks it to send.

## [0.1.0] - 2026-12-14

First tagged release of the code. **Not deployed. Not independently audited.**

### Contracts (`contracts/`)

- `TagRouter`: pay a tag or wallet in any token and deliver the recipient's receive-mix in one transaction. No owner,
  setter or pause. Settlement ladder: mix leg, then USDC, then the paying token, then revert `NothingSettles`.
  Ends every payment holding nothing.
- `MixRegistry`, `TagBinding` (with `.ely` and `.hl` adapters), `AssetAllowlist`, `PriceGuard`, `FeeVault`. Every add
  or raise waits a 48 h delay, proposals expire after 7 days, fees are capped at 50 bps.
- `SigLib`: signatures are checked with ECDSA first, then ERC-1271, so EIP-7702 delegated EOAs can sign mixes and
  bindings. Found by the anvil end-to-end test; regression tests added.
- `Deploy.s.sol` shares one deployment path with `DeployLocal`, which only the published anvil test account can run.
- 152 tests (unit, fuzz, 6 invariants, 7 read-only fork tests); 98.7 % line coverage of `src/`; Slither clean at
  Medium and above.

### Backend (`backend/`)

- tRPC API: health, assets, mixes, tags, bindings, quotes, transactions, receipts, stats. Reports "not deployed"
  until contract addresses are configured.
- Planner that mirrors the router's arithmetic; returns a plan-derived gas limit with each transaction.
- Indexer with reorg rewind and finality marking; price-guard sampler.
- EIP-712 and params-hash vectors pinned against the contracts.
- 59 tests on PGlite, plus a 3-test end-to-end suite on an anvil fork of Elysium.
- Read-only chain verification runner; output in `docs/verification/`.

### CI

- Contracts: format, build, tests, fork tests, coverage gate (90 % lines), Slither `--fail-medium`.
- Backend: typecheck, tests, ABI drift check, anvil end-to-end, Docker image with `/health` smoke test.
- Gitleaks over full history. All actions pinned by commit SHA; workflows run read-only.

### Web app

- Example workspace with simulated payments (no live contracts, signatures or submissions).
