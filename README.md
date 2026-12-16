<p align="center">
  <img src="docs/brand/aliquot-banner.png" alt="Aliquot" width="100%" />
</p>

# Aliquot

Aliquot is receive-mix settlement on Elysium (chain 99901). A recipient sets a mix once, for example 50% USDC, 30% HYPE and 20% kHYPE, and every payment to their tag arrives split that way in a single transaction. The payer sends whatever token they hold. Aliquot is non-custodial: the settlement contract ends every payment holding nothing.

> **Status: pre-launch. Not deployed. Not independently audited.**
> The settlement contracts and the API are built and tested (v0.1.0), but no Aliquot contract exists on any chain, so there are no official addresses ([`deployments/`](deployments/README.md)). The web app runs a self-contained example workspace: payments, quotes and receipts in the dashboard are simulations stored in the browser. Parameters in `contracts/script/Config.sol` are proposals. The contracts have had an internal review only.

## Features

- **Landing, case study and guide:** the receive-mix model, safeguards, roadmap, and fee arithmetic for a $1,000 invoice.
- **Settlement workspace** (`/dashboard`): edit a mix and tag binding, generate a quote, simulate an outcome and inspect the receipt.
- **Recipient routes:** `/studio.ely` and `/w/<address>`.
- **Wallet:** RainbowKit + wagmi. Any installed browser wallet (EIP-6963), plus mobile wallets by QR code when `VITE_WALLETCONNECT_PROJECT_ID` is set. Connecting adds and switches to Elysium. The workspace never asks the wallet to sign or send.
- **Network health:** optional read-only backend check at `/dashboard#network`.

## Repository layout

| Path | Contents |
|---|---|
| `src/` | React 19 + TypeScript frontend (Vite) |
| `public/assets/` | Runtime marks, fonts, textures and token logos |
| `scripts/` | Built-preview server and browser verification scripts |
| `docs/` | Brand assets and third-party licenses |
| `contracts/` | Settlement contracts (Foundry): router, registries, price guard, fee vault. See [`contracts/README.md`](contracts/README.md) |
| `backend/` | tRPC API, indexer and guard sampler (Bun, Express, Postgres, viem). See [`backend/README.md`](backend/README.md) |
| `deployments/` | Deployed addresses (none yet) |
| `docs/verification/` | Read-only checks of the chain facts the contracts depend on |

## Run locally

Requires [Bun](https://bun.sh) 1.4+ and Node 22.12+.

```sh
bun install
bun run dev          # http://127.0.0.1:5188
```

Copy `.env.example` to `.env` to set `VITE_TRPC_URL` (read-only health), `VITE_WALLETCONNECT_PROJECT_ID` (optional, mobile wallets) or `ALIQUOT_API_URL` (dev proxy for `/api/aliquot`).

## Test and build

```sh
bun run build        # typecheck and production build to dist/
bun run serve:built  # serve dist/ at http://127.0.0.1:4188
bun run verify       # browser checks against a running dev server (needs Chrome)
```

Contracts and backend:

```sh
cd contracts && forge test           # 145 tests; add ELY_RPC_URL for the 7 read-only fork tests
cd backend && bun test               # 59 tests; ANVIL_E2E=1 bun test tests/e2e.anvil.test.ts for the fork end-to-end
```

| Check (v0.1.0) | Result |
|---|---|
| Contract tests | 152 passed (unit, fuzz, 6 invariants at 32,768 calls, 7 fork tests at Elysium block 13,389,453) |
| Contract line coverage | 98.7 % of `src/` (CI gate 90 %) |
| Slither 0.11.3 | 0 Medium or High; reviewed Low sites annotated in place |
| Backend tests | 59 passed; 3 end-to-end on an anvil fork of Elysium |
| Audit | None yet. Internal review only |

## Deploy

The frontend deploys to Vercel from the repository root (`vercel.json`). All routes fall back to `index.html`.

## Security

Report vulnerabilities privately: see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). `contracts/src/lib/TickMath.sol` is GPL-2.0-or-later; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
