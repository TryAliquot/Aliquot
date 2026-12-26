import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Server } from "node:http";
import { appRouter } from "../src/trpc/router";
import { loadConfig } from "../src/config";
import { createApp } from "../src/http/app";
import { rateLimiter } from "../src/http/rateLimit";
import { memoFor } from "../src/solana/build";
import { MIX_TOKENS, WSOL_MINT } from "../src/solana/tokens";
import { watchOnce, GRACE_SECONDS } from "../src/workers/watcher";
import type { Ctx } from "../src/trpc/trpc";
import type { Db } from "../src/db";
import { decodeTx, FakeChain, FakeSwaps, parsedTx, testWallet } from "./helpers/fakes";
import { testDb } from "./helpers/pglite";

const alice = testWallet(21); // recipient
const bob = testWallet(22); // payer
const mallory = testWallet(23);
const SIG = "5".repeat(88);

let chain: FakeChain;
let swaps: FakeSwaps;
let db: Db;
let now: number;

const cfg = (env: Record<string, string> = {}) => loadConfig({ NODE_ENV: "test", APP_COMMIT_SHA: "abc123", ...env });
function ctx(over: Partial<Ctx> = {}): Ctx {
  return { cfg: cfg(), chain, swaps, db, limiter: rateLimiter(1_000, () => now * 1000), ip: "203.0.113.7", now: () => now, ...over };
}
const caller = (over: Partial<Ctx> = {}) => appRouter.createCaller(ctx(over));

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "OK";
  } catch (e) {
    return (e as Error).message;
  }
}

beforeEach(async () => {
  chain = new FakeChain();
  db = await testDb();
  now = 1_765_000_000;
});

describe("health and deployment status", () => {
  test("not deployed: honest nulls, never a healthy-looking default", async () => {
    const h = await caller({ chain: null }).health();
    expect(h).toMatchObject({ deployed: false, conversionsOff: null, bridgeHealthOk: null, headBlock: null, commit: "abc123" });
    expect(await code(caller({ chain: null }).assets.list())).toBe("NOT_DEPLOYED");
  });

  test("deployed: guard status per asset and the head block", async () => {
    chain.guards[KNTQ.toLowerCase()] = { ok: false, priceX18: 0n, reason: "Stale" };
    const h = await caller().health();
    expect(h.deployed).toBe(true);
    expect(h.headBlock).toBe("1000");
    expect(h.assets.find((a) => a.address === KNTQ)).toMatchObject({ guardOk: false, reason: "Stale" });
    expect(h.bridgeHealthOk).toBeNull();
  });
});

describe("assets and mixes", () => {
  test("assets.list carries caps, slippage and disclosures as strings", async () => {
    const r = await caller().assets.list();
    expect(r.assets).toHaveLength(3);
    expect(r.assets[0]).toMatchObject({ address: USDC, symbol: "USDC", decimals: 6, guardOk: true });
    expect(r.assets[2]!.maxLegUsdc).toBe("2500000000");
    expect(r.assets[0]!.disclosure).toContain("Bridged USDC");
  });

  test("mix.get returns the own and effective mix", async () => {
    chain.mixes.set(ALICE.toLowerCase(), [{ asset: KNTQ, bps: 10_000, maxSlippageBps: 0, deliverNative: false }]);
    chain.delisted.add(KNTQ.toLowerCase());
    const r = await caller().mix.get({ wallet: ALICE });
    expect(r.isDefault).toBe(false);
    expect(r.effective[0]!.asset).toBe(USDC);
    expect(r.delistedMask).toBe("1");
  });

  test("mix.prepareSet: typed data plus a direct call, and the contract's own rules", async () => {
    const legs: Leg[] = [
      { asset: USDC, bps: 6000, maxSlippageBps: 0, deliverNative: false },
      { asset: WHYPE, bps: 4000, maxSlippageBps: 75, deliverNative: true },
    ];
    const r = await caller().mix.prepareSet({ wallet: ALICE, legs });
    expect(r.typedData.primaryType).toBe("SetMix");
    expect(r.typedData.domain).toMatchObject({ name: "Aliquot MixRegistry", chainId: 99_901, verifyingContract: CONTRACTS.mixRegistry });
    expect(r.nonce).toBe("7");
    expect(r.directCall.to).toBe(CONTRACTS.mixRegistry);

    const bad = (l: typeof legs) => code(caller().mix.prepareSet({ wallet: ALICE, legs: l }));
    expect(await bad([{ ...legs[0]!, bps: 9_999 }])).toBe("BAD_INPUT");
    expect(await bad([legs[0]!, { ...legs[0]!, bps: 4000 }])).toBe("BAD_INPUT"); // duplicate
    expect(await bad([{ ...legs[0]!, bps: 10_000, deliverNative: true }])).toBe("BAD_INPUT");
    expect(await bad([{ ...legs[0]!, bps: 10_000, maxSlippageBps: 5 }])).toBe("BAD_INPUT");
    const fake = "0x0269031ace34a7821e9D9980d087c35cE7c19EEF";
    expect(await bad([{ asset: getAddress(fake), bps: 10_000, maxSlippageBps: 0, deliverNative: false }])).toBe("ASSET_NOT_ELIGIBLE");
  });
});

describe("tags", () => {
  const bona = parseTag("bona.ely");
  const live = { owner: ALICE, expiry: 1_900_000_000n, active: true, materialized: true, freshness: 0n };

  test("payable when bound to the live owner", async () => {
    chain.tags.set(bona.tagHash, { state: live, dest: { ok: true, destination: PAYER, owner: ALICE } });
    const r = await caller().tag.resolve({ tag: "Bona.ELY" });
    expect(r).toMatchObject({ tag: "bona.ely", payable: true, destination: PAYER, owner: ALICE, hyperevmOwner: null, ownerMatch: null });
    expect(r.reason).toBeUndefined();
  });

  test("unbound, inactive, owner changed and disabled registries are not payable", async () => {
    chain.tags.set(bona.tagHash, { state: live, dest: { ok: false, error: "UNBOUND" } });
    expect((await caller().tag.resolve({ tag: "bona.ely" })).reason).toBe("UNBOUND");
    chain.tags.set(bona.tagHash, { state: live, dest: { ok: false, error: "OWNER_MISMATCH" } });
    expect((await caller().tag.resolve({ tag: "bona.ely" })).reason).toBe("OWNER_MISMATCH");
    chain.tags.set(bona.tagHash, { state: { ...live, active: false }, dest: { ok: false, error: "INACTIVE" } });
    expect((await caller().tag.resolve({ tag: "bona.ely" })).reason).toBe("INACTIVE");
    chain.enabled = false;
    expect((await caller().tag.resolve({ tag: "bona.ely" })).reason).toBe("REGISTRY_DISABLED");
  });

  test("look-alike or malformed tags are refused, not normalised", async () => {
    for (const t of ["bоna.ely", "bona", "bona.eth", "-bona.ely", "bo na.ely", "a".repeat(64) + ".ely"]) {
      expect(await code(caller().tag.resolve({ tag: t }))).toBe("BAD_INPUT");
    }
  });

  test("bind.prepare uses the live owner's nonce and defaults the destination to the owner", async () => {
    chain.tags.set(bona.tagHash, { state: live, dest: { ok: false, error: "UNBOUND" } });
    const r = await caller().bind.prepare({ tag: "bona.ely" });
    expect(r.suggestedDestination).toBe(ALICE);
    expect(r.typedData.message).toMatchObject({ destination: ALICE, nonce: "2", node: bona.node });
    chain.tags.set(bona.tagHash, { state: { ...live, active: false }, dest: { ok: false, error: "INACTIVE" } });
    expect(await code(caller().bind.prepare({ tag: "bona.ely" }))).toBe("TAG_NOT_FOUND");
  });
});

describe("pay.quote and pay.buildTx", () => {
  beforeEach(() => {
    chain.mixes.set(ALICE.toLowerCase(), [
      { asset: USDC, bps: 5000, maxSlippageBps: 0, deliverNative: false },
      { asset: WHYPE, bps: 3000, maxSlippageBps: 0, deliverNative: false },
      { asset: KNTQ, bps: 2000, maxSlippageBps: 0, deliverNative: false },
    ]);
  });

  test("quote to a wallet, then build the direct transaction that encodes the same params", async () => {
    const q = await caller().pay.quote({ to: { wallet: ALICE }, tokenIn: USDC, amountIn: "1000000000" });
    expect(q.valueUsdc).toBe("1000000000");
    expect(q.expiresAt).toBe(now + 10);
    expect(q.preview[0]!.legs.map((l) => l.expectedRung)).toEqual([0, 1, 1]);
    expect(q.params.steps).toHaveLength(2);

    const tx = await caller().pay.buildTx({ quoteId: q.quoteId, payer: PAYER, mode: "direct" });
    if (tx.mode !== "direct") throw new Error("mode");
    expect(tx.to).toBe(CONTRACTS.router);
    expect(tx.value).toBe("0");
    expect(BigInt(tx.gas)).toBe(BigInt(q.estimatedGas)); // the plan's limit, not an estimate
    expect(tx.approvals).toEqual([{ token: USDC, spender: CONTRACTS.router, amount: "1000000000" }]);
    const decoded = decodeFunctionData({ abi: tagRouterAbi, data: tx.data });
    expect(decoded.functionName).toBe("pay");
    const p = decoded.args[0] as unknown as Parameters<typeof paramsHash>[0];
    expect(paramsHash({ ...p, deadline: Number(p.deadline) })).toBe(q.paramsHash);
  });

  test("native HYPE: value carries the amount and no approval is needed; Permit2 is refused", async () => {
    const q = await caller().pay.quote({ to: { wallet: ALICE }, tokenIn: NATIVE, amountIn: (40n * 10n ** 18n).toString() });
    const tx = await caller().pay.buildTx({ quoteId: q.quoteId, payer: PAYER, mode: "direct" });
    if (tx.mode !== "direct") throw new Error("mode");
    expect(tx.value).toBe((40n * 10n ** 18n).toString());
    expect(tx.approvals).toEqual([]);
    expect(await code(caller().pay.buildTx({ quoteId: q.quoteId, payer: PAYER, mode: "permit2" }))).toBe("BAD_INPUT");
  });

  test("permit2: the witness is the stored params hash and the spender is the router", async () => {
    const q = await caller().pay.quote({ to: { wallet: ALICE }, tokenIn: USDC, amountIn: "5000000" });
    const tx = await caller().pay.buildTx({ quoteId: q.quoteId, payer: PAYER, mode: "permit2" });
    if (tx.mode !== "permit2") throw new Error("mode");
    expect(tx.typedData.message.witness.paramsHash).toBe(q.paramsHash);
    expect(tx.typedData.message.spender).toBe(CONTRACTS.router);
    expect(BigInt(tx.permitNonce)).toBeLessThan(1n << 248n);
  });

  test("expired quotes and tampered stored params are refused", async () => {
    const q = await caller().pay.quote({ to: { wallet: ALICE }, tokenIn: USDC, amountIn: "5000000" });
    now += 11;
    expect(await code(caller().pay.buildTx({ quoteId: q.quoteId, payer: PAYER, mode: "direct" }))).toBe("QUOTE_EXPIRED");
    now -= 11;
    await db.query(
      `UPDATE quotes SET params = jsonb_set(params, '{expectedDestination}', '"${PAYER}"') WHERE id = $1`,
      [q.quoteId],
    );
    expect(await code(caller().pay.buildTx({ quoteId: q.quoteId, payer: PAYER, mode: "direct" }))).toBe("SIGNATURE_MISMATCH");
  });

  test("tag recipients: unbound and owner-mismatch tags get the brief's error codes", async () => {
    const t = parseTag("bona.ely");
    const live = { owner: ALICE, expiry: 1_900_000_000n, active: true, materialized: true, freshness: 0n };
    chain.tags.set(t.tagHash, { state: live, dest: { ok: false, error: "UNBOUND" } });
    expect(await code(caller().pay.quote({ to: { tag: "bona.ely" }, tokenIn: USDC, amountIn: "1" }))).toBe("TAG_UNBOUND");
    chain.tags.set(t.tagHash, { state: live, dest: { ok: false, error: "OWNER_MISMATCH" } });
    expect(await code(caller().pay.quote({ to: { tag: "bona.ely" }, tokenIn: USDC, amountIn: "1" }))).toBe("OWNER_MISMATCH");
    chain.tags.set(t.tagHash, { state: live, dest: { ok: true, destination: ALICE, owner: ALICE } });
    const q = await caller().pay.quote({ to: { tag: "bona.ely" }, tokenIn: USDC, amountIn: "1000000" });
    expect(q.params.registryId).toBe(t.registryId);
    expect(q.params.expectedDestination).toBe(ALICE);
  });

  test("inputs: zero, negative, non-decimal and oversize amounts are rejected", async () => {
    for (const amountIn of ["0", "-1", "1e6", "0x10", "1".repeat(79)]) {
      const r = await code(caller().pay.quote({ to: { wallet: ALICE }, tokenIn: USDC, amountIn }));
      expect(r).not.toBe("OK");
    }
  });

  test("rate limit: 60 quotes a minute per IP", async () => {
    const c = caller({ limiter: rateLimiter(3, () => now * 1000) });
    for (let i = 0; i < 3; i++) await c.pay.quote({ to: { wallet: ALICE }, tokenIn: USDC, amountIn: "1000000" });
    expect(await code(c.pay.quote({ to: { wallet: ALICE }, tokenIn: USDC, amountIn: "1000000" }))).toBe("RATE_LIMITED");
  });

  test("an RPC failure surfaces as UPSTREAM_UNAVAILABLE without leaking the cause", async () => {
    chain.activeAssets = async () => {
      throw new Error("connect ECONNREFUSED https://secret-provider.example/v2/KEY");
    };
    const msg = await code(caller().pay.quote({ to: { wallet: ALICE }, tokenIn: USDC, amountIn: "1000000" }));
    expect(msg).toBe("UPSTREAM_UNAVAILABLE");
  });
});

describe("receipts and stats need the database", () => {
  test("without a database the procedures say so", async () => {
    expect(await code(caller({ db: null }).stats.summary())).toBe("NO_DATABASE");
  });

  test("empty history and zeroed stats on a fresh database", async () => {
    expect(await caller().receipt.history({})).toEqual({ items: [], nextCursor: null });
    const s = await caller().stats.summary();
    expect(s).toMatchObject({ payments: 0, routedUsd: "0.00", safeSettleRate: 0 });
    expect(await code(caller().receipt.history({ cursor: "nope" }))).toBe("BAD_INPUT");
  });
});
