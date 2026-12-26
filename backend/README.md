# Aliquot backend

API for Aliquot on Solana. **Aliquot deploys no program.** This service stores signed receive-mix profiles, builds
each payment as one unsigned v0 transaction from Solana's own programs and Jupiter's swap program, and records
receipts from confirmed transactions. **It holds no key and never signs or sends a transaction**: the payer's wallet
does both.

Stack: Bun 1.4.5, Express 5, tRPC 11 at `/trpc`, Postgres (`pg`; PGlite for tests and local development),
`@solana/kit` 8.7, `@solana-program/*`, `@noble/curves`, zod. Exact versions are pinned in `package.json` and `bun.lock`.

## Procedures and routes

| Procedure / route | What it does |
|---|---|
| `meta` | Cluster, fee, quote TTL, the three mix tokens |
| `profile.get`, `profile.available`, `profile.draft`, `profile.save` | Read a profile; check a name; the exact message to sign (next version, issued now); save a signed profile |
| `recipient` | Resolve a name or address to a wallet and its mix (USDC 100% without a profile) |
| `quote` | Build and simulate the payment; returns the unsigned transaction, each share's minimum, fees and rent |
| `confirm` | Verify a sent transaction against its quote and record the receipt (idempotent) |
| `receipts.bySignature`, `receipts.history`, `stats` | Receipts and totals (need a database) |
| `GET /health` | Status, version, commit, cluster, slot, database, `"programs":"none"`; 503 when the RPC is down |
| `GET/POST /pay/:to` | Solana Pay transaction request: wallets scan a QR and fetch the unsigned transaction |
| `POST /rpc` | Browser RPC relay: only the six methods the web app uses, one call per request, 120 per minute per client |

Error codes: `HANDLE_NOT_FOUND`, `HANDLE_TAKEN`, `HANDLE_INVALID`, `BAD_SIGNATURE`, `STALE_MESSAGE`, `STALE_VERSION`,
`SELF_PAYMENT`, `ASSET_NOT_SUPPORTED`, `AMOUNT_TOO_SMALL`, `NO_ROUTE`, `TX_TOO_LARGE`, `INSUFFICIENT_FUNDS`,
`PRICE_MOVED`, `SIMULATION_FAILED`, `QUOTE_NOT_FOUND`, `TX_FAILED`, `TX_MISMATCH`, `RATE_LIMITED`,
`UPSTREAM_UNAVAILABLE`, `NO_DATABASE`, `BAD_INPUT`. Causes go to the JSON log, never to clients.

## How a payment is built (`src/solana/build.ts`)

- **Split.** The optional fee comes off the top; each share is floored and the last share takes the remainder, so the
  parts always sum to the amount.
- **Same-token share:** a System transfer (SOL) or `createIdempotent` + `transferChecked` (USDC, USDT).
- **Swap share:** a Jupiter quote with the recipient's slippage, `instructionVersion=V2`, delivered straight to the
  recipient (`destinationTokenAccount`, or `nativeDestinationAccount` so SOL arrives as native SOL). The swap's
  `minOut` is enforced by Jupiter's program on chain.
- **SOL input with several swaps:** wrapped once by us (create wSOL account, transfer, `syncNative`), every swap with
  `wrapAndUnwrapSol:false`, then one close. Letting Jupiter wrap per swap fails: the first swap's cleanup closes the
  account the second needs (found by the mainnet smoke test).
- **Size.** Jupiter's `maxAccounts` steps down 48 → 32 → 24 → 16 → 12 until the transaction fits 1,232 bytes and 64
  accounts. A payment is never split across transactions; that would break all-or-nothing.
- **Simulate before returning.** Compute limit = units × 1.2 + 10,000; priority fee = 75th percentile of recent fees,
  floored, capped by `PRIORITY_FEE_MAX`. Slippage failures and Jupiter route errors get one automatic re-quote.
- **Memo** `aliquot:<quoteId>` (SPL Memo, `MemoSq4…`) ties the transaction to its quote.

## Safety notes

- **Profiles are signed by the wallet they pay.** ed25519 over a fixed, human-readable message; `issuedAt` within
  ±15 minutes; versions strictly increase; names are lowercase `[a-z0-9-]`, 3–32 characters, with a reserved list.
  The web app re-verifies the signature in the payer's browser.
- **Receipts come from the chain.** `confirm` and the watcher read the confirmed transaction and check the fee payer,
  the memo and the recipient's balance increase for every share against its minimum. Nothing is trusted from the
  client.
- **No program means no upgrade key.** The risk sits in this service and the web app: a compromised API could build
  a transaction paying someone else. The payer's browser therefore checks the signed profile, the quote and a
  simulation of the exact bytes before the wallet is asked to sign.
- **The RPC relay is not an open proxy:** six allowlisted methods, no batches, 16 KB bodies, its own rate limit.

## Run

```sh
cp .env.example .env
bun install --frozen-lockfile --ignore-scripts
DATABASE_URL=pglite:./.data/dev bun run dev     # http://127.0.0.1:3001/health, embedded Postgres in a folder
```

With Postgres: set `DATABASE_URL=postgres://…`; migrations run at start (or `bun run db:migrate`). Use a dedicated RPC
provider in production: the public mainnet endpoint is rate-limited.

Docker: `docker build --build-arg APP_COMMIT_SHA=$(git rev-parse HEAD) -t aliquot-backend backend`. The base image
is pinned by digest and `/health` reports the commit, so a running instance can be matched to a tag. PGlite is a dev
dependency, so the image needs a real `DATABASE_URL`.

## Test

```sh
bun run check            # tsc --noEmit, strict
bun test                 # 56 tests
bun run smoke            # read-only mainnet: build and simulate three payments; SMOKE_PAYER=<address> to use a funded payer
```

| Suite | Covers |
|---|---|
| `build.test.ts` | Splitting, fees, same-token and swap shares, single wSOL wrap, account-budget step-down, size limits, error mapping |
| `profile.test.ts` | Names, mixes, the signed message (byte-identical to the web app's copy), signatures, freshness |
| `verify.test.ts` | Receipt checks: balance deltas per share, wrong payer, missing memo, failed transactions |
| `api.test.ts` | Every procedure on PGlite: profiles and versions, quote → confirm, watcher, health, Solana Pay, RPC relay, re-quotes |

The smoke script only reads and simulates (`sigVerify:false`). It never signs or sends.
