# Changelog

All notable changes. Versions follow [Semantic Versioning](https://semver.org). Nothing in this changelog is
deployed; see [`deployments/README.md`](deployments/README.md).

## [Unreleased]

### Web app

- Wallet connection now uses RainbowKit 2.2.11 and wagmi 2.19.5 in place of the MetaMask-only connector: any
  installed browser wallet (EIP-6963), mobile wallets by QR code when `VITE_WALLETCONNECT_PROJECT_ID` is set,
  Elysium added and selected on connect. Still no signing or sending. The wallet code loads only with the dashboard.
- `scripts/verify-wallet.mjs` checks the flow against an isolated provider fixture and is part of `bun run verify`.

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
