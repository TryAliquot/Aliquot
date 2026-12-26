import { MEMO_PROGRAM, memoFor } from "./build";
import type { ParsedTx, TokenBalance } from "./rpc";
import { MIX_TOKENS, type MixSymbol } from "./tokens";

export type ExpectedLeg = { token: MixSymbol; minOut: bigint };
export type DeliveredLeg = { token: MixSymbol; minOut: bigint; delivered: bigint };
export type Verification =
  | { ok: true; verified: boolean; legs: DeliveredLeg[]; slot: number; blockTime: number }
  | { ok: false; reason: "FAILED_ON_CHAIN" | "WRONG_PAYER" | "MEMO_MISSING" };

/**
 * Checks a confirmed transaction against its quote using only on-chain data: the payer signed it, the memo names the
 * quote, and the recipient's balances rose by at least each leg's minimum. Anyone can repeat this from the signature.
 */
export function verifyPayment(tx: ParsedTx, quoteId: string, payer: string, recipient: string, legs: ExpectedLeg[]): Verification {
  if (!tx.meta || tx.meta.err) return { ok: false, reason: "FAILED_ON_CHAIN" };
  const keys = tx.transaction.message.accountKeys;
  if (keys[0]?.pubkey !== payer || !keys[0].signer) return { ok: false, reason: "WRONG_PAYER" };
  const memo = memoFor(quoteId);
  const hasMemo = tx.transaction.message.instructions.some(
    (ix) => (ix.program === "spl-memo" || ix.programId === MEMO_PROGRAM) && ix.parsed === memo,
  );
  if (!hasMemo) return { ok: false, reason: "MEMO_MISSING" };

  const tokenTotal = (list: TokenBalance[], mint: string) =>
    list.filter((b) => b.owner === recipient && b.mint === mint).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
  const idx = keys.findIndex((k) => k.pubkey === recipient);

  const out = legs.map((l) => {
    const t = MIX_TOKENS[l.token];
    let delivered: bigint;
    if (t.native) delivered = idx < 0 ? 0n : BigInt(tx.meta!.postBalances[idx] ?? 0) - BigInt(tx.meta!.preBalances[idx] ?? 0);
    else delivered = tokenTotal(tx.meta!.postTokenBalances, t.mint) - tokenTotal(tx.meta!.preTokenBalances, t.mint);
    return { token: l.token, minOut: l.minOut, delivered: delivered < 0n ? 0n : delivered };
  });
  return {
    ok: true,
    verified: out.every((l) => l.delivered >= l.minOut),
    legs: out,
    slot: tx.slot,
    blockTime: tx.blockTime ?? Math.floor(Date.now() / 1000),
  };
}
