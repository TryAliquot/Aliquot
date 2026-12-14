import type { Address, Hex } from "viem";
import type { Db, Queryable } from "../db";
import type { Leg } from "../chain/reader";

const lc = (s: string) => s.toLowerCase();

export type ReceiptLegRow = {
  logIndex: number;
  recipient: Address;
  asset: Address;
  amount: bigint;
  rung: number;
  feePaid: bigint;
  refPriceX18: bigint;
  intendedAsset: Address | null;
  noticeReason: number | null;
};
export type ReceiptRow = {
  receiptId: Hex;
  router: Address;
  payer: Address;
  tagHash: Hex;
  linkId: Hex;
  tokenIn: Address;
  amountIn: bigint;
  valueUsdc: bigint;
  memoHash: Hex;
  txHash: Hex;
  block: bigint;
  blockHash: Hex;
  ts: number;
  legs: ReceiptLegRow[];
};

export type ReceiptView = {
  receiptId: Hex;
  payer: Hex;
  tagHash: Hex;
  tokenIn: Hex;
  amountIn: string;
  valueUsdc: string;
  txHash: Hex;
  block: string;
  ts: number;
  finalized: boolean;
  legs: {
    recipient: Hex;
    asset: Hex;
    amount: string;
    rung: number;
    feePaid: string;
    refPriceX18: string;
    intendedAsset: Hex | null;
    noticeReason: number | null;
  }[];
};

/** Idempotent: re-indexing the same block range writes the same rows. */
export async function upsertReceipt(q: Queryable, r: ReceiptRow): Promise<void> {
  const fee = r.legs.reduce((s, l) => s + l.feePaid, 0n);
  await q.query(
    `INSERT INTO receipts (receipt_id, router, payer, tag_hash, link_id, token_in, amount_in, value_usdc, memo_hash,
       fee_total, tx_hash, block, block_hash, ts)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,to_timestamp($14))
     ON CONFLICT (receipt_id) DO UPDATE SET block = EXCLUDED.block, block_hash = EXCLUDED.block_hash,
       tx_hash = EXCLUDED.tx_hash, fee_total = EXCLUDED.fee_total`,
    [
      lc(r.receiptId), lc(r.router), lc(r.payer), lc(r.tagHash), lc(r.linkId), lc(r.tokenIn), r.amountIn.toString(),
      r.valueUsdc.toString(), lc(r.memoHash), fee.toString(), lc(r.txHash), r.block.toString(), lc(r.blockHash), r.ts,
    ],
  );
  for (const l of r.legs) {
    await q.query(
      `INSERT INTO receipt_legs (receipt_id, log_index, recipient, asset, amount, rung, fee_paid, ref_price_x18,
         intended_asset, notice_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (receipt_id, log_index) DO NOTHING`,
      [
        lc(r.receiptId), l.logIndex, lc(l.recipient), lc(l.asset), l.amount.toString(), l.rung, l.feePaid.toString(),
        l.refPriceX18.toString(), l.intendedAsset ? lc(l.intendedAsset) : null, l.noticeReason,
      ],
    );
  }
}

type ReceiptDbRow = {
  receipt_id: string;
  payer: string;
  tag_hash: string;
  token_in: string;
  amount_in: string;
  value_usdc: string;
  tx_hash: string;
  block: string;
  ts: Date | string;
  finalized: boolean;
};
type LegDbRow = {
  receipt_id: string;
  recipient: string;
  asset: string;
  amount: string;
  rung: number;
  fee_paid: string;
  ref_price_x18: string;
  intended_asset: string | null;
  notice_reason: number | null;
};

async function withLegs(q: Queryable, rows: ReceiptDbRow[]): Promise<ReceiptView[]> {
  if (rows.length === 0) return [];
  const legs = await q.query<LegDbRow>(
    "SELECT * FROM receipt_legs WHERE receipt_id = ANY($1) ORDER BY receipt_id, log_index",
    [rows.map((r) => r.receipt_id)],
  );
  return rows.map((r) => ({
    receiptId: r.receipt_id.trim() as Hex,
    payer: r.payer as Hex,
    tagHash: r.tag_hash as Hex,
    tokenIn: r.token_in as Hex,
    amountIn: String(r.amount_in),
    valueUsdc: String(r.value_usdc),
    txHash: r.tx_hash as Hex,
    block: String(r.block),
    ts: Math.floor(new Date(r.ts).getTime() / 1000),
    finalized: r.finalized,
    legs: legs.rows
      .filter((l) => l.receipt_id === r.receipt_id)
      .map((l) => ({
        recipient: l.recipient as Hex,
        asset: l.asset as Hex,
        amount: String(l.amount),
        rung: l.rung,
        feePaid: String(l.fee_paid),
        refPriceX18: String(l.ref_price_x18),
        intendedAsset: (l.intended_asset as Hex | null) ?? null,
        noticeReason: l.notice_reason,
      })),
  }));
}

export async function receiptById(q: Queryable, id: Hex): Promise<ReceiptView | null> {
  const r = await q.query<ReceiptDbRow>("SELECT * FROM receipts WHERE receipt_id = $1", [lc(id)]);
  return (await withLegs(q, r.rows))[0] ?? null;
}

export type HistoryFilter = { payer?: Address; recipient?: Address; tagHash?: Hex; cursor?: string; limit: number };

/** Newest first. The cursor is the opaque "<block>:<receiptId>" of the last item returned. */
export async function receiptHistory(q: Queryable, f: HistoryFilter): Promise<{ items: ReceiptView[]; nextCursor: string | null }> {
  const where: string[] = [];
  const args: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    args.push(v);
    where.push(sql.replace("?", `$${args.length}`));
  };
  if (f.payer) add("payer = ?", lc(f.payer));
  if (f.tagHash) add("tag_hash = ?", lc(f.tagHash));
  if (f.recipient) add("receipt_id IN (SELECT receipt_id FROM receipt_legs WHERE recipient = ?)", lc(f.recipient));
  if (f.cursor) {
    const [b, id] = f.cursor.split(":");
    if (!b || !id || !/^\d+$/.test(b) || !/^0x[0-9a-f]{64}$/.test(id)) throw new Error("bad cursor");
    args.push(b, id);
    where.push(`(block, receipt_id) < ($${args.length - 1}::bigint, $${args.length})`);
  }
  args.push(f.limit + 1);
  const rows = await q.query<ReceiptDbRow>(
    `SELECT * FROM receipts ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY block DESC, receipt_id DESC LIMIT $${args.length}`,
    args,
  );
  const page = rows.rows.slice(0, f.limit);
  const last = page[page.length - 1];
  const nextCursor = rows.rows.length > f.limit && last ? `${last.block}:${last.receipt_id}` : null;
  return { items: await withLegs(q, page), nextCursor };
}

/** Removes everything indexed from `block` upward (a reorg or a changed block hash). Legs cascade. */
export async function deleteFromBlock(q: Queryable, block: bigint): Promise<void> {
  await q.query("DELETE FROM receipts WHERE block >= $1", [block.toString()]);
  await q.query("DELETE FROM mixes WHERE updated_block >= $1", [block.toString()]);
  await q.query("DELETE FROM bindings WHERE bound_block >= $1", [block.toString()]);
}

export async function markFinalized(q: Queryable, upTo: bigint): Promise<void> {
  await q.query("UPDATE receipts SET finalized = true WHERE block <= $1 AND NOT finalized", [upTo.toString()]);
}

export async function upsertMix(q: Queryable, wallet: Address, legs: Leg[], mixHash: Hex | null, block: bigint) {
  await q.query(
    `INSERT INTO mixes (wallet, legs, mix_hash, is_default, updated_block) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (wallet) DO UPDATE SET legs = EXCLUDED.legs, mix_hash = EXCLUDED.mix_hash,
       is_default = EXCLUDED.is_default, updated_block = EXCLUDED.updated_block, updated_at = now()
     WHERE mixes.updated_block <= EXCLUDED.updated_block`,
    [lc(wallet), JSON.stringify(legs), mixHash ? lc(mixHash) : null, legs.length === 0, block.toString()],
  );
}

export async function upsertBinding(
  q: Queryable,
  b: { tagHash: Hex; registryId: Hex; node: Hex; destination: Address | null; binder: Address | null; block: bigint },
) {
  await q.query(
    `INSERT INTO bindings (tag_hash, registry_id, node, destination, binder, bound_block, valid)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (tag_hash) DO UPDATE SET destination = EXCLUDED.destination, binder = EXCLUDED.binder,
       bound_block = EXCLUDED.bound_block, valid = EXCLUDED.valid, checked_at = now()
     WHERE bindings.bound_block <= EXCLUDED.bound_block`,
    [
      lc(b.tagHash), lc(b.registryId), lc(b.node), b.destination ? lc(b.destination) : null,
      b.binder ? lc(b.binder) : null, b.block.toString(), b.destination !== null,
    ],
  );
}

export async function getCursor(q: Queryable, contract: Address): Promise<{ block: bigint; hash: Hex } | null> {
  const r = await q.query<{ last_block: string; last_block_hash: string }>(
    "SELECT last_block, last_block_hash FROM indexer_cursor WHERE contract = $1",
    [lc(contract)],
  );
  const row = r.rows[0];
  return row ? { block: BigInt(row.last_block), hash: row.last_block_hash as Hex } : null;
}

export async function setCursor(q: Queryable, contract: Address, block: bigint, hash: Hex) {
  await q.query(
    `INSERT INTO indexer_cursor (contract, last_block, last_block_hash) VALUES ($1,$2,$3)
     ON CONFLICT (contract) DO UPDATE SET last_block = EXCLUDED.last_block, last_block_hash = EXCLUDED.last_block_hash,
       updated_at = now()`,
    [lc(contract), block.toString(), lc(hash)],
  );
}

export async function insertGuardSample(q: Queryable, asset: Address, ok: boolean, reason: string, px: bigint) {
  await q.query("INSERT INTO guard_samples (asset, ok, reason, ref_price_x18) VALUES ($1,$2,$3,$4)", [
    lc(asset), ok, reason, px.toString(),
  ]);
}

export async function saveQuote(
  q: Queryable,
  v: { id: string; tagHash: Hex | null; destination: Address; tokenIn: Address; amountIn: bigint; params: unknown;
       paramsHash: Hex; sources: unknown; expiresAt: number },
) {
  await q.query(
    `INSERT INTO quotes (id, tag_hash, destination, token_in, amount_in, params, params_hash, sources, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,to_timestamp($9))`,
    [
      v.id, v.tagHash ? lc(v.tagHash) : null, lc(v.destination), lc(v.tokenIn), v.amountIn.toString(),
      JSON.stringify(v.params), lc(v.paramsHash), JSON.stringify(v.sources), v.expiresAt,
    ],
  );
}

export async function getQuote(q: Queryable, id: string) {
  const r = await q.query<{ params: unknown; params_hash: string; expires_at: Date | string; token_in: string }>(
    "SELECT params, params_hash, expires_at, token_in FROM quotes WHERE id = $1",
    [id],
  );
  const row = r.rows[0];
  if (!row) return null;
  const params = typeof row.params === "string" ? JSON.parse(row.params) : row.params;
  return { params, paramsHash: row.params_hash as Hex, expiresAt: Math.floor(new Date(row.expires_at).getTime() / 1000) };
}

export async function statsSummary(q: Queryable) {
  const r = await q.query<{ wallets: number; non_default: number; payments: number; converted: string | null; routed: string | null; safe: number }>(
    `SELECT
       (SELECT count(*)::int FROM mixes) AS wallets,
       (SELECT count(*)::int FROM mixes WHERE NOT is_default) AS non_default,
       (SELECT count(*)::int FROM receipts) AS payments,
       (SELECT coalesce(sum(value_usdc), 0)::text FROM receipts) AS routed,
       (SELECT coalesce(sum(value_usdc), 0)::text FROM receipts r
          WHERE EXISTS (SELECT 1 FROM receipt_legs l WHERE l.receipt_id = r.receipt_id AND l.rung = 1)) AS converted,
       (SELECT CASE WHEN count(*) = 0 THEN 0
          ELSE (count(*) FILTER (WHERE rung IN (2,3)))::float / count(*) END
        FROM receipt_legs WHERE rung <> 0) AS safe`,
  );
  return r.rows[0]!;
}

export type { Db };
