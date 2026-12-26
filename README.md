<p align="center">
  <img src="docs/brand/aliquot-banner.png" alt="Aliquot" width="100%" />
</p>

# Aliquot

Aliquot is receive-mix payments on Solana. A recipient picks a name and a mix once, for example 50% SOL, 30% USDC
and 20% USDT, and every payment to their pay link arrives split that way in a single transaction. The payer sends
whichever of SOL, USDC or USDT they hold.

**Aliquot deploys no Solana program.** The API assembles each payment from Solana's own programs (System, Token,
Associated Token, Memo, Compute Budget) and Jupiter's swap program, and hands the unsigned transaction to the payer's
wallet. Solana transactions are atomic: every share arrives at or above its minimum, or the whole payment reverts and
the payer keeps their tokens. The API never holds keys or funds.

> **Status: pre-launch. Not independently audited.**
> Payments are real Solana mainnet transactions. Every mix shape has been built and simulated against mainnet
> (`backend/scripts/smoke.ts`), but no payment has been made through Aliquot yet. The Aliquot fee is off
> (`FEE_BPS=0`). Start with small amounts.
>
> The Elysium contracts from v0.1.0 live on `main` and the `v0.1.0` tag; they are not part of this port.

## How it works

1. **Get paid.** The recipient connects a wallet, picks a name and a mix and signs a profile message (free; it moves no
   funds). The API stores the signed profile. Versions only go up, so an old profile can't be replayed.
2. **Pay.** The payer opens `aliquot…/<name>`, chooses a token and amount. The API quotes each swap on Jupiter and
   builds one v0 transaction: transfers for shares already in the payer's token, a Jupiter swap per other share with
   its minimum output, any token accounts the recipient lacks, and a memo naming the quote.
3. **Check, then sign.** Before the payer approves, their browser verifies the recipient's signature, confirms the quote
   pays that wallet that mix, and simulates the transaction to see each share arrive. The wallet signs and sends.
4. **Receipt.** The API reads the confirmed transaction and records a receipt from the recipient's balance changes. A
   watcher also records payments whose browser closed before confirming, and marks receipts finalized.

Phone wallets can pay without visiting the site: every pay page shows a Solana Pay transaction-request QR code.

## Features

- **Wallet connect** (Wallet Standard): every installed Solana wallet is discovered (Phantom, Solflare, Backpack and
  others). It reconnects silently on return visits, follows account switches made in the wallet, and on a phone
  browser offers one-tap "open in wallet" links. Connecting is part of the action ("Connect wallet to pay" connects
  and carries on), with no separate setup step.
- **Dashboard** (`/dashboard`): overview with a 30-day chart, Get paid (name, mix, price protection, share card with
  QR), Pay, Payments history with Solscan links, and Network health.
- **Pay links:** `/<name>` and `/w/<address>`. An address without a profile receives USDC.
- **Landing, guide and case study**, with illustrative arithmetic.

## Repository layout

| Path | Contents |
|---|---|
| `src/` | React 19 + TypeScript frontend (Vite), `@solana/kit`, Wallet Standard |
| `backend/` | tRPC API, transaction builder, receipt verifier and watcher (Bun, Express, Postgres). See [`backend/README.md`](backend/README.md) |
| `public/assets/` | Runtime marks, fonts, textures and token logos |
| `scripts/` | Built-preview server and browser verification scripts |
| `docs/` | Brand assets and third-party licenses |
| `deployments/` | What runs where (no program) |

## Run locally

Requires [Bun](https://bun.sh) 1.4+ and Node 22.12+.

```sh
bun install && (cd backend && bun install)
(cd backend && DATABASE_URL=pglite:./.data/dev bun run dev)   # API on :3001, embedded Postgres, mainnet reads
bun run dev                                                   # http://127.0.0.1:5188, proxies /api/aliquot to :3001
```

Set `ALIQUOT_API_URL` if the API runs on another port. See `.env.example` and `backend/.env.example`.

## Test and build

```sh
bun run build                 # typecheck and production build to dist/
bun run verify                # browser checks against the running dev server and API (needs Chrome)
cd backend && bun test        # 56 tests
cd backend && bun run smoke   # read-only: build and simulate three payments against mainnet
```

| Check | Result |
|---|---|
| Backend tests | 56 passed: builder, profile signatures, receipt verification, API, Solana Pay, RPC relay, watcher (PGlite) |
| Mainnet simulation | SOL → 50/30/20 and USDC → 40/30/30 simulate successfully at 957–1,098 bytes of 1,232 |
| Browser: wallet | 11 checks with a Wallet Standard fixture wallet: no wallet (desktop and phone), reject then connect, sign a profile, silent reconnect, account switch, a live quote checked by simulation, declining in the wallet. Nothing is ever sent |
| Browser: dashboard and pages | Navigation, connect prompts, lookups, network health, copy, anchors, no overflow at five widths |
| Audit | None yet |

## Deploy

The frontend deploys to Vercel from the repository root (`vercel.json`). The API is a Docker image (`backend/`) that
needs Postgres, a Solana RPC URL and, for production volumes, a Jupiter API key.

## Security

Report vulnerabilities privately: see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). `contracts/src/lib/TickMath.sol` is GPL-2.0-or-later; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
