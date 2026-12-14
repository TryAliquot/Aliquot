import "dotenv/config";
import { loadConfig } from "./config";
import { viemReader } from "./chain/reader";
import { pgDb } from "./db";
import { migrate } from "./db/migrate";
import { createApp } from "./http/app";
import { log } from "./http/log";
import { rateLimiter } from "./http/rateLimit";
import { kyberSource } from "./quote/kyber";
import { startIndexer, viemLogSource } from "./workers/indexer";
import { startGuardSampler } from "./workers/guardSampler";

const cfg = loadConfig();
log("service_starting", { commit: cfg.APP_COMMIT_SHA, env: cfg.NODE_ENV, deployed: cfg.contracts !== null });

const db = cfg.DATABASE_URL ? pgDb(cfg.DATABASE_URL) : null;
if (db) {
  const applied = await migrate(db);
  log("database_migrations_complete", { applied });
} else {
  log("database_not_configured", { note: "receipts, history and stats are unavailable; quotes are not stored" });
}

const chain = cfg.contracts ? viemReader(cfg.ELY_RPC_URL, cfg.contracts) : null;
const source =
  chain && cfg.contracts
    ? kyberSource({ clientId: cfg.KYBER_CLIENT_ID, router: cfg.contracts.router, isVenue: (t, s) => chain.isVenue(t, s) })
    : null;

const stops: (() => void)[] = [];
if (cfg.WORKERS_ENABLED && db && chain && cfg.contracts) {
  stops.push(startIndexer(db, viemLogSource(cfg.ELY_RPC_URL), cfg.contracts, cfg.DEPLOY_BLOCK));
  stops.push(startGuardSampler(db, chain));
  log("workers_started", { workers: ["indexer", "guard-sampler"] });
}

const app = createApp({
  cfg,
  chain,
  db,
  source,
  limiter: rateLimiter(cfg.QUOTE_RATE_LIMIT_PER_MINUTE),
  now: () => Math.floor(Date.now() / 1000),
});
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
