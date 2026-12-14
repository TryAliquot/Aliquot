import { z } from "zod";
import { encodeFunctionData, getAddress, isAddress, keccak256, stringToBytes, type Address, type Hex } from "viem";
import { DISCLOSURES, NATIVE, ZERO32 } from "../chain/elysium";
import { mixRegistryAbi, tagBindingAbi, tagRouterAbi } from "../chain/abi.generated";
import { bindTypedData, paramsHash, PERMIT2_WITNESS_TYPES, setMixTypedData, toAbi } from "../chain/typed";
import type { AssetInfo, ChainReader, GuardResult, Leg } from "../chain/reader";
import { parseTag, TagParseError } from "../tags";
import { gasLimitOf, planPayment, PlanError, type PayParams, type PlanInput } from "../quote/plan";
import * as repo from "../repo";
import { dbProcedure, deployedProcedure, fail, publicProcedure, quoteProcedure, router, type Ctx } from "./trpc";

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/, "hex string");
const bytes32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/, "32-byte hex");
const address = z
  .string()
  .refine((v) => isAddress(v, { strict: false }), "address")
  .transform((v) => getAddress(v));
const amount = z
  .string()
  .regex(/^\d{1,78}$/, "decimal base units")
  .transform((v) => BigInt(v))
  .refine((v) => v > 0n && v < 2n ** 256n, "amount out of range");
const legSchema = z.object({
  asset: address,
  bps: z.number().int().min(1).max(10_000),
  maxSlippageBps: z.number().int().min(0).max(300),
  deliverNative: z.boolean(),
});
const recipientSchema = z.union([z.object({ tag: z.string().max(128) }), z.object({ wallet: address })]);

const STATUS = ["None", "Pending", "Active", "Removed"] as const;
const MAX_SLIPPAGE = 300;
const MIN_SLIPPAGE = 10;
const PERMIT_NONCE_BITS = 248n;

const legOut = (l: Leg) => ({ asset: l.asset, bps: l.bps, maxSlippageBps: l.maxSlippageBps, deliverNative: l.deliverNative });

/** The same rules MixRegistry._set enforces, checked before the user signs anything. */
async function validateLegs(chain: ChainReader, legs: Leg[], whype: Address) {
  if (legs.length < 1 || legs.length > 8) fail("BAD_INPUT");
  const seen = new Set<string>();
  let sum = 0;
  for (const l of legs) {
    if (seen.has(l.asset)) fail("BAD_INPUT");
    seen.add(l.asset);
    if (l.maxSlippageBps !== 0 && (l.maxSlippageBps < MIN_SLIPPAGE || l.maxSlippageBps > MAX_SLIPPAGE)) fail("BAD_INPUT");
    if (l.deliverNative && l.asset !== whype) fail("BAD_INPUT");
    if ((await chain.assetInfo(l.asset)).status !== 2) fail("ASSET_NOT_ELIGIBLE");
    sum += l.bps;
  }
  if (sum !== 10_000) fail("BAD_INPUT");
}

async function upstream<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (e && typeof e === "object" && "code" in e && "message" in e && typeof (e as { message: unknown }).message === "string") {
      const m = (e as { message: string }).message;
      if (/^[A-Z_]+$/.test(m)) throw e; // already one of ours
    }
    return fail("UPSTREAM_UNAVAILABLE", e);
  }
}

async function resolveRecipient(chain: ChainReader, to: z.infer<typeof recipientSchema>) {
  if ("wallet" in to) return { recipient: to.wallet, registryId: ZERO32 as Hex, node: ZERO32 as Hex, tagHash: null };
  let t;
  try {
    t = parseTag(to.tag);
  } catch (e) {
    if (e instanceof TagParseError) return fail("BAD_INPUT", e);
    throw e;
  }
  const d = await upstream(chain.resolveDestination(t.registryId, t.node));
  if (!d.ok) {
    if (d.error === "UNBOUND") fail("TAG_UNBOUND");
    if (d.error === "OWNER_MISMATCH") fail("OWNER_MISMATCH");
    fail("TAG_NOT_FOUND");
  }
  return { recipient: (d as { destination: Address }).destination, registryId: t.registryId, node: t.node, tagHash: t.tagHash };
}

const toWire = (p: PayParams) => {
  const step = (s: PayParams["normalize"]) => ({ ...s, amountIn: s.amountIn.toString(), minOut: s.minOut.toString() });
  return { ...p, amountIn: p.amountIn.toString(), normalize: step(p.normalize), steps: p.steps.map(step), fallbackSteps: p.fallbackSteps.map(step) };
};
const fromWire = (w: ReturnType<typeof toWire>): PayParams => {
  const step = (s: ReturnType<typeof toWire>["normalize"]) => ({ ...s, amountIn: BigInt(s.amountIn), minOut: BigInt(s.minOut) });
  return { ...w, amountIn: BigInt(w.amountIn), normalize: step(w.normalize), steps: w.steps.map(step), fallbackSteps: w.fallbackSteps.map(step) } as PayParams;
};

export const appRouter = router({
  health: publicProcedure.query(async ({ ctx }) => {
    const base = { version: "0.1.0", commit: ctx.cfg.APP_COMMIT_SHA, chainId: 99_901, deployed: ctx.chain !== null };
    let indexerBlock: string | null = null;
    if (ctx.db) {
      const r = await ctx.db.query<{ b: string | null }>("SELECT max(last_block)::text AS b FROM indexer_cursor").catch(() => null);
      indexerBlock = r?.rows[0]?.b ?? null;
    }
    if (!ctx.chain) {
      return { ...base, conversionsOff: null, bridgeHealthOk: null, assets: [], indexerBlock, headBlock: null };
    }
    const chain = ctx.chain;
    const [conversionsOff, active, head] = await upstream(
      Promise.all([chain.conversionsOff(), chain.activeAssets(), chain.blockNumber()]),
    );
    const assets = await upstream(
      Promise.all(active.map(async (a) => ({ address: a, ...(await chain.guardCheck(a)) }))),
    );
    return {
      ...base,
      conversionsOff,
      bridgeHealthOk: null, // bridge-health worker is a phase-2 milestone; reported as unknown, never as healthy
      assets: assets.map((a) => ({ address: a.address, guardOk: a.ok, reason: a.reason, depthOk: true })),
      indexerBlock,
      headBlock: head.toString(),
    };
  }),

  assets: router({
    list: deployedProcedure.query(async ({ ctx }) => {
      const chain = ctx.chain;
      const [active, conversionsOff] = await upstream(Promise.all([chain.activeAssets(), chain.conversionsOff()]));
      const assets = await upstream(
        Promise.all(
          active.map(async (a) => {
            const [info, guard, symbol] = await Promise.all([chain.assetInfo(a), chain.guardCheck(a), chain.symbol(a)]);
            return {
              address: a,
              symbol,
              decimals: info.decimals,
              maxLegUsdc: info.maxLegUsdc.toString(),
              defaultSlippageBps: info.defaultMaxSlippageBps,
              depthOk: true,
              guardOk: guard.ok,
              disclosure: DISCLOSURES[a.toLowerCase()] ?? "",
            };
          }),
        ),
      );
      return { assets, conversionsOff };
    }),
  }),

  mix: router({
    get: deployedProcedure.input(z.object({ wallet: address })).query(async ({ ctx, input }) => {
      const [own, eff] = await upstream(Promise.all([ctx.chain.mixOf(input.wallet), ctx.chain.effectiveMix(input.wallet)]));
      const mixHash = own.isDefault
        ? (ZERO32 as Hex)
        : keccak256(stringToBytes(JSON.stringify(own.legs.map(legOut)))); // display id only; the event carries the on-chain hash
      return {
        legs: own.legs.map(legOut),
        isDefault: own.isDefault,
        effective: eff.legs.map(legOut),
        delistedMask: eff.delistedMask.toString(),
        mixHash,
      };
    }),

    prepareSet: deployedProcedure
      .input(z.object({ wallet: address, legs: z.array(legSchema).max(8), deadline: z.number().int().positive().optional() }))
      .query(async ({ ctx, input }) => {
        const allow = ctx.chain;
        const { whype } = await upstream(allow.core());
        await validateLegs(allow, input.legs, whype);
        const nonce = await upstream(allow.mixNonce(input.wallet));
        const deadline = BigInt(input.deadline ?? ctx.now() + 3_600);
        const td = setMixTypedData(allow.contracts.mixRegistry, input.wallet, input.legs, nonce, deadline);
        return {
          typedData: { ...td, message: { ...td.message, nonce: nonce.toString(), deadline: deadline.toString() } },
          nonce: nonce.toString(),
          directCall: {
            to: allow.contracts.mixRegistry,
            data: encodeFunctionData({ abi: mixRegistryAbi, functionName: "setMix", args: [input.legs] }),
          },
        };
      }),
  }),

  tag: router({
    resolve: deployedProcedure.input(z.object({ tag: z.string().max(128) })).query(async ({ ctx, input }) => {
      let t;
      try {
        t = parseTag(input.tag);
      } catch (e) {
        return fail("BAD_INPUT", e);
      }
      const [enabled, state, dest] = await upstream(
        Promise.all([
          ctx.chain.isRegistryEnabled(t.registryId),
          ctx.chain.tagState(t.registryId, t.node),
          ctx.chain.resolveDestination(t.registryId, t.node),
        ]),
      );
      const reason = !enabled
        ? ("REGISTRY_DISABLED" as const)
        : !state?.active
          ? ("INACTIVE" as const)
          : dest.ok
            ? undefined
            : dest.error === "OWNER_MISMATCH"
              ? ("OWNER_MISMATCH" as const)
              : dest.error === "UNBOUND"
                ? ("UNBOUND" as const)
                : ("INACTIVE" as const);
      const fresh = state && state.freshness !== 2n ** 64n - 1n ? Number(state.freshness) : null;
      return {
        tag: t.tag,
        registryId: t.registryId,
        node: t.node,
        tagHash: t.tagHash,
        owner: state?.active ? state.owner : null,
        expiry: Number(state?.expiry ?? 0n),
        active: state?.active ?? false,
        materialized: state?.materialized ?? false,
        freshnessSeconds: fresh,
        bound: dest.ok || dest.error === "OWNER_MISMATCH",
        destination: dest.ok ? dest.destination : null,
        splits: [] as { wallet: Hex; bps: number }[],
        splitsHash: ZERO32 as Hex,
        hyperevmOwner: null, // HyperEVM cross-check arrives with the tag-sync worker; unknown is never reported as a match
        ownerMatch: null,
        payable: reason === undefined,
        ...(reason ? { reason } : {}),
      };
    }),
  }),

  bind: router({
    prepare: deployedProcedure
      .input(z.object({ tag: z.string().max(128), destination: address.optional(), deadline: z.number().int().positive().optional() }))
      .query(async ({ ctx, input }) => {
        let t;
        try {
          t = parseTag(input.tag);
        } catch (e) {
          return fail("BAD_INPUT", e);
        }
        const state = await upstream(ctx.chain.tagState(t.registryId, t.node));
        if (!state?.active) fail("TAG_NOT_FOUND");
        const owner = state!.owner;
        const destination = input.destination ?? owner;
        const nonce = await upstream(ctx.chain.bindNonce(owner));
        const deadline = BigInt(input.deadline ?? ctx.now() + 3_600);
        const td = bindTypedData(ctx.chain.contracts.tagBinding, t.registryId, t.node, destination, nonce, deadline);
        return {
          typedData: { ...td, message: { ...td.message, nonce: nonce.toString(), deadline: deadline.toString() } },
          nonce: nonce.toString(),
          suggestedDestination: owner,
          directCall: {
            to: ctx.chain.contracts.tagBinding,
            data: encodeFunctionData({ abi: tagBindingAbi, functionName: "bind", args: [t.registryId, t.node, destination] }),
          },
        };
      }),
  }),

  pay: router({
    quote: quoteProcedure
      .input(
        z.object({
          to: recipientSchema,
          tokenIn: address,
          amountIn: amount,
          payer: address.optional(),
          memo: z.string().max(280).optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        if (!ctx.source) fail("NO_ROUTE");
        const chain = ctx.chain;
        const r = await resolveRecipient(chain, input.to);
        const plan = await buildPlan(ctx, chain, r, input.tokenIn, input.amountIn, input.memo);
        const hash = paramsHash(plan.params);
        const quoteId = crypto.randomUUID();
        const expiresAt = ctx.now() + ctx.cfg.QUOTE_TTL_SECONDS;
        if (ctx.db) {
          await ctx.db.query("SELECT 1"); // fail fast before saving if the database is down
          await repo.saveQuote(ctx.db, {
            id: quoteId,
            tagHash: r.tagHash,
            destination: r.recipient,
            tokenIn: input.tokenIn,
            amountIn: input.amountIn,
            params: toWire(plan.params),
            paramsHash: hash,
            sources: plan.sources.map((s) => ({ ...s, amountOut: s.amountOut.toString() })),
            expiresAt,
          });
        }
        return {
          quoteId,
          params: toWire(plan.params),
          paramsHash: hash,
          expiresAt,
          valueUsdc: plan.valueUsdc.toString(),
          feeTotalUsdc: plan.feeTotalUsdc.toString(),
          estimatedGas: gasLimitOf(plan.params).toString(),
          preview: [
            {
              recipient: r.recipient,
              legs: plan.preview.map((l) => ({
                asset: l.asset,
                amount: l.amount.toString(),
                expectedRung: l.expectedRung,
                fee: l.fee.toString(),
                minAmount: l.minAmount.toString(),
              })),
            },
          ],
          sources: plan.sources.map((s) => ({ name: s.name, assetOut: s.assetOut, amountOut: s.amountOut.toString(), chosen: s.chosen })),
        };
      }),

    buildTx: deployedProcedure
      .input(z.object({ quoteId: z.string().uuid(), payer: address, mode: z.enum(["direct", "permit2"]) }))
      .query(async ({ ctx, input }) => {
        if (!ctx.db) fail("NO_DATABASE");
        const q = await upstream(repo.getQuote(ctx.db!, input.quoteId));
        if (!q) fail("QUOTE_NOT_FOUND");
        if (ctx.now() > q!.expiresAt) fail("QUOTE_EXPIRED");
        // The stored row must still hash to the quoted paramsHash: a changed or malformed row is refused.
        let params: PayParams;
        try {
          params = fromWire(q!.params);
          if (paramsHash(params) !== q!.paramsHash) throw new Error("hash");
        } catch {
          return fail("SIGNATURE_MISMATCH");
        }
        const router_ = ctx.chain.contracts.router;
        const native = params.tokenIn.toLowerCase() === NATIVE.toLowerCase();
        if (input.mode === "direct") {
          return {
            mode: "direct" as const,
            to: router_,
            data: encodeFunctionData({ abi: tagRouterAbi, functionName: "pay", args: [toAbi(params)] }),
            value: native ? params.amountIn.toString() : "0",
            gas: gasLimitOf(params).toString(), // send this limit; do not re-estimate (see gasLimitOf)
            approvals: native ? [] : [{ token: params.tokenIn, spender: router_, amount: params.amountIn.toString() }],
          };
        }
        if (native) fail("BAD_INPUT"); // Permit2 moves ERC-20s only
        const permitNonce = randomNonce();
        return {
          mode: "permit2" as const,
          typedData: {
            domain: { name: "Permit2", chainId: 99_901, verifyingContract: "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address },
            types: PERMIT2_WITNESS_TYPES,
            primaryType: "PermitWitnessTransferFrom" as const,
            message: {
              permitted: { token: params.tokenIn, amount: params.amountIn.toString() },
              spender: router_,
              nonce: permitNonce.toString(),
              deadline: params.deadline.toString(),
              witness: { paramsHash: q!.paramsHash },
            },
          },
          permitNonce: permitNonce.toString(),
          permitDeadline: params.deadline,
          gas: gasLimitOf(params).toString(),
        };
      }),
  }),

  receipt: router({
    byId: dbProcedure.input(z.object({ receiptId: bytes32 })).query(async ({ ctx, input }) => {
      const r = await upstream(repo.receiptById(ctx.db, input.receiptId as Hex));
      if (!r) fail("QUOTE_NOT_FOUND");
      return r!;
    }),
    history: dbProcedure
      .input(
        z.object({
          payer: address.optional(),
          recipient: address.optional(),
          tag: z.string().max(128).optional(),
          cursor: z.string().max(100).optional(),
          limit: z.number().int().min(1).max(100).default(25),
        }),
      )
      .query(async ({ ctx, input }) => {
        let tagHash: Hex | undefined;
        if (input.tag) {
          try {
            tagHash = parseTag(input.tag).tagHash;
          } catch (e) {
            return fail("BAD_INPUT", e);
          }
        }
        try {
          return await repo.receiptHistory(ctx.db, { payer: input.payer, recipient: input.recipient, tagHash, cursor: input.cursor, limit: input.limit });
        } catch (e) {
          if (e instanceof Error && e.message === "bad cursor") return fail("BAD_INPUT", e);
          return fail("UPSTREAM_UNAVAILABLE", e);
        }
      }),
  }),

  stats: router({
    summary: dbProcedure.query(async ({ ctx }) => {
      const s = await upstream(repo.statsSummary(ctx.db));
      return {
        walletsWithMix: s.wallets,
        nonDefaultMixes: s.non_default,
        payments: s.payments,
        convertedUsd: formatUsdc(BigInt(s.converted ?? "0")),
        routedUsd: formatUsdc(BigInt(s.routed ?? "0")),
        safeSettleRate: Number(s.safe),
        asOf: ctx.now(),
      };
    }),
  }),
});

export type AppRouter = typeof appRouter;

function formatUsdc(v: bigint): string {
  const whole = v / 1_000_000n;
  const cents = (v % 1_000_000n) / 10_000n;
  return `${whole}.${cents.toString().padStart(2, "0")}`;
}

function randomNonce(): bigint {
  const b = crypto.getRandomValues(new Uint8Array(31));
  return BigInt(`0x${Buffer.from(b).toString("hex")}`) % (1n << PERMIT_NONCE_BITS);
}

async function buildPlan(
  ctx: Ctx,
  chain: ChainReader,
  r: { recipient: Address; registryId: Hex; node: Hex },
  tokenIn: Address,
  amountIn: bigint,
  memo?: string,
) {
  const [active, eff, feeBps, conversionsOff, core] = await upstream(
    Promise.all([
      chain.activeAssets(),
      chain.effectiveMix(r.recipient),
      chain.feeBpsFor(r.recipient),
      chain.conversionsOff(),
      chain.core(),
    ]),
  );
  const { usdc, whype } = core;
  const tokenInErc20 = tokenIn === NATIVE ? whype : tokenIn;
  const tokenInActive = active.includes(tokenInErc20);
  const assets = [...new Set([usdc, whype, tokenInErc20, ...eff.legs.map((l) => l.asset)])];
  const info: Record<string, AssetInfo> = {};
  const guard: Record<string, GuardResult> = {};
  await upstream(
    Promise.all(
      assets.map(async (a) => {
        info[a.toLowerCase()] = await chain.assetInfo(a);
        guard[a.toLowerCase()] = await chain.guardCheck(a);
      }),
    ),
  );
  const input: PlanInput = {
    usdc,
    whype,
    recipient: r.recipient,
    registryId: r.registryId,
    node: r.node,
    tokenIn,
    amountIn,
    tokenInActive,
    effective: eff,
    feeBps,
    conversionsOff,
    info,
    guard,
    depthOk: {},
    legGasBudget: core.legGasBudget,
    normalizeSlippageBps: 100,
    memoHash: memo ? keccak256(stringToBytes(memo)) : (ZERO32 as Hex),
    deadline: ctx.now() + ctx.cfg.QUOTE_TTL_SECONDS + 60,
  };
  try {
    return await planPayment(input, ctx.source!);
  } catch (e) {
    if (e instanceof PlanError) return fail(e.code === "NOTHING_SETTLES" ? "NOTHING_SETTLES" : e.code);
    return fail("UPSTREAM_UNAVAILABLE", e);
  }
}

export const _internal = { validateLegs, STATUS, hex };
