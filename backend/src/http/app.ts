import express, { type Express, type Response } from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { isAddress, type Address } from "@solana/kit";
import { appRouter } from "../trpc/router";
import type { Ctx } from "../trpc/trpc";
import { createQuote, PayError, resolveRecipient } from "../pay";
import { toBaseUnits, WSOL_MINT } from "../solana/tokens";
import { log } from "./log";
import { rateLimiter } from "./rateLimit";

/** What the web app calls on Solana: balances, its pre-sign simulation, the network slot, and a signed-tx relay. */
export const RPC_RELAY_METHODS = new Set([
  "getBalance",
  "getTokenAccountsByOwner",
  "getMultipleAccounts",
  "simulateTransaction",
  "getSlot",
  "getLatestBlockhash",
  "sendTransaction",
]);
export const RPC_RELAY_PER_MINUTE = 120;

export type AppDeps = Omit<Ctx, "ip">;
export const VERSION = "0.2.0";

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // one hop: the hosting load balancer; the client IP drives the quote rate limit

  app.use((req, res, next) => {
    const id = crypto.randomUUID();
    const started = performance.now();
    res.setHeader("x-request-id", id);
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("cache-control", "no-store");
    res.on("finish", () =>
      log("http_request", {
        id,
        method: req.method,
        path: req.path.startsWith("/pay/") ? "/pay/:to" : req.path, // no handles, wallets or query strings in logs
        status: res.statusCode,
        ms: Math.round(performance.now() - started),
      }),
    );
    next();
  });

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && origin === deps.cfg.WEB_ORIGIN) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "origin");
      res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
      res.setHeader("access-control-allow-headers", "content-type");
    }
    if (req.method === "OPTIONS") return void res.sendStatus(204);
    next();
  });

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", version: "0.1.0", commit: deps.cfg.APP_COMMIT_SHA, deployed: deps.chain !== null });
  });

  app.use(
    "/trpc",
    express.json({ limit: "32kb" }),
    createExpressMiddleware({
      router: appRouter,
      createContext: ({ req }): Ctx => ({ ...deps, ip: req.ip ?? "unknown" }),
      onError: ({ error, path }) => {
        if (error.code === "INTERNAL_SERVER_ERROR") log("trpc_error", { path, message: error.message, cause: String(error.cause ?? "") });
      },
    }),
  );

  app.use((_req, res) => void res.status(404).json({ error: "NOT_FOUND" }));
  return app;
}
