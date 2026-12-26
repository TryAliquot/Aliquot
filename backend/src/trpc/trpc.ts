import { initTRPC, TRPCError } from "@trpc/server";
import type { Config } from "../config";
import type { Db } from "../db";
import type { RateLimiter } from "../http/rateLimit";
import type { SwapSource } from "../solana/jupiter";
import type { ChainClient } from "../solana/rpc";

export type Ctx = {
  cfg: Config;
  db: Db | null;
  chain: ChainClient;
  swaps: SwapSource;
  limiter: RateLimiter;
  ip: string;
  now: () => number; // unix seconds
};

/** The tRPC `message` is the code; the tRPC code is the transport class. */
export const ERRORS = {
  HANDLE_NOT_FOUND: "NOT_FOUND",
  HANDLE_TAKEN: "CONFLICT",
  HANDLE_INVALID: "BAD_REQUEST",
  BAD_SIGNATURE: "BAD_REQUEST",
  STALE_MESSAGE: "BAD_REQUEST",
  STALE_VERSION: "CONFLICT",
  SELF_PAYMENT: "BAD_REQUEST",
  ASSET_NOT_SUPPORTED: "BAD_REQUEST",
  AMOUNT_TOO_SMALL: "BAD_REQUEST",
  NO_ROUTE: "PRECONDITION_FAILED",
  TX_TOO_LARGE: "PRECONDITION_FAILED",
  INSUFFICIENT_FUNDS: "PRECONDITION_FAILED",
  PRICE_MOVED: "PRECONDITION_FAILED",
  SIMULATION_FAILED: "PRECONDITION_FAILED",
  QUOTE_NOT_FOUND: "NOT_FOUND",
  TX_FAILED: "PRECONDITION_FAILED",
  TX_MISMATCH: "BAD_REQUEST",
  RATE_LIMITED: "TOO_MANY_REQUESTS",
  UPSTREAM_UNAVAILABLE: "INTERNAL_SERVER_ERROR",
  NO_DATABASE: "PRECONDITION_FAILED",
  BAD_INPUT: "BAD_REQUEST",
} as const;
export type ErrorCode = keyof typeof ERRORS;

export const fail = (code: ErrorCode, cause?: unknown): never => {
  throw new TRPCError({ code: ERRORS[code], message: code, cause });
};

const t = initTRPC.context<Ctx>().create({
  errorFormatter({ shape, error }) {
    // Never leak internals (RPC URLs, SQL) to clients: unknown errors become UPSTREAM_UNAVAILABLE.
    const known = error.message in ERRORS || error.code === "BAD_REQUEST";
    return {
      ...shape,
      message: known ? shape.message : "UPSTREAM_UNAVAILABLE",
      data: { code: shape.data.code, httpStatus: shape.data.httpStatus },
    };
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

/** Chain-backed procedures need the deployment. */
export const deployedProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.chain) fail("NOT_DEPLOYED");
  return next({ ctx: { ...ctx, chain: ctx.chain! } });
});

/** Quote procedures: per-IP budget (brief proposal: 60 a minute). */
export const quoteProcedure = deployedProcedure.use(({ ctx, next }) => {
  if (!ctx.limiter.take(ctx.ip)) fail("RATE_LIMITED");
  return next();
});

export const dbProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.db) fail("NO_DATABASE");
  return next({ ctx: { ...ctx, db: ctx.db! } });
});
