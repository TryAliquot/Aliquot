# Aliquot backend

API, indexer and price-guard sampler for Aliquot on Elysium (chain 99901). **Status: not deployed.** No Aliquot
contracts exist on any chain yet, so a running instance reports `"deployed": false` and every chain-dependent
procedure returns `NOT_DEPLOYED`. Nothing in this service holds a key, signs or sends a transaction: it reads the
chain and returns unsigned typed data and calldata for the user's own wallet.

Stack: Bun 1.4.5, Express 5, tRPC 11 at `/trpc`, Postgres (`pg`), viem, zod. Exact versions are pinned in
`package.json` and `bun.lock`.

## Procedures

| Procedure | What it returns |
|---|---|
| `health` | Deployment status, head block, conversions switch, guard status per asset, build commit |
| `assets.list` | Allowlisted assets with caps, default slippage, guard status and disclosures |
| `mix.get`, `mix.prepareSet` | A wallet's own and effective mix; EIP-712 `SetMix` typed data plus the direct call |
| `tag.resolve`, `bind.prepare` | Whether a `.ely` / `.hl` tag is payable and why not; EIP-712 `Bind` typed data |
| `pay.quote`, `pay.buildTx` | A plan that mirrors the router's arithmetic, its params hash, and the direct or Permit2 transaction with its gas limit |
| `receipt.byId`, `receipt.history`, `stats.summary` | Indexed receipts and legs (needs a database) |

Unknowns are reported as `null`, never as a healthy-looking default (for example `bridgeHealthOk` and a tag's
HyperEVM owner).

## Safety notes

- **Quotes are bound to their params.** `pay.buildTx` re-hashes the stored params and refuses with
  `SIGNATURE_MISMATCH` if the row no longer matches the quoted `paramsHash`; Permit2 signs that hash as the witness.
- **Gas limit.** Send the `gas` that `pay.buildTx` returns. The router runs each leg behind a `gasleft()` check and a
  try/catch, so an `eth_estimateGas` binary search can land on a limit where the payment reverts (the anvil
  end-to-end test reproduces this: estimate 390,628, revert at that limit).
- **Aggregator routes are checked, not trusted.** KyberSwap calldata is used only if it targets the pinned router,
  its selector is allowlisted on chain, and sender and recipient are the Aliquot router. The router's `minOut` and
  `PriceGuard` checks still apply on chain.
- **Tags are parsed strictly.** Lowercase ASCII `[a-z0-9-]` labels only; look-alike characters are refused rather
  than normalised.
- **Errors do not leak internals.** Clients see the brief's error codes; causes go to the JSON log with a request ID.

## Run

```sh
cp .env.example .env     # leave the contract addresses empty: Aliquot is not deployed
bun install --frozen-lockfile --ignore-scripts
bun run db:migrate       # only with DATABASE_URL
bun run dev              # http://127.0.0.1:3001/health
```

Docker: `docker build --build-arg APP_COMMIT_SHA=$(git rev-parse HEAD) -t aliquot-backend backend`. The base image
is pinned by digest and `/health` reports the commit, so a running instance can be matched to a tag.

## Test

```sh
bun run check            # tsc --noEmit, strict
bun test                 # 59 tests: PGlite (real Postgres in WASM), fake chain, HTTP app
ANVIL_E2E=1 bun test tests/e2e.anvil.test.ts   # 3 tests on a local anvil fork (needs foundry)
bun run verify:chain     # read-only checks of the brief's chain facts against the public RPC
```

| Suite | Covers |
|---|---|
| `plan.test.ts` | Leg splitting, fees, slippage, fast path, declined legs, fallbacks and gas limits, matching the router |
| `typed.test.ts` | EIP-712 `SetMix` / `Bind` digests and the `PayParams` hash, pinned to the same vectors as `contracts/test/unit/TypedVectors.t.sol` |
| `api.test.ts` | Every procedure through `createCaller`: error codes, expiry, tampered params, rate limits, `NOT_DEPLOYED` |
| `indexer.test.ts` | ABI-encoded router, registry and binding logs: receipts, Notices, idempotency, range caps, reorg rewind, finality, paging |
| `edges.test.ts` | Kyber route checks, tag hashing, config validation, rate limiter, HTTP headers, CORS, 404, body limit |
| `e2e.anvil.test.ts` | Deploys the real contracts with `Deploy.s.sol` on an Elysium fork, relays a signed mix, pays in native HYPE, indexes the receipt |

The end-to-end test runs anvil locally against the public RPC and uses anvil's published test key only for the local
deployment; nothing is sent to Elysium.

`src/chain/abi.generated.ts` is generated from `contracts/out` by `bun run abi`; CI fails if it drifts from the
contracts in the same commit.

`docs/verification/` holds the output of `verify:chain`: each chain fact the brief relies on, the block it was read
at and what was observed.
