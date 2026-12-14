import { beforeEach, describe, expect, test } from "bun:test";
import { encodeEventTopics, encodeAbiParameters, keccak256, toHex, type Address, type Hex, type Log } from "viem";
import { tagRouterAbi, mixRegistryAbi, tagBindingAbi } from "../src/chain/abi.generated";
import { indexOnce, type LogSource } from "../src/workers/indexer";
import * as repo from "../src/repo";
import type { Db } from "../src/db";
import { testDb } from "./helpers/pglite";
import { ALICE, CONTRACTS, KNTQ, PAYER, USDC, WHYPE } from "./helpers/fakeChain";

type AnyAbi = readonly { type: string; name?: string; inputs?: readonly { name: string; type: string; indexed?: boolean; components?: unknown }[] }[];

function event(abi: AnyAbi, address: Address, name: string, args: Record<string, unknown>, block: bigint, logIndex: number, tx: Hex): Log {
  const def = abi.find((x) => x.type === "event" && x.name === name)!;
  const encode = encodeEventTopics as unknown as (p: { abi: AnyAbi; eventName: string; args: unknown }) => Hex[];
  const topics = encode({ abi, eventName: name, args });
  const nonIndexed = def.inputs!.filter((i) => !i.indexed);
  const data = encodeAbiParameters(nonIndexed as never, nonIndexed.map((i) => args[i.name]) as never);
  return {
    address,
    topics: topics as [Hex, ...Hex[]],
    data,
    blockNumber: block,
    blockHash: hashOf(block),
    logIndex,
    transactionHash: tx,
    transactionIndex: 0,
    removed: false,
  } as Log;
}

let fork = "a";
const hashOf = (n: bigint): Hex => keccak256(toHex(`${fork}:${n}`));

class FakeLogs implements LogSource {
  head_ = 100n;
  fin = 0n;
  events: Log[] = [];
  async head() {
    return this.head_;
  }
  async finalized() {
    return this.fin;
  }
  async blockHash(n: bigint) {
    return hashOf(n);
  }
  async blockTime(n: bigint) {
    return 1_765_000_000 + Number(n);
  }
  async logs(_a: Address[], from: bigint, to: bigint) {
    return this.events.filter((l) => l.blockNumber! >= from && l.blockNumber! <= to);
  }
}

const RID = keccak256(toHex("receipt-1"));
const TX = keccak256(toHex("tx-1"));
const ZERO = `0x${"00".repeat(32)}` as Hex;

function payment(block: bigint): Log[] {
  return [
    event(tagRouterAbi, CONTRACTS.router, "LegSettled", { receiptId: RID, recipient: ALICE, asset: USDC, amount: 500_000_000n, rung: 0, feePaid: 0n, refPriceX18: 10n ** 18n }, block, 0, TX),
    event(tagRouterAbi, CONTRACTS.router, "LegSettled", { receiptId: RID, recipient: ALICE, asset: WHYPE, amount: 12n * 10n ** 18n, rung: 1, feePaid: 1_500_000n, refPriceX18: 25n * 10n ** 18n }, block, 1, TX),
    event(tagRouterAbi, CONTRACTS.router, "Notice", { receiptId: RID, recipient: ALICE, intendedAsset: KNTQ, deliveredAsset: USDC, reason: 2 }, block, 2, TX),
    event(tagRouterAbi, CONTRACTS.router, "LegSettled", { receiptId: RID, recipient: ALICE, asset: USDC, amount: 200_000_000n, rung: 2, feePaid: 0n, refPriceX18: 10n ** 18n }, block, 3, TX),
    event(tagRouterAbi, CONTRACTS.router, "Receipt", { receiptId: RID, payer: PAYER, tagHash: ZERO, tokenIn: USDC, amountIn: 1_000_000_000n, valueUsdc: 1_000_000_000n, memoHash: ZERO, linkId: ZERO }, block, 4, TX),
  ];
}

let db: Db;
let src: FakeLogs;
beforeEach(async () => {
  fork = "a";
  db = await testDb();
  src = new FakeLogs();
});

describe("indexer", () => {
  test("a payment becomes one receipt with ordered legs; the Notice attaches to the leg after it", async () => {
    src.events = payment(10n);
    await indexOnce(db, src, CONTRACTS, 1n);
    const r = await repo.receiptById(db, RID);
    expect(r).not.toBeNull();
    expect(r!.legs.map((l) => [l.rung, l.noticeReason])).toEqual([[0, null], [1, null], [2, 2]]);
    expect(r!.legs[2]!.intendedAsset).toBe(KNTQ.toLowerCase() as Hex);
    expect(r!.ts).toBe(1_765_000_010);
    expect(r!.finalized).toBe(false);
    const stats = await repo.statsSummary(db);
    expect(stats.payments).toBe(1);
    expect(stats.safe).toBeCloseTo(0.5); // 1 of the 2 non-fast-path legs safe-settled
  });

  test("re-indexing the same range is idempotent", async () => {
    src.events = payment(10n);
    await indexOnce(db, src, CONTRACTS, 1n);
    await db.query("DELETE FROM indexer_cursor");
    await indexOnce(db, src, CONTRACTS, 1n);
    const n = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM receipt_legs");
    expect(n.rows[0]!.n).toBe(3);
  });

  test("ranges are capped at 2,000 blocks and the cursor advances", async () => {
    src.head_ = 5_000n;
    expect(await indexOnce(db, src, CONTRACTS, 1n)).toBe(2_000n);
    expect(await indexOnce(db, src, CONTRACTS, 1n)).toBe(4_000n);
    expect(await indexOnce(db, src, CONTRACTS, 1n)).toBe(5_000n);
    expect(await indexOnce(db, src, CONTRACTS, 1n)).toBe(5_000n); // caught up
  });

  test("a changed block hash rewinds, deletes the orphaned rows and re-reads them", async () => {
    src.events = payment(90n);
    await indexOnce(db, src, CONTRACTS, 1n);
    expect(await repo.receiptById(db, RID)).not.toBeNull();
    fork = "b"; // every block hash changes: a reorg deeper than our cursor
    src.events = [];
    await indexOnce(db, src, CONTRACTS, 1n);
    expect(await repo.receiptById(db, RID)).toBeNull();
  });

  test("finality: receipts at or below the finalized tag are marked", async () => {
    src.events = payment(10n);
    src.fin = 50n;
    await indexOnce(db, src, CONTRACTS, 1n);
    expect((await repo.receiptById(db, RID))!.finalized).toBe(true);
  });

  test("mix and binding events update the cache; older events never overwrite newer ones", async () => {
    const legs = [{ asset: USDC, bps: 10_000, maxSlippageBps: 0, deliverNative: false }];
    const tagHash = keccak256(toHex("tag"));
    src.events = [
      event(mixRegistryAbi, CONTRACTS.mixRegistry, "MixSet", { wallet: ALICE, mixHash: keccak256(toHex("m")), legs }, 5n, 0, TX),
      event(tagBindingAbi, CONTRACTS.tagBinding, "Bound", { tagHash, registryId: ZERO, node: ZERO, binder: ALICE, destination: PAYER }, 6n, 0, TX),
      event(tagBindingAbi, CONTRACTS.tagBinding, "Unbound", { tagHash }, 7n, 0, TX),
      event(mixRegistryAbi, CONTRACTS.mixRegistry, "MixCleared", { wallet: ALICE }, 8n, 0, TX),
    ];
    await indexOnce(db, src, CONTRACTS, 1n);
    const mix = await db.query<{ is_default: boolean }>("SELECT is_default FROM mixes WHERE wallet = $1", [ALICE.toLowerCase()]);
    expect(mix.rows[0]!.is_default).toBe(true);
    const b = await db.query<{ valid: boolean; destination: string | null }>("SELECT valid, destination FROM bindings");
    expect(b.rows[0]).toEqual({ valid: false, destination: null });

    await repo.upsertMix(db, ALICE, legs, null, 3n); // stale replay
    const again = await db.query<{ is_default: boolean }>("SELECT is_default FROM mixes WHERE wallet = $1", [ALICE.toLowerCase()]);
    expect(again.rows[0]!.is_default).toBe(true);
  });

  test("history pages newest first with an opaque cursor", async () => {
    for (let i = 0; i < 5; i++) {
      await repo.upsertReceipt(db, {
        receiptId: keccak256(toHex(`r${i}`)), router: CONTRACTS.router, payer: PAYER, tagHash: ZERO, linkId: ZERO, tokenIn: USDC,
        amountIn: 1n, valueUsdc: 1n, memoHash: ZERO, txHash: TX, block: BigInt(10 + i), blockHash: hashOf(BigInt(10 + i)), ts: 1, legs: [],
      });
    }
    const p1 = await repo.receiptHistory(db, { payer: PAYER, limit: 2 });
    expect(p1.items.map((r) => r.block)).toEqual(["14", "13"]);
    const p2 = await repo.receiptHistory(db, { payer: PAYER, limit: 2, cursor: p1.nextCursor! });
    expect(p2.items.map((r) => r.block)).toEqual(["12", "11"]);
    const p3 = await repo.receiptHistory(db, { payer: PAYER, limit: 2, cursor: p2.nextCursor! });
    expect(p3).toMatchObject({ nextCursor: null });
    expect(p3.items).toHaveLength(1);
  });
});
