import { describe, expect, test } from "bun:test";
import { buildPayment, BuildError, MAX_TX_BYTES, MIN_PRIORITY_FEE, simError, splitAmount, type PlanInput } from "../src/solana/build";
import { MIX_TOKENS, WSOL_MINT } from "../src/solana/tokens";
import { decodeTx, FakeChain, FakeSwaps, JUP_PROGRAM, testWallet } from "./helpers/fakes";

const SYSTEM = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ATA = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const MEMO = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const BUDGET = "ComputeBudget111111111111111111111111111111";

const payer = testWallet(1).wallet;
const recipient = testWallet(2).wallet;
const treasury = testWallet(3).wallet;

const plan = (over: Partial<PlanInput> = {}): PlanInput => ({
  quoteId: "0123456789abcdef0123456789abcdef",
  payer,
  recipient,
  legs: [
    { token: "SOL", bps: 5000 },
    { token: "USDC", bps: 3000 },
    { token: "USDT", bps: 2000 },
  ],
  slippageBps: 50,
  inputMint: WSOL_MINT,
  amount: 1_000_000_000n, // 1 SOL
  feeBps: 0,
  priorityFeeMax: 2_000_000,
  ...over,
});

async function errCode(p: Promise<unknown>) {
  try {
    await p;
    return "OK";
  } catch (e) {
    return e instanceof BuildError ? e.code : String(e);
  }
}

describe("splitAmount", () => {
  test("floors each leg and gives the remainder to the last, so nothing is lost", () => {
    const legs = [{ token: "SOL" as const, bps: 3333 }, { token: "USDC" as const, bps: 3333 }, { token: "USDT" as const, bps: 3334 }];
    const { fee, shares } = splitAmount(100n, legs, 0);
    expect(fee).toBe(0n);
    expect(shares).toEqual([33n, 33n, 34n]);
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(100n);
  });
  test("fee comes off the top", () => {
    const { fee, shares } = splitAmount(1_000_000n, [{ token: "USDC", bps: 10_000 }], 25);
    expect(fee).toBe(2_500n);
    expect(shares).toEqual([997_500n]);
  });
  test("fuzz: shares plus fee always equal the amount", () => {
    for (let i = 0; i < 2_000; i++) {
      const amount = BigInt(Math.floor(Math.random() * 1e12)) + 1n;
      const a = 100 + Math.floor(Math.random() * 9_700);
      const b = 100 + Math.floor(Math.random() * (9_800 - a));
      const legs = [{ token: "SOL" as const, bps: a }, { token: "USDC" as const, bps: b }, { token: "USDT" as const, bps: 10_000 - a - b }];
      const feeBps = Math.floor(Math.random() * 101);
      const { fee, shares } = splitAmount(amount, legs, feeBps);
      expect(fee + shares.reduce((x, y) => x + y, 0n)).toBe(amount);
      expect(shares.every((s) => s >= 0n)).toBe(true);
    }
  });
});

describe("buildPayment", () => {
  test("SOL in, SOL/USDC/USDT out: native transfer + two swaps + memo, unsigned, payer pays fees", async () => {
    const chain = new FakeChain();
    const swaps = new FakeSwaps();
    const b = await buildPayment(chain, swaps, plan());
    const tx = decodeTx(b.transaction);
    expect(tx.feePayer).toBe(payer);
    expect(tx.signers).toBe(1); // only the payer signs: no keypair of ours anywhere
    expect(tx.bytes).toBeLessThanOrEqual(MAX_TX_BYTES);
    // wrap SOL once (create, fund, sync), SOL leg transfer, two swaps from the wrapped account, unwrap once
    expect(tx.programs).toEqual([BUDGET, BUDGET, ATA, SYSTEM, TOKEN, SYSTEM, ATA, JUP_PROGRAM, ATA, JUP_PROGRAM, TOKEN, MEMO]);
    expect(swaps.swaps.every((s) => s.wrapAndUnwrapSol === false)).toBe(true);
    expect(b.legs.map((l) => [l.token, l.kind, l.amountIn])).toEqual([
      ["SOL", "transfer", 500_000_000n],
      ["USDC", "swap", 300_000_000n],
      ["USDT", "swap", 200_000_000n],
    ]);
    // SOL leg: no swap; native SOL straight to the wallet. Stable legs: into the recipient's own token accounts.
    expect(swaps.swaps.map((s) => (s.nativeDestinationAccount ? "native" : "ata"))).toEqual(["ata", "ata"]);
    expect(b.legs[1]!.minOut).toBe((b.legs[1]!.expectedOut * 9_950n) / 10_000n);
    expect(b.newAccounts).toBe(2); // the recipient has neither token account yet
    expect(b.rentLamports).toBe(2n * 2_039_280n);
    expect(tx.lookups.length).toBe(1);
  });

  test("USDC in, SOL out: the swap delivers native SOL to the recipient wallet, not wrapped SOL", async () => {
    const swaps = new FakeSwaps();
    await buildPayment(new FakeChain(), swaps, plan({ inputMint: MIX_TOKENS.USDC.mint, amount: 10_000_000n, legs: [{ token: "SOL", bps: 10_000 }] }));
    expect(swaps.swaps[0]!.nativeDestinationAccount).toBe(recipient);
    expect(swaps.swaps[0]!.destinationTokenAccount).toBeUndefined();
    expect(swaps.swaps[0]!.wrapAndUnwrapSol).toBe(true); // Jupiter unwraps the output into the recipient's wallet
  });

  test("USDC in, USDC out: a plain transferChecked, no Jupiter call", async () => {
    const swaps = new FakeSwaps();
    const chain = new FakeChain();
    const b = await buildPayment(chain, swaps, plan({ inputMint: MIX_TOKENS.USDC.mint, amount: 25_000_000n, legs: [{ token: "USDC", bps: 10_000 }] }));
    expect(swaps.quotes.length).toBe(0);
    expect(decodeTx(b.transaction).programs).toEqual([BUDGET, BUDGET, ATA, TOKEN, MEMO]);
    expect(b.legs[0]!.minOut).toBe(25_000_000n);
  });

  test("protocol fee: transferred to the fee wallet in the input token, before the legs", async () => {
    const b = await buildPayment(new FakeChain(), new FakeSwaps(), plan({ feeBps: 20, feeWallet: treasury }));
    expect(b.fee).toBe(2_000_000n);
    const tx = decodeTx(b.transaction);
    expect(tx.programs.slice(0, 3)).toEqual([BUDGET, BUDGET, SYSTEM]);
    expect(tx.staticAccounts).toContain(treasury);
    expect(b.legs.reduce((s, l) => s + l.amountIn, 0n)).toBe(998_000_000n);
  });

  test("compute budget: simulated units plus headroom; priority fee floored and capped", async () => {
    const chain = new FakeChain();
    chain.units = 200_000;
    chain.fee = 1;
    const low = await buildPayment(chain, new FakeSwaps(), plan());
    expect(low.computeUnits).toBe(250_000);
    expect(low.priorityMicroLamports).toBe(MIN_PRIORITY_FEE);
    chain.fee = 99_000_000;
    const high = await buildPayment(chain, new FakeSwaps(), plan({ priorityFeeMax: 1_000_000 }));
    expect(high.priorityMicroLamports).toBe(1_000_000);
    expect(high.networkFeeLamports).toBe(5_000n + 250_000n);
  });

  test("existing token accounts cost the payer no rent", async () => {
    const chain = new FakeChain();
    const first = await buildPayment(chain, new FakeSwaps(), plan());
    expect(first.newAccounts).toBe(2);
    const { findAssociatedTokenPda } = await import("@solana-program/token");
    for (const m of [MIX_TOKENS.USDC.mint, MIX_TOKENS.USDT.mint])
      chain.existing.add((await findAssociatedTokenPda({ owner: recipient, mint: m, tokenProgram: TOKEN as never }))[0]);
    const second = await buildPayment(chain, new FakeSwaps(), plan());
    expect(second.newAccounts).toBe(0);
    expect(second.rentLamports).toBe(0n);
  });

  test("oversized routes: retries with smaller account budgets until the transaction fits", async () => {
    const swaps = new FakeSwaps();
    swaps.poolAccounts = 40; // two 40-account routes break the 64-account limit; 24-account routes fit
    const b = await buildPayment(new FakeChain(), swaps, plan());
    expect(b.bytes).toBeLessThanOrEqual(MAX_TX_BYTES);
    const budgets = [...new Set(swaps.quotes.map((q) => q.maxAccounts))];
    expect(budgets.length).toBeGreaterThan(1);
    expect(budgets[budgets.length - 1]).toBeLessThan(budgets[0]!);
  });

  test("never fits: TX_TOO_LARGE rather than an unsendable transaction", async () => {
    const swaps = new FakeSwaps();
    swaps.useLut = false;
    swaps.poolAccounts = 1_000;
    const original = swaps.swap.bind(swaps);
    swaps.swap = async (r) => original({ ...r, quote: { ...r.quote, maxAccounts: 1_000 } });
    expect(await errCode(buildPayment(new FakeChain(), swaps, plan()))).toBe("TX_TOO_LARGE");
  });

  test("errors a payer can act on", async () => {
    const swaps = new FakeSwaps();
    swaps.noRouteTo.add(MIX_TOKENS.USDT.mint);
    expect(await errCode(buildPayment(new FakeChain(), swaps, plan()))).toBe("NO_ROUTE");

    const broke = new FakeChain();
    broke.simErr = { InstructionError: [2, { Custom: 1 }] };
    broke.simLogs = ["Transfer: insufficient lamports 100, need 500000000"];
    expect(await errCode(buildPayment(broke, new FakeSwaps(), plan()))).toBe("INSUFFICIENT_FUNDS");

    expect(await errCode(buildPayment(new FakeChain(), new FakeSwaps(), plan({ amount: 1n })))).toBe("AMOUNT_TOO_SMALL");
    expect(await errCode(buildPayment(new FakeChain(), new FakeSwaps(), plan({ inputMint: testWallet(9).wallet })))).toBe("ASSET_NOT_SUPPORTED");
    expect(await errCode(buildPayment(new FakeChain(), new FakeSwaps(), plan({ recipient: payer })))).toBe("SIMULATION_FAILED");
  });

  test("simError maps slippage and unknown failures", () => {
    expect(simError({ InstructionError: [4, { Custom: 6001 }] }, ["Program log: Error: 0x1771"]).code).toBe("PRICE_MOVED");
    expect(simError("InsufficientFundsForFee", []).code).toBe("INSUFFICIENT_FUNDS");
    expect(simError({ InstructionError: [1, "InvalidAccountData"] }, []).code).toBe("SIMULATION_FAILED");
  });
});

describe("retryable", () => {
  test("a stale price or a failing swap venue is worth one fresh quote; a broke payer is not", async () => {
    const { retryable } = await import("../src/solana/build");
    expect(retryable(simError({ InstructionError: [6, { Custom: 6001 }] }, ["Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: custom program error: 0x1771"]))).toBe(true);
    expect(retryable(simError({ InstructionError: [7, { Custom: 6025 }] }, ["Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: custom program error: 0x1789"]))).toBe(true);
    expect(retryable(simError("InsufficientFundsForFee", []))).toBe(false);
    expect(retryable(simError({ InstructionError: [3, "IncorrectProgramId"] }, ["Program Tokenkeg failed: incorrect program id"]))).toBe(false);
  });
});
