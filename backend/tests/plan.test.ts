import { describe, expect, test } from "bun:test";
import type { Address, Hex } from "viem";
import { NATIVE, ZERO32 } from "../src/chain/elysium";
import { applySlippage, feeOf, gasLimitOf, planPayment, PlanError, splitLegs, valueUsdc, type PlanInput } from "../src/quote/plan";
import type { Leg } from "../src/chain/reader";
import { ALICE, FairSource, FakeChain, KNTQ, USDC, WHYPE } from "./helpers/fakeChain";

const mix3: Leg[] = [
  { asset: USDC, bps: 5000, maxSlippageBps: 0, deliverNative: false },
  { asset: WHYPE, bps: 3000, maxSlippageBps: 0, deliverNative: false },
  { asset: KNTQ, bps: 2000, maxSlippageBps: 0, deliverNative: false },
];

async function input(chain: FakeChain, tokenIn: Address, amountIn: bigint, legs = mix3): Promise<PlanInput> {
  chain.mixes.set(ALICE.toLowerCase(), legs);
  const eff = await chain.effectiveMix(ALICE);
  const tin = tokenIn === NATIVE ? WHYPE : tokenIn;
  return {
    usdc: USDC,
    whype: WHYPE,
    recipient: ALICE,
    registryId: ZERO32 as Hex,
    node: ZERO32 as Hex,
    tokenIn,
    amountIn,
    tokenInActive: [USDC, WHYPE, KNTQ].map((a) => a.toLowerCase()).includes(tin.toLowerCase()),
    effective: eff,
    feeBps: chain.fee,
    conversionsOff: chain.off,
    info: chain.infos,
    guard: chain.guards,
    depthOk: {},
    legGasBudget: 1_500_000,
    normalizeSlippageBps: 100,
    memoHash: ZERO32 as Hex,
    deadline: 1_800_000_000,
  };
}

describe("router arithmetic parity", () => {
  test("splitLegs floors and gives the remainder to the last leg", () => {
    expect(splitLegs(1_000_000_000n, mix3)).toEqual([500_000_000n, 300_000_000n, 200_000_000n]);
    expect(splitLegs(1n, mix3)).toEqual([0n, 0n, 1n]);
    expect(splitLegs(7n, mix3)).toEqual([3n, 2n, 2n]);
  });

  test("feeOf and slippage use floor division like the contracts", () => {
    expect(feeOf(300_000_000n, 50)).toBe(1_500_000n);
    expect(feeOf(199n, 50)).toBe(0n);
    expect(applySlippage(10_000n, 50)).toBe(9_950n);
    expect(valueUsdc(40n * 10n ** 18n, 25n * 10n ** 18n, 18)).toBe(1_000_000_000n);
  });

  test("property: splitLegs always sums to the input", () => {
    for (let i = 0; i < 2_000; i++) {
      const a = BigInt(Math.floor(Math.random() * 1e15));
      const w = Math.floor(Math.random() * 10_001);
      const k = Math.floor(Math.random() * (10_001 - w));
      const legs = [
        { asset: USDC, bps: 10_000 - w - k, maxSlippageBps: 0, deliverNative: false },
        { asset: WHYPE, bps: w, maxSlippageBps: 0, deliverNative: false },
        { asset: KNTQ, bps: k, maxSlippageBps: 0, deliverNative: false },
      ].filter((l) => l.bps > 0);
      expect(splitLegs(a, legs).reduce((s, x) => s + x, 0n)).toBe(a);
    }
  });
});

describe("planPayment", () => {
  test("USDC into mix3: fast path plus one step per converted asset, nets match the router", async () => {
    const chain = new FakeChain();
    const plan = await planPayment(await input(chain, USDC, 1_000_000_000n), new FairSource(chain));
    expect(plan.params.steps.map((s) => [s.assetOut, s.amountIn])).toEqual([
      [WHYPE, 300_000_000n],
      [KNTQ, 200_000_000n],
    ]);
    expect(plan.preview.map((l) => l.expectedRung)).toEqual([0, 1, 1]);
    expect(plan.preview[0]!.amount).toBe(500_000_000n);
    expect(plan.preview[1]!.amount).toBe(12n * 10n ** 18n); // $300 at $25
    expect(plan.params.fallbackSteps).toEqual([]); // working in USDC: rung 2 needs no swap
    expect(plan.valueUsdc).toBe(1_000_000_000n);
  });

  test("fee: steps carry the net, preview carries the fee, fast path has none", async () => {
    const chain = new FakeChain();
    chain.fee = 50;
    const plan = await planPayment(await input(chain, USDC, 1_000_000_000n), new FairSource(chain));
    expect(plan.params.steps[0]!.amountIn).toBe(300_000_000n - 1_500_000n);
    expect(plan.params.steps[1]!.amountIn).toBe(200_000_000n - 1_000_000n);
    expect(plan.preview[0]!.fee).toBe(0n);
    expect(plan.feeTotalUsdc).toBe(2_500_000n);
  });

  test("minOut applies the leg's slippage (effective defaults: WHYPE 50, KNTQ 150)", async () => {
    const chain = new FakeChain();
    const plan = await planPayment(await input(chain, USDC, 1_000_000_000n), new FairSource(chain));
    expect(plan.params.steps[0]!.minOut).toBe(applySlippage(12n * 10n ** 18n, 50));
    expect(plan.params.steps[1]!.minOut).toBe(applySlippage(400n * 10n ** 18n, 150));
    expect(plan.params.steps[0]!.gasBudget).toBe(500_000);
  });

  test("native HYPE: WHYPE is the working asset, fallbacks are keyed by the asset they back", async () => {
    const chain = new FakeChain();
    const amt = 40n * 10n ** 18n;
    const plan = await planPayment(await input(chain, NATIVE, amt), new FairSource(chain));
    expect(plan.working).toBe(WHYPE);
    expect(plan.preview[1]).toMatchObject({ expectedRung: 0, amount: 12n * 10n ** 18n });
    expect(plan.params.steps.map((s) => s.assetOut)).toEqual([USDC, KNTQ]);
    expect(plan.params.fallbackSteps.map((s) => [s.assetOut, s.amountIn])).toEqual([
      [USDC, 20n * 10n ** 18n],
      [KNTQ, 8n * 10n ** 18n],
    ]);
    expect(plan.valueUsdc).toBe(1_000_000_000n);
  });

  test("leg cap: the KNTQ leg over its $2,500 cap is planned at rung 2 with a declined step", async () => {
    const chain = new FakeChain();
    const plan = await planPayment(await input(chain, USDC, 20_000_000_000n), new FairSource(chain));
    expect(plan.params.steps.find((s) => s.assetOut === KNTQ)).toMatchObject({ target: "0x0000000000000000000000000000000000000000" });
    expect(plan.preview[2]).toMatchObject({ asset: USDC, expectedRung: 2, amount: 4_000_000_000n });
  });

  test("guard down for KNTQ: declined step, USDC at rung 2", async () => {
    const chain = new FakeChain();
    chain.guards[KNTQ.toLowerCase()] = { ok: false, priceX18: 0n, reason: "Stale" };
    const plan = await planPayment(await input(chain, USDC, 1_000_000_000n), new FairSource(chain));
    expect(plan.preview[2]).toMatchObject({ asset: USDC, expectedRung: 2 });
    expect(plan.params.steps).toHaveLength(2); // still names KNTQ so a recovered guard cannot cause MissingStep
  });

  test("conversions off: pass-through, but every non-working asset still has a (declined) step", async () => {
    const chain = new FakeChain();
    chain.off = true;
    const plan = await planPayment(await input(chain, NATIVE, 40n * 10n ** 18n), new FairSource(chain));
    expect(plan.preview.map((l) => l.expectedRung)).toEqual([3, 0, 3]);
    expect(plan.params.steps.map((s) => s.assetOut)).toEqual([USDC, KNTQ]);
    expect(plan.params.steps.every((s) => s.target === "0x0000000000000000000000000000000000000000")).toBe(true);
  });

  test("de-listed KNTQ leg rides the USDC step without a fee", async () => {
    const chain = new FakeChain();
    chain.fee = 50;
    chain.delisted.add(KNTQ.toLowerCase());
    const amt = 40n * 10n ** 18n;
    const plan = await planPayment(await input(chain, NATIVE, amt), new FairSource(chain));
    const [u, , k] = splitLegs(amt, mix3);
    expect(plan.params.steps).toHaveLength(1);
    expect(plan.params.steps[0]!.amountIn).toBe(u! - feeOf(u!, 50) + k!);
    expect(plan.preview[2]).toMatchObject({ expectedRung: 2, fee: 0n });
  });

  test("unlisted token: normalize to USDC at the payer's slippage; working amount is its minOut", async () => {
    const chain = new FakeChain();
    const X = "0x00000000000000000000000000000000000000aa" as Address;
    chain.guards[X] = { ok: true, priceX18: 2n * 10n ** 18n, reason: "Ok" };
    chain.infos[X] = { ...chain.infos[KNTQ.toLowerCase()]!, status: 0 };
    const plan = await planPayment(await input(chain, X, 10n * 10n ** 18n, [mix3[0]!]), new FairSource(chain));
    expect(plan.params.normalize.assetOut).toBe(USDC);
    expect(plan.workingAmount).toBe(applySlippage(20_000_000n, 100));
    expect(plan.params.steps).toEqual([]);
  });

  test("unlisted token with conversions off or no route is refused before signing", async () => {
    const chain = new FakeChain();
    const X = "0x00000000000000000000000000000000000000aa" as Address;
    const src = new FairSource(chain);
    src.declined.add(USDC.toLowerCase());
    await expect(planPayment(await input(chain, X, 1n), src)).rejects.toBeInstanceOf(PlanError);
    chain.off = true;
    await expect(planPayment(await input(chain, X, 1n), src)).rejects.toThrow("NOTHING_SETTLES");
  });

  test("property: preview legs never exceed the working amount and steps are unique per asset", async () => {
    const chain = new FakeChain();
    for (let i = 0; i < 300; i++) {
      const w = Math.floor(Math.random() * 10_001);
      const k = Math.floor(Math.random() * (10_001 - w));
      const legs = [
        { asset: USDC, bps: 10_000 - w - k, maxSlippageBps: 0, deliverNative: false },
        { asset: WHYPE, bps: w, maxSlippageBps: 0, deliverNative: false },
        { asset: KNTQ, bps: k, maxSlippageBps: 0, deliverNative: false },
      ].filter((l) => l.bps > 0) as Leg[];
      const amt = BigInt(1 + Math.floor(Math.random() * 5e10));
      chain.fee = Math.floor(Math.random() * 51);
      const plan = await planPayment(await input(chain, USDC, amt, legs), new FairSource(chain));
      const usdcOut = plan.preview.filter((l) => l.asset === USDC).reduce((s, l) => s + l.amount, 0n);
      expect(usdcOut).toBeLessThanOrEqual(amt);
      const outs = plan.params.steps.map((s) => s.assetOut);
      expect(new Set(outs).size).toBe(outs.length);
      const netSum = plan.params.steps.reduce((s, x) => s + x.amountIn, 0n);
      expect(netSum + plan.preview.filter((l) => l.expectedRung === 0).reduce((s, l) => s + l.amount, 0n)).toBeLessThanOrEqual(amt);
    }
  });
});

test("gas limit gives every leg that can run its full budget", () => {
  const z = "0x0000000000000000000000000000000000000000" as const;
  const step = (gasBudget: number) => ({ target: USDC, data: "0x" as const, assetOut: USDC, amountIn: 0n, minOut: 0n, gasBudget });
  const base = {
    registryId: ZERO32, node: ZERO32, expectedDestination: ALICE, expectedSplitsHash: ZERO32, linkId: ZERO32, tokenIn: USDC,
    amountIn: 1n, normalize: { ...step(0), target: z }, steps: [step(600_000), step(0)], fallbackSteps: [step(600_000)], memoHash: ZERO32, deadline: 1,
  };
  expect(gasLimitOf(base)).toBe(450_000n + 900_000n + 300_000n + 900_000n);
});
