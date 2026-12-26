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

/** Draft on the server, sign in the "wallet", save: the same three steps the web app takes. */
async function setProfile(w = alice, handle = "studio", legs = [{ token: "SOL", bps: 5000 }, { token: "USDC", bps: 3000 }, { token: "USDT", bps: 2000 }]) {
  const c = caller();
  const d = await c.profile.draft({ handle, wallet: w.wallet, legs, slippageBps: 50 });
  return c.profile.save({ ...d.fields, signature: w.sign(d.message) });
}

beforeEach(async () => {
  chain = new FakeChain();
  swaps = new FakeSwaps();
  db = await testDb();
  now = Math.floor(Date.parse("2026-12-26T10:00:00Z") / 1000);
});

describe("profiles", () => {
  test("draft → sign → save → get, by handle and by wallet", async () => {
    const saved = await setProfile();
    expect(saved.version).toBe(1);
    const byHandle = await caller().profile.get({ handle: "@Studio" });
    expect(byHandle?.wallet).toBe(alice.wallet);
    expect(byHandle?.message).toContain("Mix: SOL 50%, USDC 30%, USDT 20%");
    expect((await caller().profile.get({ wallet: alice.wallet }))?.handle).toBe("studio");
  });

  test("editing bumps the version; renaming frees the old handle", async () => {
    await setProfile();
    const v2 = await setProfile(alice, "studio-two", [{ token: "USDC", bps: 10_000 }]);
    expect(v2.version).toBe(2);
    expect(await caller().profile.get({ handle: "studio" })).toBeNull();
    expect((await caller().profile.available({ handle: "studio" })).available).toBe(true);
  });

  test("handles are first come, first served", async () => {
    await setProfile();
    expect(await caller().profile.available({ handle: "studio" })).toEqual({ available: false, reason: "taken" });
    expect(await caller().profile.available({ handle: "studio", wallet: alice.wallet })).toEqual({ available: true, reason: null });
    expect(await code(setProfile(mallory, "studio"))).toBe("HANDLE_TAKEN");
    expect((await caller().profile.available({ handle: "pay" })).reason).toBe("reserved");
  });

  test("forged or replayed profiles are refused", async () => {
    const c = caller();
    const d = await c.profile.draft({ handle: "studio", wallet: alice.wallet, legs: [{ token: "USDC", bps: 10_000 }], slippageBps: 50 });
    // mallory signs a profile that claims alice's wallet
    expect(await code(c.profile.save({ ...d.fields, signature: mallory.sign(d.message) }))).toBe("BAD_SIGNATURE");
    const good = { ...d.fields, signature: alice.sign(d.message) };
    await c.profile.save(good);
    expect(await code(c.profile.save(good))).toBe("STALE_VERSION"); // the same message again
    now += 20 * 60;
    const old = await caller().profile.draft({ handle: "studio", wallet: alice.wallet, legs: [{ token: "SOL", bps: 10_000 }], slippageBps: 50 });
    now += 20 * 60;
    expect(await code(caller().profile.save({ ...old.fields, signature: alice.sign(old.message) }))).toBe("STALE_MESSAGE");
  });
});

describe("pay: quote → sign → confirm", () => {
  test("a handle resolves to its signed mix; the quote is an unsigned transaction for the payer", async () => {
    await setProfile();
    const r = await caller().recipient({ to: "studio" });
    expect(r).toMatchObject({ wallet: alice.wallet, handle: "studio", isDefault: false });
    const q = await caller().quote({ to: "studio", payer: bob.wallet, inputMint: WSOL_MINT, amount: "2000000000" });
    expect(q.legs.map((l) => [l.token, l.kind])).toEqual([["SOL", "transfer"], ["USDC", "swap"], ["USDT", "swap"]]);
    expect(q.valueUsd).toBe("300");
    expect(decodeTx(q.transaction).feePayer).toBe(bob.wallet);
    expect(q.expiresAt).toBe(now + 45);
  });

  test("a wallet without a profile gets the default: all USDC", async () => {
    const r = await caller().recipient({ to: alice.wallet });
    expect(r).toMatchObject({ isDefault: true, legs: [{ token: "USDC", bps: 10_000 }] });
    const q = await caller().quote({ to: alice.wallet, payer: bob.wallet, inputMint: MIX_TOKENS.USDC.mint, amount: "5000000" });
    expect(q.legs).toHaveLength(1);
    expect(q.legs[0]!.kind).toBe("transfer");
  });

  test("confirm: waits for the transaction, verifies it, and is idempotent", async () => {
    await setProfile(alice, "studio", [{ token: "SOL", bps: 10_000 }]);
    const q = await caller().quote({ to: "studio", payer: bob.wallet, inputMint: MIX_TOKENS.USDC.mint, amount: "150000000" });
    expect(await caller().confirm({ quoteId: q.quoteId, signature: SIG })).toEqual({ status: "pending", receipt: null });

    chain.txs.set(SIG, parsedTx({ payer: bob.wallet, recipient: alice.wallet, memo: memoFor(q.quoteId), solDelta: BigInt(q.legs[0]!.expectedOut) }));
    const done = await caller().confirm({ quoteId: q.quoteId, signature: SIG });
    expect(done.status).toBe("confirmed");
    expect(done.receipt).toMatchObject({ verified: true, payer: bob.wallet, recipient: alice.wallet, handle: "studio", valueUsdMicro: "150000000" });
    expect((await caller().confirm({ quoteId: q.quoteId, signature: SIG })).receipt?.signature).toBe(SIG);
    expect(await code(caller().confirm({ quoteId: q.quoteId, signature: "6".repeat(88) }))).toBe("TX_MISMATCH");

    const hist = await caller().receipts.history({ wallet: alice.wallet, role: "recipient" });
    expect(hist.items.map((i) => i.signature)).toEqual([SIG]);
    expect((await caller().receipts.history({ wallet: bob.wallet, role: "recipient" })).items).toHaveLength(0);
    expect(await caller().stats()).toEqual({ profiles: 1, payments: 1, verified: 1, volumeUsd: "150" });
  });

  test("confirm refuses a transaction that does not match the quote", async () => {
    await setProfile();
    const q = await caller().quote({ to: "studio", payer: bob.wallet, inputMint: WSOL_MINT, amount: "1000000000" });
    chain.txs.set(SIG, parsedTx({ payer: mallory.wallet, recipient: alice.wallet, memo: memoFor(q.quoteId), solDelta: 1n }));
    expect(await code(caller().confirm({ quoteId: q.quoteId, signature: SIG }))).toBe("TX_MISMATCH");
    chain.txs.set(SIG, parsedTx({ payer: bob.wallet, recipient: alice.wallet, memo: memoFor(q.quoteId), err: { InstructionError: [3, { Custom: 6001 }] } }));
    expect(await code(caller().confirm({ quoteId: q.quoteId, signature: SIG }))).toBe("TX_FAILED");
  });

  test("errors: unknown handle, paying yourself, no route, empty wallet, rate limit, no database", async () => {
    await setProfile();
    expect(await code(caller().recipient({ to: "nobody" }))).toBe("HANDLE_NOT_FOUND");
    expect(await code(caller().quote({ to: "studio", payer: alice.wallet, inputMint: WSOL_MINT, amount: "1000" }))).toBe("SELF_PAYMENT");
    swaps.noRouteTo.add(MIX_TOKENS.USDT.mint);
    expect(await code(caller().quote({ to: "studio", payer: bob.wallet, inputMint: WSOL_MINT, amount: "1000000000" }))).toBe("NO_ROUTE");
    swaps.noRouteTo.clear();
    chain.simErr = "InsufficientFundsForFee";
    expect(await code(caller().quote({ to: "studio", payer: bob.wallet, inputMint: WSOL_MINT, amount: "1000000000" }))).toBe("INSUFFICIENT_FUNDS");
    chain.simErr = null;
    swaps.down = true;
    expect(await code(caller().quote({ to: "studio", payer: bob.wallet, inputMint: WSOL_MINT, amount: "1000000000" }))).toBe("UPSTREAM_UNAVAILABLE");
    const tight = caller({ limiter: rateLimiter(1, () => now * 1000) });
    swaps.down = false;
    await tight.quote({ to: "studio", payer: bob.wallet, inputMint: WSOL_MINT, amount: "1000000000" });
    expect(await code(tight.quote({ to: "studio", payer: bob.wallet, inputMint: WSOL_MINT, amount: "1000000000" }))).toBe("RATE_LIMITED");
    expect(await code(caller({ db: null }).profile.get({ handle: "studio" }))).toBe("NO_DATABASE");
  });
});

describe("watcher", () => {
  test("settles a payment whose browser never called confirm, matched by memo; then finalizes", async () => {
    await setProfile(alice, "studio", [{ token: "SOL", bps: 10_000 }]);
    const q = await caller().quote({ to: "studio", payer: bob.wallet, inputMint: MIX_TOKENS.USDC.mint, amount: "150000000" });
    const deps = { cfg: cfg(), db, chain, swaps, now: () => now };
    expect(await watchOnce(deps)).toEqual({ settled: 0, finalized: 0 });

    chain.sigs.set(alice.wallet, [
      { signature: "7".repeat(88), memo: "[13] aliquot:ffffffffffffffffffffffffffffffff", err: null, slot: 1 },
      { signature: SIG, memo: `[40] ${memoFor(q.quoteId)}`, err: null, slot: 2 },
    ]);
    chain.txs.set(SIG, parsedTx({ payer: bob.wallet, recipient: alice.wallet, memo: memoFor(q.quoteId), solDelta: BigInt(q.legs[0]!.minOut) }));
    expect(await watchOnce(deps)).toEqual({ settled: 1, finalized: 0 });
    chain.finalizedSigs.add(SIG);
    expect(await watchOnce(deps)).toEqual({ settled: 0, finalized: 1 });
    expect((await caller().receipts.bySignature({ signature: SIG }))?.finalized).toBe(true);
  });

  test("quotes expire after their grace period", async () => {
    await setProfile();
    await caller().quote({ to: "studio", payer: bob.wallet, inputMint: WSOL_MINT, amount: "1000000000" });
    now += 45 + GRACE_SECONDS + 1;
    await watchOnce({ cfg: cfg(), db, chain, swaps, now: () => now });
    const r = await db.query<{ status: string }>("SELECT status FROM quotes");
    expect(r.rows.map((x) => x.status)).toEqual(["expired"]);
  });
});

describe("HTTP: health and Solana Pay", () => {
  let server: Server;
  let base: string;
  afterEach(() => server?.close());
  const start = async (over: Partial<Ctx> = {}) => {
    const { ip: _ip, ...deps } = ctx(over);
    server = createApp(deps).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  };

  test("health: commit, cluster, and no programs", async () => {
    await start();
    const h = await (await fetch(`${base}/health`)).json();
    expect(h).toMatchObject({ status: "ok", commit: "abc123", cluster: "mainnet-beta", programs: "none", database: true });
  });

  test("transaction request: GET label, POST unsigned transaction for the scanning wallet", async () => {
    await setProfile();
    await start();
    const get = await fetch(`${base}/pay/studio`);
    expect(get.headers.get("access-control-allow-origin")).toBe("*");
    expect(await get.json()).toMatchObject({ label: "Pay studio with Aliquot" });

    const post = await fetch(`${base}/pay/studio?mint=${MIX_TOKENS.USDC.mint}&amount=12.5`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account: bob.wallet }),
    });
    const body = await post.json();
    expect(post.status).toBe(200);
    expect(body.message).toBe("Paying studio: 50% SOL, 30% USDC, 20% USDT");
    expect(decodeTx(body.transaction).feePayer).toBe(bob.wallet);
    const saved = await db.query<{ amount_in: string }>("SELECT amount_in FROM quotes");
    expect(saved.rows[0]!.amount_in).toBe("12500000");
  });

  test("transaction request errors carry a message wallets can show", async () => {
    await setProfile();
    await start();
    const r = await fetch(`${base}/pay/nobody?amount=1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: bob.wallet }) });
    expect(r.status).toBe(404);
    expect((await r.json()).message).toBe("No Aliquot profile uses that name.");
    const bad = await fetch(`${base}/pay/studio?amount=1.5e3`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: bob.wallet }) });
    expect((await bad.json()).error).toBe("BAD_INPUT");
  });
});

describe("HTTP: browser RPC relay", () => {
  let server: Server;
  let upstream: ReturnType<typeof Bun.serve>;
  const seen: { method: string }[] = [];
  afterEach(() => {
    server?.close();
    upstream?.stop(true);
  });
  const start = async () => {
    upstream = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const body = (await req.json()) as { id: number; method: string };
        seen.push(body);
        return Response.json({ jsonrpc: "2.0", id: body.id, result: { value: 42 } });
      },
    });
    const { ip: _ip, ...deps } = ctx({ cfg: cfg({ SOLANA_RPC_URL: `http://127.0.0.1:${upstream.port}` }) });
    server = createApp(deps).listen(0);
    await new Promise((r) => server.once("listening", r));
    return `http://127.0.0.1:${(server.address() as { port: number }).port}/rpc`;
  };
  const call = (url: string, body: unknown) =>
    fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  test("relays the methods the web app uses", async () => {
    const url = await start();
    const r = await call(url, { jsonrpc: "2.0", id: 7, method: "getBalance", params: [bob.wallet] });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ jsonrpc: "2.0", id: 7, result: { value: 42 } });
    expect(seen.at(-1)!.method).toBe("getBalance");
    // every method the web app calls (src/Pay.tsx, src/txcheck.ts, src/Network.tsx, src/wallet.tsx) must pass
    for (const method of ["getTokenAccountsByOwner", "getMultipleAccounts", "simulateTransaction", "getSlot", "sendTransaction"])
      expect((await call(url, { jsonrpc: "2.0", id: 1, method, params: [] })).status).toBe(200);
  });

  test("refuses other methods and batches without calling upstream", async () => {
    const url = await start();
    const before = seen.length;
    const r = await call(url, { jsonrpc: "2.0", id: 1, method: "getProgramAccounts", params: [] });
    expect(r.status).toBe(403);
    expect((await r.json()).error.code).toBe(-32601);
    const batch = await call(url, [{ jsonrpc: "2.0", id: 1, method: "getBalance", params: [] }]);
    expect(batch.status).toBe(400);
    expect(seen.length).toBe(before);
  });

  test("rate limited per client", async () => {
    const url = await start();
    let last = 0;
    for (let i = 0; i < 121; i++) last = (await call(url, { jsonrpc: "2.0", id: i, method: "getSlot", params: [] })).status;
    expect(last).toBe(429);
  });
});

describe("stale quotes", () => {
  test("PRICE_MOVED in simulation: one automatic re-quote, then the error", async () => {
    await setProfile();
    let sims = 0;
    const orig = chain.simulate.bind(chain);
    chain.simulate = async (tx) => (++sims === 1 ? { err: { InstructionError: [6, { Custom: 6001 }] }, unitsConsumed: 1, logs: ["Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: custom program error: 0x1771"] } : orig(tx));
    const q = await caller().quote({ to: "studio", payer: bob.wallet, inputMint: WSOL_MINT, amount: "1000000000" });
    expect(sims).toBe(2);
    expect(q.quoteId).toMatch(/^[0-9a-f]{32}$/);
    chain.simulate = async () => ({ err: { InstructionError: [6, { Custom: 6001 }] }, unitsConsumed: 1, logs: ["Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: custom program error: 0x1771"] });
    expect(await code(caller().quote({ to: "studio", payer: bob.wallet, inputMint: WSOL_MINT, amount: "1000000000" }))).toBe("PRICE_MOVED");
  });
});
