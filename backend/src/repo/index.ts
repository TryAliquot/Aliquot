import type { Db, Queryable } from "../db";
import type { MixLeg, SignedProfile } from "../profile";
import type { PlannedLeg } from "../solana/build";
import type { DeliveredLeg } from "../solana/verify";
import type { Address } from "@solana/kit";

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
const parse = <T>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;
const iso = (d: Date | string) => new Date(d).toISOString();

// ---------- profiles ----------

type ProfileRow = { wallet: string; handle: string; legs: unknown; slippage_bps: number; version: number; issued_at: Date | string; signature: string };
const toProfile = (r: ProfileRow): SignedProfile => ({
  wallet: r.wallet as Address,
  handle: r.handle,
  legs: parse<MixLeg[]>(r.legs),
  slippageBps: r.slippage_bps,
  version: r.version,
  issuedAt: iso(r.issued_at),
  signature: r.signature,
});

export async function profileByHandle(q: Queryable, handle: string): Promise<SignedProfile | null> {
  const r = await q.query<ProfileRow>("SELECT * FROM profiles WHERE handle = $1", [handle]);
  return r.rows[0] ? toProfile(r.rows[0]) : null;
}

export async function profileByWallet(q: Queryable, wallet: string): Promise<SignedProfile | null> {
  const r = await q.query<ProfileRow>("SELECT * FROM profiles WHERE wallet = $1", [wallet]);
  return r.rows[0] ? toProfile(r.rows[0]) : null;
}

export type SaveResult = "saved" | "HANDLE_TAKEN" | "STALE_VERSION";

/** Insert or replace a wallet's profile. Versions only go up, so an old signed message cannot be replayed. */
export async function saveProfile(db: Db, p: SignedProfile): Promise<SaveResult> {
  return db.tx(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock(hashtext('aliquot:profiles'))");
    const owner = await q.query<{ wallet: string }>("SELECT wallet FROM profiles WHERE handle = $1", [p.handle]);
    if (owner.rows[0] && owner.rows[0].wallet !== p.wallet) return "HANDLE_TAKEN";
    const current = await q.query<{ version: number }>("SELECT version FROM profiles WHERE wallet = $1", [p.wallet]);
    if (current.rows[0] && current.rows[0].version >= p.version) return "STALE_VERSION";
    await q.query(
      `INSERT INTO profiles (wallet, handle, legs, slippage_bps, version, issued_at, signature)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (wallet) DO UPDATE SET handle = EXCLUDED.handle, legs = EXCLUDED.legs,
         slippage_bps = EXCLUDED.slippage_bps, version = EXCLUDED.version, issued_at = EXCLUDED.issued_at,
         signature = EXCLUDED.signature, updated_at = now()`,
      [p.wallet, p.handle, json(p.legs), p.slippageBps, p.version, p.issuedAt, p.signature],
    );
    return "saved";
  });
}

// ---------- quotes ----------

export type QuoteRow = {
  id: string;
  handle: string | null;
  recipient: Address;
  payer: Address;
  inputMint: Address;
  amountIn: bigint;
  fee: bigint;
  legs: PlannedLeg[];
  valueUsdMicro: bigint | null;
  status: "pending" | "settled" | "expired";
  expiresAt: number; // unix seconds
};

export async function saveQuote(q: Queryable, v: Omit<QuoteRow, "status">) {
  await q.query(
    `INSERT INTO quotes (id, handle, recipient, payer, input_mint, amount_in, fee, legs, value_usd_micro, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,to_timestamp($10))`,
    [v.id, v.handle, v.recipient, v.payer, v.inputMint, v.amountIn.toString(), v.fee.toString(), json(v.legs), v.valueUsdMicro?.toString() ?? null, v.expiresAt],
  );
}

type QuoteDbRow = { id: string; handle: string | null; recipient: string; payer: string; input_mint: string; amount_in: string; fee: string; legs: unknown; value_usd_micro: string | null; status: QuoteRow["status"]; expires_at: Date | string };
const toQuote = (r: QuoteDbRow): QuoteRow => ({
  id: r.id,
  handle: r.handle,
  recipient: r.recipient as Address,
  payer: r.payer as Address,
  inputMint: r.input_mint as Address,
  amountIn: BigInt(r.amount_in),
  fee: BigInt(r.fee),
  legs: parse<(Omit<PlannedLeg, "amountIn" | "expectedOut" | "minOut"> & { amountIn: string; expectedOut: string; minOut: string })[]>(r.legs).map((l) => ({
    ...l,
    amountIn: BigInt(l.amountIn),
    expectedOut: BigInt(l.expectedOut),
    minOut: BigInt(l.minOut),
  })),
  valueUsdMicro: r.value_usd_micro == null ? null : BigInt(r.value_usd_micro),
  status: r.status,
  expiresAt: Math.floor(new Date(r.expires_at).getTime() / 1000),
});

export async function getQuote(q: Queryable, id: string): Promise<QuoteRow | null> {
  const r = await q.query<QuoteDbRow>("SELECT * FROM quotes WHERE id = $1", [id]);
  return r.rows[0] ? toQuote(r.rows[0]) : null;
}

/** Quotes that might still land: pending and not long past their blockhash lifetime. */
export async function watchableQuotes(q: Queryable, nowSec: number, graceSec: number): Promise<QuoteRow[]> {
  const r = await q.query<QuoteDbRow>(
    "SELECT * FROM quotes WHERE status = 'pending' AND expires_at > to_timestamp($1) ORDER BY created_at LIMIT 200",
    [nowSec - graceSec],
  );
  return r.rows.map(toQuote);
}

export async function expireQuotes(q: Queryable, beforeSec: number) {
  await q.query("UPDATE quotes SET status = 'expired' WHERE status = 'pending' AND expires_at < to_timestamp($1)", [beforeSec]);
}

// ---------- receipts ----------

export type ReceiptView = {
  signature: string;
  quoteId: string;
  payer: string;
  recipient: string;
  handle: string | null;
  inputMint: string;
  amountIn: string;
  fee: string;
  valueUsdMicro: string | null;
  legs: { token: string; minOut: string; delivered: string }[];
  verified: boolean;
  slot: number;
  blockTime: number;
  finalized: boolean;
};

/** Records a settled quote. Idempotent: confirming the same signature twice writes one row. */
export async function saveReceipt(
  db: Db,
  quote: QuoteRow,
  r: { signature: string; legs: DeliveredLeg[]; verified: boolean; slot: number; blockTime: number },
): Promise<void> {
  await db.tx(async (q) => {
    await q.query(
      `INSERT INTO receipts (signature, quote_id, payer, recipient, handle, input_mint, amount_in, fee, value_usd_micro,
         legs, verified, slot, block_time)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,to_timestamp($13))
       ON CONFLICT DO NOTHING`,
      [
        r.signature, quote.id, quote.payer, quote.recipient, quote.handle, quote.inputMint, quote.amountIn.toString(),
        quote.fee.toString(), quote.valueUsdMicro?.toString() ?? null, json(r.legs), r.verified, r.slot, r.blockTime,
      ],
    );
    await q.query("UPDATE quotes SET status = 'settled' WHERE id = $1", [quote.id]);
  });
}

type ReceiptRow = {
  signature: string; quote_id: string; payer: string; recipient: string; handle: string | null; input_mint: string;
  amount_in: string; fee: string; value_usd_micro: string | null; legs: unknown; verified: boolean; slot: string;
  block_time: Date | string; finalized: boolean;
};
const toReceipt = (r: ReceiptRow): ReceiptView => ({
  signature: r.signature,
  quoteId: r.quote_id,
  payer: r.payer,
  recipient: r.recipient,
  handle: r.handle,
  inputMint: r.input_mint,
  amountIn: String(r.amount_in),
  fee: String(r.fee),
  valueUsdMicro: r.value_usd_micro == null ? null : String(r.value_usd_micro),
  legs: parse(r.legs),
  verified: r.verified,
  slot: Number(r.slot),
  blockTime: Math.floor(new Date(r.block_time).getTime() / 1000),
  finalized: r.finalized,
});

export async function receiptBySignature(q: Queryable, sig: string): Promise<ReceiptView | null> {
  const r = await q.query<ReceiptRow>("SELECT * FROM receipts WHERE signature = $1", [sig]);
  return r.rows[0] ? toReceipt(r.rows[0]) : null;
}

export async function receiptByQuote(q: Queryable, id: string): Promise<ReceiptView | null> {
  const r = await q.query<ReceiptRow>("SELECT * FROM receipts WHERE quote_id = $1", [id]);
  return r.rows[0] ? toReceipt(r.rows[0]) : null;
}

export type HistoryFilter = { wallet: string; role: "any" | "payer" | "recipient"; cursor?: string; limit: number };

/** Newest first. The cursor is "<slot>:<signature>" of the last item returned. */
export async function receiptHistory(q: Queryable, f: HistoryFilter): Promise<{ items: ReceiptView[]; nextCursor: string | null }> {
  const args: unknown[] = [f.wallet];
  const who = f.role === "payer" ? "payer = $1" : f.role === "recipient" ? "recipient = $1" : "(payer = $1 OR recipient = $1)";
  let cursor = "";
  if (f.cursor) {
    const m = /^(\d{1,20}):([1-9A-HJ-NP-Za-km-z]{64,90})$/.exec(f.cursor);
    if (!m) throw new RangeError("bad cursor");
    args.push(m[1], m[2]);
    cursor = ` AND (slot, signature) < ($2::bigint, $3)`;
  }
  args.push(f.limit + 1);
  const r = await q.query<ReceiptRow>(
    `SELECT * FROM receipts WHERE ${who}${cursor} ORDER BY slot DESC, signature DESC LIMIT $${args.length}`,
    args,
  );
  const page = r.rows.slice(0, f.limit);
  const last = page[page.length - 1];
  return { items: page.map(toReceipt), nextCursor: r.rows.length > f.limit && last ? `${last.slot}:${last.signature}` : null };
}

export async function unfinalizedReceipts(q: Queryable, limit: number): Promise<string[]> {
  const r = await q.query<{ signature: string }>("SELECT signature FROM receipts WHERE NOT finalized ORDER BY slot LIMIT $1", [limit]);
  return r.rows.map((x) => x.signature);
}

export async function markFinalized(q: Queryable, sigs: string[]) {
  if (sigs.length) await q.query("UPDATE receipts SET finalized = true WHERE signature = ANY($1)", [sigs]);
}

export async function statsSummary(q: Queryable) {
  const r = await q.query<{ profiles: number; payments: number; verified: number; volume_usd_micro: string }>(
    `SELECT (SELECT count(*)::int FROM profiles) AS profiles,
            (SELECT count(*)::int FROM receipts) AS payments,
            (SELECT count(*)::int FROM receipts WHERE verified) AS verified,
            (SELECT coalesce(sum(value_usd_micro), 0)::text FROM receipts) AS volume_usd_micro`,
  );
  return r.rows[0]!;
}

export type { Db };
