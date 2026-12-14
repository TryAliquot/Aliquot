import { type Address, type Hex, getAddress } from "viem";
import { NATIVE, ZERO32 } from "../chain/elysium";
import type { AssetInfo, GuardResult, Leg } from "../chain/reader";

export const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

export type SwapStep = { target: Address; data: Hex; assetOut: Address; amountIn: bigint; minOut: bigint; gasBudget: number };
export type PayParams = {
  registryId: Hex;
  node: Hex;
  expectedDestination: Address;
  expectedSplitsHash: Hex;
  linkId: Hex;
  tokenIn: Address;
  amountIn: bigint;
  normalize: SwapStep;
  steps: SwapStep[];
  fallbackSteps: SwapStep[];
  memoHash: Hex;
  deadline: number;
};

/** A venue quote whose calldata sends the output to the router. */
export type Route = { source: "kyberswap" | "0x" | "uniswap-v4"; target: Address; data: Hex; amountOut: bigint; gas: number };
export interface RouteSource {
  route(tokenIn: Address, tokenOut: Address, amountIn: bigint): Promise<Route | null>;
}

export type PlanInput = {
  usdc: Address;
  whype: Address;
  recipient: Address;
  registryId: Hex;
  node: Hex;
  tokenIn: Address; // NATIVE for HYPE
  amountIn: bigint;
  tokenInActive: boolean;
  effective: { legs: Leg[]; delistedMask: bigint };
  feeBps: number;
  conversionsOff: boolean;
  info: Record<string, AssetInfo>; // lowercase address -> info, for the working asset and every leg asset
  guard: Record<string, GuardResult>; // lowercase address -> check()
  depthOk: Record<string, boolean>; // quote-service depth floor per asset; false declines conversion
  legGasBudget: number;
  normalizeSlippageBps: number;
  memoHash: Hex;
  deadline: number;
};

export type PreviewLeg = { asset: Address; amount: bigint; expectedRung: 0 | 1 | 2 | 3; fee: bigint; minAmount: bigint };
export type Plan = {
  params: PayParams;
  working: Address;
  workingAmount: bigint;
  valueUsdc: bigint;
  feeTotalUsdc: bigint;
  preview: PreviewLeg[];
  sources: { name: Route["source"]; assetOut: Address; amountOut: bigint; chosen: boolean }[];
};

export class PlanError extends Error {
  constructor(readonly code: "NO_ROUTE" | "ASSET_NOT_ELIGIBLE" | "NOTHING_SETTLES") {
    super(code);
  }
}

const lc = (a: string) => a.toLowerCase();
const same = (a: string, b: string) => lc(a) === lc(b);
const EMPTY_STEP: SwapStep = { target: ZERO_ADDRESS, data: "0x", assetOut: ZERO_ADDRESS, amountIn: 0n, minOut: 0n, gasBudget: 0 };

/** Value in USDC base units (6 dp) of `amount` of an asset with `decimals`, at a 1e18-scaled USDC price. */
export function valueUsdc(amount: bigint, priceX18: bigint, decimals: number): bigint {
  return (amount * priceX18) / (10n ** BigInt(decimals) * 10n ** 12n);
}

/** Exactly TagRouter._plan: floor per leg, the last leg takes the remainder. */
export function splitLegs(amount: bigint, legs: Leg[]): bigint[] {
  let allocated = 0n;
  return legs.map((l, k) => {
    const amt = k === legs.length - 1 ? amount - allocated : (amount * BigInt(l.bps)) / 10_000n;
    allocated += amt;
    return amt;
  });
}

export const feeOf = (legIn: bigint, feeBps: number) => (legIn * BigInt(feeBps)) / 10_000n;
export const applySlippage = (amount: bigint, bps: number) => (amount * BigInt(10_000 - bps)) / 10_000n;

function routeToStep(r: Route, assetOut: Address, amountIn: bigint, slipBps: number, budget: number): SwapStep {
  return {
    target: r.target,
    data: r.data,
    assetOut,
    amountIn,
    minOut: applySlippage(r.amountOut, slipBps),
    gasBudget: Math.min(budget, Math.ceil(r.gas * 1.25)),
  };
}

/**
 * Builds PayParams the router will accept, and the preview the pay page shows. Every amount uses the router's own
 * integer arithmetic, so `steps[i].amountIn` always equals the router's computed net and never trips
 * StepAmountMismatch. The preview is an expectation; the chain decides the rung.
 */
export async function planPayment(input: PlanInput, source: RouteSource): Promise<Plan> {
  const { usdc, whype } = input;
  const sources: Plan["sources"] = [];
  const preview: PreviewLeg[] = [];
  const steps: SwapStep[] = [];
  const fallbackSteps: SwapStep[] = [];
  let normalize = EMPTY_STEP;

  // ---- working asset
  const tokenInErc20 = same(input.tokenIn, NATIVE) ? whype : input.tokenIn;
  let working: Address;
  let workingAmount: bigint;
  let workingGuard: GuardResult;
  if (input.tokenInActive) {
    working = getAddress(tokenInErc20);
    workingAmount = input.amountIn;
    workingGuard = input.guard[lc(working)] ?? { ok: false, priceX18: 0n, reason: "NoRoute" };
  } else {
    if (input.conversionsOff) throw new PlanError("NOTHING_SETTLES");
    const r = await source.route(input.tokenIn, usdc, input.amountIn);
    if (!r) throw new PlanError("NO_ROUTE");
    sources.push({ name: r.source, assetOut: usdc, amountOut: r.amountOut, chosen: true });
    normalize = routeToStep(r, usdc, input.amountIn, input.normalizeSlippageBps, input.legGasBudget);
    working = getAddress(usdc);
    workingAmount = normalize.minOut;
    workingGuard = { ok: true, priceX18: 10n ** 18n, reason: "Ok" };
  }
  const workingDecimals = input.info[lc(working)]?.decimals ?? 18;
  const valueOfWorking = (amt: bigint) =>
    same(working, usdc) ? amt : workingGuard.ok ? valueUsdc(amt, workingGuard.priceX18, workingDecimals) : 0n;

  // ---- legs
  const legs = input.effective.legs;
  const legIn = splitLegs(workingAmount, legs);
  const delisted = legs.map((_, k) => ((input.effective.delistedMask >> BigInt(k)) & 1n) === 1n);
  const done = legs.map(() => false);
  let feeTotal = 0n;

  // rung 0: same asset, no fee code path
  legs.forEach((l, k) => {
    if (same(l.asset, working) && !delisted[k]) {
      done[k] = true;
      preview[k] = { asset: l.asset, amount: legIn[k]!, expectedRung: 0, fee: 0n, minAmount: legIn[k]! };
    }
  });

  for (let k = 0; k < legs.length; k++) {
    if (done[k]) continue;
    const asset = legs[k]!.asset;
    const group = legs.map((l, j) => j >= k && !done[j] && same(l.asset, asset));
    let gross = 0n;
    let net = 0n;
    let maxSlip = Number.MAX_SAFE_INTEGER;
    let capExceeded = false;
    const info = input.info[lc(asset)];
    group.forEach((g, j) => {
      if (!g) return;
      const amt = legIn[j]!;
      gross += amt;
      if (delisted[j]) {
        net += amt;
        return;
      }
      net += amt - feeOf(amt, input.feeBps);
      maxSlip = Math.min(maxSlip, legs[j]!.maxSlippageBps);
      if (workingGuard.ok && info && valueOfWorking(amt) > info.maxLegUsdc) capExceeded = true;
    });
    if (maxSlip === Number.MAX_SAFE_INTEGER) maxSlip = info?.defaultMaxSlippageBps ?? 0;
    const markDone = () => group.forEach((g, j) => g && (done[j] = true));

    const deliverAll = (assetOut: Address, out: bigint, rung: 0 | 1 | 2 | 3, minOut: bigint, withFee: boolean) => {
      const idx = group.flatMap((g, j) => (g ? [j] : []));
      let given = 0n;
      let givenMin = 0n;
      const denom = withFee ? net : gross;
      idx.forEach((j, i) => {
        const share = withFee && !delisted[j] ? legIn[j]! - feeOf(legIn[j]!, input.feeBps) : legIn[j]!;
        const last = i === idx.length - 1;
        const amount = last ? out - given : denom === 0n ? 0n : (out * share) / denom;
        const min = last ? minOut - givenMin : denom === 0n ? 0n : (minOut * share) / denom;
        given += amount;
        givenMin += min;
        const fee = withFee && !delisted[j] ? feeOf(legIn[j]!, input.feeBps) : 0n;
        if (withFee) feeTotal += fee;
        preview[j] = { asset: assetOut, amount, expectedRung: delisted[j] ? 2 : rung, fee, minAmount: min };
      });
      markDone();
    };

    if (gross === 0n) {
      deliverAll(asset, 0n, 1, 0n, false);
      continue;
    }

    const blocked =
      input.conversionsOff ||
      info?.status !== 2 ||
      !workingGuard.ok ||
      !input.guard[lc(asset)]?.ok ||
      capExceeded ||
      input.depthOk[lc(asset)] === false;

    if (!blocked && same(asset, working)) {
      // de-listed legs rewritten to USDC while working in USDC: delivered directly at rung 2
      deliverAll(asset, gross, 2, gross, false);
      continue;
    }

    let route: Route | null = null;
    if (!blocked) {
      route = await source.route(working, asset, net);
      if (route) sources.push({ name: route.source, assetOut: asset, amountOut: route.amountOut, chosen: true });
    }
    if (route) {
      const step = routeToStep(route, asset, net, maxSlip, input.legGasBudget);
      steps.push(step);
      deliverAll(asset, route.amountOut, 1, step.minOut, true);
      // fallback: working -> USDC for the gross amount, keyed by the asset it backs
      if (!same(working, usdc)) {
        const fb = await source.route(working, usdc, gross);
        if (fb) fallbackSteps.push(routeToStep(fb, asset, gross, input.info[lc(working)]?.defaultMaxSlippageBps ?? 50, input.legGasBudget));
      }
      continue;
    }

    // Declined or blocked: always name the asset with an empty step. If the chain state flips before the
    // transaction lands (conversions back on, guard healthy again), the router finds this step and safe-settles
    // instead of reverting MissingStep.
    if (!same(asset, working)) steps.push({ ...EMPTY_STEP, assetOut: asset });
    if (same(working, usdc) && !input.conversionsOff) {
      deliverAll(usdc, gross, 2, gross, false);
      continue;
    }
    if (!input.conversionsOff) {
      const fb = await source.route(working, usdc, gross);
      if (fb) {
        const step = routeToStep(fb, asset, gross, input.info[lc(working)]?.defaultMaxSlippageBps ?? 50, input.legGasBudget);
        fallbackSteps.push(step);
        deliverAll(usdc, fb.amountOut, 2, step.minOut, false);
        continue;
      }
    }
    deliverAll(working, gross, 3, gross, false);
  }

  const params: PayParams = {
    registryId: input.registryId,
    node: input.node,
    expectedDestination: input.recipient,
    expectedSplitsHash: ZERO32,
    linkId: ZERO32,
    tokenIn: input.tokenIn,
    amountIn: input.amountIn,
    normalize,
    steps,
    fallbackSteps,
    memoHash: input.memoHash,
    deadline: input.deadline,
  };
  return {
    params,
    working,
    workingAmount,
    valueUsdc: valueOfWorking(workingAmount),
    feeTotalUsdc: valueOfWorking(feeTotal),
    preview,
    sources,
  };
}

/**
 * Gas limit for a payment. Wallets must send this limit, not an eth_estimateGas result: the router runs each leg in a
 * try/catch behind a gasleft() check, so a binary-search estimate can land on a limit where a leg fails and the
 * payment takes a different (or reverting) path. Every leg that can run gets its full budget plus overhead.
 */
export function gasLimitOf(params: PayParams): bigint {
  const BASE = 450_000n; // pull, plan, sweep, receipt
  const PER_LEG = 300_000n; // fee transfer, guard read, delivery, events
  let g = BASE;
  if (params.normalize.target !== "0x0000000000000000000000000000000000000000") g += BigInt(params.normalize.gasBudget) + PER_LEG;
  for (const s of params.steps) g += BigInt(s.gasBudget) + PER_LEG;
  for (const s of params.fallbackSteps) g += BigInt(s.gasBudget) + PER_LEG;
  return g;
}
