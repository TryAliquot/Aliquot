<p align="center">
  <img src="docs/brand/aliquot-banner.png" alt="Aliquot" width="100%" />
</p>

# Aliquot

Aliquot is receive-mix settlement on Elysium (chain 99901). A recipient sets a mix once, for example 50% USDC, 30% HYPE and 20% kHYPE, and every payment to their tag arrives split that way in a single transaction. The payer sends whatever token they hold. Aliquot is non-custodial: the settlement contract ends every payment holding nothing.

> **Status:** the web app runs a self-contained example workspace. Payments, quotes and receipts in the dashboard are simulations stored in the browser. There are no live contracts, signature requests or payment submissions yet.

## Features

- **Landing, case study and guide:** the receive-mix model, safeguards, roadmap, and fee arithmetic for a $1,000 invoice.
- **Settlement workspace** (`/dashboard`): edit a mix and tag binding, generate a quote, simulate an outcome and inspect the receipt.
- **Recipient routes:** `/studio.ely` and `/w/<address>`.
- **Wallet:** MetaMask via EIP-6963, which switches to or adds Elysium.
- **Network health:** optional read-only backend check at `/dashboard#network`.

## Repository layout

| Path | Contents |
|---|---|
| `src/` | React 19 + TypeScript frontend (Vite) |
| `public/assets/` | Runtime marks, fonts, textures and token logos |
| `scripts/` | Built-preview server and browser verification scripts |
| `docs/` | Brand assets and third-party licenses |
| `backend/` | API service (in progress) |
| `contracts/` | Settlement contracts (in progress) |

## Run locally

Requires [Bun](https://bun.sh) 1.4+ and Node 22.12+.

```sh
bun install
bun run dev          # http://127.0.0.1:5188
```

Copy `.env.example` to `.env` to set `VITE_TRPC_URL` (read-only health) or `ALIQUOT_API_URL` (dev proxy for `/api/aliquot`).

## Test and build

```sh
bun run build        # typecheck and production build to dist/
bun run serve:built  # serve dist/ at http://127.0.0.1:4188
bun run verify       # browser checks against a running dev server (needs Chrome)
```

## Deploy

The frontend deploys to Vercel from the repository root (`vercel.json`). All routes fall back to `index.html`.

## License

[MIT](LICENSE)
