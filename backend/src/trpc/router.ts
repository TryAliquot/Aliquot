import { z } from "zod";
import { isAddress, type Address } from "@solana/kit";
import { confirmPayment, createQuote, DEFAULT_LEGS, PayError, resolveRecipient, type PayDeps } from "../pay";
import { DEFAULT_SLIPPAGE_BPS, handleProblem, MAX_SLIPPAGE_BPS, profileMessage, profileProblem, type SignedProfile } from "../profile";
import * as repo from "../repo";
import { log } from "../http/log";
import { fromBaseUnits, MIX_SYMBOLS, MIX_TOKENS } from "../solana/tokens";
import { dbProcedure, ERRORS, fail, publicProcedure, quoteProcedure, router, type Ctx, type ErrorCode } from "./trpc";

const wallet = z
  .string()
  .refine((v) => isAddress(v), "Solana address")
  .transform((v) => v as Address);
const handle = z.string().min(1).max(40).transform((v) => v.trim().toLowerCase().replace(/^@/, ""));
const amount = z
  .string()
  .regex(/^\d{1,20}$/, "base units")
  .transform((v) => BigInt(v))
  .refine((v) => v > 0n && v < 2n ** 64n, "amount out of range");
const signature = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/, "base58 signature");
const legs = z.array(z.object({ token: z.enum(MIX_SYMBOLS as [string, ...string[]]), bps: z.number().int() })).min(1).max(3);
const fields = z.object({
  handle,
  wallet,
  legs,
  slippageBps: z.number().int().min(10).max(MAX_SLIPPAGE_BPS),
  version: z.number().int().min(1).max(2 ** 31 - 1),
  issuedAt: z.string().max(40),
});

const deps = (ctx: Ctx & { db: NonNullable<Ctx["db"]> }): PayDeps => ({ cfg: ctx.cfg, db: ctx.db, chain: ctx.chain, swaps: ctx.swaps, now: ctx.now });

/** PayError codes are API codes; anything else is an upstream failure the formatter hides. */
const rethrow = (e: unknown): never => {
  if (e instanceof PayError && e.code in ERRORS) fail(e.code as ErrorCode);
  if (e instanceof RangeError) fail("BAD_INPUT");
  log("upstream_error", { message: e instanceof Error ? e.message : String(e) });
  return fail("UPSTREAM_UNAVAILABLE", e);
};

const profileOut = (p: SignedProfile) => ({ ...p, message: profileMessage(p) });

export const appRouter = router({
  meta: publicProcedure.query(({ ctx }) => ({
    cluster: ctx.cfg.SOLANA_CLUSTER,
    feeBps: ctx.cfg.FEE_BPS,
    quoteTtlSeconds: ctx.cfg.QUOTE_TTL_SECONDS,
    tokens: MIX_SYMBOLS.map((s) => ({ symbol: s, mint: MIX_TOKENS[s].mint, decimals: MIX_TOKENS[s].decimals })),
    defaultLegs: DEFAULT_LEGS,
    defaultSlippageBps: DEFAULT_SLIPPAGE_BPS,
  })),

  profile: router({
    get: dbProcedure.input(z.union([z.object({ handle }), z.object({ wallet })])).query(async ({ ctx, input }) => {
      const p = "handle" in input ? await repo.profileByHandle(ctx.db, input.handle) : await repo.profileByWallet(ctx.db, input.wallet);
      return p ? profileOut(p) : null;
    }),
    available: dbProcedure.input(z.object({ handle, wallet: wallet.optional() })).query(async ({ ctx, input }) => {
      const problem = handleProblem(input.handle);
      if (problem) return { available: false, reason: problem };
      const p = await repo.profileByHandle(ctx.db, input.handle);
      if (p && p.wallet !== input.wallet) return { available: false, reason: "taken" };
      return { available: true, reason: null };
    }),
    /** The exact message to sign: the next version, stamped now. The wallet signs it; `save` checks it. */
    draft: dbProcedure
      .input(z.object({ handle, wallet, legs, slippageBps: z.number().int().min(10).max(MAX_SLIPPAGE_BPS) }))
      .mutation(async ({ ctx, input }) => {
        const current = await repo.profileByWallet(ctx.db, input.wallet);
        const f = {
          ...input,
          legs: input.legs as SignedProfile["legs"],
          version: (current?.version ?? 0) + 1,
          issuedAt: new Date(ctx.now() * 1000).toISOString(),
        };
        return { fields: f, message: profileMessage(f) };
      }),
    save: dbProcedure.input(fields.extend({ signature: z.string().max(100) })).mutation(async ({ ctx, input }) => {
      const p = input as SignedProfile;
      const problem = profileProblem(p, ctx.now() * 1000);
      if (problem) fail(problem);
      const r = await repo.saveProfile(ctx.db, p);
      if (r !== "saved") fail(r);
      return profileOut(p);
    }),
  }),

  recipient: dbProcedure.input(z.object({ to: z.string().min(1).max(64) })).query(async ({ ctx, input }) => {
    try {
      const r = await resolveRecipient(ctx.db, input.to);
      return {
        wallet: r.wallet,
        handle: r.handle,
        profile: r.profile ? profileOut(r.profile) : null,
        legs: r.profile?.legs ?? DEFAULT_LEGS,
        isDefault: r.profile === null,
      };
    } catch (e) {
      return rethrow(e);
    }
  }),

  quote: quoteProcedure
    .input(z.object({ to: z.string().min(1).max(64), payer: wallet, inputMint: wallet, amount }))
    .mutation(async ({ ctx, input }) => {
      try {
        const q = await createQuote(deps(ctx), input);
        return {
          quoteId: q.quoteId,
          transaction: q.transaction,
          expiresAt: q.expiresAt,
          lastValidBlockHeight: q.lastValidBlockHeight.toString(),
          recipient: { wallet: q.recipient.wallet, handle: q.recipient.handle },
          inputMint: q.inputMint,
          amountIn: q.amountIn.toString(),
          fee: q.fee.toString(),
          valueUsd: q.valueUsdMicro === null ? null : fromBaseUnits(q.valueUsdMicro, 6),
          legs: q.legs.map((l) => ({
            token: l.token,
            mint: l.mint,
            bps: l.bps,
            kind: l.kind,
            amountIn: l.amountIn.toString(),
            expectedOut: l.expectedOut.toString(),
            minOut: l.minOut.toString(),
            route: l.route,
            priceImpactPct: l.priceImpactPct,
          })),
          networkFeeLamports: q.networkFeeLamports.toString(),
          newAccounts: q.newAccounts,
          rentLamports: q.rentLamports.toString(),
          bytes: q.bytes,
        };
      } catch (e) {
        return rethrow(e);
      }
    }),

  confirm: dbProcedure.input(z.object({ quoteId: z.string().regex(/^[0-9a-f]{32}$/), signature })).mutation(async ({ ctx, input }) => {
    try {
      const r = await confirmPayment(deps(ctx), input.quoteId, input.signature);
      return r ? { status: "confirmed" as const, receipt: r } : { status: "pending" as const, receipt: null };
    } catch (e) {
      return rethrow(e);
    }
  }),

  receipts: router({
    bySignature: dbProcedure.input(z.object({ signature })).query(({ ctx, input }) => repo.receiptBySignature(ctx.db, input.signature)),
    history: dbProcedure
      .input(
        z.object({
          wallet,
          role: z.enum(["any", "payer", "recipient"]).default("any"),
          cursor: z.string().max(120).optional(),
          limit: z.number().int().min(1).max(100).default(25),
        }),
      )
      .query(async ({ ctx, input }) => {
        try {
          return await repo.receiptHistory(ctx.db, input);
        } catch (e) {
          return rethrow(e);
        }
      }),
  }),

  stats: dbProcedure.query(async ({ ctx }) => {
    const s = await repo.statsSummary(ctx.db);
    return { profiles: s.profiles, payments: s.payments, verified: s.verified, volumeUsd: fromBaseUnits(BigInt(s.volume_usd_micro), 6) };
  }),
});

export type AppRouter = typeof appRouter;
