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

  // Solana Pay transaction requests are fetched by wallets from any origin; everything else is for the web app only.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (req.path.startsWith("/pay/")) res.setHeader("access-control-allow-origin", "*");
    else if (origin && origin === deps.cfg.WEB_ORIGIN) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "origin");
    }
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type");
    if (req.method === "OPTIONS") return void res.sendStatus(204);
    next();
  });

  app.get("/health", async (_req, res) => {
    const slot = await deps.chain.slot().catch(() => null);
    res.status(slot === null ? 503 : 200).json({
      status: slot === null ? "degraded" : "ok",
      version: VERSION,
      commit: deps.cfg.APP_COMMIT_SHA,
      cluster: deps.cfg.SOLANA_CLUSTER,
      slot,
      database: deps.db !== null,
      programs: "none", // no program of ours is deployed: payments use the System, Token, Memo and Jupiter programs
    });
  });

  // ---- Solana Pay transaction request: solana:<PUBLIC_API_URL>/pay/<handle>?mint=<mint>&amount=<decimal> ----
  const payError = (res: Response, status: number, code: string) => void res.status(status).json({ error: code, message: friendly(code) });

  app.get("/pay/:to", async (req, res) => {
    if (!deps.db) return payError(res, 503, "NO_DATABASE");
    try {
      const r = await resolveRecipient(deps.db, String(req.params.to));
      res.json({ label: r.handle ? `Pay ${r.handle} with Aliquot` : "Pay with Aliquot", icon: `${deps.cfg.WEB_ORIGIN}/assets/aliquot-icon.png` });
    } catch (e) {
      if (e instanceof PayError) return payError(res, 404, e.code);
      throw e;
    }
  });

  app.post("/pay/:to", express.json({ limit: "4kb" }), async (req, res) => {
    if (!deps.db) return payError(res, 503, "NO_DATABASE");
    if (!deps.limiter.take(req.ip ?? "unknown")) return payError(res, 429, "RATE_LIMITED");
    const account = (req.body as { account?: unknown } | undefined)?.account;
    const mint = String(req.query.mint ?? WSOL_MINT);
    if (typeof account !== "string" || !isAddress(account) || !isAddress(mint)) return payError(res, 400, "BAD_INPUT");
    try {
      const decimals = mint === WSOL_MINT ? 9 : (await deps.chain.mintInfo(mint as Address))?.decimals;
      if (decimals === undefined) return payError(res, 400, "ASSET_NOT_SUPPORTED");
      const amount = toBaseUnits(String(req.query.amount ?? ""), decimals);
      if (amount <= 0n) return payError(res, 400, "BAD_INPUT");
      const q = await createQuote({ cfg: deps.cfg, db: deps.db, chain: deps.chain, swaps: deps.swaps, now: deps.now }, {
        to: String(req.params.to),
        payer: account as Address,
        inputMint: mint as Address,
        amount,
      });
      const who = q.recipient.handle ?? `${q.recipient.wallet.slice(0, 4)}…${q.recipient.wallet.slice(-4)}`;
      res.json({ transaction: q.transaction, message: `Paying ${who}: ${q.legs.map((l) => `${l.bps / 100}% ${l.token}`).join(", ")}` });
    } catch (e) {
      if (e instanceof PayError) return payError(res, e.code === "HANDLE_NOT_FOUND" ? 404 : 400, e.code);
      if (e instanceof RangeError) return payError(res, 400, "BAD_INPUT");
      log("pay_request_error", { message: e instanceof Error ? e.message : String(e) });
      return payError(res, 502, "UPSTREAM_UNAVAILABLE");
    }
  });

  // Browser RPC relay. Public Solana endpoints refuse browser origins, and a provider key must not ship in the web
  // bundle, so the web app reads balances and runs its pre-sign simulation through here. Only the methods the web app
  // uses, one call per request, its own rate limit. sendTransaction relays a transaction the user's wallet already
  // signed (the fallback for wallets without signAndSend); the API itself never signs anything.
  const rpcLimiter = rateLimiter(RPC_RELAY_PER_MINUTE, () => deps.now() * 1000); // deps.now is in seconds
  app.post("/rpc", express.json({ limit: "16kb" }), async (req, res) => {
    const body = req.body as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
    const id = typeof body?.id === "number" || typeof body?.id === "string" ? body.id : null;
    const reply = (status: number, code: number, message: string) =>
      void res.status(status).json({ jsonrpc: "2.0", id, error: { code, message } });
    if (!rpcLimiter.take(req.ip ?? "unknown")) return reply(429, -32005, "Rate limited");
    if (!body || Array.isArray(body) || typeof body.method !== "string" || !Array.isArray(body.params ?? []))
      return reply(400, -32600, "Invalid request");
    if (!RPC_RELAY_METHODS.has(body.method)) return reply(403, -32601, "Method not available through this relay");
    try {
      const upstream = await fetch(deps.cfg.SOLANA_RPC_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method: body.method, params: body.params ?? [] }),
        signal: AbortSignal.timeout(15_000),
      });
      res.status(upstream.ok ? 200 : 502).type("application/json").send(await upstream.text());
    } catch (e) {
      log("rpc_relay_error", { method: body.method, message: e instanceof Error ? e.message : String(e) });
      reply(502, -32603, "RPC unavailable");
    }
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

/** Messages a wallet can show a payer as-is. */
export function friendly(code: string): string {
  switch (code) {
    case "HANDLE_NOT_FOUND": return "No Aliquot profile uses that name.";
    case "INSUFFICIENT_FUNDS": return "Not enough balance for this payment and its network fee.";
    case "NO_ROUTE": return "No swap route for this token right now. Try SOL, USDC or USDT.";
    case "PRICE_MOVED": return "The price moved. Scan again for a fresh quote.";
    case "AMOUNT_TOO_SMALL": return "The amount is too small to split.";
    case "SELF_PAYMENT": return "This wallet is the recipient.";
    case "RATE_LIMITED": return "Too many requests. Wait a moment and retry.";
    case "ASSET_NOT_SUPPORTED": return "This token cannot be used.";
    case "BAD_INPUT": return "The payment link is incomplete.";
    default: return "Aliquot could not prepare this payment. Retry in a moment.";
  }
}
