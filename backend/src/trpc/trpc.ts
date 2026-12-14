import { initTRPC, TRPCError } from "@trpc/server";
import type { Config } from "../config";
import type { ChainReader } from "../chain/reader";
import type { Db } from "../db";
import type { RouteSource } from "../quote/plan";
import type { RateLimiter } from "../http/rateLimit";

export type Ctx = {
  cfg: Config;
  chain: ChainReader | null; // null until the contracts are deployed
  db: Db | null;
  source: RouteSource | null;
  limiter: RateLimiter;
  ip: string;
  now: () => number; // unix seconds
};

/** Brief §5 error codes: the tRPC `message` is the code; the tRPC code is the transport class. */
export const ERRORS = {
  TAG_NOT_FOUND: "NOT_FOUND",
  TAG_UNBOUND: "PRECONDITION_FAILED",
  OWNER_MISMATCH: "PRECONDITION_FAILED",
  ASSET_NOT_ELIGIBLE: "BAD_REQUEST",
  DEPTH_BELOW_FLOOR: "PRECONDITION_FAILED",
  NO_ROUTE: "PRECONDITION_FAILED",
  QUOTE_EXPIRED: "PRECONDITION_FAILED",
  QUOTE_NOT_FOUND: "NOT_FOUND",
  SIGNATURE_MISMATCH: "BAD_REQUEST",
  RATE_LIMITED: "TOO_MANY_REQUESTS",
  UPSTREAM_UNAVAILABLE: "INTERNAL_SERVER_ERROR",
  NOT_DEPLOYED: "PRECONDITION_FAILED",
  NOTHING_SETTLES: "PRECONDITION_FAILED",
  BAD_INPUT: "BAD_REQUEST",
  NO_DATABASE: "PRECONDITION_FAILED",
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
