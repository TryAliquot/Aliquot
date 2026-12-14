import { createPublicClient, decodeEventLog, http, type Address, type Hex, type Log, type PublicClient } from "viem";
import { elysium } from "../chain/elysium";
import { mixRegistryAbi, tagBindingAbi, tagRouterAbi } from "../chain/abi.generated";
import type { Contracts } from "../config";
import type { Db } from "../db";
import type { Leg } from "../chain/reader";
import * as repo from "../repo";
import { log } from "../http/log";

/** The chain reads the indexer makes; a viem implementation in production, synthetic logs in tests. */
export interface LogSource {
  head(): Promise<bigint>;
  finalized(): Promise<bigint>;
  blockHash(n: bigint): Promise<Hex>;
  blockTime(n: bigint): Promise<number>;
  logs(addresses: Address[], from: bigint, to: bigint): Promise<Log[]>;
}

export const MAX_RANGE = 2_000n;
export const REORG_REWIND = 64n;
const ABI = [...tagRouterAbi, ...mixRegistryAbi, ...tagBindingAbi] as const;

export function viemLogSource(rpcUrl: string): LogSource {
  const client = createPublicClient({ chain: elysium, transport: http(rpcUrl, { retryCount: 3 }) }) as PublicClient;
  return {
    head: () => client.getBlockNumber(),
    finalized: async () => (await client.getBlock({ blockTag: "finalized" })).number ?? 0n,
    blockHash: async (n) => (await client.getBlock({ blockNumber: n })).hash!,
    blockTime: async (n) => Number((await client.getBlock({ blockNumber: n })).timestamp),
    logs: (address, fromBlock, toBlock) => client.getLogs({ address, fromBlock, toBlock }),
  };
}

type Pending = {
  legs: repo.ReceiptLegRow[];
  notice: { intended: Address; reason: number } | null;
};

/**
 * One indexer step: at most MAX_RANGE blocks, all writes and the cursor update in one transaction, so a crash can
 * never leave half a block indexed. Returns the new cursor block.
 */
export async function indexOnce(db: Db, src: LogSource, c: Contracts, deployBlock: bigint): Promise<bigint | null> {
  const key = c.router;
  const head = await src.head();
  let cursor = await repo.getCursor(db, key);

  // reorg guard: the stored hash of our last block must still be canonical
  if (cursor && cursor.block <= head) {
    const hash = await src.blockHash(cursor.block);
    if (hash.toLowerCase() !== cursor.hash.toLowerCase()) {
      const rewind = cursor.block > REORG_REWIND ? cursor.block - REORG_REWIND : deployBlock;
      log("indexer_reorg", { at: cursor.block, rewindTo: rewind });
      await db.tx(async (q) => {
        await repo.deleteFromBlock(q, rewind + 1n);
        await repo.setCursor(q, key, rewind, await src.blockHash(rewind));
      });
      cursor = { block: rewind, hash: await src.blockHash(rewind) };
    }
  }

  const from = cursor ? cursor.block + 1n : deployBlock;
  if (from > head) return cursor?.block ?? null;
  const to = from + MAX_RANGE - 1n < head ? from + MAX_RANGE - 1n : head;
  const logs = await src.logs([c.router, c.mixRegistry, c.tagBinding], from, to);
  logs.sort((a, b) => Number(a.blockNumber! - b.blockNumber!) || a.logIndex! - b.logIndex!);

  const times = new Map<bigint, number>();
  const timeOf = async (n: bigint) => {
    if (!times.has(n)) times.set(n, await src.blockTime(n));
    return times.get(n)!;
  };
  const toHash = await src.blockHash(to);

  await db.tx(async (q) => {
    const pending = new Map<string, Pending>();
    for (const l of logs) {
      let ev;
      try {
        ev = decodeEventLog({ abi: ABI, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
      } catch {
        continue; // an event we do not index (governance events)
      }
      const addr = l.address.toLowerCase();
      const block = l.blockNumber!;
      if (addr === c.router.toLowerCase()) {
        if (ev.eventName === "Notice") {
          const a = ev.args as { receiptId: Hex; intendedAsset: Address; reason: number };
          const p = pending.get(a.receiptId) ?? { legs: [], notice: null };
          p.notice = { intended: a.intendedAsset, reason: Number(a.reason) };
          pending.set(a.receiptId, p);
        } else if (ev.eventName === "LegSettled") {
          const a = ev.args as { receiptId: Hex; recipient: Address; asset: Address; amount: bigint; rung: number; feePaid: bigint; refPriceX18: bigint };
          const p = pending.get(a.receiptId) ?? { legs: [], notice: null };
          p.legs.push({
            logIndex: l.logIndex!,
            recipient: a.recipient,
            asset: a.asset,
            amount: a.amount,
            rung: Number(a.rung),
            feePaid: a.feePaid,
            refPriceX18: a.refPriceX18,
            intendedAsset: p.notice?.intended ?? null,
            noticeReason: p.notice?.reason ?? null,
          });
          p.notice = null; // a Notice describes the leg that follows it
          pending.set(a.receiptId, p);
        } else if (ev.eventName === "Receipt") {
          const a = ev.args as { receiptId: Hex; payer: Address; tagHash: Hex; tokenIn: Address; amountIn: bigint; valueUsdc: bigint; memoHash: Hex; linkId: Hex };
          await repo.upsertReceipt(q, {
            receiptId: a.receiptId,
            router: c.router,
            payer: a.payer,
            tagHash: a.tagHash,
            linkId: a.linkId,
            tokenIn: a.tokenIn,
            amountIn: a.amountIn,
            valueUsdc: a.valueUsdc,
            memoHash: a.memoHash,
            txHash: l.transactionHash!,
            block,
            blockHash: l.blockHash!,
            ts: await timeOf(block),
            legs: pending.get(a.receiptId)?.legs ?? [],
          });
          pending.delete(a.receiptId);
        }
      } else if (addr === c.mixRegistry.toLowerCase()) {
        if (ev.eventName === "MixSet") {
          const a = ev.args as { wallet: Address; mixHash: Hex; legs: readonly Leg[] };
          const legs = a.legs.map((x) => ({ asset: x.asset, bps: Number(x.bps), maxSlippageBps: Number(x.maxSlippageBps), deliverNative: x.deliverNative }));
          await repo.upsertMix(q, a.wallet, legs, a.mixHash, block);
        } else if (ev.eventName === "MixCleared") {
          await repo.upsertMix(q, (ev.args as { wallet: Address }).wallet, [], null, block);
        }
      } else if (addr === c.tagBinding.toLowerCase()) {
        if (ev.eventName === "Bound") {
          const a = ev.args as { tagHash: Hex; registryId: Hex; node: Hex; binder: Address; destination: Address };
          await repo.upsertBinding(q, { tagHash: a.tagHash, registryId: a.registryId, node: a.node, destination: a.destination, binder: a.binder, block });
        } else if (ev.eventName === "Unbound") {
          const a = ev.args as { tagHash: Hex };
          await q.query("UPDATE bindings SET destination = NULL, valid = false, bound_block = $2 WHERE tag_hash = $1", [
            a.tagHash.toLowerCase(),
            block.toString(),
          ]);
        }
      }
    }
    await repo.setCursor(q, key, to, toHash);
  });

  // finality second pass: the sequencer's `finalized` tag can trail `latest` by about 15 minutes
  const fin = await src.finalized();
  if (fin > 0n) await repo.markFinalized(db, fin);
  return to;
}

export function startIndexer(db: Db, src: LogSource, c: Contracts, deployBlock: bigint): () => void {
  let stopped = false;
  let failures = 0;
  const loop = async () => {
    while (!stopped) {
      try {
        const before = await repo.getCursor(db, c.router);
        const after = await indexOnce(db, src, c, deployBlock);
        failures = 0;
        const caughtUp = after === null || after === before?.block;
        await Bun.sleep(caughtUp ? 1_000 : 0);
      } catch (e) {
        failures++;
        log("indexer_error", { failures, message: e instanceof Error ? e.message : String(e) });
        await Bun.sleep(Math.min(30_000, 1_000 * 2 ** Math.min(failures, 5)));
      }
    }
  };
  void loop();
  return () => {
    stopped = true;
  };
}
