import { describe, expect, test } from "bun:test";
import { verifyPayment } from "../src/solana/verify";
import { MIX_TOKENS } from "../src/solana/tokens";
import { parsedTx, testWallet } from "./helpers/fakes";

const payer = testWallet(1).wallet;
const recipient = testWallet(2).wallet;
const Q = "0123456789abcdef0123456789abcdef";
const legs = [
  { token: "SOL" as const, minOut: 500_000_000n },
  { token: "USDC" as const, minOut: 44_000_000n },
];

describe("verifyPayment", () => {
  test("verified: every leg reached its minimum, read from balance changes", () => {
    const v = verifyPayment(
      parsedTx({ payer, recipient, memo: `aliquot:${Q}`, solDelta: 500_000_000n, tokens: [{ mint: MIX_TOKENS.USDC.mint, pre: 10n, post: 44_500_010n }] }),
      Q, payer, recipient, legs,
    );
    expect(v).toMatchObject({ ok: true, verified: true });
    if (v.ok) expect(v.legs.map((l) => l.delivered)).toEqual([500_000_000n, 44_500_000n]);
  });

  test("a new token account (no pre balance) counts from zero", () => {
    const tx = parsedTx({ payer, recipient, memo: `aliquot:${Q}`, solDelta: 500_000_000n, tokens: [{ mint: MIX_TOKENS.USDC.mint, pre: 0n, post: 44_000_000n }] });
    tx.meta!.preTokenBalances = [];
    expect(verifyPayment(tx, Q, payer, recipient, legs)).toMatchObject({ ok: true, verified: true });
  });

  test("short leg: recorded, but not verified", () => {
    const v = verifyPayment(
      parsedTx({ payer, recipient, memo: `aliquot:${Q}`, solDelta: 499_999_999n, tokens: [{ mint: MIX_TOKENS.USDC.mint, pre: 0n, post: 44_000_000n }] }),
      Q, payer, recipient, legs,
    );
    expect(v).toMatchObject({ ok: true, verified: false });
  });

  test("rejects: failed on chain, someone else's transaction, another quote's memo", () => {
    const good = { payer, recipient, memo: `aliquot:${Q}`, solDelta: 500_000_000n };
    expect(verifyPayment(parsedTx({ ...good, err: { InstructionError: [0, "x"] } }), Q, payer, recipient, legs)).toEqual({ ok: false, reason: "FAILED_ON_CHAIN" });
    expect(verifyPayment(parsedTx({ ...good, payer: testWallet(5).wallet }), Q, payer, recipient, legs)).toEqual({ ok: false, reason: "WRONG_PAYER" });
    expect(verifyPayment(parsedTx({ ...good, memo: "aliquot:ffffffffffffffffffffffffffffffff" }), Q, payer, recipient, legs)).toEqual({ ok: false, reason: "MEMO_MISSING" });
  });

  test("token balances of other owners are ignored", () => {
    const tx = parsedTx({ payer, recipient, memo: `aliquot:${Q}`, solDelta: 500_000_000n, tokens: [{ mint: MIX_TOKENS.USDC.mint, pre: 0n, post: 44_000_000n }] });
    tx.meta!.postTokenBalances[0]!.owner = payer;
    tx.meta!.preTokenBalances[0]!.owner = payer;
    const v = verifyPayment(tx, Q, payer, recipient, legs);
    expect(v).toMatchObject({ ok: true, verified: false });
  });
});
