import "dotenv/config";
import { loadConfig } from "./config";
import { pgDb } from "./db";
import { migrate } from "./db/migrate";
import { createApp } from "./http/app";
import { log } from "./http/log";
import { rateLimiter } from "./http/rateLimit";
import { jupiterSource } from "./solana/jupiter";
import { solanaClient } from "./solana/rpc";
import { startWatcher } from "./workers/watcher";

const cfg = loadConfig();
log("service_starting", { commit: cfg.APP_COMMIT_SHA, env: cfg.NODE_ENV, cluster: cfg.SOLANA_CLUSTER, feeBps: cfg.FEE_BPS });

const db = !cfg.DATABASE_URL
  ? null
  : cfg.DATABASE_URL.startsWith("pglite:")
    ? await (await import("./db/pglite")).pgliteDb(cfg.DATABASE_URL.slice("pglite:".length))
    : pgDb(cfg.DATABASE_URL);
if (db) {
  const applied = await migrate(db);
  log("database_migrations_complete", { applied });
} else {
  log("database_not_configured", { note: "profiles, quotes and receipts need DATABASE_URL" });
}

const chain = solanaClient(cfg.SOLANA_RPC_URL);
const swaps = jupiterSource(cfg.JUPITER_API_URL, cfg.JUPITER_API_KEY);
const now = () => Math.floor(Date.now() / 1000);

const stops: (() => void)[] = [];
if (cfg.WORKERS_ENABLED && db) {
  stops.push(startWatcher({ cfg, db, chain, swaps, now }));
  log("workers_started", { workers: ["watcher"] });
}

const app = createApp({ cfg, db, chain, swaps, limiter: rateLimiter(cfg.QUOTE_RATE_LIMIT_PER_MINUTE), now });
const server = app.listen(cfg.PORT, () => log("service_started", { port: cfg.PORT, commit: cfg.APP_COMMIT_SHA }));

const shutdown = async (signal: string) => {
  log("service_stopping", { signal });
  stops.forEach((s) => s());
  server.close();
  await db?.close();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
